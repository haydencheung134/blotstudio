// Prompt 297 (wave 296, spec Rev 337 OB-1..OB-7) - the Open Blot package (format `openblot`, version `1.0-draft`): the JSON shapes of `openblot.json` (OB-3),
// `recipe.json` (OB-4) and `quantification.json` (OB-5), and the fixed names of the package layout (OB-2). Pure types and constants: the main-process writer
// (src/main/openblot/buildOpenBlotPackage.ts), the viewer (P299), the in-app export / verify (P300) and the tests share them. Every name and field here is the
// contract of Rev 337: do not rename or reshape.
import type { QuantStatisticsRecord } from '../quantStats'

export const OPENBLOT_FORMAT = 'openblot'
export const OPENBLOT_FORMAT_VERSION = '1.0-draft'
export const OPENBLOT_ZIP_SUFFIX = '.openblot.zip'
export const OPENBLOT_SHA256_SUFFIX = '.openblot.zip.sha256.txt'

// OB-2 paths (fixed)
export const OPENBLOT_JSON = 'openblot.json'
export const OPENBLOT_README = 'README.txt'
export const OPENBLOT_LICENSE = 'LICENSE.txt'
export const OPENBLOT_FIGURE_PNG = 'figure/figure.png'
export const OPENBLOT_FIGURE_SVG = 'figure/figure.svg'
export const OPENBLOT_PASSPORT = 'figure/passport.json'
export const OPENBLOT_VIEWER = 'viewer.html'
export const OPENBLOT_RO_CRATE = 'ro-crate-metadata.json'
export const OPENBLOT_ZENODO = '.zenodo.json'
export const OPENBLOT_SIGNATURE_DIR = 'signature/'
export const OPENBLOT_SIGNATURE = 'signature/signature.json'
export const panelDir = (panelId: string): string => `panels/${panelId}`
export const sourceDir = (sourceId: string): string => `sources/${sourceId}`

// ---------------------------------------------------------------- deposit metadata (OB-D2 input)
export type OpenBlotLicence = 'CC BY 4.0' | 'CC0 1.0' | 'All rights reserved'
export interface OpenBlotCreator {
  name: string
  orcid: string | null // the bare iD (0000-0002-1825-0097), stated, not checked here
}
export interface OpenBlotDeposit {
  title: string
  creators: OpenBlotCreator[]
  description: string
  licence: OpenBlotLicence
  keywords: string[]
}

// ---------------------------------------------------------------- DC-5 / DU-3 (filled by P301 / P302; null until then)
// DC-5: the passport panel's record (shared/detectorClipping.ts DetectorClippingRecord) copied as is: kind 'none' / maxValue null when nothing is clipped
export interface OpenBlotDetectorClipping {
  maxValue: number | null
  kind: 'stated' | 'file-max' | 'plateau' | 'none'
  pixelsInCrop: number
  fractionInCrop: number
  pixelsInImage: number
}
// DU-3: the passport panel's record (passportTypes.ts PassportDuplicateOf) copied as is: imageId null once the original row is gone, name null once it is in the Recycle Bin
export interface OpenBlotDuplicateOf {
  imageId: string | null
  name: string | null
  sameOriginal: true
}

// ---------------------------------------------------------------- OB-3 openblot.json
export interface OpenBlotFileEntry {
  path: string
  sizeBytes: number
  sha256: string
}

export interface OpenBlotPanel {
  panelId: string // the passport's cell id
  cell: { row: number; col: number } // 1-based, as the passport's grid
  rectInFigure: { x: number; y: number; width: number; height: number } // figure.png pixels: exactly the box panel.png was cut from
  cropName: string
  protein: string
  entryName: string
  label: string // the passport's panel label (P1..Pn)
  sourceId: string
  recipe: string // path of recipe.json
  panelImage: string // path of panel.png
  quantification: string | null // path of quantification.json, or null
  antibody: { antibody: string; productCode: string; dilution: string; supplier: string; rrid: null } | null
  mwMarkers: Array<{ kda: number; unit?: 'kb' | 'bp' | 'nt'; yInPanel: number }> // `kda` is the number in `unit` (kb: in bp, Prompt 335); no unit = kDa (Prompt 333, LD-6)
  detectorClipping: OpenBlotDetectorClipping | null
  duplicateOf: OpenBlotDuplicateOf | null
}

export type OpenBlotSampleType = 'uint8' | 'uint16' | 'float32'
export type OpenBlotMaxValueKind = 'stated' | 'file-max' | 'plateau' | 'unknown'

export interface OpenBlotRegion {
  path: string
  x: number
  y: number
  width: number
  height: number
  sampleType: OpenBlotSampleType
  channels: 1 | 3
  byteOrder: 'little'
  sha256: string
}

export interface OpenBlotSource {
  sourceId: string // the first 12 hex of contentHash
  original: { path: string; fileName: string; mediaType: string; sizeBytes: number; sha256: string }
  channelIndex: number | null
  contentHash: string
  fullSize: { width: number; height: number } // oriented
  orientation: string // the passport's words
  acquisition: Record<string, unknown> | null // the passport's acquisition object
  detector: { maxValue: number | null; maxValueKind: OpenBlotMaxValueKind }
  region: OpenBlotRegion
  preview: string // path of preview.png
}

export interface OpenBlotJson {
  format: typeof OPENBLOT_FORMAT
  formatVersion: typeof OPENBLOT_FORMAT_VERSION
  packageId: string
  createdAt: string // ISO 8601 UTC, `Z`
  createdWith: { app: 'BlotStudio'; version: string }
  figure: { id: string; name: string; legend: string; methods: string; widthPx: number; heightPx: number; files: string[] }
  panels: OpenBlotPanel[]
  sources: OpenBlotSource[]
  files: OpenBlotFileEntry[]
  passport: typeof OPENBLOT_PASSPORT
}

// ---------------------------------------------------------------- OB-4 recipe.json
// Steps run in the order they are listed (see rebuildPanel.ts, the reference implementation).
export interface RecipeDisplayStep {
  op: 'display'
  min: number
  max: number
  gamma: number
  inverted: boolean
  formula: string
  nonFinite: string // what a NaN / Inf sample becomes
}
export interface RecipeCropStep {
  op: 'crop'
  corners: [[number, number], [number, number], [number, number], [number, number]] // region pixels: top-left, top-right, bottom-right, bottom-left of panel.png
  angleDeg: number
  outputWidth: number
  outputHeight: number
  sampling: 'bilinear' | 'trilinear-mipmap' // trilinear-mipmap when one output pixel spans more than one source pixel (see rebuildPanel.ts)
  pixelCentres: string
  edges: string
}
export type RecipeStep = RecipeDisplayStep | RecipeCropStep
export interface OpenBlotRecipe {
  space: 'region'
  steps: RecipeStep[]
  renderedAs: 'greyscale' | 'colour'
  note: string
}

// ---------------------------------------------------------------- OB-5 quantification.json
export interface OpenBlotQuantRegion {
  entryNumber: number | null // null for the Background
  role: 'signal' | 'background'
  tool: string
  geometry: { corners: Array<[number, number]> } // region pixels (add region.x / region.y for oriented source pixels)
  pixelCount: number | null
  rawIntegratedDensity: number | null
  meanPerPixel: number | null
}
export interface OpenBlotQuantRules {
  inclusion: string
  background: string
  value: string
  quantInverted: boolean
  white: number | null // the `white` of `white - v` when quantInverted
  collapseColour: boolean // colour images: the unweighted mean of the three channels
  minimumPixels: number
}
export interface OpenBlotQuantification {
  regions: OpenBlotQuantRegion[]
  results: Array<Record<string, unknown>>
  rules: OpenBlotQuantRules
  statistics?: QuantStatisticsRecord // Prompt 305 (RS-5): the passport panel record's `statistics`, same shape; absent when the image has no grouped entries
}
