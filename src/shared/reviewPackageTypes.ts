// Prompt 166 (spec 10C RP-1..RP-4, RP-8) - Create review package: the IPC shapes and the fixed names inside a `.blotreview` file. Pure.
import type { ExportLayoutRecord } from './passport/passportTypes'
import type { FigureCompareResult } from './redrawCompare'

export const REVIEW_PACKAGE_EXTENSION = '.blotreview'
export const REVIEW_PACKAGE_FORMAT_VERSION = 1
export const REVIEW_PACKAGE_MANIFEST = 'manifest.json'
export const REVIEW_PACKAGE_LIBRARY_DIR = 'library'
export const REVIEW_PACKAGE_STANDARD_DIR = 'standard'

// One figure as the renderer drew it for the standard files (the same renderers as Export: PNG 3x on white, SVG).
export interface ReviewFigureRender {
  panelId: string
  title: string
  png: ArrayBuffer
  svg: string
  layout: ExportLayoutRecord // measured while drawing the PNG (the passport describes the PNG)
  failedCropCells: number
  sourceChangedSinceLock: boolean
}

export interface ReviewPackageRequest {
  jobId: string
  filePath: string // from reviewPackage:pickSavePath
  albumId: string | null // the album the figures came from (copied into the package), or null for a selection
  figures: ReviewFigureRender[]
}

export interface ReviewPackageResult {
  filePath: string
  sizeBytes: number
  sha256: string
  figureCount: number
  imageCount: number
  warnings: string[]
  // Prompt 178 (LK-3): how many of the chosen figures this package locked in the user's library (those already locked are not counted)
  lockedFigureCount: number
}

export type ReviewPackageOutcome = { ok: true; result: ReviewPackageResult } | { ok: false; reason: string }

export interface ReviewManifestFile {
  path: string // posix, relative to the package root
  sizeBytes: number
  sha256: string
}

export interface ReviewManifest {
  packageFormatVersion: typeof REVIEW_PACKAGE_FORMAT_VERSION
  app: { name: 'BlotStudio'; version: string }
  schemaVersion: number
  createdAt: string // local ISO-8601 with offset
  figureCount: number
  imageCount: number
  albumName: string | null
  files: ReviewManifestFile[] // every file in the package except manifest.json itself
}

export interface ReviewPackageApi {
  pickSavePath(defaultName: string): Promise<string | null>
  create(request: ReviewPackageRequest): Promise<ReviewPackageOutcome>
  progress(jobId: string): Promise<{ phase: string; done: number; total: number } | null>
  // Prompt 167 (RP-5): open a package view-only (picker first; null = cancelled) / close it and return to the previous library (the app relaunches)
  open(): Promise<{ ok: true } | { ok: false; reason: string } | null>
  // Prompt 196 (RP-27): open a package from the recent list by its `.blotreview` path (no picker); a missing file is refused with a sentence
  openPath(packagePath: string): Promise<{ ok: true } | { ok: false; reason: string }>
  close(): Promise<void>
  // Prompt 236 (IR-2): `Re-draw and compare` - the figures the open package's `standard/` holds; one figure drawn again against its PNG; the text report saved to a chosen file
  redrawStart(): Promise<RedrawStartOutcome>
  redrawCompare(request: RedrawCompareRequest): Promise<RedrawCompareOutcome>
  saveRedrawReport(text: string, defaultName: string): Promise<{ ok: true; filePath: string } | { ok: false; reason: string } | null>
}

// Prompt 236 (IR-2): the shapes of `Re-draw and compare`
export type RedrawStartOutcome =
  | { ok: true; packageName: string; packageSha256: string; appVersion: string; figures: Array<{ panelId: string; name: string; hasPng: boolean }> }
  | { ok: false; reason: string }
export interface RedrawCompareRequest {
  panelId: string
  png: ArrayBuffer // the figure drawn again by exportPanelToPng
  layout: ExportLayoutRecord // where its crops were drawn (the image areas)
}
// the differences picture comes as a `data:` URL: the page's Content-Security-Policy allows `data:` images, not `blob:`
export type RedrawCompareOutcome = { ok: true; result: FigureCompareResult; differencesDataUrl: string | null } | { ok: false; reason: string }
