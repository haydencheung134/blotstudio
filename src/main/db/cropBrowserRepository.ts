import type { FigureUseOfCrop } from '../../shared/figurePanelTypes'
import type Database from 'better-sqlite3'
import { getAnnotation } from './annotationRepository'
import { resolveSourceImage } from './imageSetRepository'
import { rasterizeCropThumbnailPngBuffer } from '../export/rasterizeCrop'
import { rasterSourceOf } from './imageRepository'
import type { CropBrowserItem, CropBrowserPage, CropSortColumn, CropSortField } from '../../shared/figurePanelTypes'
import type { AnnotationTool } from '../../shared/annotationTypes'
import type { ImageRow } from '../../shared/imageTypes'
import { storedFileMissing } from '../storage/originalFiles'
import { RECENT_MARKER_COUNT, THUMBNAIL_BUCKETS, type CropThumbnailBucket } from '../../shared/cropBrowserView'

// §10.0.2 — 48x48 [design decision], matching this app's existing icon-sizing conventions.
const THUMBNAIL_SIZE = 48

// §10.0.2's getCropThumbnail cache — module-level, in-memory only, never written to disk, same
// convention as figureCellRender.ts's figureCellRenderCache (§6.6). Key mirrors that function's
// own cacheKeyFor: the annotation's own geometry/tool (invalidates on a re-crop/re-shape) plus the
// source image's adjustment fields and last_edited_at (invalidates on a gamma/contrast/brightness/
// invert change, or any other edit that bumps that timestamp) — same staleness signal
// getOrRenderFigureCellBitmap already trusts for an identical problem.
// One BOUNDED cache per size bucket (§10.0.2 rev 213): the 48 px thumbnails are tiny base64 PNGs; the 2x-DPR buckets for the Cards
// (144) and Large cards (300) modes are much bigger, so their caps are lower and the memory stays bounded either way.
const THUMBNAIL_CACHE_CAPS: Record<CropThumbnailBucket, number> = { 48: 500, 144: 200, 300: 60 }
const thumbnailCaches: Record<CropThumbnailBucket, Map<string, string>> = { 48: new Map(), 144: new Map(), 300: new Map() }

export function normaliseThumbnailBucket(size: unknown): CropThumbnailBucket {
  return THUMBNAIL_BUCKETS.includes(size as CropThumbnailBucket) ? (size as CropThumbnailBucket) : THUMBNAIL_SIZE
}

function thumbnailCacheKeyFor(annotationId: string, tool: AnnotationTool, geometryJson: string, sourceImage: ImageRow): string {
  return [annotationId, geometryJson, tool, sourceImage.display_min, sourceImage.display_max, sourceImage.display_gamma, sourceImage.inverted, sourceImage.orientation ?? 0, sourceImage.last_edited_at, sourceImage.content_hash].join(':')
}

async function getCropThumbnail(
  db: Database.Database,
  projectRoot: string,
  annotationId: string,
  tool: AnnotationTool,
  geometryJson: string,
  sourceImage: ImageRow,
  size: CropThumbnailBucket = THUMBNAIL_SIZE
): Promise<string> {
  const cache = thumbnailCaches[size]
  const key = thumbnailCacheKeyFor(annotationId, tool, geometryJson, sourceImage)
  const cached = cache.get(key)
  if (cached) return cached

  // The SAME rasteriser at every size (the §6.1 pipeline Copy as Image uses): only the target size differs.
  const buffer = await rasterizeCropThumbnailPngBuffer(projectRoot, await rasterSourceOf(db, projectRoot, sourceImage), { tool, geometry_json: geometryJson }, size)
  const dataUrl = `data:image/png;base64,${buffer.toString('base64')}`
  cache.set(key, dataUrl)
  if (cache.size > THUMBNAIL_CACHE_CAPS[size]) {
    const oldestKey = cache.keys().next().value
    if (oldestKey !== undefined) cache.delete(oldestKey)
  }
  return dataUrl
}

// Visible to the tests: how many thumbnails of a bucket are currently cached (never above its cap).
export function thumbnailCacheSize(size: CropThumbnailBucket): number {
  return thumbnailCaches[size].size
}
export function thumbnailCacheCap(size: CropThumbnailBucket): number {
  return THUMBNAIL_CACHE_CAPS[size]
}

// §10.0.2 rev 213 — the ids of the 3 most recently edited crops of the WHOLE library (not just the visible page), newest first. Same
// population as the list itself (every non-orphaned crop); ties broken by creation time, then id, so the order is deterministic.
// Read-only, parameterised SQL; no schema change.
export function listRecentCropIds(db: Database.Database, count: number = RECENT_MARKER_COUNT): string[] {
  return (
    db
      .prepare('SELECT id FROM annotations WHERE is_orphaned = 0 ORDER BY last_edited_at DESC, created_at DESC, id ASC LIMIT ?')
      .all(count) as Array<{ id: string }>
  ).map((row) => row.id)
}

// §10.0.2's SQL — "for each active sortColumns entry, in order (primary first, then secondary if
// present)": tags gets an untagged-always-last marker term (ASC, no direction override — untagged
// rows sort last regardless of the column's own chosen direction) ahead of its own value term.
// Field/direction are never string-interpolated from anything but this fixed, TS-narrowed set —
// no raw client string ever reaches the SQL text.
function valueExprFor(field: CropSortField): string {
  switch (field) {
    // COLLATE NOCASE explicit on both: neither `entry_name`/`protein_name` (unlike `tags.name`)
    // declares NOCASE on the column itself, and SQLite doesn't propagate a source column's
    // collation through COALESCE/GROUP_CONCAT to the outer ORDER BY either way — found by the
    // verification script below (a case-sensitive sort put "aardvark" before "GAPDH" under
    // `desc`, backwards from the case-insensitive "big to small" spec calls for).
    case 'name':
      return "COALESCE(NULLIF(a.entry_name,''), a.protein_name) COLLATE NOCASE"
    case 'created':
      return 'a.created_at'
    case 'edited':
      return 'a.last_edited_at'
    case 'tags':
      return 'tags COLLATE NOCASE'
  }
}

function orderByFragment(column: CropSortColumn): string {
  const dir = column.direction === 'asc' ? 'ASC' : 'DESC'
  const untaggedLast = column.field === 'tags' ? "CASE WHEN (tags IS NULL OR tags = '') THEN 1 ELSE 0 END, " : ''
  return `${untaggedLast}${valueExprFor(column.field)} ${dir}`
}

// Default (empty sortColumns): `Modified` descending (last_edited_at DESC) — routed through the
// SAME fragment builder as an explicit column rather than a separately-hand-written literal, so
// there's exactly one place that can drift from "identical to the old hardcoded query." Verified
// by a scratch script (not shipped) that this produces byte-identical SQL text to the pre-§10.0.2
// query's own `ORDER BY a.last_edited_at DESC`.
const DEFAULT_SORT: CropSortColumn[] = [{ field: 'edited', direction: 'desc' }]
const DISPLAY_NAME = "COALESCE(NULLIF(a.entry_name,''), a.protein_name)"
const WORD_START_DELIMITERS = [' ', '\t', '-', '_', '.', '/', ',', '(', ')', '[', ']'] as const

function buildOrderByClause(sortColumns: readonly CropSortColumn[]): string {
  const effective = sortColumns.length > 0 ? sortColumns : DEFAULT_SORT
  return effective.map(orderByFragment).join(', ')
}

function escapeLikeQuery(query: string): string {
  return query.replace(/[\\%_]/g, '\\$&')
}

interface CropBrowserQueryRow {
  annotationId: string
  name: string
  entryName: string
  proteinName: string
  imageId: string
  tool: AnnotationTool
  geometryJson: string
  createdAt: string
  lastEditedAt: string
  imageFilename: string
  tags: string
}

// §7.1/§10.0's crop browser pane, extended by §10.0.2 with thumbnails + tags/createdAt + 2-field
// sort. Thumbnails are generated only for the page actually being returned (at most `pageSize` at
// once), in parallel — never for the whole library up front.
export async function listCropsForBrowser(
  db: Database.Database,
  projectRoot: string,
  page: number,
  pageSize: number,
  sortColumns: CropSortColumn[],
  query = ''
): Promise<CropBrowserPage> {
  const escapedQuery = escapeLikeQuery(query)
  // Preserve the pre-search list exactly for an empty query, including any legacy annotation
  // whose display-name fallback is null.
  const searchClause = query === '' ? '1 = 1' : `lower(${DISPLAY_NAME}) LIKE '%' || lower(:query) || '%' ESCAPE '\\'`
  const whereClause = `a.is_orphaned = 0 AND (${searchClause})`
  // Keep these tiers exactly aligned with entrySearch.ts: prefix, delimiter-start, then all other
  // substrings. Parameter values (rather than interpolated user text) keep LIKE escaping intact.
  const wordStartClause = WORD_START_DELIMITERS.map((_delimiter, index) => `lower(${DISPLAY_NAME}) LIKE lower(:word${index}) ESCAPE '\\'`).join(' OR ')
  const relevanceOrder = query === '' ? '' : `CASE
    WHEN lower(${DISPLAY_NAME}) LIKE lower(:query) || '%' ESCAPE '\\' THEN 0
    WHEN ${wordStartClause} THEN 1
    ELSE 2
  END, `
  const params: Record<string, string | number> = { query: escapedQuery, pageSize, offset: page * pageSize }
  WORD_START_DELIMITERS.forEach((delimiter, index) => {
    const escapedDelimiter = delimiter.replace(/[\\%_]/g, '\\$&')
    params[`word${index}`] = `%${escapedDelimiter}${escapedQuery}%`
  })
  const total = (db.prepare(`SELECT COUNT(*) AS n FROM annotations a WHERE ${whereClause}`).get(params) as { n: number }).n
  const orderBy = buildOrderByClause(sortColumns)
  const rows = db
    .prepare(
      `SELECT a.id AS annotationId, a.name AS name, a.entry_name AS entryName, a.protein_name AS proteinName,
         a.image_id AS imageId, a.tool AS tool, a.geometry_json AS geometryJson,
         a.created_at AS createdAt, a.last_edited_at AS lastEditedAt, i.original_filename AS imageFilename,
         COALESCE((SELECT GROUP_CONCAT(name, ', ') FROM (
           SELECT DISTINCT t.name AS name FROM annotation_tags at2 JOIN tags t ON t.id = at2.tag_id
           WHERE at2.annotation_id = a.id ORDER BY t.name COLLATE NOCASE
         )), '') AS tags
       FROM annotations a
       JOIN images i ON i.id = a.image_id
       WHERE ${whereClause}
       ORDER BY ${relevanceOrder}${orderBy}
       LIMIT :pageSize OFFSET :offset`
    )
    .all(params) as CropBrowserQueryRow[]

  // CB-3 (Rev 298): the number of an unlabelled crop is its 1-based order of creation among the crops of its image (display only)
  const orderOfCreation = db.prepare('SELECT COUNT(*) AS n FROM annotations WHERE image_id = ? AND is_orphaned = 0 AND (created_at < ? OR (created_at = ? AND id <= ?))')
  const items: CropBrowserItem[] = await Promise.all(
    rows.map(async (row): Promise<CropBrowserItem> => {
      let thumbnailDataUrl = ''
      let sourceMissing = false
      try {
        const sourceImage = resolveSourceImage(db, { image_id: row.imageId })
        thumbnailDataUrl = await getCropThumbnail(db, projectRoot, row.annotationId, row.tool, row.geometryJson, sourceImage)
      } catch (err) {
        // Defensive: a missing/broken
        // source file for one crop must not blank the whole page — that item just shows without a
        // thumbnail rather than failing the entire list() call.
        sourceMissing = storedFileMissing(db, projectRoot, row.imageId) // Prompt 256 (RS-2): say why there is no picture
        if (!sourceMissing) console.warn(`listCropsForBrowser: failed to generate thumbnail for annotation ${row.annotationId}`, err)
      }
      return {
        annotationId: row.annotationId,
        name: row.name,
        entryName: row.entryName,
        proteinName: row.proteinName,
        imageFilename: row.imageFilename,
        lastEditedAt: row.lastEditedAt,
        createdAt: row.createdAt,
        tags: row.tags,
        thumbnailDataUrl,
        ...(sourceMissing ? { sourceMissing } : {}),
        unlabelledNumber: !row.entryName && !row.proteinName && !row.name
          ? (orderOfCreation.get(row.imageId, row.createdAt, row.createdAt, row.annotationId) as { n: number }).n
          : undefined
      }
    })
  )

  return { items, total, recentIds: listRecentCropIds(db) }
}

// §10.1.1/§6.6's rendering pipeline needs a crop's resolved (image-set-aware, §8.5) source
// image — gamma/contrast/brightness/inverted/pixel_width, all live off `images`, none of which
// the renderer can read directly (no DB access there). Returns the resolved ImageRow directly
// rather than the raw annotation, since that's the only thing the rendering pipeline actually
// needs — skips a second round trip the renderer would otherwise need to resolve it itself.
// §10.0.5 — where "Go to source image" should land: the annotation's own image id (set members keep
// their own annotations), or undefined when that image no longer exists or is unreachable in the
// library — itself archived (Trash), its image set archived, or any ancestor folder archived. Read-only.
export function locateCropSourceImage(db: Database.Database, annotationId: string): string | undefined {
  const ann = db.prepare('SELECT image_id FROM annotations WHERE id = ?').get(annotationId) as { image_id: string } | undefined
  if (!ann) return undefined
  const image = db.prepare('SELECT f.is_archived, f.parent_id, i.image_set_id FROM filesystem_items f JOIN images i ON i.id = f.id WHERE f.id = ?').get(ann.image_id) as
    | { is_archived: number; parent_id: string | null; image_set_id: string | null }
    | undefined
  if (!image || image.is_archived !== 0) return undefined
  const rowOf = db.prepare('SELECT is_archived, parent_id FROM filesystem_items WHERE id = ?')
  let next: string | null = image.parent_id
  if (image.image_set_id !== null) {
    const set = rowOf.get(image.image_set_id) as { is_archived: number; parent_id: string | null } | undefined
    if (!set || set.is_archived !== 0) return undefined
    next = set.parent_id
  }
  const seen = new Set<string>()
  while (next !== null && !seen.has(next)) {
    seen.add(next)
    const folder = rowOf.get(next) as { is_archived: number; parent_id: string | null } | undefined
    if (!folder || folder.is_archived !== 0) return undefined
    next = folder.parent_id
  }
  return ann.image_id
}

// §3.7 (rev 209) — the small cut-out of ONE crop, for the Clipboard window's card (the same cached rasteriser the crop browser
// uses). `undefined` when the crop is gone or its source cannot be read: the card then shows no picture, nothing else.
export async function getCropThumbnailFor(db: Database.Database, projectRoot: string, annotationId: string, size: number = THUMBNAIL_SIZE): Promise<string | undefined> {
  const ann = getAnnotation(db, annotationId)
  if (!ann) return undefined
  try {
    const sourceImage = resolveSourceImage(db, ann)
    return await getCropThumbnail(db, projectRoot, ann.id, ann.tool, ann.geometry_json, sourceImage, normaliseThumbnailBucket(size))
  } catch {
    return undefined
  }
}

export function resolveCropSourceImage(db: Database.Database, annotationId: string): ImageRow | undefined {
  const ann = getAnnotation(db, annotationId)
  if (!ann) return undefined
  if (ann.is_orphaned === 1) return undefined
  return resolveSourceImage(db, ann)
}

// §10.0.6 — "Go to figure": every live figure / template that uses this crop. A crop applied to several channels of a
// set is a linked group of sibling annotations (§8.5, linked_group_id); a cell using ANY sibling counts. Trashed panels
// and panels under a trashed folder are excluded, as the library search excludes them. Read-only, parameterised SQL.
// Figures come before templates, then most recently edited first.
export function listFiguresUsingCrop(db: Database.Database, annotationId: string): FigureUseOfCrop[] {
  const own = db.prepare('SELECT id, linked_group_id FROM annotations WHERE id = ?').get(annotationId) as { id: string; linked_group_id: string | null } | undefined
  if (!own) return []
  const ids = own.linked_group_id
    ? (db.prepare('SELECT id FROM annotations WHERE linked_group_id = ?').all(own.linked_group_id) as Array<{ id: string }>).map((row) => row.id)
    : [own.id]
  const placeholders = ids.map(() => '?').join(', ')
  const cells = db
    .prepare(
      `SELECT c.id AS cellId, c.column_start AS col, r.row_order AS rowOrder, f.id AS panelId, f.name, f.type, f.parent_id AS parentId, f.last_edited_at AS lastEditedAt
       FROM figure_cells c
       JOIN figure_rows r ON r.id = c.row_id
       JOIN filesystem_items f ON f.id = r.panel_id
       WHERE c.content_type = 'crop' AND c.crop_annotation_id IN (${placeholders})
         AND f.type IN ('figurePanel', 'figurePanelTemplate') AND f.is_archived = 0
       ORDER BY r.row_order, c.column_start`
    )
    .all(...ids) as Array<{ cellId: string; col: number; rowOrder: number; panelId: string; name: string; type: string; parentId: string | null; lastEditedAt: string }>
  if (cells.length === 0) return []

  const rowOf = db.prepare('SELECT name, parent_id, is_archived FROM filesystem_items WHERE id = ?')
  const chainOf = (parentId: string | null): { live: boolean; path: string } => {
    const names: string[] = []
    const seen = new Set<string>()
    let next = parentId
    while (next !== null && !seen.has(next)) {
      seen.add(next)
      const folder = rowOf.get(next) as { name: string; parent_id: string | null; is_archived: number } | undefined
      if (!folder || folder.is_archived !== 0) return { live: false, path: '' }
      names.unshift(folder.name)
      next = folder.parent_id
    }
    return { live: true, path: names.join(' / ') }
  }

  const byPanel = new Map<string, FigureUseOfCrop>()
  for (const cell of cells) {
    const existing = byPanel.get(cell.panelId)
    if (existing) {
      existing.cellCount += 1
      continue
    }
    const chain = chainOf(cell.parentId)
    if (!chain.live) continue
    byPanel.set(cell.panelId, { panelId: cell.panelId, name: cell.name, isTemplate: cell.type === 'figurePanelTemplate', path: chain.path, lastEditedAt: cell.lastEditedAt, cellCount: 1, firstCellId: cell.cellId })
  }
  // cells were read in reading order, so the first cell seen per panel is its first
  return [...byPanel.values()].sort((a, b) => Number(a.isTemplate) - Number(b.isTemplate) || (a.lastEditedAt < b.lastEditedAt ? 1 : a.lastEditedAt > b.lastEditedAt ? -1 : a.name.localeCompare(b.name)))
}
