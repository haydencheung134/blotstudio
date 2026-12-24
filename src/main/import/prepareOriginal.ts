// §8.2.5.3 / §6B (Prompts 117, 132, 133) - the ONE step every import path runs on a freshly stored original: read the header, decode a float original into the
// decoded-pixel cache, compute the image's statistics from the full-resolution data, choose the initial display numbers (the FULL DATA RANGE, R3) and generate the
// renditions. A uchar original keeps the unchanged §0.2 renditions; a ushort / float original gets its 8-bit pictures made THROUGH the display transfer at native depth.
// Shared by commitImport, commitAcquisition, Save as New Image, drop/paste into a figure cell and Replace image so they cannot drift apart.
import type Database from 'better-sqlite3'
import type { PixelFormat } from '../../shared/floatWindow'
import { isValidWindow } from '../../shared/floatWindow'
import { autoDisplay, clampGamma } from '../../shared/displayModel'
import { displayBitmapCached, type DisplayImageRow } from '../display/displayEngine'
import { ensureDecoded } from './decodedCache'
import { generateRenditions, type RenditionResult } from './generateRenditions'
import { renditionDirFor } from '../storage/originalFiles'
import { formatById } from './formats/registry'
import { computeOriginalStats, persistComputedStats, type ComputedStats } from './imageStats'
import { nominalMaxFor, readPixelFormatSync } from './pixelFormatSniff'
import { readTiffInfo, type TiffInfo } from './tiffReader'

export interface PreparedResolution {
  x: number
  y: number
  units: 'px_per_unit'
  unitName: 'mm'
}

export interface PreparedOriginal {
  rendition: RenditionResult
  pixelFormat: PixelFormat | null // images.pixel_format
  displayMin: number | null // images.display_min / display_max: the full data range (or the numbers a caller supplied), every format since Prompt 133
  displayMax: number | null
  displayGamma: number // images.display_gamma (1 unless a caller supplied a number)
  nominalMax: number | null // images.nominal_max (255 / 65535 by pixel_format, NULL for float / unknown) - §6B.1
  saturationValue: number | null // images.saturation_value: only when the file states it (TIFF SMaxSampleValue / a registered format), never guessed
  displayInverted: boolean // images.inverted at import: false except a registered format that asks for dark-on-white (Bio-Rad chemi, Prompt 138)
  resolution: PreparedResolution | null // from TIFF tags 282/283/296, float images only (see the report: today nothing reads tags at import)
  stats: ComputedStats | null // the statistics computed for the default window; persisted by persistPreparedStats once the image row exists
  statsSourceHash: string
}

// Writes the statistics a prepared original already holds (a derived-data INSERT OR REPLACE) - call after the image row was inserted.
export function persistPreparedStats(db: Database.Database, imageId: string, prepared: PreparedOriginal): void {
  if (prepared.stats) persistComputedStats(db, imageId, prepared.statsSourceHash, prepared.stats)
}

// TIFF XResolution/YResolution + ResolutionUnit -> px per mm (the app's unit list has mm, not cm / inch). Unit 1 (none) = no real scale.
export function resolutionFromTiff(info: Pick<TiffInfo, 'xResolution' | 'yResolution' | 'resolutionUnit'>): PreparedResolution | null {
  const perMm = info.resolutionUnit === 3 ? 10 : info.resolutionUnit === 2 ? 25.4 : 0
  if (perMm === 0 || !info.xResolution || !info.yResolution || info.xResolution <= 0 || info.yResolution <= 0) return null
  return { x: info.xResolution / perMm, y: info.yResolution / perMm, units: 'px_per_unit', unitName: 'mm' }
}

export interface PrepareOptions {
  // numbers to start from instead of the full data range (Save as New Image copies the source's numbers, R8). Never used by an instrument import (R3).
  display?: { min: number; max: number; gamma?: number } | null
  // IM-5: a NEW import whose file gave no instrument-suggested display numbers starts from the display panel's Auto result (0.1 % clipped) instead of the full
  // data range. Only a 16-bit or float original (a uchar picture keeps its unchanged renditions); ignored when `display` is given.
  autoDisplay?: boolean
  formatId?: string
  // Prompt 158: a reader that knows the file's TIFF resolution tags are real (iBright raw TIFFs) asks for them on a NON-float file too; default off (unchanged)
  tiffResolution?: boolean
  // §8.3.4.2 (Replace image): the hash-keyed rendition directory of the REPLACEMENT; omitted = the usual assets/renditions/<imageId>/
  renditionsDir?: string
}

export async function prepareOriginal(
  projectRoot: string,
  imageId: string,
  contentHash: string,
  originalPath: string,
  mimeType: string,
  options: PrepareOptions = {}
): Promise<PreparedOriginal> {
  // what the file is
  const format = options.formatId ? formatById(options.formatId) : null
  let info: TiffInfo | null = null
  let pixelFormat: PixelFormat | null
  let resolution: PreparedResolution | null = null
  let saturationValue: number | null = null
  let formatNominalMax: number | null = null
  let displayInverted = false
  if (format) {
    const description = format.describe(originalPath)
    resolution = description.resolution
    saturationValue = description.saturationValue ?? null
    formatNominalMax = description.nominalMax ?? null
    displayInverted = description.displayInverted === true
    pixelFormat = 'float'
    await ensureDecoded(projectRoot, imageId, contentHash, originalPath, format.id) // decoded by the registered format (instrument .gel / .1sc / ...)
  } else {
    if (mimeType === 'image/tiff') {
      try {
        info = readTiffInfo(originalPath)
      } catch {
        info = null // magic bytes said TIFF but the header is damaged: let libvips decide, exactly as before
      }
    }
    pixelFormat = info?.pixelFormat ?? (info ? null : readPixelFormatSync(originalPath))
    if (pixelFormat === 'float') {
      await ensureDecoded(projectRoot, imageId, contentHash, originalPath) // throws unsupported-float-layout rather than ever producing a wrong picture
      resolution = info ? resolutionFromTiff(info) : null
    } else {
      const stated = info?.sMaxSampleValue
      if (options.tiffResolution === true && info) resolution = resolutionFromTiff(info)
      saturationValue = pixelFormat !== null && typeof stated === 'number' && Number.isFinite(stated) && stated > 0 ? stated : null
    }
  }

  // its statistics (full resolution) and the initial display numbers
  const statsRow = { id: imageId, mime_type: mimeType, content_hash: contentHash, pixel_format: pixelFormat, saturation_value: saturationValue }
  // a file whose sample format is neither 8-bit, 16-bit nor float (e.g. a 32-bit integer TIFF that libvips converts) has no statistics: it imports exactly as before
  let computed: ComputedStats | null = null
  let sourceHash = contentHash
  if (pixelFormat !== null) ({ computed, sourceHash } = await computeOriginalStats(projectRoot, statsRow, originalPath))
  let min = computed?.dataMin ?? null
  let max = computed?.dataMax ?? null
  let gamma = 1
  if (options.display && isValidWindow(options.display.min, options.display.max)) {
    min = options.display.min
    max = options.display.max
    gamma = clampGamma(options.display.gamma ?? 1)
  }
  else if (options.autoDisplay === true && computed && pixelFormat !== null && pixelFormat !== 'uchar') {
    const auto = autoDisplay(computed, 'standard', formatNominalMax ?? nominalMaxFor(pixelFormat))
    if (isValidWindow(auto.min, auto.max)) {
      min = auto.min
      max = auto.max
    }
  }
  if (min !== null && max !== null && !isValidWindow(min, max)) max = min + 1 // a flat image still gets a valid window

  // renditions: uchar unchanged; ushort / float THROUGH the transfer
  let rendition: RenditionResult
  if (pixelFormat === 'uchar' || pixelFormat === null || min === null || max === null) {
    rendition = await generateRenditions(originalPath, projectRoot, imageId, options.renditionsDir ?? renditionDirFor(projectRoot, imageId, originalPath))
  } else {
    const row: DisplayImageRow = { id: imageId, mime_type: mimeType, content_hash: contentHash, pixel_format: pixelFormat, orientation: 0 }
    const bitmap = await displayBitmapCached(projectRoot, row, 'full', { min, max, gamma, inverted: false }, new Map(), 0, originalPath)
    rendition = await generateRenditions(originalPath, projectRoot, imageId, options.renditionsDir ?? renditionDirFor(projectRoot, imageId, originalPath), { rgba: bitmap.rgba, width: bitmap.width, height: bitmap.height, greyscale16: pixelFormat === 'ushort' })
  }
  // uchar images get the same stored defaults (R3); a NULL-format file (e.g. a 32-bit integer TIFF libvips converts) is shown through the statistics as uchar-like data
  return {
    rendition,
    pixelFormat,
    displayMin: min,
    displayMax: max,
    displayGamma: gamma,
    nominalMax: formatNominalMax ?? nominalMaxFor(pixelFormat),
    saturationValue,
    displayInverted,
    resolution,
    stats: computed,
    statsSourceHash: sourceHash
  }
}

