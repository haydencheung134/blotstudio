// Prompt 161 (spec 10B, FP-3) - the Figure Passport JSON, version 1. Pure types: shared by main (builds and writes it), the renderer (sends the export layout,
// shows the result) and the verify scripts. Prompt 162 (readable report) and Prompt 163 (Verify) read this shape, so every fact they need is here.
//
// User decisions of 2026-12-05 (REPORT_161_ONWARDS.md): each source carries the copied file's OWN SHA-256 beside the library's `content_hash` and the kind of
// key that hash is (`file` / `container-channel` / `svg-source`); `cropPixelsSha256` covers the exact native samples of the frame's axis-aligned bounding box
// (recorded here, never re-derived at Verify time); the methods text states that crops are scaled with bilinear interpolation, with each panel's scale below.
// Privacy (planner default): no absolute path, no `scan_user`, `scan_comment` or `raw_metadata_text` is ever written.

import type { QuantStatisticsRecord } from '../quantStats'
import type { CropFrame } from '../figureCellFrame'
import type { MwUnitPosition } from '../mwUnitLayout'
import type { MwUnit } from '../mwUnits'
import type { ImageReplacementRecord } from '../replaceImageTypes'
import type { DetectorClippingRecord } from '../detectorClipping'

export const PASSPORT_VERSION = 1
export const PASSPORT_APP_NAME = 'BlotStudio'
export const PASSPORT_JSON_NAME = 'passport.json'
export const PASSPORT_LEGEND_NAME = 'legend.txt'
export const PASSPORT_SOURCE_DIR = 'source'
// IR-8 (Prompt 239): the library copy of every export's passport lives in `<library>/passports/<figure name>/` (Q-5, Prompt 242: one per figure, replaced at its next passport). It holds no `source/` folder:
// its sources are the library's own originals, referenced by library-relative path and SHA-256; the marked-up crop maps go in `crops/`.
export const PASSPORT_LIBRARY_DIR = 'passports'
export const PASSPORT_CROPS_DIR = 'crops'
// FP-4: the PNG iTXt keyword and the SVG <metadata> id.
export const PASSPORT_PNG_KEYWORD = 'BlotStudio-Passport'
export const PASSPORT_SVG_METADATA_ID = 'blotstudio-passport'

// ---------------------------------------------------------------- what the renderer measured while it rendered the figure (no pixels)
export interface ExportCropRecord {
  cellId: string
  rowIndex: number // 0-based index of the row in the figure
  columnStart: number // 0-based column of the cell
  // the drawn crop picture, in FIGURE units (before the export scale and the bleed offset)
  rect: { x: number; y: number; width: number; height: number }
  cellWidth: number // the figure-unit width the crop frame is fitted to (decides the frame's thickness in source pixels)
  rendered: boolean // false = the crop could not be drawn and was left blank (`failedCropCells`)
  cropOutputPxPerFigureUnit?: number // EX-3 (Prompt 164): the crop picture's own pixels per figure unit in the exported file (3: PNG and the SVG's embedded crop)
}
export interface ExportMwRecord {
  annotationId: string
  valuesKda: number[] // the MW values drawn next to that crop (nulls dropped)
  units?: MwUnit[] // Prompt 333: the unit of each value; absent = kDa
}
export interface ExportLayoutRecord {
  scale: number // exported pixels per figure unit: 3 for PNG, 1 for SVG (user units)
  bleedLeft: number // figure units added on the left / top for outward ticks (§10.7.5.1)
  bleedTop: number
  widthPx: number // the exported picture's size (PNG pixels, or SVG width / height)
  heightPx: number
  crops: ExportCropRecord[]
  mwLabels: ExportMwRecord[]
}

// ---------------------------------------------------------------- the JSON
export type PassportFormat = 'png' | 'svg' | 'tiff' | 'pdf' // 'tiff': Prompt 175 (FA-1), My Figures `Export figure ▾` only (never the Gallery copy or a review package) 'pdf': Prompt 269 (PDF-3), the passport of a figure saved as PDF (no embedded copy; the PDF's Keywords hold the passport id)
// FA-1: a browser cannot show a TIFF, so the readable report of a TIFF export shows this PNG of the same pixels, written into the passport folder
export const PASSPORT_TIFF_PREVIEW_NAME = 'figure.png'

export interface PassportRect {
  x: number
  y: number
  width: number
  height: number
}

export interface PassportAcquisition {
  sourceKind: string | null
  sourceFileName: string | null // the instrument file / zip the image was read from (name only)
  sourceSha256: string | null
  vendor: string | null
  model: string | null
  instrumentName: string | null
  softwareVersion: string | null
  firmwareVersion: string | null
  acquiredAt: string | null // exactly as stored
  scanAreaName: string | null
}

export interface PassportChannel {
  label: string | null // channel_title
  rawLabel: string | null
  excitationNm: number | null
  emissionNm: number | null
}

export interface PassportCropPixels {
  sha256: string
  // `uint8` / `uint16le` / `float32le`, row-major, channels interleaved (`row-major W x H x C`); float32 is the raw IEEE bits with NaN / Inf kept
  layout: string
  sampleType: 'uint8' | 'uint16le' | 'float32le'
  channels: number
  // the exact window that was hashed, in ORIENTED source pixels (Verify reads THIS box, it does not re-derive it)
  box: { left: number; top: number; width: number; height: number }
  boxIsBoundingBoxOfRotatedFrame: boolean // true when the frame is not axis-aligned: the box then holds a few pixels outside the crop
  clampedToImage: boolean // true when the frame reaches past the image edge (the box was clamped)
}

export interface PassportPanel {
  panel: string // P1..Pn, reading order (row, then column)
  cellId: string
  grid: { row: number; column: number } // 1-based
  rectInExport: PassportRect | null // where the crop picture sits in the exported file (exported pixels; SVG user units); null when no layout was measured
  rendered: boolean
  sourceIndex: number // the NN of the source in `sources`
  image: {
    id: string
    originalFileName: string
    fileSizeBytes: number
    contentHash: string
    mimeType: string
    pixelFormat: string | null // 'uchar' | 'ushort' | 'float' | null
    bitDepth: string | null // '8-bit' | '16-bit' | '32-bit float' | null
    orientedWidth: number
    orientedHeight: number
    pixelSizeUm: { x: number; y: number } | null
  }
  acquisition: PassportAcquisition | null
  channel: PassportChannel | null
  imageSet: { name: string; channelSlot: string | null } | null
  orientation: { code: number; words: string }
  crop: {
    frame: CropFrame // exactly as stored (oriented source pixels), or the lock snapshot's
    frameHeightPx: number
    fromLockSnapshot: boolean
    cellWidth: number | null // figure units; null when no layout was measured
    // derived from the frame: centre, length along the frame, thickness, angle (degrees, clockwise on screen), the four corners and their bounding box
    derived: {
      centre: { x: number; y: number }
      length: number
      thickness: number | null
      angleDeg: number
      corners: Array<{ x: number; y: number }> | null
    } | null
    nativePxPerFigureUnit: number | null // length / cellWidth (source px per figure unit)
    cropOutputPxPerFigureUnit: number | null // EX-3 (Prompt 164): output px of the crop picture per figure unit (3); null when no file was exported
  }
  cropPixels: PassportCropPixels | null // null when the original is missing or the layout is unknown
  display: {
    min: number
    max: number
    gamma: number
    inverted: boolean
    fromLockSnapshot: boolean
    disclosureLines: string[]
  }
  saturation: {
    value: number | null // the detector maximum, when the file / instrument states one
    wholeImage: { count: number; fraction: number } | null
    withinCropBox: number | null // samples at or above `value` in the hashed box
  }
  renderedAs: 'greyscale' | 'colour'
  tintOnCanvasOnly: string | null // a canvas tint the image has; it never reaches figures (CH-6 / CH-7)
  label: { protein: string; entryName: string; cropName: string }
  mwValuesShownKda: number[]
  // Prompt 333 (LD-6): the unit of each of those values, ABSENT when all are kDa (an optional field - passportVersion stays 1)
  mwValuesShownUnits?: MwUnit[]
  // Prompt 342 (SU-5): this crop's own `Size unit` choice; ABSENT when it follows figure.mwUnitPosition (an optional field - passportVersion stays 1)
  mwUnitPosition?: MwUnitPosition
  quantificationRegions: number
  // RI-1 (rev 261, Prompt 162): that image's replacement records, oldest first; ABSENT when it has none (an optional field - passportVersion stays 1)
  replacements?: PassportReplacement[]
  // IR-4 (Prompt 239): the decoder that made this panel's source pixels (registry id + integer version, or `sharp` + its version for a file the image library
  // reads). ABSENT in a passport written before Prompt 239: Verify then treats it as version 1.
  decoder?: PassportDecoder
  // Prompt 191 (AB-5): the antibody record of the crop this panel shows; ABSENT when the crop has none. A record, not a file: Verify does not compare it, and an older reader ignores it.
  antibody?: { antibody: string; productCode: string; dilution: string; supplier: string }
  // Prompt 301 (DC-5): pixels clipped at the detector, counted at export from the full-resolution samples inside the crop's frame (a rotated crop by its polygon);
  // ABSENT in older passports and when nothing was counted (Copy legend text, a crop whose pixels could not be read). The saturation fields above stay as they were.
  detectorClipping?: DetectorClippingRecord
  // Prompt 302 (DU-3): the panel's image is a copy (`Duplicate image` / `Import as a copy`) of `imageId`, sharing its stored original; `name` is the original's current
  // name, null once it is in the Recycle Bin. ABSENT for an image that is not a copy. A record, not a file: Verify does not compare it, and an older reader ignores it.
  duplicateOf?: PassportDuplicateOf
  // Prompt 305 (spec Rev 338 RS-5): the replicate statistics of the panel's image (its grouped Quantify entries, the control group and the images pooled with it);
  // ABSENT when the image has no grouped entries. A record, not a file: Verify does not compare it, and an older reader ignores it.
  statistics?: QuantStatisticsRecord
}

export interface PassportDuplicateOf {
  imageId: string | null
  name: string | null
  sameOriginal: true
}

export interface PassportDecoder {
  id: string
  version: number | string
}

// One RI-1 record as written in the passport: full SHA-256s (Verify, FP-10, matches a changed hash against them), bare file names, oriented sizes.
export type PassportReplacement = Omit<ImageReplacementRecord, 'id'>

export type SourceHashKind = 'file' | 'container-channel' | 'svg-source'
export type SourceStatus = 'matches' | 'differs' | 'missing' | 'not-checkable'

export interface PassportSourceFile {
  fileName: string // relative to the passport folder, e.g. `source/01_blot.tif`
  sizeBytes: number
  sha256: string
}

export interface PassportSource {
  index: number // NN
  imageId: string
  originalFileName: string
  status: SourceStatus
  statusNote: string | null
  contentHash: string
  contentHashKind: SourceHashKind
  channelIndex: number | null // container-channel only: contentHash = SHA-256("<file sha256>:<channelIndex>")
  file: PassportSourceFile | null // the copied original (null when missing)
  companions: PassportSourceFile[] // e.g. a Typhoon .inf needed to decode the .img
  cropsPicture: string | null // `source/NN_<stem>_crops.png`
  panels: string[]
  // Prompt 166 (RP-3): in a review package the original is NOT copied into the passport folder; this is its path inside the package
  // (`library/assets/originals/...`) and `file.fileName` is the same file seen from the passport folder (`../../library/...`). Absent outside a package.
  packagePath?: string
  // IR-8 (Prompt 239): in the LIBRARY copy (`<library>/passports/...`) the original is not copied either: this is its path inside the library
  // (`assets/originals/...`, forward slashes) and `file.fileName` is the same file seen from the passport folder (`../../assets/originals/...`). Absent elsewhere.
  libraryPath?: string
  // Prompt 274 (SH-6): this source image was added from a share (absent otherwise)
  sharedFrom?: PassportSharedFrom
}

// Prompt 274 (SH-6): `Shared from <library> on <date>` - the share it came from, and the item's id and (images) raw file SHA-256 in the sender's library. Optional.
export interface PassportSharedFrom {
  library: string
  sharedAt: string
  shareId: string
  originalId: string
  sha256?: string
}
export function passportSharedFrom(r: { sourceLibrary: string; sharedAt: string; shareId: string; originalId: string; sha256: string | null }): PassportSharedFrom {
  return { library: r.sourceLibrary, sharedAt: r.sharedAt, shareId: r.shareId, originalId: r.originalId, ...(r.sha256 ? { sha256: r.sha256 } : {}) }
}

export interface PassportJson {
  passportVersion: typeof PASSPORT_VERSION
  passportId: string
  copy: 'sidecar' | 'embedded' // the embedded copy (FP-4) has no exported-file hash / size
  app: { name: string; version: string }
  exportedAt: string // ISO-8601 with offset
  // sampleKey (Spec Rev 338 FE-6, Prompt 309): the figure's sample key as it stands; ABSENT when the figure has none
  // mwUnitPosition (Prompt 335, FU-5): the figure's `Size unit` setting; ABSENT when it has none
  figure: { id: string; name: string; lockedAt: string | null; sourceChangedSinceLock: boolean; mwUnitPosition?: MwUnitPosition; sampleKey?: Array<{ code: string; description: string }> }
  export: {
    format: PassportFormat | null // null = a passport-only export (`Export Figure Passport`)
    scale: number | null
    background: 'transparent' | 'white' | null
    widthPx: number | null
    heightPx: number | null
    failedCropCells: number
  }
  // libraryPath (IR-8, Prompt 239): set when the exported file is inside the library (`Exports/<name>/<name>.png`), so Verify of the library copy finds it
  exportedFile: { name: string; sizeBytes: number | null; sha256: string | null; libraryPath?: string } | null
  // IR-8 (Prompt 239): where the export went when it was not a file the user can pick (`clipboard`: Copy; `review-package`: the package's standard PNG). Absent = a file.
  exportedTo?: 'clipboard' | 'review-package'
  // IR-8: a picture of the figure inside the passport folder for the readable report (the library copy, whose exported file is elsewhere); absent = `../<file>`
  figurePicture?: string
  // IR-8: `Get Figure Passport` - the library copy this full passport matches (the figure has not changed since that export); absent when none matches
  libraryCopy?: { folder: string; passportId: string; exportedAt: string }
  // Prompt 274 (SH-6): the figure was added from a share (absent otherwise)
  sharedFrom?: PassportSharedFrom
  panels: PassportPanel[]
  sources: PassportSource[]
  legend: { legendText: string; methodsText: string }
  // Prompt 163 (FP-9): the readable report files actually written into the folder (`passport.html`, `passport.pdf`); absent in the embedded copy
  reportFiles?: string[]
  // Prompt 163: problems met while writing the folder (e.g. `PDF not written: <reason>`, a map not drawn); absent when there were none
  warnings?: string[]
}
