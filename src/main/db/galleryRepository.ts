// §10A - read side of the Gallery: the list of figures with everything sort / group / facets / search need, the per-figure content hash, and the
// set of figures that may have renditions. READ ONLY: nothing here writes the database.
import type Database from 'better-sqlite3'
import { assertWritable } from '../viewOnly'
import { GROUP_UNIT_SQL, GROUP_VALUE_SQL } from './mwMarkRepository'
import { figureContentHash } from '../../shared/galleryHash'
import type { GalleryAlbum, GalleryFigure } from '../../shared/galleryTypes'
import { getPanelWithContents } from './figurePanelRepository'
import { attachResolvedCharts } from './chartRepository'

interface ItemRow {
  id: string
  parent_id: string | null
  type: string
  name: string
  is_archived: number
  created_at: string
  last_edited_at: string
}

// Folder path ('Parent/Child') of an item, or null when the item sits under an archived (trashed) folder - the whole subtree is hidden then.
function folderPathOf(parentId: string | null, folders: Map<string, ItemRow>): { id: string | null; path: string } | null {
  const names: string[] = []
  let at = parentId
  let guard = 0
  while (at !== null && guard++ < 200) {
    const f = folders.get(at)
    if (!f) break
    if (f.is_archived === 1) return null
    names.unshift(f.name)
    at = f.parent_id
  }
  return { id: parentId, path: names.join('/') }
}

export function listGalleryFigures(db: Database.Database): GalleryFigure[] {
  const items = db.prepare("SELECT id, parent_id, type, name, is_archived, created_at, last_edited_at FROM filesystem_items WHERE type IN ('folder','figurePanel')").all() as ItemRow[]
  const folders = new Map(items.filter((i) => i.type === 'folder').map((i) => [i.id, i]))
  const panels = db.prepare('SELECT id, notes, locked_at FROM figure_panels WHERE is_template = 0').all() as Array<{ id: string; notes: string; locked_at: string | null }>
  const notes = new Map(panels.map((p) => [p.id, p.notes]))
  const lockedIds = new Set(panels.filter((p) => p.locked_at != null).map((p) => p.id)) // K-11 (Prompt 284)

  const tags = new Map<string, string[]>()
  for (const r of db.prepare('SELECT fpt.panel_id AS id, t.name AS name FROM figure_panel_tags fpt JOIN tags t ON t.id = fpt.tag_id ORDER BY t.name COLLATE NOCASE').all() as Array<{ id: string; name: string }>) {
    const list = tags.get(r.id) ?? []
    list.push(r.name)
    tags.set(r.id, list)
  }

  const proteins = new Map<string, Set<string>>()
  const entries = new Map<string, Set<string>>()
  const cropCounts = new Map<string, number>()
  for (const r of db
    .prepare(
      `SELECT fr.panel_id AS id, a.protein_name AS protein, a.entry_name AS entry
       FROM figure_cells fc
       JOIN figure_rows fr ON fr.id = fc.row_id
       JOIN annotations a ON a.id = fc.crop_annotation_id
       WHERE fc.content_type = 'crop'`
    )
    .all() as Array<{ id: string; protein: string; entry: string }>) {
    cropCounts.set(r.id, (cropCounts.get(r.id) ?? 0) + 1)
    if (r.protein.trim()) (proteins.get(r.id) ?? proteins.set(r.id, new Set()).get(r.id)!).add(r.protein.trim())
    if (r.entry.trim()) (entries.get(r.id) ?? entries.set(r.id, new Set()).get(r.id)!).add(r.entry.trim())
  }

  const text = new Map<string, string[]>()
  for (const r of db
    .prepare(
      `SELECT fr.panel_id AS id, fc.text_value AS value
       FROM figure_cells fc JOIN figure_rows fr ON fr.id = fc.row_id
       WHERE fc.content_type = 'text' AND fc.text_value IS NOT NULL AND fc.text_value <> ''`
    )
    .all() as Array<{ id: string; value: string }>) {
    const list = text.get(r.id) ?? []
    list.push(r.value)
    text.set(r.id, list)
  }

  const stars = new Set((db.prepare('SELECT figure_id FROM gallery_stars').all() as Array<{ figure_id: string }>).map((r) => r.figure_id))
  const viewed = new Map((db.prepare('SELECT figure_id, last_viewed_at, view_count FROM gallery_recent').all() as Array<{ figure_id: string; last_viewed_at: string; view_count: number }>).map((r) => [r.figure_id, r]))

  const out: GalleryFigure[] = []
  for (const item of items) {
    if (item.type !== 'figurePanel' || item.is_archived === 1 || !notes.has(item.id)) continue
    const folder = folderPathOf(item.parent_id, folders)
    if (!folder) continue
    out.push({
      id: item.id,
      title: item.name,
      folderId: folder.id,
      folderPath: folder.path,
      createdAt: item.created_at,
      editedAt: item.last_edited_at,
      notes: notes.get(item.id) ?? '',
      tags: tags.get(item.id) ?? [],
      proteins: [...(proteins.get(item.id) ?? [])],
      entryNames: [...(entries.get(item.id) ?? [])],
      cellText: (text.get(item.id) ?? []).join(' '),
      cropCount: cropCounts.get(item.id) ?? 0,
      starred: stars.has(item.id),
      lastViewedAt: viewed.get(item.id)?.last_viewed_at ?? null,
      viewCount: viewed.get(item.id)?.view_count ?? 0,
      locked: lockedIds.has(item.id)
    })
  }
  return out
}

// Prompt 333: the unit is in the hash only when it is not kDa, so no figure drawn before units existed counts as changed
function withoutKdaUnit(mark: Record<string, unknown>): Record<string, unknown> {
  const { value_unit: unit, ...rest } = mark
  return unit === 'kDa' ? rest : mark
}

// One deterministic string per crop source the figure draws: the crop's geometry and names, the image's pixels (content hash) and adjustments,
// and the image's MW marks (which the cells' MW labels are drawn from). last_edited_at is deliberately NOT included (a star would change it).
function sourceKeys(db: Database.Database, panelId: string): string[] {
  const crops = db
    .prepare(
      `SELECT DISTINCT a.id AS aid, a.image_id AS iid, a.geometry_json AS geometry, a.protein_name AS protein, a.entry_name AS entry, a.expected_mw_kda AS mw,
              i.content_hash AS hash, i.display_min, i.display_max, i.display_gamma, i.inverted, i.orientation
       FROM figure_cells fc
       JOIN figure_rows fr ON fr.id = fc.row_id
       JOIN annotations a ON a.id = fc.crop_annotation_id
       JOIN images i ON i.id = a.image_id
       WHERE fr.panel_id = ? AND fc.content_type = 'crop'`
    )
    .all(panelId) as Array<Record<string, unknown> & { iid: string }>
  const marks = db.prepare(`SELECT m.position_x, m.position_y, ${GROUP_VALUE_SQL} AS value_kda, m.label_offset_x, m.label_offset_y, m.auto_attach, ${GROUP_UNIT_SQL} AS value_unit FROM mw_marks m WHERE m.image_id = ? ORDER BY m.id`)
  return crops.map((c) => JSON.stringify([c, (marks.all(c.iid) as Array<Record<string, unknown>>).map(withoutKdaUnit)]))
}

// A figure's current content hash, or null when it is not a live figure.
export async function computeFigureHash(db: Database.Database, projectRoot: string, panelId: string): Promise<string | null> {
  const base = getPanelWithContents(db, panelId)
  if (!base) return null
  const contents = await attachResolvedCharts(db, projectRoot, base)
  return figureContentHash({
    panel: contents.panel as unknown as Record<string, unknown>,
    rows: contents.rows,
    cells: contents.cells,
    groups: contents.groups,
    shapes: contents.shapes,
    sources: sourceKeys(db, panelId)
  })
}

// ---------- stars, recents, albums (schema v23) ----------
// Plain statements, NOT mutate(): these rows are library data about how the Gallery is used, not figure content, so they never enter undo / redo
// history and never touch a figure's Date Edited (a documented exception to "every write goes through mutate", per spec §10A.4 / §12).

function isLiveFigure(db: Database.Database, id: string): boolean {
  return db.prepare("SELECT 1 FROM filesystem_items fi JOIN figure_panels fp ON fp.id = fi.id WHERE fi.id = ? AND fi.type = 'figurePanel' AND fp.is_template = 0").get(id) !== undefined
}

export function setFigureStarred(db: Database.Database, figureId: string, starred: boolean, now: string = new Date().toISOString()): boolean {
  assertWritable() // Prompt 167 (RP-6): a review package is view-only
  if (!isLiveFigure(db, figureId)) return false
  if (starred) db.prepare('INSERT OR IGNORE INTO gallery_stars (figure_id, starred_at) VALUES (?, ?)').run(figureId, now)
  else db.prepare('DELETE FROM gallery_stars WHERE figure_id = ?').run(figureId)
  return true
}

// Opening a figure in the viewer: last viewed time and a running count (the Recent filter and the Last viewed sort read this).
export function recordFigureViewed(db: Database.Database, figureId: string, now: string = new Date().toISOString()): void {
  assertWritable() // Prompt 167 (RP-6): a review package is view-only
  if (!isLiveFigure(db, figureId)) return
  db.prepare(
    'INSERT INTO gallery_recent (figure_id, last_viewed_at, view_count) VALUES (?, ?, 1) ON CONFLICT(figure_id) DO UPDATE SET last_viewed_at = excluded.last_viewed_at, view_count = view_count + 1'
  ).run(figureId, now)
}

interface AlbumRow {
  id: string
  name: string
  query_json: string
  sort_order: number
  created_at: string
}
const toAlbum = (r: AlbumRow): GalleryAlbum => ({ id: r.id, name: r.name, queryJson: r.query_json, sortOrder: r.sort_order, createdAt: r.created_at })

export function listGalleryAlbums(db: Database.Database): GalleryAlbum[] {
  return (db.prepare('SELECT * FROM gallery_albums ORDER BY sort_order, created_at, id').all() as AlbumRow[]).map(toAlbum)
}

export function createGalleryAlbum(db: Database.Database, name: string, queryJson: string, now: string = new Date().toISOString()): GalleryAlbum | null {
  assertWritable() // Prompt 167 (RP-6): a review package is view-only
  const trimmed = name.trim()
  if (!trimmed) return null
  const next = ((db.prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM gallery_albums').get() as { m: number }).m ?? -1) + 1
  const id = crypto.randomUUID()
  db.prepare('INSERT INTO gallery_albums (id, name, query_json, sort_order, created_at) VALUES (?, ?, ?, ?, ?)').run(id, trimmed, queryJson, next, now)
  return toAlbum({ id, name: trimmed, query_json: queryJson, sort_order: next, created_at: now })
}

export function renameGalleryAlbum(db: Database.Database, id: string, name: string): boolean {
  assertWritable() // Prompt 167 (RP-6): a review package is view-only
  const trimmed = name.trim()
  if (!trimmed) return false
  return db.prepare('UPDATE gallery_albums SET name = ? WHERE id = ?').run(trimmed, id).changes > 0
}

export function deleteGalleryAlbum(db: Database.Database, id: string): boolean {
  assertWritable() // Prompt 167 (RP-6): a review package is view-only
  return db.prepare('DELETE FROM gallery_albums WHERE id = ?').run(id).changes > 0
}

// The album list in the given order; ids not mentioned keep their relative order after the mentioned ones.
export function reorderGalleryAlbums(db: Database.Database, orderedIds: readonly string[]): void {
  assertWritable() // Prompt 167 (RP-6): a review package is view-only
  const all = listGalleryAlbums(db).map((a) => a.id)
  const known = new Set(all)
  const first = orderedIds.filter((id, i) => known.has(id) && orderedIds.indexOf(id) === i)
  const order = [...first, ...all.filter((id) => !first.includes(id))]
  const set = db.prepare('UPDATE gallery_albums SET sort_order = ? WHERE id = ?')
  db.transaction(() => order.forEach((id, i) => set.run(i, id)))()
}
