// Prompt 302 (spec Rev 337 DU-1..DU-3) - `Duplicate image` and `Import as a copy`.
//
// A copy is a new image item `<name> (copy)` (`(copy 2)`, `(copy 3)`... when taken among its siblings) placed right after the original in the same folder (a member of an
// image set: as a lone image right after the set). `images.duplicate_of_image_id` names the image it was made from (a copy of a copy points to that copy, DEFAULT).
// Copied: the images row (display numbers, orientation, tint, resolution, quantification settings), every crop (each renamed `<entry name> (copy)` so that no two crops of
// the library share a name), the crops' tags, antibody records and notes, the MW marks (their crop links remapped onto the copied crops), the quantification regions, the
// image's tags and its shared-from record. Not copied: figure usage (figures keep the original crops), history, locks (figure locks and the crops' own lock flag).
// One mutateMany(): one undo step (undo removes the copies with their crops; redo restores them with the same ids).
//
// The stored original is SHARED: the copy's stored file is a hard link to the original's (the same bytes on disk once, two names), so every per-image lookup, the
// originals sweep and the missing-file checks keep working per image id and deleting either image never takes the other's file. Where the volume refuses a hard link
// (FAT, some network drives) the bytes are copied instead (DEVIATION, reported).
import type Database from 'better-sqlite3'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { mutateMany, type MutationChange } from './mutate'
import { COMPANION_EXTENSIONS, companionNameFor, originalsDir, readableOriginalName, resolveOriginalPathSync } from '../storage/originalFiles'
import { planWedgeSortOrders, wedgeInsertIndex } from '../../shared/importDrop'

export const DUPLICATE_IMAGE_LABEL = 'Duplicate image'
export const IMPORT_AS_COPY_LABEL = 'Import as a copy'

type Row = Record<string, unknown>
interface Sibling {
  id: string
  parent_id: string | null
  type: 'folder' | 'image' | 'imageSet' | 'figurePanel' | 'figurePanelTemplate'
  sort_order: number
  name: string
}

// `<base> (copy)`, then `(copy 2)`, `(copy 3)`... the first one not in `taken` (compared without case, as the tree and the crop search compare names)
export function nextCopyName(base: string, taken: ReadonlySet<string>): string {
  const lower = (s: string): string => s.toLocaleLowerCase()
  const has = (s: string): boolean => taken.has(lower(s))
  const first = `${base} (copy)`
  if (!has(first)) return first
  for (let n = 2; ; n++) {
    const candidate = `${base} (copy ${n})`
    if (!has(candidate)) return candidate
  }
}

// The base of an item name with its extension kept at the end: `blot.tif` -> `blot (copy).tif` reads better than `blot.tif (copy)`.
export function nextCopyItemName(name: string, taken: ReadonlySet<string>): string {
  const ext = path.extname(name)
  if (!ext || ext === name || ext.length > 6) return nextCopyName(name, taken)
  const stem = name.slice(0, -ext.length)
  const lower = (s: string): string => s.toLocaleLowerCase()
  const first = `${stem} (copy)${ext}`
  if (!taken.has(lower(first))) return first
  for (let n = 2; ; n++) {
    const candidate = `${stem} (copy ${n})${ext}`
    if (!taken.has(lower(candidate))) return candidate
  }
}

function linkOrCopy(source: string, target: string): 'linked' | 'copied' {
  try {
    fs.linkSync(source, target)
    return 'linked'
  } catch {
    fs.copyFileSync(source, target)
    return 'copied'
  }
}

// The copy's stored original: a hard link (or, refused, a byte copy) of `sourceImageId`'s stored file under the copy's own name, its companions (`.inf`, `.chan`) with it.
// Written BEFORE the rows (like an import's copied file); `remove()` takes the files away again when the rows are not written.
export function shareStoredOriginal(projectRoot: string, sourceImageId: string, contentHash: string, originalName: string, newImageId: string): { path: string; mode: 'linked' | 'copied'; remove: () => void } {
  const sourcePath = resolveOriginalPathSync(projectRoot, sourceImageId, contentHash)
  if (!sourcePath) throw new Error(`The image file for this entry is missing (image ${sourceImageId}).`)
  const dir = originalsDir(projectRoot)
  const ext = path.extname(sourcePath)
  const targetName = readableOriginalName(dir, originalName, newImageId, contentHash, ext)
  const target = path.join(dir, targetName)
  const written: string[] = []
  const mode = linkOrCopy(sourcePath, target)
  written.push(target)
  for (const companionExt of COMPANION_EXTENSIONS) {
    const companion = path.join(dir, companionNameFor(path.basename(sourcePath), companionExt))
    if (!fs.existsSync(companion)) continue
    const companionTarget = path.join(dir, companionNameFor(targetName, companionExt))
    linkOrCopy(companion, companionTarget)
    written.push(companionTarget)
  }
  return {
    path: target,
    mode,
    remove: () => {
      for (const file of written) fs.rmSync(file, { force: true })
    }
  }
}

function insertRow(db: Database.Database, table: string, row: Row): void {
  const columns = Object.keys(row)
  db.prepare(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).run(...columns.map((c) => row[c]))
}

const hasTable = (db: Database.Database, name: string): boolean => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !== undefined

export interface DuplicateImagesResult {
  copies: Array<{ sourceId: string; copyId: string; name: string }>
  failed: Array<{ sourceId: string; reason: string }>
  // how the stored originals were shared (hard links; `copied` only where the volume refused a link)
  storage: Array<'linked' | 'copied'>
}

// The live siblings of a parent that the manual order ranks (set members excluded: they live inside their set), as the import's wedge uses them.
function liveSiblings(db: Database.Database, parentId: string | null): Sibling[] {
  return db
    .prepare('SELECT id, parent_id, type, sort_order, name FROM filesystem_items WHERE is_archived = 0 AND parent_id IS ? AND id NOT IN (SELECT id FROM images WHERE image_set_id IS NOT NULL)')
    .all(parentId) as Sibling[]
}

// Every crop name of the library (entry names and the legacy `name` field), lower case: the copies' crop names avoid all of them.
function allCropNames(db: Database.Database): Set<string> {
  const names = new Set<string>()
  for (const row of db.prepare('SELECT name, entry_name FROM annotations').all() as Array<{ name: string; entry_name: string }>) {
    if (row.entry_name) names.add(row.entry_name.toLocaleLowerCase())
    if (row.name) names.add(row.name.toLocaleLowerCase())
  }
  return names
}

// DU-2: duplicate each image (a multi-selection duplicates each; ids that are not images, or are gone, are reported in `failed`). One undo step for all of them.
export function duplicateImages(db: Database.Database, projectRoot: string, imageIds: readonly string[]): DuplicateImagesResult {
  const result: DuplicateImagesResult = { copies: [], failed: [], storage: [] }
  const changes: MutationChange[] = []
  const removers: Array<() => void> = []
  const cropNames = allCropNames(db)
  // per parent: the simulated sibling list (copies already planned in this call included), so several copies into one folder each land after their own original
  const siblingsByParent = new Map<string, Sibling[]>()
  const storedOrder = new Map<string, number>() // the sort_order each existing sibling has in the database now
  const newIds = new Set<string>()
  const ts = new Date().toISOString()

  for (const sourceId of [...new Set(imageIds)]) {
    const image = db.prepare('SELECT * FROM images WHERE id = ?').get(sourceId) as Row | undefined
    const item = db.prepare('SELECT * FROM filesystem_items WHERE id = ?').get(sourceId) as Row | undefined
    if (!image || !item || item.type !== 'image') {
      result.failed.push({ sourceId, reason: 'This is not an image.' })
      continue
    }
    const setId = typeof image.image_set_id === 'string' ? image.image_set_id : null
    const setItem = setId ? (db.prepare('SELECT * FROM filesystem_items WHERE id = ?').get(setId) as Row | undefined) : undefined
    const anchor = setItem ?? item // a set member is copied as a lone image beside its set
    const parentId = (anchor.parent_id as string | null) ?? null
    const key = parentId ?? '\u0000root'
    if (!siblingsByParent.has(key)) {
      const listed = liveSiblings(db, parentId)
      for (const sibling of listed) storedOrder.set(sibling.id, sibling.sort_order)
      siblingsByParent.set(key, listed)
    }
    const siblings = siblingsByParent.get(key)!
    const name = nextCopyItemName(String(item.name), new Set(siblings.map((s) => s.name.toLocaleLowerCase())))
    const copyId = randomUUID()
    let stored: ReturnType<typeof shareStoredOriginal>
    try {
      stored = shareStoredOriginal(projectRoot, sourceId, String(image.content_hash), String(image.original_filename), copyId)
    } catch (error) {
      result.failed.push({ sourceId, reason: error instanceof Error ? error.message : String(error) })
      continue
    }
    removers.push(stored.remove)
    result.storage.push(stored.mode)

    // placement: right after the anchor in the manual order (the wedge rule of an import drop)
    // (planned on the simulated list, so a later copy in the same folder may move this one on: the INSERT reads its FINAL place when the step runs)
    const at = wedgeInsertIndex(siblings, String(anchor.id), 'after')
    const orders = planWedgeSortOrders(siblings, [copyId], at)
    for (const sibling of siblings) if (orders.has(sibling.id)) sibling.sort_order = orders.get(sibling.id)!
    const placed: Sibling = { id: copyId, parent_id: parentId, type: 'image', sort_order: orders.get(copyId) ?? 0, name }
    siblings.push(placed)
    newIds.add(copyId)

    changes.push({
      tableName: 'filesystem_items',
      entityId: copyId,
      updateFn: () => insertRow(db, 'filesystem_items', { id: copyId, parent_id: parentId, type: 'image', name, is_archived: 0, sort_order: placed.sort_order, created_at: ts, last_edited_at: ts })
    })
    const imageRow: Row = { ...image, id: copyId, image_set_id: null, channel_slot: null, quant_is_control: 0, uploaded_at: ts, last_edited_at: ts, duplicate_of_image_id: sourceId }
    changes.push({ tableName: 'images', entityId: copyId, updateFn: () => insertRow(db, 'images', imageRow) })
    changes.push(...planCopyImageContent(db, sourceId, copyId, cropNames, ts))
    result.copies.push({ sourceId, copyId, name })
  }

  // the sort_order shifts of existing siblings (a copy's own order is in its INSERT)
  for (const siblings of siblingsByParent.values()) {
    for (const sibling of siblings) {
      if (newIds.has(sibling.id) || storedOrder.get(sibling.id) === sibling.sort_order) continue
      const order = sibling.sort_order
      changes.push({ tableName: 'filesystem_items', entityId: sibling.id, updateFn: () => db.prepare('UPDATE filesystem_items SET sort_order = ? WHERE id = ?').run(order, sibling.id) })
    }
  }

  if (changes.length === 0) return result
  try {
    mutateMany(db, changes)
  } catch (error) {
    for (const remove of removers) remove()
    throw error
  }
  // derived data (never part of undo, like an import's statistics): the copy has the same pixels, so the original's statistics row serves it as it is
  for (const copy of result.copies) {
    try {
      db.prepare(
        `INSERT OR IGNORE INTO image_stats (image_id, source_hash, algo_version, data_min, data_max, hist_lo, hist_hi, hist_bins, pct_json, n_pixels, n_at_saturation, n_nonfinite)
         SELECT ?, source_hash, algo_version, data_min, data_max, hist_lo, hist_hi, hist_bins, pct_json, n_pixels, n_at_saturation, n_nonfinite FROM image_stats WHERE image_id = ?`
      ).run(copy.copyId, copy.sourceId)
    } catch {
      // derived data: the statistics are computed again lazily when missing
    }
  }
  return result
}

// Everything that hangs off the image, copied onto `copyId` with new ids (crop links remapped). Crops are renamed so that no two crops of the library share a name.
function planCopyImageContent(db: Database.Database, sourceId: string, copyId: string, cropNames: Set<string>, ts: string): MutationChange[] {
  const changes: MutationChange[] = []
  const cropMap = new Map<string, string>()
  const groupMap = new Map<string, string>()
  const remapGroup = (group: unknown): string | null => {
    if (typeof group !== 'string' || group === '') return null
    if (!groupMap.has(group)) groupMap.set(group, randomUUID())
    return groupMap.get(group)!
  }
  // orphaned carriers (rev 14: the unassigned holder of a set's region) are not crops of their own: a lone copy has no set to hold them for (DEFAULTED)
  const crops = db.prepare('SELECT * FROM annotations WHERE image_id = ? AND is_orphaned = 0 ORDER BY created_at, id').all(sourceId) as Row[]
  for (const crop of crops) cropMap.set(String(crop.id), randomUUID())
  for (const crop of crops) {
    const id = cropMap.get(String(crop.id))!
    const renamed: Row = { ...crop }
    for (const field of ['entry_name', 'name'] as const) {
      const value = typeof crop[field] === 'string' ? (crop[field] as string) : ''
      if (!value) continue
      const next = nextCopyName(value, cropNames)
      cropNames.add(next.toLocaleLowerCase())
      renamed[field] = next
    }
    const linkedControl = typeof crop.linked_loading_control_id === 'string' ? (cropMap.get(crop.linked_loading_control_id) ?? null) : null
    const row: Row = { ...renamed, id, image_id: copyId, linked_group_id: remapGroup(crop.linked_group_id), linked_loading_control_id: linkedControl, is_locked: 0, created_at: ts, last_edited_at: ts }
    changes.push({ tableName: 'annotations', entityId: id, updateFn: () => insertRow(db, 'annotations', row) })
  }
  for (const [oldId, newId] of cropMap) {
    for (const tag of db.prepare('SELECT tag_id FROM annotation_tags WHERE annotation_id = ?').all(oldId) as Array<{ tag_id: string }>) {
      changes.push({ tableName: 'annotation_tags', entityId: `${newId}::${tag.tag_id}`, updateFn: () => insertRow(db, 'annotation_tags', { annotation_id: newId, tag_id: tag.tag_id }) })
    }
    if (hasTable(db, 'crop_antibodies')) {
      const antibody = db.prepare('SELECT * FROM crop_antibodies WHERE annotation_id = ?').get(oldId) as Row | undefined
      if (antibody) changes.push({ tableName: 'crop_antibodies', entityId: newId, updateFn: () => insertRow(db, 'crop_antibodies', { ...antibody, annotation_id: newId }) })
    }
  }
  // MW marks, their crop links remapped onto the copied crops (a link to a crop that was not copied is dropped)
  const marks = db.prepare('SELECT * FROM mw_marks WHERE image_id = ?').all(sourceId) as Row[]
  for (const mark of marks) {
    const id = randomUUID()
    const row: Row = { ...mark, id, image_id: copyId, linked_group_id: remapGroup(mark.linked_group_id) }
    changes.push({ tableName: 'mw_marks', entityId: id, updateFn: () => insertRow(db, 'mw_marks', row) })
    for (const link of db.prepare('SELECT annotation_id FROM mw_mark_crops WHERE mw_mark_id = ?').all(String(mark.id)) as Array<{ annotation_id: string }>) {
      const crop = cropMap.get(link.annotation_id)
      if (!crop) continue
      changes.push({ tableName: 'mw_mark_crops', entityId: `${id}::${crop}`, updateFn: () => insertRow(db, 'mw_mark_crops', { mw_mark_id: id, annotation_id: crop }) })
    }
  }
  // quantification regions (the cached results stay valid: the same pixels and the same quantification settings)
  for (const region of db.prepare('SELECT * FROM quantification_regions WHERE image_id = ?').all(sourceId) as Row[]) {
    const id = randomUUID()
    const row: Row = { ...region, id, image_id: copyId, created_at: ts, last_edited_at: ts }
    changes.push({ tableName: 'quantification_regions', entityId: id, updateFn: () => insertRow(db, 'quantification_regions', row) })
  }
  // the image's tags, as they are (DEFAULT)
  for (const tag of db.prepare('SELECT tag_id FROM filesystem_image_tags WHERE image_id = ?').all(sourceId) as Array<{ tag_id: string }>) {
    changes.push({ tableName: 'filesystem_image_tags', entityId: `${copyId}::${tag.tag_id}`, updateFn: () => insertRow(db, 'filesystem_image_tags', { image_id: copyId, tag_id: tag.tag_id }) })
  }
  // the shared-from record: the image's own, else its set's (the copy is a lone image, so the record becomes an image record)
  if (hasTable(db, 'shared_from')) {
    const setId = (db.prepare('SELECT image_set_id FROM images WHERE id = ?').get(sourceId) as { image_set_id: string | null }).image_set_id
    const record = (db.prepare('SELECT * FROM shared_from WHERE item_id = ? ORDER BY added_at DESC LIMIT 1').get(sourceId) ??
      (setId ? db.prepare('SELECT * FROM shared_from WHERE item_id = ? ORDER BY added_at DESC LIMIT 1').get(setId) : undefined)) as Row | undefined
    if (record) {
      const id = randomUUID()
      changes.push({ tableName: 'shared_from', entityId: id, updateFn: () => insertRow(db, 'shared_from', { ...record, id, item_id: copyId, item_kind: 'image' }) })
    }
  }
  return changes
}

export { duplicateOfRecord, type DuplicateOfRecord } from './duplicateOf'
