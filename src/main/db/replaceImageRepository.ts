// §8.3.4.2 — Replace image. Prompt 179 (spec rev 277 RN-1..RN-9): the new file becomes a NEW image in the old one's place, and the old image goes to the
// Recycle Bin - ONE undo step (mutateMany):
//   RN-1 (1) the new file imported as a new image (the import pipeline's own prepare step: its original, renditions and statistics), then in the same step
//        (2) Paste all edits from the old image onto it (editTransferRepository.planPasteEdits, keep / scale), (3) every figure cell, band label, chart and
//        loading-control link re-pointed from the old crops / regions to the pasted copies, (4) the old image moved to the Recycle Bin;
//   RN-2 undo restores the old image, removes the new one and points everything back (the same step, undone);
//   RN-3 the new image takes the old one's folder, position, tags and, in a set, its channel slot, appearance, linked regions and control flag; its name is the
//        NEW file name;
//   RN-4 no stored link between the two images: nothing is written to `image_replacements` any more (the table and its old records stay readable);
//   RN-7 refused for an image a locked figure shows or charts (`Unlock "Fig 2" first`);
//   RN-9 the image rows are re-read just before the write (a change during the awaits stops it), and the new file is hashed / decoded once and reused.
// Nothing swaps files under one image id any more, so the per-Replace legacy-original rename and its rollback are gone (legacy names are renamed at the v31
// upgrade, CG-6). A failure before the write removes the new image's files; the old image is never touched until the one step runs.
import { isLive } from './liveImages'
import type Database from 'better-sqlite3'
import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { encodeEntityId, mutateMany, type MutationChange } from './mutate'
import { captureEditSnapshot, planPasteEdits, type ImageRowLite } from './editTransferRepository'
import { lockedFiguresChartingImages, lockedFiguresShowingImages } from './lockGate'
import { getImage } from './imageRepository'
import { prepareImportFiles, readHeader, type PreparedImportFile } from '../import/importPipeline'
import { detectImageMimeType, MIME_SNIFF_LENGTH } from '../import/fileSignature'
import { sha256Stream } from '../import/hash'
import { rasterizeSvgToPng } from '../import/rasterizeSvg'
import { persistPreparedStats } from '../import/prepareOriginal'
import { isStoredFileOf, originalsDir, renditionsRoot, resolveOriginalPathSync } from '../storage/originalFiles'
import { channelIndexPath } from '../import/formats/channelIndex'
import { identifyInstrumentFormat } from '../import/formats/registry'
import { REPLACE_IMPORT_INSTEAD, REPLACE_ONE_CHANNEL, REPLACE_REIMPORT_SCAN } from '../../shared/replaceRecord'
import sharp from 'sharp'
import { canScalePositions, cropFrameAdapter, effectiveScale, geometryAdapter, mwMarkAdapter, placeItems, sameSize, type ImageSize, type PlaceableAdapter, type Placement, type PlacementMode } from '../../shared/editTransfer'
import { autoDisplay } from '../../shared/displayModel'
import { tryParseBoundAnnotationJson } from '../../shared/boundAnnotationCell'
import type { AcceptedImageMimeType } from '../../shared/importTypes'
import { orientedSize } from '../../shared/imageOrientation'
import type { AnnotationGeometry, AnnotationTool } from '../../shared/annotationTypes'
import type { CropFrame } from '../../shared/figureCellFrame'
import type {
  ImageReplacementRecord,
  ReplaceAnalysis,
  ReplaceAnalysisFailure,
  ReplaceClampCounts,
  ReplaceRequest,
  ReplaceResult,
  ReplaceStatus
} from '../../shared/replaceImageTypes'
import { nativePath } from '../storage/longPath'

function placeholders(count: number): string {
  return Array.from({ length: count }, () => '?').join(', ')
}

interface Usage {
  annotationIds: string[]
  panels: Array<{ id: string; name: string; locked: boolean }>
}

function usageOf(db: Database.Database, imageId: string): Usage {
  const annotationIds = (db.prepare('SELECT id FROM annotations WHERE image_id = ?').all(imageId) as Array<{ id: string }>).map((row) => row.id)
  if (annotationIds.length === 0) return { annotationIds, panels: [] }
  const panels = db
    .prepare(
      `SELECT DISTINCT p.id AS id, f.name AS name, CASE WHEN p.locked_at IS NULL THEN 0 ELSE 1 END AS locked
       FROM figure_cells fc
       JOIN figure_rows fr ON fr.id = fc.row_id
       JOIN figure_panels p ON p.id = fr.panel_id
       JOIN filesystem_items f ON f.id = p.id
       WHERE fc.crop_annotation_id IN (${placeholders(annotationIds.length)})
       ORDER BY f.name COLLATE NOCASE`
    )
    .all(...annotationIds) as Array<{ id: string; name: string; locked: number }>
  return { annotationIds, panels: panels.map((panel) => ({ id: panel.id, name: panel.name, locked: panel.locked === 1 })) }
}

// --- coordinates -----------------------------------------------------------------------------------
interface CoordinatePlan {
  changes: MutationChange[]
  moved: ReplaceClampCounts
  touchFigureIds: string[]
}

// Every stored coordinate tied to this image, carried from `placement.source` to `placement.target`
// (scaled when the placement says so, then clamped). Lock snapshots are never rewritten. Quantification
// regions always have their cached results cleared (the pixels under them changed).
function planCoordinates(db: Database.Database, imageId: string, placement: Placement, usage: Usage): CoordinatePlan {
  const changes: MutationChange[] = []
  const moved: ReplaceClampCounts = { crops: 0, marks: 0, regions: 0, frames: 0 }
  const rewrite = !sameSize(placement.source, placement.target)
  const asPlaced = <T,>(items: T[], adapter: PlaceableAdapter<T>): { items: T[]; moved: number } =>
    rewrite ? placeItems(items, adapter, placement) : { items, moved: 0 }

  if (rewrite) {
    const annotations = db.prepare('SELECT id, tool, geometry_json FROM annotations WHERE image_id = ?').all(imageId) as Array<{ id: string; tool: AnnotationTool; geometry_json: string }>
    for (const annotation of annotations) {
      const placed = asPlaced([JSON.parse(annotation.geometry_json) as AnnotationGeometry], geometryAdapter(annotation.tool))
      moved.crops += placed.moved
      changes.push({
        tableName: 'annotations',
        entityId: annotation.id,
        updateFn: () => db.prepare('UPDATE annotations SET geometry_json = ? WHERE id = ?').run(JSON.stringify(placed.items[0]), annotation.id)
      })
    }

    const marks = db
      .prepare('SELECT id, position_x, position_y, label_offset_x, label_offset_y FROM mw_marks WHERE image_id = ?')
      .all(imageId) as Array<{ id: string; position_x: number; position_y: number; label_offset_x: number; label_offset_y: number }>
    for (const mark of marks) {
      const placed = asPlaced([{ x: mark.position_x, y: mark.position_y, labelOffsetX: mark.label_offset_x, labelOffsetY: mark.label_offset_y }], mwMarkAdapter)
      moved.marks += placed.moved
      const next = placed.items[0]
      changes.push({
        tableName: 'mw_marks',
        entityId: mark.id,
        updateFn: () =>
          db
            .prepare('UPDATE mw_marks SET position_x = ?, position_y = ?, label_offset_x = ?, label_offset_y = ? WHERE id = ?')
            .run(next.x, next.y, next.labelOffsetX, next.labelOffsetY, mark.id)
      })
    }

    if (usage.annotationIds.length > 0) {
      const cells = db
        .prepare(
          `SELECT id, crop_frame_json AS frame FROM figure_cells
           WHERE crop_annotation_id IN (${placeholders(usage.annotationIds.length)}) AND crop_frame_json IS NOT NULL`
        )
        .all(...usage.annotationIds) as Array<{ id: string; frame: string }>
      for (const cell of cells) {
        const placed = asPlaced([JSON.parse(cell.frame) as CropFrame], cropFrameAdapter)
        moved.frames += placed.moved
        changes.push({
          tableName: 'figure_cells',
          entityId: cell.id,
          updateFn: () => db.prepare('UPDATE figure_cells SET crop_frame_json = ? WHERE id = ?').run(JSON.stringify(placed.items[0]), cell.id)
        })
      }
    }
  }

  const regions = db.prepare('SELECT id, tool, geometry_json FROM quantification_regions WHERE image_id = ?').all(imageId) as Array<{ id: string; tool: AnnotationTool; geometry_json: string }>
  for (const region of regions) {
    const placed = asPlaced([JSON.parse(region.geometry_json) as AnnotationGeometry], geometryAdapter(region.tool))
    moved.regions += placed.moved
    changes.push({
      tableName: 'quantification_regions',
      entityId: region.id,
      updateFn: () =>
        db
          .prepare(
            `UPDATE quantification_regions
             SET geometry_json = ?, raw_integrated_density = NULL, pixel_count = NULL, mean_per_pixel = NULL, results_stale = 1
             WHERE id = ?`
          )
          .run(JSON.stringify(placed.items[0]), region.id)
    })
  }

  return { changes, moved, touchFigureIds: usage.panels.map((panel) => panel.id) }
}

// --- scope (RI-4, Prompt 162) ----------------------------------------------------------------------------
// `Replace image` is offered only for an image whose original is ONE ordinary picture file imported plainly. An image is treated as coming from an instrument
// format or acquisition when ANY of these holds (each is evidence the stored file alone does not describe the image):
//   - `images.acquisition_id` is set (every instrument / acquisition import goes through commitAcquisition, which sets it - LI-COR zips, Typhoon, .gel, .scn,
//     .mscn, .1sc, iBright, channel folders);
//   - the stored mime type is not an `image/*` type (an instrument container stored under its own type, e.g. application/x-biorad-1sc);
//   - a `.chan` (channel of a multi-channel container) or `.inf` (Typhoon pair) companion sits beside the stored original - a backstop for a row whose
//     acquisition link was cleared (`ON DELETE SET NULL`);
//   - the stored original is claimed by a registered instrument format (e.g. a Typhoon `.gel` imported while that format was not offered).
// A missing original is NOT a refusal here: Replace then fails with the existing "missing file" message.
export function replaceRefusal(db: Database.Database, projectRoot: string, imageId: string): string | null {
  const row = db.prepare('SELECT mime_type, content_hash, acquisition_id FROM images WHERE id = ?').get(imageId) as { mime_type: string; content_hash: string; acquisition_id: string | null } | undefined
  if (!row) return null
  if (row.acquisition_id !== null) return REPLACE_REIMPORT_SCAN
  if (!/^image\//i.test(row.mime_type)) return REPLACE_REIMPORT_SCAN
  const stored = resolveOriginalPathSync(projectRoot, imageId, row.content_hash)
  if (stored) {
    const stem = path.join(path.dirname(stored), path.basename(stored, path.extname(stored)))
    if (existsSync(channelIndexPath(stored)) || existsSync(`${stem}.inf`)) return REPLACE_REIMPORT_SCAN
    if (identifyInstrumentFormat(stored) !== null) return REPLACE_REIMPORT_SCAN
  }
  return null
}

interface ReplacementRow {
  id: string
  image_id: string
  replaced_at: string
  old_file_name: string | null
  old_sha256: string | null
  old_size_bytes: number | null
  old_width: number | null
  old_height: number | null
  new_file_name: string | null
  new_sha256: string | null
  new_size_bytes: number | null
  new_width: number | null
  new_height: number | null
  positions: 'kept' | 'scaled'
  clamped_count: number
}

const recordOf = (r: ReplacementRow): ImageReplacementRecord => ({
  id: r.id,
  replacedAt: r.replaced_at,
  oldFileName: r.old_file_name,
  oldSha256: r.old_sha256,
  oldSizeBytes: r.old_size_bytes,
  oldWidth: r.old_width,
  oldHeight: r.old_height,
  newFileName: r.new_file_name,
  newSha256: r.new_sha256,
  newSizeBytes: r.new_size_bytes,
  newWidth: r.new_width,
  newHeight: r.new_height,
  positions: r.positions,
  clampedCount: r.clamped_count
})

// RI-1: the records of several images in ONE read, each list oldest first (ties broken by rowid = insertion order).
export function replacementRecordsOf(db: Database.Database, imageIds: readonly string[]): Map<string, ImageReplacementRecord[]> {
  const out = new Map<string, ImageReplacementRecord[]>()
  const ids = [...new Set(imageIds)]
  if (ids.length === 0) return out
  const rows = db.prepare(`SELECT * FROM image_replacements WHERE image_id IN (${placeholders(ids.length)}) ORDER BY replaced_at, rowid`).all(...ids) as ReplacementRow[]
  for (const row of rows) {
    const list = out.get(row.image_id) ?? []
    list.push(recordOf(row))
    out.set(row.image_id, list)
  }
  return out
}

export function replaceStatus(db: Database.Database, projectRoot: string, imageId: string): ReplaceStatus {
  const row = db.prepare('SELECT content_hash FROM images WHERE id = ?').get(imageId) as { content_hash: string } | undefined
  const storedMissing = row !== undefined && resolveOriginalPathSync(projectRoot, imageId, row.content_hash) === null // Prompt 256 (RS-2)
  return { refusal: replaceRefusal(db, projectRoot, imageId), records: replacementRecordsOf(db, [imageId]).get(imageId) ?? [], storedMissing }
}

// The main-side guard (defence in depth): the same words as the disabled item. `targetCount` = how many images the caller's selection targets (the renderer
// only ever sends one id; a count other than 1 is refused the way the UI refuses it).
function scopeFailure(db: Database.Database, projectRoot: string, imageId: string, targetCount: number): ReplaceAnalysisFailure | null {
  if (targetCount !== 1) return { ok: false, reason: REPLACE_ONE_CHANNEL }
  const refusal = replaceRefusal(db, projectRoot, imageId)
  return refusal ? { ok: false, reason: refusal } : null
}

// --- analysis --------------------------------------------------------------------------------------
interface PreparedFile {
  filePath: string
  detectedMime: AcceptedImageMimeType
  mimeType: string
  contentHash: string
  fileSizeBytes: number
  fileWidth: number
  fileHeight: number
}

async function prepareFile(filePath: string, size: number): Promise<PreparedFile | ReplaceAnalysisFailure> {
  // RI-6 (Prompt 164): a file a registered instrument format claims (a Typhoon .gel / .img, a .scn, .1sc, ...) is a scan to IMPORT, never a replacement.
  if (identifyInstrumentFormat(filePath) !== null) return { ok: false, reason: REPLACE_IMPORT_INSTEAD }
  const header = await readHeader(filePath, MIME_SNIFF_LENGTH)
  const detected = detectImageMimeType(header)
  if (!detected) return { ok: false, reason: 'Unsupported file type.' }
  prepareRuns++
  const contentHash = await sha256Stream(filePath)
  let meta
  try {
    meta = detected === 'image/svg+xml' ? await sharp(await rasterizeSvgToPng(await fs.readFile(filePath))).metadata() : await sharp(nativePath(filePath)).metadata()
  } catch {
    return { ok: false, reason: 'That image could not be decoded.' }
  }
  if (!meta.width || !meta.height) return { ok: false, reason: 'That image could not be decoded.' }
  return { filePath, detectedMime: detected, mimeType: detected === 'image/svg+xml' ? 'image/png' : detected, contentHash, fileSizeBytes: size, fileWidth: meta.width, fileHeight: meta.height }
}

// RN-9 (2): the new file is hashed and decoded ONCE: the analysis and the replace share the result, keyed by path, size and modified time (a file changed on
// disk in between is a different key, so it is read again). A refusal is not kept (the next call re-checks).
const preparedFiles = new Map<string, PreparedFile>()
let prepareRuns = 0
export function replacePrepareRunCount(): number {
  return prepareRuns // verify scripts: how many times a new file was actually hashed / decoded
}

async function prepareFileOnce(filePath: string): Promise<PreparedFile | ReplaceAnalysisFailure> {
  let stat
  try {
    stat = await fs.stat(filePath)
  } catch {
    return { ok: false, reason: 'That file could not be read.' }
  }
  const key = `${path.resolve(filePath)}|${stat.size}|${stat.mtimeMs}`
  const hit = preparedFiles.get(key)
  if (hit) return hit
  const prepared = await prepareFile(filePath, stat.size)
  if (!('ok' in prepared)) {
    preparedFiles.set(key, prepared)
    while (preparedFiles.size > 8) preparedFiles.delete(preparedFiles.keys().next().value as string)
  }
  return prepared
}

// RN-7 (Prompt 179, user decision 2026-12-07 "Both"): refused when a locked figure shows a crop of this image OR charts it (178's queries). Not the region-wide
// crop query: a locked figure showing a linked sibling on ANOTHER channel does not stop replacing this one.
function lockedFigureNames(db: Database.Database, imageId: string): string[] {
  return [...new Set([...lockedFiguresShowingImages(db, [imageId]), ...lockedFiguresChartingImages(db, [imageId])])].sort((a, b) => a.localeCompare(b))
}

export function lockedReplaceRefusal(names: readonly string[]): string | null {
  if (names.length === 0) return null
  return `Unlock "${names[0]}"${names.length > 1 ? ` and ${names.length - 1} more` : ''} first`
}

function placementFor(current: ImageSize, next: ImageSize, mode: PlacementMode): Placement {
  return { mode, source: current, target: next }
}

export async function analyseReplacement(db: Database.Database, projectRoot: string, imageId: string, filePath: string, targetCount = 1): Promise<ReplaceAnalysis | ReplaceAnalysisFailure> {
  const image = getImage(db, imageId)
  if (!image) return { ok: false, reason: 'That image no longer exists.' }
  const outOfScope = scopeFailure(db, projectRoot, imageId, targetCount)
  if (outOfScope) return outOfScope
  const prepared = await prepareFileOnce(filePath)
  if ('ok' in prepared) return prepared

  const current: ImageSize = { width: image.pixel_width, height: image.pixel_height }
  const next = orientedSize(prepared.fileWidth, prepared.fileHeight, image.orientation)
  const usage = usageOf(db, imageId)
  const nameRow = db.prepare('SELECT name FROM filesystem_items WHERE id = ?').get(imageId) as { name: string } | undefined
  // IM-4: only a LIVE other image is a duplicate (the Recycle Bin, a deleted set's channels and a deleted folder's contents are not)
  const duplicate = (db.prepare('SELECT i.id AS id, f.name AS name FROM images i JOIN filesystem_items f ON f.id = i.id WHERE i.content_hash = ? AND i.id != ?').all(prepared.contentHash, imageId) as Array<{ id: string; name: string }>).find((row) => isLive(db, row.id))
  const lockedNames = lockedFigureNames(db, imageId)

  const sizeDiffers = !sameSize(current, next)
  const canScale = sizeDiffers && canScalePositions(current, next)
  const keep = planCoordinates(db, imageId, placementFor(current, next, 'keep'), usage).moved
  const scale = canScale ? planCoordinates(db, imageId, placementFor(current, next, 'scale'), usage).moved : null

  return {
    ok: true,
    imageId,
    imageName: nameRow?.name ?? image.original_filename,
    filePath,
    current: { fileName: image.original_filename, pixelWidth: current.width, pixelHeight: current.height, fileSizeBytes: image.file_size_bytes, contentHash: image.content_hash },
    next: { fileName: path.basename(filePath), pixelWidth: next.width, pixelHeight: next.height, fileSizeBytes: prepared.fileSizeBytes, contentHash: prepared.contentHash, mimeType: prepared.mimeType },
    cropCount: usage.annotationIds.length,
    figureCount: usage.panels.length,
    lockedFigures: usage.panels.filter((panel) => panel.locked).map(({ id, name }) => ({ id, name })),
    lockedRefusal: lockedReplaceRefusal(lockedNames),
    sameFile: prepared.contentHash === image.content_hash,
    duplicateOf: duplicate ?? null,
    sizeDiffers,
    canScale,
    clamp: { keep, scale }
  }
}

// --- commit ----------------------------------------------------------------------------------------
export const REPLACE_CHANGED_MEANWHILE = 'The image changed while the new file was being prepared. Nothing was replaced; try again.'

export interface ReplaceTestHooks {
  // Verify scripts only: throw at a named step to prove a failure leaves nothing behind.
  failAt?: 'after-import' | 'in-mutation'
  // Verify scripts only: runs after the file work, before the rows are re-read (a test changes the image here, RN-9 (1)).
  duringAwait?: () => void
}

interface OldImageRow {
  id: string
  mime_type: string
  pixel_width: number
  pixel_height: number
  orientation: number
  image_set_id: string | null
  channel_slot: string | null
  channel_title: string | null
  channel_color: string | null
  channel_tint_off: 0 | 1
  quant_inverted: number
  quant_is_control: number
  pixel_format: string | null
  parent_id: string | null
  sort_order: number
}

// The rows the replace reads, as one string: an edit to the image (its display, crops, marks, regions, tags, tree position) during the awaits shows here.
function rowFingerprint(db: Database.Database, imageId: string): string {
  return JSON.stringify([
    db.prepare('SELECT * FROM images WHERE id = ?').get(imageId),
    db.prepare('SELECT * FROM filesystem_items WHERE id = ?').get(imageId),
    db.prepare('SELECT id, geometry_json, last_edited_at, linked_group_id, is_orphaned FROM annotations WHERE image_id = ? ORDER BY id').all(imageId),
    db.prepare('SELECT * FROM mw_marks WHERE image_id = ? ORDER BY id').all(imageId),
    db.prepare('SELECT id, geometry_json, role, last_edited_at FROM quantification_regions WHERE image_id = ? ORDER BY id').all(imageId),
    db.prepare('SELECT tag_id FROM filesystem_image_tags WHERE image_id = ? ORDER BY tag_id').all(imageId)
  ])
}

async function removeImportedFiles(projectRoot: string, imageId: string): Promise<void> {
  try {
    for (const name of await fs.readdir(originalsDir(projectRoot))) if (isStoredFileOf(name, imageId)) await fs.rm(path.join(originalsDir(projectRoot), name), { force: true })
  } catch {
    // nothing was written
  }
  await fs.rm(renditionsRoot(projectRoot, imageId), { recursive: true, force: true }).catch(() => undefined)
}

interface ReplacePlan {
  ok: true
  changes: MutationChange[]
  touchFigureIds: string[]
  moved: ReplaceClampCounts
  scaled: boolean
}

function planReplace(db: Database.Database, imageId: string, imported: PreparedImportFile, mode: PlacementMode): ReplacePlan | ReplaceAnalysisFailure {
  const old = db
    .prepare(
      `SELECT i.id, i.mime_type, i.pixel_width, i.pixel_height, i.orientation, i.image_set_id, i.channel_slot, i.channel_title, i.channel_color, i.channel_tint_off,
              i.quant_inverted, i.quant_is_control, i.pixel_format, f.parent_id, f.sort_order
       FROM images i JOIN filesystem_items f ON f.id = i.id WHERE i.id = ?`
    )
    .get(imageId) as OldImageRow | undefined
  const snapshot = captureEditSnapshot(db, 'image', imageId)
  if (!old || !snapshot) return { ok: false, reason: 'That image no longer exists.' }
  const newId = imported.imageId
  const prep = imported.prepared
  const current: ImageSize = { width: old.pixel_width, height: old.pixel_height }
  const next = orientedSize(imported.pixelWidth, imported.pixelHeight, old.orientation)
  const placement = placementFor(current, next, mode === 'scale' && canScalePositions(current, next) ? 'scale' : 'keep')
  const rewrite = !sameSize(current, next)
  const stamp = new Date().toISOString()
  const changes: MutationChange[] = []
  const touch = new Set<string>()
  const oldCropIds = (db.prepare('SELECT id FROM annotations WHERE image_id = ?').all(imageId) as Array<{ id: string }>).map((r) => r.id)

  // RN-1 (4) FIRST: the old image to the Recycle Bin, and its control flag dropped before the new image takes it (the one-control-per-set index is checked row
  // by row, and redo replays this order). Only the image row is archived - not the set-member archive, which would delete the channel's crops and renumber the
  // set's slots: the new image takes this very slot.
  changes.push({ tableName: 'filesystem_items', entityId: imageId, updateFn: () => db.prepare('UPDATE filesystem_items SET is_archived = 1 WHERE id = ?').run(imageId) })
  if (old.quant_is_control === 1) changes.push({ tableName: 'images', entityId: imageId, updateFn: () => db.prepare('UPDATE images SET quant_is_control = 0 WHERE id = ?').run(imageId) })
  // a replaced channel's old crops leave their linked regions (the pasted copies take them: user decision 2026-12-07 "Rejoin the set"); the old image keeps them
  if (old.image_set_id !== null) {
    for (const row of db.prepare('SELECT id FROM annotations WHERE image_id = ? AND linked_group_id IS NOT NULL').all(imageId) as Array<{ id: string }>) {
      changes.push({ tableName: 'annotations', entityId: row.id, updateFn: () => db.prepare('UPDATE annotations SET linked_group_id = NULL WHERE id = ?').run(row.id) })
    }
  }

  // RN-1 (1) + RN-3: the new image's rows, in the old one's place (folder, position, set slot and appearance, orientation); its name is the new file's name
  changes.push({
    tableName: 'filesystem_items',
    entityId: newId,
    updateFn: () =>
      db
        .prepare(`INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES (?, ?, 'image', ?, 0, ?, ?, ?)`)
        .run(newId, old.parent_id, imported.name, old.sort_order, stamp, stamp)
  })
  changes.push({
    tableName: 'images',
    entityId: newId,
    updateFn: () =>
      db
        .prepare(
          `INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, uploaded_at, last_edited_at, image_set_id, channel_slot,
                               pixel_format, display_min, display_max, resolution_x, resolution_y, resolution_units, resolution_unit_name, nominal_max, saturation_value, display_gamma,
                               inverted, orientation, channel_title, channel_color, channel_tint_off, quant_inverted)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          newId, imported.finalMimeType, imported.name, next.width, next.height, imported.file.fileSizeBytes, imported.file.hash, stamp, stamp, old.image_set_id, old.channel_slot,
          prep.pixelFormat, prep.displayMin, prep.displayMax, prep.resolution?.x ?? null, prep.resolution?.y ?? null, prep.resolution ? prep.resolution.units : null,
          prep.resolution ? prep.resolution.unitName : null, prep.nominalMax, prep.saturationValue, prep.displayGamma, prep.displayInverted ? 1 : 0, old.orientation,
          old.channel_title, old.channel_color, old.channel_tint_off, old.quant_inverted
        )
  })

  // RN-1 (2): Paste all edits from the old image (crops, MW marks, quantification regions, adjustments, image tags, resolution; keep / scale), keeping who each
  // crop is. Adjustments onto a different pixel format get Auto from the new file's own statistics (Prompt 134's rule).
  const newRow: ImageRowLite = {
    id: newId, name: imported.name, channel_slot: old.channel_slot, channel_title: old.channel_title, content_hash: imported.file.hash, pixel_width: next.width, pixel_height: next.height,
    orientation: old.orientation, gamma: 1, contrast: 1, brightness: 1, display_gamma: prep.displayGamma, inverted: prep.displayInverted ? 1 : 0, quant_inverted: old.quant_inverted,
    channel_color: old.channel_color, channel_tint_off: old.channel_tint_off, resolution_x: prep.resolution?.x ?? null, resolution_y: prep.resolution?.y ?? null,
    resolution_units: prep.resolution ? prep.resolution.units : null, resolution_unit_name: prep.resolution ? prep.resolution.unitName : null, pixel_format: prep.pixelFormat,
    display_min: prep.displayMin, display_max: prep.displayMax
  }
  const autoWindows = new Map<string, { min: number; max: number }>()
  if (old.pixel_format !== prep.pixelFormat && prep.stats) autoWindows.set(newId, autoDisplay(prep.stats, 'standard', prep.nominalMax))
  const paste = planPasteEdits(
    db,
    { snapshot, targetId: newId, mode: placement.mode, items: { crops: true, marks: true, regions: true, adjustments: true, orientation: false, channelAppearance: false, imageTags: true, imageResolution: true } },
    autoWindows,
    { newTarget: newRow, keepIdentity: true }
  )
  if (!paste.ok) return { ok: false, reason: paste.error }
  changes.push(...paste.changes)
  for (const id of paste.touchFigureIds) touch.add(id)
  const cropOf = paste.cropIdMap

  // hidden-on-channel rows follow (a pasted crop hidden where the old one was; another channel's crop hidden on this channel now hidden on the new one)
  if (oldCropIds.length > 0 || old.image_set_id !== null) {
    const hidden = db
      .prepare(`SELECT annotation_id, image_id FROM annotation_hidden_channels WHERE image_id = ? OR annotation_id IN (SELECT id FROM annotations WHERE image_id = ?)`)
      .all(imageId, imageId) as Array<{ annotation_id: string; image_id: string }>
    for (const row of hidden) {
      const annotationId = cropOf.get(row.annotation_id) ?? row.annotation_id
      const hiddenOn = row.image_id === imageId ? newId : row.image_id
      changes.push({
        tableName: 'annotation_hidden_channels',
        entityId: encodeEntityId('annotation_hidden_channels', { annotation_id: annotationId, image_id: hiddenOn }),
        updateFn: () => db.prepare('INSERT OR IGNORE INTO annotation_hidden_channels (annotation_id, image_id) VALUES (?, ?)').run(annotationId, hiddenOn)
      })
    }
  }

  // RN-1 (3): every figure cell from an old crop to its pasted copy. The stored frame is carried like the crop (keep / scale), so a v30 library - whose cells
  // keep their own frames (rev 310: Replace is not refused there) - shows the same area; at v31 the cell derives from the crop and the stored copy stays equal.
  const moved: ReplaceClampCounts = planCoordinates(db, imageId, placement, usageOf(db, imageId)).moved
  if (oldCropIds.length > 0) {
    const ph = oldCropIds.map(() => '?').join(', ')
    const cells = db
      .prepare(`SELECT fc.id, fc.crop_annotation_id AS crop, fc.crop_frame_json AS frame, fr.panel_id AS panel FROM figure_cells fc JOIN figure_rows fr ON fr.id = fc.row_id WHERE fc.crop_annotation_id IN (${ph})`)
      .all(...oldCropIds) as Array<{ id: string; crop: string; frame: string | null; panel: string }>
    for (const cell of cells) {
      const copy = cropOf.get(cell.crop)
      if (!copy) continue
      const frame = cell.frame !== null && rewrite ? JSON.stringify(placeItems([JSON.parse(cell.frame) as CropFrame], cropFrameAdapter, placement).items[0]) : cell.frame
      touch.add(cell.panel)
      changes.push({ tableName: 'figure_cells', entityId: cell.id, updateFn: () => db.prepare('UPDATE figure_cells SET crop_annotation_id = ?, crop_frame_json = ? WHERE id = ?').run(copy, frame, cell.id) })
    }
    // band labels bound to an old crop
    const labels = db
      .prepare(`SELECT fc.id, fc.text_value AS text, fr.panel_id AS panel FROM figure_cells fc JOIN figure_rows fr ON fr.id = fc.row_id WHERE fc.content_type = 'text' AND fc.text_value LIKE '%bandAnnotation%'`)
      .all() as Array<{ id: string; text: string; panel: string }>
    for (const label of labels) {
      const bound = tryParseBoundAnnotationJson(label.text)
      const copy = bound ? cropOf.get(bound.annotationId) : undefined
      if (!copy) continue
      const text = JSON.stringify({ ...(JSON.parse(label.text) as Record<string, unknown>), annotationId: copy })
      touch.add(label.panel)
      changes.push({ tableName: 'figure_cells', entityId: label.id, updateFn: () => db.prepare('UPDATE figure_cells SET text_value = ? WHERE id = ?').run(text, label.id) })
    }
    // loading-control links from crops elsewhere (user decision 2026-12-07 "Re-point"); the pasted crops keep theirs (keepIdentity)
    const links = db.prepare(`SELECT id, linked_loading_control_id AS lc FROM annotations WHERE image_id != ? AND linked_loading_control_id IN (${ph})`).all(imageId, ...oldCropIds) as Array<{ id: string; lc: string }>
    for (const link of links) {
      const copy = cropOf.get(link.lc)
      if (copy) changes.push({ tableName: 'annotations', entityId: link.id, updateFn: () => db.prepare('UPDATE annotations SET linked_loading_control_id = ? WHERE id = ?').run(copy, link.id) })
    }
  }

  // charts drawn from the old image follow the new one and its pasted regions (user decision 2026-12-07 "Follow"): source, the chosen regions and the bars of
  // the stored snapshot (they key the colours). Only the chart settings inside style_json change.
  const charts = db
    .prepare("SELECT id, panel_id, style_json FROM panel_shapes WHERE shape_type = 'chart' AND json_valid(style_json) AND json_extract(style_json, '$.chart.sourceImageId') = ?")
    .all(imageId) as Array<{ id: string; panel_id: string; style_json: string }>
  const regionOf = (id: unknown): unknown => (typeof id === 'string' ? (paste.regionIdMap.get(id) ?? id) : id)
  for (const chart of charts) {
    const style = JSON.parse(chart.style_json) as { chart: Record<string, unknown> & { regionIds?: unknown; snapshot?: { bars?: Array<Record<string, unknown>> } } }
    style.chart.sourceImageId = newId
    if (Array.isArray(style.chart.regionIds)) style.chart.regionIds = style.chart.regionIds.map(regionOf)
    if (style.chart.snapshot && Array.isArray(style.chart.snapshot.bars)) style.chart.snapshot.bars = style.chart.snapshot.bars.map((bar) => ({ ...bar, regionId: regionOf(bar.regionId) }))
    const json = JSON.stringify(style)
    touch.add(chart.panel_id)
    changes.push({ tableName: 'panel_shapes', entityId: chart.id, updateFn: () => db.prepare('UPDATE panel_shapes SET style_json = ? WHERE id = ?').run(json, chart.id) })
  }

  // the set's control flag moves to the new channel LAST (after the old one dropped it)
  if (old.quant_is_control === 1) changes.push({ tableName: 'images', entityId: newId, updateFn: () => db.prepare('UPDATE images SET quant_is_control = 1 WHERE id = ?').run(newId) })
  return { ok: true, changes, touchFigureIds: [...touch], moved, scaled: effectiveScale(placement) !== 1 }
}

export async function replaceImage(db: Database.Database, projectRoot: string, request: ReplaceRequest, hooks: ReplaceTestHooks = {}): Promise<ReplaceResult> {
  const image = getImage(db, request.imageId)
  if (!image || !isLive(db, request.imageId)) return { ok: false, reason: 'That image no longer exists.' }
  const outOfScope = scopeFailure(db, projectRoot, request.imageId, request.targetCount ?? 1)
  if (outOfScope) return outOfScope
  const locked = lockedReplaceRefusal(lockedFigureNames(db, request.imageId))
  if (locked) return { ok: false, reason: locked }
  const prepared = await prepareFileOnce(request.filePath)
  if ('ok' in prepared) return prepared
  if (prepared.contentHash === image.content_hash) return { ok: false, reason: 'This is the same file; nothing to replace.' }
  const before = rowFingerprint(db, request.imageId)

  let imported: PreparedImportFile | undefined
  try {
    // RN-1 (1): the import pipeline's own prepare step (its original under a new image id, renditions, statistics) - nothing in the database yet
    const done = await prepareImportFiles(projectRoot, [{ path: request.filePath, fileSizeBytes: prepared.fileSizeBytes, hash: prepared.contentHash, mimeType: prepared.detectedMime }])
    imported = done.prepared[0]
    if (!imported) return { ok: false, reason: done.failed[0]?.reason ?? 'The new file could not be imported.' }
    if (hooks.failAt === 'after-import') throw new Error('injected failure after the new file was imported')
    hooks.duringAwait?.()
    // RN-9 (1): the rows read again right before the write; anything changed (or locked, or binned) during the awaits stops it
    if (!isLive(db, request.imageId) || rowFingerprint(db, request.imageId) !== before || lockedFigureNames(db, request.imageId).length > 0) {
      await removeImportedFiles(projectRoot, imported.imageId)
      return { ok: false, reason: REPLACE_CHANGED_MEANWHILE }
    }
    const plan = planReplace(db, request.imageId, imported, request.mode)
    if (!plan.ok) {
      await removeImportedFiles(projectRoot, imported.imageId)
      return plan
    }
    if (hooks.failAt === 'in-mutation') {
      plan.changes.push({
        tableName: 'images',
        entityId: imported.imageId,
        updateFn: () => {
          throw new Error('injected failure inside the mutation')
        }
      })
    }
    mutateMany(db, plan.changes, { touchFigureIds: plan.touchFigureIds })
    persistPreparedStats(db, imported.imageId, imported.prepared) // derived data for the new image
    return { ok: true, moved: plan.moved, scaled: plan.scaled, newImageId: imported.imageId }
  } catch (error) {
    if (imported) await removeImportedFiles(projectRoot, imported.imageId)
    return { ok: false, reason: error instanceof Error ? error.message : String(error) }
  }
}
