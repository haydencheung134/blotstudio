// §8.3.4.2 — Replace image. Prompt 179 (RN-1..RN-9): the new file becomes a NEW image in the old one's place (its edits pasted, figures re-pointed) and the old
// image goes to the Recycle Bin, as one undo step. No stored link between the two (RN-4).
import type { PlacementMode } from './editTransfer'

export interface ReplaceFileInfo {
  fileName: string
  // The size the entry will have once replaced: the file's own size in the entry's CURRENT orientation
  // (images.pixel_width/height are oriented sizes, §8.7.1).
  pixelWidth: number
  pixelHeight: number
  fileSizeBytes: number
  contentHash: string
  mimeType: string
}

export interface ReplaceCurrentInfo {
  fileName: string
  pixelWidth: number
  pixelHeight: number
  fileSizeBytes: number
  contentHash: string
}

export interface ReplaceClampCounts {
  crops: number
  marks: number
  regions: number
  frames: number
}

export interface ReplaceAnalysis {
  ok: true
  imageId: string
  imageName: string
  filePath: string
  current: ReplaceCurrentInfo
  next: ReplaceFileInfo
  cropCount: number
  figureCount: number
  lockedFigures: Array<{ id: string; name: string }>
  // RN-7 (Prompt 179): `Unlock "Fig 2" first` when a locked figure shows a crop of this image or charts it; Replace is then refused (no tick box any more)
  lockedRefusal: string | null
  // Same bytes as this entry: nothing to replace.
  sameFile: boolean
  // Same bytes as a different existing entry (warned about, still allowed).
  duplicateOf: { id: string; name: string } | null
  sizeDiffers: boolean
  // The ≤ 2% aspect rule of §8.3.4.1; Scale is only offered when true.
  canScale: boolean
  // Out-of-bounds items the clamp would move, per choice (`scale` is null when it is not offered).
  clamp: { keep: ReplaceClampCounts; scale: ReplaceClampCounts | null }
}

export interface ReplaceAnalysisFailure {
  ok: false
  reason: string
}

export interface ReplaceRequest {
  imageId: string
  filePath: string
  mode: PlacementMode
  // RI-4 (Prompt 162): how many images the selection targets; main refuses anything but 1 (default 1).
  targetCount?: number
}

export type ReplaceResult =
  | { ok: true; moved: ReplaceClampCounts; scaled: boolean; newImageId: string }
  | { ok: false; reason: string }

// RI-1 (rev 261, Prompt 162): one `image_replacements` row, as the renderer and the Figure Passport see it. Dimensions are the entry's oriented sizes.
export interface ImageReplacementRecord {
  id: string
  replacedAt: string // ISO-8601 UTC
  oldFileName: string | null
  oldSha256: string | null
  oldSizeBytes: number | null
  oldWidth: number | null
  oldHeight: number | null
  newFileName: string | null
  newSha256: string | null
  newSizeBytes: number | null
  newWidth: number | null
  newHeight: number | null
  positions: 'kept' | 'scaled'
  clampedCount: number
}

// RI-2 / RI-4: whether `Replace image` is offered for one image (refusal = the disabled item's tooltip) and its records, oldest first.
export interface ReplaceStatus {
  refusal: string | null
  records: ImageReplacementRecord[]
  // Prompt 256 (RS-2): the image's stored original is missing (the right-click menu then offers `Restore image`)
  storedMissing?: boolean
}

export interface ReplaceImageApi {
  // Native file picker restricted to the accepted formats; null when cancelled.
  // Prompt 256 (RS-1, RS-2): `anyFile` (Restore image) also offers All files, so a scan's own file (.gel, .1sc, .scn ...) can be picked
  pickFile(anyFile?: boolean): Promise<string | null>
  analyse(imageId: string, filePath: string): Promise<ReplaceAnalysis | ReplaceAnalysisFailure>
  replace(request: ReplaceRequest): Promise<ReplaceResult>
  status(imageId: string): Promise<ReplaceStatus>
}
