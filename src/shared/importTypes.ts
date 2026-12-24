// No DOM types here (this file is included by the main/preload tsconfig too) — the DOM `File`
// type only appears in preload's own implementation and the renderer's env.d.ts augmentation.

// §10.4.1/§0.2 — GIF/SVG added 2026-08-25. GIF reuses the existing raster pipeline unchanged
// (sharp decodes it natively, first frame only for an animated GIF). SVG needs real new handling —
// rasterized to PNG at import time (rasterizeSvgToPng.ts) before generateRenditions ever sees it;
// the resulting images row's mime_type becomes 'image/png', not 'image/svg+xml' — see
// commitImport()'s own comment for why the original vector source isn't separately preserved.
import type { ImportDropOptions } from './importDrop'

import type { AcquisitionPreview } from './acquisitionTypes'

export type AcceptedImageMimeType = 'image/jpeg' | 'image/png' | 'image/tiff' | 'image/gif' | 'image/svg+xml'

export interface RejectedImportResult {
  path: string
  status: 'rejected'
  reason: string
}

export interface DuplicateImportResult {
  path: string
  status: 'duplicate'
  existingImageId: string
  existingName: string
  existingUploadedAt: string
  fileSizeBytes: number
  hash: string
  mimeType: AcceptedImageMimeType
  thumbnailDataUrl: string
}

export interface ReadyImportResult {
  path: string
  status: 'ready'
  fileSizeBytes: number
  hash: string
  mimeType: AcceptedImageMimeType
  // IM-4 (Prompt 154): the same bytes are held only by the Recycle Bin (a deleted image, set or folder); the file imports as new, `hiderId` is the entry `Restore` brings back
  inRecycleBin?: { imageName: string | null; hiderId: string; hiderName: string; hiderType: string }
}

// §8.2.5.4 (Prompt 119): a `.zip` holding an instrument acquisition. Nothing was imported; the renderer shows the preview card and, on Import, calls
// `acquisition:commitZip`.
export interface AcquisitionImportResult {
  path: string
  status: 'acquisition'
  preview: AcquisitionPreview
}

export type ImportAnalysisResult = RejectedImportResult | DuplicateImportResult | ReadyImportResult | AcquisitionImportResult

export interface CommitImportFile {
  path: string
  fileSizeBytes: number
  hash: string
  mimeType: AcceptedImageMimeType
  // A folder import preserves this path beneath its one new root folder. Ordinary imports omit
  // it and keep using their caller-selected library destination.
  relativeDestination?: string[]
  // §8.2.5.3 - the initial display window of a FLOAT image, when the reader knows one (the LI-COR reader passes lutMinVal/lutMaxVal in Prompt 119).
  // Omitted = the 0.1-99.9 percentile window of the decoded data. Ignored for non-float images. Never sent by the renderer today.
  displayWindow?: { min: number; max: number }
  // §8.2.6 (Prompt 130): the registered instrument format that decodes this original. Set by main-process readers only; `import:commit` strips it from renderer input.
  formatId?: string
  // Prompt 139: main-process-only, like formatId (the channel of a multi-channel container this file stands for)
  formatChannelIndex?: number
  // Prompt 158: main-process-only, like formatId (store the TIFF-tag pixel size of a non-float file); `import:commit` strips it from renderer input
  tiffResolution?: boolean
  // Prompt 302 (DU-1): `Import as a copy` - the LIVE image these bytes match. The new item is `<name> (copy)`, shares that image's stored original (no second copy of the
  // bytes) and records it in images.duplicate_of_image_id. Checked main-side: an id that is not a live image holding the same hash imports as an ordinary file.
  copyOf?: string
}

export interface FolderImportScanFile {
  path: string
  relativeDestination: string[]
}

export interface FolderImportScanResult {
  rootName: string
  files: FolderImportScanFile[]
}

export interface CommitImportResult {
  importedCount: number
  imageIds: string[]
  // §8.2.4 — the set created by a `combine` drop (same undo step as the import).
  createdSetId?: string
  failed: Array<{ path: string; reason: string }>
}

export interface ImportApi {
  analyze(paths: string[]): Promise<ImportAnalysisResult[]>
  scanFolder(folderPath: string): Promise<FolderImportScanResult>
  commit(files: CommitImportFile[], parentId: string | null, folderRootName?: string, options?: ImportDropOptions): Promise<CommitImportResult>
}
