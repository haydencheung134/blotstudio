// Prompt 166 (spec 10C RP-2) - the CUT-DOWN LIBRARY inside a review package: the closure of a set of figures, read from the author's library (SELECT only) and
// written into a NEW library created with the current schema. Ids are unchanged; `history` stays empty; no archived rows, no Gallery stars / recents (the
// album used, if any, is copied, without its Starred / Recent criteria); the private acquisition fields and file paths are left out unless the author chose
// open review (Prompt 237, IR-6; Prompt 169 packed them as stored);
// folders are only those on the paths of included items. The package library is
// built with plain INSERTs, NOT mutate(): it is a new library being assembled, not a user edit, and its history must be empty (an explicit exception to the
// "every write goes through mutate" rule, which governs the OPEN library). The author's library is never written here.
//
// Closure (audit, Prompt 166): figures -> their rows, cells, cell groups, shapes, tags -> the annotations their crop cells and bound label cells name, the
// image a chart shape reads -> those images -> every LIVE channel of each image's set (setting `include every channel`, default on; off = only the
// images reached here and below, plus the set's loading-control channel) -> all annotations, MW marks (+ crop links), hidden-channel rows,
// quantification regions, statistics, replacement records, acquisitions and tags of those images -> the image a loading-control link points to (and its set,
// repeated until nothing new is added) -> the filesystem rows of every included figure, image and set, and all their ancestors.

import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import type Database from 'better-sqlite3'
import { isLive } from '../db/liveImages'
import { getQuantResults } from '../db/quantificationRepository'
import { resolveOriginalPath, originalsDir } from '../storage/originalFiles'
import { sha256Stream } from '../import/hash'
import { channelIndexPath, channelKeyHash, readChannelIndex } from '../import/formats/channelIndex'
import { isSvgSourced } from '../passport/collectFacts'
import { tryParseBoundAnnotationJson } from '../../shared/boundAnnotationCell'

export interface PackageClosure {
  problems: string[] // Prompt 169: every refusal reason met (binned figure / binned needed image), all listed together by the caller
  figureIds: string[]
  imageIds: string[]
  setIds: string[]
  annotationIds: string[]
  filesystemIds: string[] // figures, images, sets and every ancestor folder
}

const CHUNK = 400
function selectIn<T>(db: Database.Database, sql: (placeholders: string) => string, ids: readonly string[]): T[] {
  const out: T[] = []
  for (let i = 0; i < ids.length; i += CHUNK) {
    const part = ids.slice(i, i + CHUNK)
    out.push(...(db.prepare(sql(part.map(() => '?').join(','))).all(...part) as T[]))
  }
  return out
}

export class PackageRefusal extends Error {}

export interface ClosureOptions {
  everyChannel: boolean // Settings > Export `Review packages: include every channel of a used image set` (default on)
  // Prompt 273 (SH-3): a share starts from images too (an image, an image set, an image-browser folder): these are seeds beside the figures' own
  imageIds?: readonly string[]
  // Prompt 273 (SH-10 `Share without them`): images left out (their stored file is missing). They are never packed and raise no problem; their set's other
  // channels still come (everyChannel); crops on them, the figure cells that show those crops and charts reading them are dropped by copyClosureRows.
  leaveOut?: ReadonlySet<string>
}

// Problems are collected, not thrown (Prompt 169): the caller refuses once with every one listed.
export function computeClosure(db: Database.Database, figureIds: readonly string[], options: ClosureOptions = { everyChannel: true }): PackageClosure {
  const problems: string[] = []
  const problem = (text: string): void => {
    if (!problems.includes(text)) problems.push(text)
  }
  const figures: string[] = []
  for (const id of figureIds) {
    const row = db.prepare("SELECT fi.id, fi.name FROM filesystem_items fi JOIN figure_panels fp ON fp.id = fi.id WHERE fi.id = ? AND fi.type = 'figurePanel' AND fp.is_template = 0").get(id) as
      | { id: string; name: string }
      | undefined
    if (!row) {
      problem('A chosen figure no longer exists.')
      continue
    }
    if (!isLive(db, id)) {
      problem(`The figure "${row.name}" is in the Recycle Bin.`)
      continue
    }
    if (!figures.includes(id)) figures.push(id)
  }
  const annSeeds = new Set<string>()
  const imageSeeds = new Set<string>()
  for (const cell of selectIn<{ crop_annotation_id: string | null; text_value: string | null }>(
    db,
    (q) => `SELECT c.crop_annotation_id, c.text_value FROM figure_cells c JOIN figure_rows r ON r.id = c.row_id WHERE r.panel_id IN (${q})`,
    figures
  )) {
    if (cell.crop_annotation_id) annSeeds.add(cell.crop_annotation_id)
    const bound = tryParseBoundAnnotationJson(cell.text_value)
    if (bound) annSeeds.add(bound.annotationId)
  }
  for (const shape of selectIn<{ style_json: string | null }>(db, (q) => `SELECT style_json FROM panel_shapes WHERE panel_id IN (${q})`, figures)) {
    try {
      const chart = (JSON.parse(shape.style_json ?? '{}') as { chart?: { sourceImageId?: unknown } }).chart
      if (chart && typeof chart.sourceImageId === 'string') imageSeeds.add(chart.sourceImageId)
    } catch {
      // not a chart
    }
  }
  for (const a of selectIn<{ image_id: string }>(db, (q) => `SELECT image_id FROM annotations WHERE id IN (${q})`, [...annSeeds])) imageSeeds.add(a.image_id)
  for (const id of options.imageIds ?? []) imageSeeds.add(id)

  // images: every seed must be live (a figure's own picture in the Recycle Bin is refused, never packed archived), plus the live channels of its set (or,
  // with `everyChannel` off, only the set's loading-control channel, which normalised values read), plus the images loading-control links point to -
  // repeated until nothing new is added
  const images = new Set<string>()
  const binned = new Set<string>()
  const sets = new Set<string>()
  const required = [...imageSeeds]
  while (required.length > 0) {
    const id = required.pop() as string
    if (images.has(id)) continue
    const row = db.prepare('SELECT id, original_filename, image_set_id FROM images WHERE id = ?').get(id) as { id: string; original_filename: string; image_set_id: string | null } | undefined
    if (!row) continue
    if (!isLive(db, id)) {
      problem(`"${path.basename(row.original_filename.replace(/\\/g, '/'))}" is used by a chosen figure but is in the Recycle Bin. Restore it first.`)
      images.add(id) // met once; never packed (dropped below)
      binned.add(id)
      continue
    }
    images.add(id)
    if (options.leaveOut?.has(id)) binned.add(id) // SH-10: never packed, no problem; its set below still counts
    if (row.image_set_id && !sets.has(row.image_set_id)) {
      sets.add(row.image_set_id)
      const members = options.everyChannel
        ? (db.prepare('SELECT id FROM images WHERE image_set_id = ?').all(row.image_set_id) as Array<{ id: string }>)
        : (db.prepare('SELECT id FROM images WHERE image_set_id = ? AND quant_is_control = 1').all(row.image_set_id) as Array<{ id: string }>)
      for (const m of members) if (isLive(db, m.id)) required.push(m.id)
    }
    for (const l of db
      .prepare('SELECT t.image_id FROM annotations a JOIN annotations t ON t.id = a.linked_loading_control_id WHERE a.image_id = ?')
      .all(id) as Array<{ image_id: string }>)
      required.push(l.image_id)
  }
  const imageIds = [...images].filter((id) => !binned.has(id))
  const annotationIds = selectIn<{ id: string }>(db, (q) => `SELECT id FROM annotations WHERE image_id IN (${q})`, imageIds).map((r) => r.id)

  // filesystem rows: every included figure, image and set, and their ancestors
  const fsIds = new Set<string>()
  for (const start of [...figures, ...imageIds, ...sets]) {
    let cursor: string | null = start
    const seen = new Set<string>()
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor)
      const row = db.prepare('SELECT id, parent_id FROM filesystem_items WHERE id = ?').get(cursor) as { id: string; parent_id: string | null } | undefined
      if (!row) break
      fsIds.add(row.id)
      cursor = row.parent_id
    }
  }
  return { problems, figureIds: figures, imageIds, setIds: [...sets], annotationIds, filesystemIds: [...fsIds] }
}

// ---------------------------------------------------------------- copying rows
function columnsOf(db: Database.Database, table: string): string[] {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name)
}

function copyRows(src: Database.Database, dest: Database.Database, table: string, rows: Array<Record<string, unknown>>, transform?: (row: Record<string, unknown>) => Record<string, unknown>): number {
  if (rows.length === 0) return 0
  const destCols = new Set(columnsOf(dest, table))
  const cols = columnsOf(src, table).filter((c) => destCols.has(c))
  const insert = dest.prepare(`INSERT INTO ${table} (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
  for (const raw of rows) {
    const row = transform ? transform(raw) : raw
    insert.run(...cols.map((c) => row[c] ?? null))
  }
  return rows.length
}

export interface LibraryCopyCounts {
  [table: string]: number
}

export interface CopyOptions {
  // Prompt 237 (IR-6): Settings > Export `Include names, comments and file paths (open review)` (default OFF). Off = in the PACKAGE copy only, every stored
  // file name is reduced to its bare name (images.original_filename, acquisitions.source_name, image_replacements old / new file names) and the private
  // acquisition fields scan_user, scan_comment, raw_metadata_text are NULL. On = everything as stored (Prompt 169's behaviour).
  openReview: boolean
  // Prompt 273 (SH-3): a share is an EDITABLE copy: the figures' locks are not carried (locked_at / lock_snapshot_json NULL, as `Unlock figure` leaves them).
  // A review package keeps them (LK-3). Crop locks (annotations.is_locked) are the author's own and kept either way.
  editable?: boolean
}

// `C:\data\blot.tif` or `/data/blot.tif` -> `blot.tif` (both separators, whatever the platform).
export function bareFileName(name: string): string {
  const parts = name.split(/[\\/]/)
  return parts[parts.length - 1] || name
}

// RP-1 / Prompt 169: in the package the album shows the chosen figures, so its Starred and Recent criteria (stars and recents are not packed) are removed;
// every other criterion and field is kept as stored. A `starred:` word still in the text (an operator typed but not completed) is removed too.
export function albumQueryForPackage(queryJson: string): string {
  let raw: unknown
  try {
    raw = JSON.parse(queryJson)
  } catch {
    return queryJson
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return queryJson
  const out = { ...(raw as Record<string, unknown>) }
  const filters = out.filters
  if (typeof filters === 'object' && filters !== null && !Array.isArray(filters)) out.filters = { ...(filters as Record<string, unknown>), starred: false, recent: false }
  if (typeof out.text === 'string' && /(^|\s)starred:/i.test(out.text)) out.text = out.text.replace(/(^|\s)starred:\S*/gi, '$1').replace(/\s+/g, ' ').trim()
  return JSON.stringify(out)
}

// Writes the closure's rows into `dest` (a NEW, empty library) in one transaction with deferred foreign keys (cells <-> cell groups, folders -> folders and
// annotations -> annotations refer to each other), then asserts `foreign_key_check` is empty.
export function copyClosureRows(src: Database.Database, dest: Database.Database, closure: PackageClosure, albumId: string | null, options: CopyOptions = { openReview: false }): LibraryCopyCounts {
  const strip = (v: unknown): unknown => (!options.openReview && typeof v === 'string' ? bareFileName(v) : v)
  const privateField = (v: unknown): unknown => (options.openReview ? v : null)
  const counts: LibraryCopyCounts = {}
  const all = (table: string, col: string, ids: readonly string[]): Array<Record<string, unknown>> => selectIn<Record<string, unknown>>(src, (q) => `SELECT * FROM ${table} WHERE ${col} IN (${q})`, ids)
  const imageSet = new Set(closure.imageIds)
  const annSet = new Set(closure.annotationIds)
  // Prompt 273 (SH-10): a cell whose crop (or bound label) names a crop that is not packed (its image was left out) becomes an empty cell; a chart reading an
  // image that is not packed is not copied. A review package's closure always holds them, so this never changes a package.
  const cellOf = (r: Record<string, unknown>): Record<string, unknown> => {
    const crop = typeof r.crop_annotation_id === 'string' ? r.crop_annotation_id : null
    const bound = r.content_type === 'text' ? tryParseBoundAnnotationJson(typeof r.text_value === 'string' ? r.text_value : null) : null // a crop cell's old text is not shown
    if ((crop && !annSet.has(crop)) || (bound && !annSet.has(bound.annotationId))) return { ...r, content_type: 'empty', text_value: null, crop_annotation_id: null, crop_frame_json: null, frame_height_px: null }
    return r
  }
  const shapeKept = (r: Record<string, unknown>): boolean => {
    try {
      const chart = (JSON.parse(String(r.style_json ?? '{}')) as { chart?: { sourceImageId?: unknown } }).chart
      return !(chart && typeof chart.sourceImageId === 'string' && !imageSet.has(chart.sourceImageId))
    } catch {
      return true
    }
  }
  const figures = closure.figureIds
  const rowIds = all('figure_rows', 'panel_id', figures).map((r) => r.id as string)

  const images = all('images', 'id', closure.imageIds)
  const acquisitionIds = [...new Set(images.map((r) => r.acquisition_id).filter((v): v is string => typeof v === 'string'))]
  const annotationTags = all('annotation_tags', 'annotation_id', closure.annotationIds)
  const panelTags = all('figure_panel_tags', 'panel_id', figures)
  const folderTags = all('filesystem_folder_tags', 'folder_id', closure.filesystemIds)
  const imageTags = all('filesystem_image_tags', 'image_id', closure.imageIds)
  const tagIds = [...new Set([...annotationTags, ...panelTags, ...folderTags, ...imageTags].map((r) => r.tag_id).filter((v): v is string => typeof v === 'string'))]
  const mwMarks = all('mw_marks', 'image_id', closure.imageIds)
  const markIds = new Set(mwMarks.map((r) => r.id as string))

  const run = dest.transaction(() => {
    dest.pragma('defer_foreign_keys = ON')
    counts.acquisitions = copyRows(src, dest, 'acquisitions', all('acquisitions', 'id', acquisitionIds), (r) => ({
      ...r,
      source_name: strip(r.source_name),
      scan_user: privateField(r.scan_user),
      scan_comment: privateField(r.scan_comment),
      raw_metadata_text: privateField(r.raw_metadata_text)
    }))
    counts.filesystem_items = copyRows(src, dest, 'filesystem_items', all('filesystem_items', 'id', closure.filesystemIds))
    // Prompt 302 (DU-3): a copy whose original is not packed loses the pointer (it would name an image the package does not hold)
    counts.images = copyRows(src, dest, 'images', images, (r) => ({ ...r, original_filename: strip(r.original_filename), duplicate_of_image_id: typeof r.duplicate_of_image_id === 'string' && imageSet.has(r.duplicate_of_image_id) ? r.duplicate_of_image_id : null }))
    counts.image_stats = copyRows(src, dest, 'image_stats', all('image_stats', 'image_id', closure.imageIds))
    counts.image_replacements = copyRows(src, dest, 'image_replacements', all('image_replacements', 'image_id', closure.imageIds), (r) => ({ ...r, old_file_name: strip(r.old_file_name), new_file_name: strip(r.new_file_name) }))
    counts.annotations = copyRows(src, dest, 'annotations', all('annotations', 'id', closure.annotationIds), (r) => ({
      ...r,
      linked_loading_control_id: typeof r.linked_loading_control_id === 'string' && annSet.has(r.linked_loading_control_id) ? r.linked_loading_control_id : null
    }))
    counts.tags = copyRows(src, dest, 'tags', all('tags', 'id', tagIds))
    counts.annotation_tags = copyRows(src, dest, 'annotation_tags', annotationTags)
    counts.crop_antibodies = copyRows(src, dest, 'crop_antibodies', all('crop_antibodies', 'annotation_id', closure.annotationIds)) // Prompt 191 (AB-5)
    counts.filesystem_folder_tags = copyRows(src, dest, 'filesystem_folder_tags', folderTags)
    counts.filesystem_image_tags = copyRows(src, dest, 'filesystem_image_tags', imageTags)
    counts.mw_marks = copyRows(src, dest, 'mw_marks', mwMarks)
    counts.mw_mark_crops = copyRows(src, dest, 'mw_mark_crops', all('mw_mark_crops', 'mw_mark_id', [...markIds]).filter((r) => annSet.has(r.annotation_id as string)))
    counts.annotation_hidden_channels = copyRows(src, dest, 'annotation_hidden_channels', all('annotation_hidden_channels', 'annotation_id', closure.annotationIds).filter((r) => imageSet.has(r.image_id as string)))
    counts.quantification_regions = copyRows(src, dest, 'quantification_regions', all('quantification_regions', 'image_id', closure.imageIds))
    counts.figure_panels = copyRows(src, dest, 'figure_panels', all('figure_panels', 'id', figures), (r) => (options.editable ? { ...r, locked_at: null, lock_snapshot_json: null } : r))
    counts.figure_panel_tags = copyRows(src, dest, 'figure_panel_tags', panelTags)
    counts.figure_rows = copyRows(src, dest, 'figure_rows', all('figure_rows', 'id', rowIds))
    counts.figure_cells = copyRows(src, dest, 'figure_cells', all('figure_cells', 'row_id', rowIds), cellOf)
    counts.cell_groups = copyRows(src, dest, 'cell_groups', all('cell_groups', 'panel_id', figures))
    counts.panel_shapes = copyRows(src, dest, 'panel_shapes', all('panel_shapes', 'panel_id', figures).filter(shapeKept))
    counts.gallery_albums = albumId ? copyRows(src, dest, 'gallery_albums', all('gallery_albums', 'id', [albumId]), (r) => ({ ...r, query_json: albumQueryForPackage(String(r.query_json)) })) : 0
  })
  run()
  const broken = dest.prepare('PRAGMA foreign_key_check').all()
  if (broken.length > 0) throw new Error(`The package library has ${broken.length} broken reference(s): ${JSON.stringify(broken.slice(0, 3))}`)
  return counts
}

// ---------------------------------------------------------------- originals (copied UNCHANGED, checked with the two-hash rule)
export interface PackedOriginal {
  imageId: string
  originalFileName: string
  storedName: string // the name in assets/originals (unchanged)
  sha256: string // the copied file's own SHA-256
  contentHash: string
  kind: 'file' | 'container-channel' | 'svg-source'
  channelIndex: number | null
  companions: string[] // stored names of the companions copied beside it (`.inf`, `.chan`)
}

export async function copyOriginals(
  src: Database.Database,
  srcRoot: string,
  destRoot: string,
  imageIds: readonly string[],
  onBytes: (n: number) => void,
  problems?: string[], // Prompt 169: given = collect every missing / mismatched original here and go on (the caller refuses once); absent = throw on the first
  // Prompt 273 (SH-3): a share's `Raw files/`: the folder and each file's name there (`storedName` then holds that name); companions take the same stem.
  // Absent = the library's assets/originals under the stored names (the review package).
  layout?: { dir: string; nameOf: (originalFileName: string, storedName: string) => string }
): Promise<PackedOriginal[]> {
  const refuse = (text: string): void => {
    if (!problems) throw new PackageRefusal(text)
    problems.push(text)
  }
  const destDir = layout ? layout.dir : originalsDir(destRoot)
  await fsp.mkdir(destDir, { recursive: true })
  const out: PackedOriginal[] = []
  for (const id of imageIds) {
    const image = src.prepare('SELECT id, original_filename, mime_type, content_hash FROM images WHERE id = ?').get(id) as { id: string; original_filename: string; mime_type: string; content_hash: string }
    const name = path.basename(image.original_filename.replace(/\\/g, '/'))
    const stored = await resolveOriginalPath(srcRoot, id, image.content_hash).catch(() => null)
    if (stored === null || !fs.existsSync(stored)) {
      refuse(`The original file of "${name}" is missing from the library.`)
      continue
    }
    const storedName = layout ? layout.nameOf(name, path.basename(stored)) : path.basename(stored)
    await fsp.copyFile(stored, path.join(destDir, storedName), fs.constants.COPYFILE_EXCL)
    const sha256 = await sha256Stream(path.join(destDir, storedName))
    onBytes((await fsp.stat(stored)).size)
    const channelIndex = readChannelIndex(stored)
    const kind = isSvgSourced(image) ? 'svg-source' : channelIndex !== null ? 'container-channel' : 'file'
    if (kind === 'file' && sha256 !== image.content_hash) {
      refuse(`The original file of "${name}" does not match the SHA-256 recorded at import.`)
      continue
    }
    if (kind === 'container-channel' && channelKeyHash(sha256, channelIndex as number) !== image.content_hash) {
      refuse(`The original file of "${name}" does not match its channel key.`)
      continue
    }
    const companions: string[] = []
    const stem = path.basename(stored, path.extname(stored))
    const destStem = path.basename(storedName, path.extname(storedName))
    for (const c of [path.join(path.dirname(stored), `${stem}.inf`), channelIndexPath(stored)]) {
      if (c === stored || !fs.existsSync(c)) continue
      const cName = layout ? `${destStem}${path.extname(c)}` : path.basename(c)
      await fsp.copyFile(c, path.join(destDir, cName), fs.constants.COPYFILE_EXCL)
      companions.push(cName)
    }
    out.push({ imageId: id, originalFileName: name, storedName, sha256, contentHash: image.content_hash, kind, channelIndex, companions })
  }
  return out
}

// RP-2: every cached quantification value of an included region that is empty (or stale) is measured with the normal measurement code and written into the
// PACKAGE library only. Returns how many regions were filled.
export async function fillQuantCache(dest: Database.Database, destRoot: string, imageIds: readonly string[]): Promise<number> {
  let filled = 0
  for (const id of imageIds) {
    const n = dest
      .prepare('UPDATE quantification_regions SET results_stale = 1 WHERE image_id = ? AND (results_stale = 1 OR raw_integrated_density IS NULL OR pixel_count IS NULL OR mean_per_pixel IS NULL)')
      .run(id).changes
    if (n === 0) continue
    await getQuantResults(dest, destRoot, id)
    filled += n
  }
  return filled
}

// The derived folders a library builds on its own (rebuilt on open): never packed.
export const DERIVED_LIBRARY_PATHS = ['assets/renditions', 'assets/working', 'assets/gallery', 'assets/decoded', 'assets/cache-usage.json']
export async function removeDerived(root: string): Promise<void> {
  for (const rel of DERIVED_LIBRARY_PATHS) await fsp.rm(path.join(root, rel), { recursive: true, force: true })
}
