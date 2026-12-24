import type Database from 'better-sqlite3'
import fs from 'node:fs/promises'
import { mutate } from './mutate'
import { resolveOriginalPath } from '../storage/originalFiles'
import { ensureRenditionPath } from '../import/generateRenditions'
import { ensureImageStats } from '../import/imageStats'
import { migrateImageDisplayPhase2 } from './displayMigration'
import { displayBitmapCached, ensureToneRendition, readNative, resolveFormat, toneBitmapToPng, type BitmapCache } from '../display/displayEngine'
import { isValidWindow } from '../../shared/floatWindow'
import type { RasterizeSourceImage } from '../export/rasterizeCrop'
import { clampGamma, GAMMA_MAX, GAMMA_MIN, resetWindow, type DisplayParams } from '../../shared/displayModel'
import type { ImageRow, NativeDisplayBuffer, ResolutionUpdate } from '../../shared/imageTypes'
import { assertDisplayUnlocked } from './lockGate'

export function getImage(db: Database.Database, id: string): ImageRow | undefined {
  return db.prepare('SELECT * FROM images WHERE id = ?').get(id) as ImageRow | undefined
}

function nowIso(): string {
  return new Date().toISOString()
}

// §8.2's "canvas preview should use the display rendition, not the full original" — reused
// verbatim here for the Upload-and-Label canvas (§6's Implementation note repeats the same
// point). The rendition already exists on disk from generateRenditions() (Prompt 4); this just
// reads it and returns it the same way thumbnails already do (base64 data URL over IPC — the
// renderer has no direct filesystem access).
// §8.7.1: every decode path takes the orientation to decode with. Omitted = the image's CURRENT
// orientation; a lock snapshot passes its own recorded value (absent = 0) instead.
function orientationFor(db: Database.Database, imageId: string, orientation: number | undefined): number {
  if (orientation !== undefined) return orientation
  const row = db.prepare('SELECT orientation FROM images WHERE id = ?').get(imageId) as { orientation: number } | undefined
  return row?.orientation ?? 0
}

// §6B.7 (Prompt 133): the numbers an image is shown through. display_min / display_max are NULL only for a row whose statistics have not been computed yet
// (a fresh import before its background statistics, or a migrated flat-grey row): those fall back to the FULL DATA RANGE (R3), computed lazily.
export async function resolveDisplayParams(db: Database.Database, projectRoot: string, imageRow: ImageRow): Promise<DisplayParams> {
  let row = imageRow
  if (row.display_migrated === 0) {
    // R6 phase 2 on FIRST VIEW: finish the migration of this image's old gamma / contrast / brightness now (statistics + the histogram fit)
    try {
      await migrateImageDisplayPhase2(db, projectRoot, row.id)
    } catch {
      // fall through: the provisional numbers phase 1 wrote are still a valid display
    }
    row = getImage(db, row.id) ?? row
  }
  let min = row.display_min
  let max = row.display_max
  if (min === null || max === null || !isValidWindow(min, max)) {
    const stats = await ensureImageStats(db, projectRoot, row.id)
    min = stats.dataMin
    max = stats.dataMax
    if (!isValidWindow(min, max)) max = min + 1
  }
  return { min, max, gamma: clampGamma(row.display_gamma ?? 1), inverted: row.inverted === 1 }
}

// The source description every export / crop rasteriser takes: the row's identity fields plus its RESOLVED display numbers.
export async function rasterSourceOf(db: Database.Database, projectRoot: string, image: ImageRow): Promise<RasterizeSourceImage> {
  return {
    id: image.id,
    mime_type: image.mime_type,
    content_hash: image.content_hash,
    orientation: image.orientation,
    pixel_format: image.pixel_format,
    display_min: image.display_min,
    display_max: image.display_max,
    display: await resolveDisplayParams(db, projectRoot, image)
  }
}

// The pictures of an image that are DISPLAY PRODUCTS (navigator / crop-card / Gallery thumbnails): an 8-bit uchar source keeps its unchanged renditions; a
// ushort / float source gets 8-bit pictures generated THROUGH the transfer at its current numbers (keyed on them, so undo / redo select the other set).
async function getRenditionDataUrl(
  db: Database.Database,
  projectRoot: string,
  imageId: string,
  kind: 'preview' | 'display',
  orientation: number | undefined
): Promise<string> {
  const resolved = orientationFor(db, imageId, orientation)
  const image = getImage(db, imageId)
  if (!image) throw new Error(`Image not found: ${imageId}`)
  // §8.3.4.2 — the row's content_hash decides which original (and which rendition set) this is.
  const originalPath = await resolveOriginalPath(projectRoot, imageId, image.content_hash)
  const format = await resolveFormat(image, originalPath)
  const filePath = format === 'uchar'
    ? await ensureRenditionPath(projectRoot, imageId, originalPath, kind, resolved)
    : await ensureToneRendition(projectRoot, image, kind, await resolveDisplayParams(db, projectRoot, image), resolved)
  const buffer = await fs.readFile(filePath)
  return `data:image/jpeg;base64,${buffer.toString('base64')}`
}

export async function getDisplayImageDataUrl(db: Database.Database, projectRoot: string, imageId: string, orientation?: number): Promise<string> {
  return getRenditionDataUrl(db, projectRoot, imageId, 'display', orientation)
}
export async function getPreviewImageDataUrl(db: Database.Database, projectRoot: string, imageId: string, orientation?: number): Promise<string> {
  return getRenditionDataUrl(db, projectRoot, imageId, 'preview', orientation)
}

// The tone-mapped 8-bit picture of an image as a PNG data URL (figure cells, exports, Copy as Image all start from this). `override` = the numbers to use
// instead of the row's (a locked figure's snapshot, a channel whose edit is not written yet).
export async function getToneMappedDataUrl(
  db: Database.Database,
  projectRoot: string,
  imageId: string,
  source: 'preview' | 'full',
  orientation?: number,
  override?: DisplayParams | null
): Promise<string> {
  const image = getImage(db, imageId)
  if (!image) throw new Error(`Image not found: ${imageId}`)
  const params = override ?? (await resolveDisplayParams(db, projectRoot, image))
  const bitmap = await displayBitmapCached(projectRoot, image, source, params, bitmapCache, orientationFor(db, imageId, orientation))
  const png = await toneBitmapToPng(bitmap)
  trimBitmapCache()
  return `data:image/png;base64,${png.toString('base64')}`
}
// a small cross-call cache of tone-mapped bitmaps (the figure grid asks for the same image repeatedly while it repaints); keyed on image + hash + source + orientation + the four numbers
const bitmapCache: BitmapCache = new Map()
const BITMAP_CACHE_CAP = 6
function trimBitmapCache(): void {
  while (bitmapCache.size > BITMAP_CACHE_CAP) {
    const oldest = bitmapCache.keys().next().value
    if (oldest === undefined) break
    bitmapCache.delete(oldest)
  }
}

// §6.6's export path (the old "original, windowed / adjusted in the renderer" bitmap): now ALSO tone-mapped here, at full resolution and native depth.
export async function getOriginalImageDataUrl(db: Database.Database, projectRoot: string, imageId: string, orientation?: number): Promise<string> {
  return getToneMappedDataUrl(db, projectRoot, imageId, 'full', orientation)
}

// The canvas's live source (§6B.7 / AN-72): the working picture at NATIVE depth. The renderer applies the transfer itself on every drag frame, so nothing is
// re-read while a handle moves.
export async function getNativeDisplay(db: Database.Database, projectRoot: string, imageId: string, source: 'display' | 'preview', orientation?: number): Promise<NativeDisplayBuffer> {
  const image = getImage(db, imageId)
  if (!image) throw new Error(`Image not found: ${imageId}`)
  const native = await readNative(projectRoot, image, source, orientationFor(db, imageId, orientation))
  return { format: native.format, width: native.width, height: native.height, channels: native.channels, data: native.data }
}

// §6B.2 / §8.6B: ONE undoable write of the four stored display numbers. Validates the invariant (the minimum width) and the gamma range, stamps last_edited_at
// (the renderer's caches key on it) and - for a FLOAT image whose Quant Invert is relative to the white point - stales the cached inverted results in the
// same undo step (that rule is retired by Prompt 134).
export interface DisplayUpdate {
  min: number
  max: number
  gamma: number
  inverted?: boolean
}
export function updateDisplay(db: Database.Database, id: string, update: DisplayUpdate): void {
  const { min, max, gamma } = update
  if (![min, max, gamma].every(Number.isFinite)) throw new Error('The display numbers must be finite.')
  if (!(min < max)) throw new Error('Min must be below Max.')
  if (gamma < GAMMA_MIN - 1e-9 || gamma > GAMMA_MAX + 1e-9) throw new Error('Gamma must be between 0.20 and 5.00.')
  assertDisplayUnlocked(db, [id]) // Prompt 178 (LK-2)
  // Prompt 134 (R4): a measurement never depends on a display setting, so moving the window no longer stales any cached quantification result
  mutate(db, 'images', id, () => {
    if (update.inverted === undefined) db.prepare('UPDATE images SET display_min = ?, display_max = ?, display_gamma = ?, last_edited_at = ? WHERE id = ?').run(min, max, clampGamma(gamma), nowIso(), id)
    else db.prepare('UPDATE images SET display_min = ?, display_max = ?, display_gamma = ?, inverted = ?, last_edited_at = ? WHERE id = ?').run(min, max, clampGamma(gamma), update.inverted ? 1 : 0, nowIso(), id)
  })
}

// §6B.2 Reset (Prompt 248: Auto for 16-bit / float imports without instrument values): the FULL DATA RANGE otherwise, gamma 1, not inverted - one undo step. (Statistics are computed first when they are missing.)
export async function resetImageDisplay(db: Database.Database, projectRoot: string, id: string): Promise<void> {
  assertDisplayUnlocked(db, [id]) // Prompt 178 (LK-2)
  const stats = await ensureImageStats(db, projectRoot, id)
  // Prompt 248 (A-1): a 16-bit / float image without instrument values resets to the Auto window its import showed; the rest to the full data range
  const row = db.prepare('SELECT pixel_format, nominal_max, instrument_min, instrument_max FROM images WHERE id = ?').get(id) as
    | { pixel_format: string | null; nominal_max: number | null; instrument_min: number | null; instrument_max: number | null }
    | undefined
  const w = resetWindow(stats, row?.pixel_format, row?.nominal_max ?? null, { min: row?.instrument_min, max: row?.instrument_max })
  const min = isValidWindow(w.min, w.max) ? w.min : stats.dataMin
  const max = isValidWindow(min, w.max) ? w.max : min + 1
  mutate(db, 'images', id, () => db.prepare('UPDATE images SET display_min = ?, display_max = ?, display_gamma = 1.0, inverted = 0, last_edited_at = ? WHERE id = ?').run(min, max, nowIso(), id))
}

// §6.7 Set Image Resolution modal: "one write, one undo step, through mutate() like every other
// single-modal commit in this document."
export function updateResolution(db: Database.Database, id: string, values: ResolutionUpdate): void {
  mutate(db, 'images', id, () => {
    db.prepare(
      'UPDATE images SET resolution_x = ?, resolution_y = ?, resolution_units = ?, resolution_unit_name = ?, last_edited_at = ? WHERE id = ?'
    ).run(values.resolutionX, values.resolutionY, values.resolutionUnits, values.resolutionUnitName, nowIso(), id)
  })
}
