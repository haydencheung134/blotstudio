// §6.6 — renders a figure cell's independent pan/zoom/rotate frame. Renderer-side (not main):
// OffscreenCanvas/getImageData/putImageData don't exist in Electron's main process (no `canvas`
// npm package installed here — same reason rasterizeCrop.ts's §6.1/§6.2 paths use sharp instead),
// so unlike most DB-adjacent logic in this app, the actual rasterization lives here, with the
// renderer fetching source bitmaps (preview.jpg / the full original) as data URLs over IPC since
// it has no direct filesystem access.

import { cropCellHeightPx, frameAngle, frameLength, type CropFrame } from '../../../../shared/figureCellFrame'
import { orientationSwapsAxes } from '../../../../shared/imageOrientation'
import type { DisplayNumbers, ImageRow } from '../../../../shared/imageTypes'
import type { FigureCellRow, FigureCropLockSnapshot } from '../../../../shared/figurePanelTypes'

function decodeImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Failed to decode image'))
    img.src = dataUrl
  })
}

// §6.6's core transform: translate/rotate/scale + drawImage, an affine map from the frame's own
// rectangle (in source-space, scaled by bitmapScale to match whichever bitmap was actually
// decoded) onto the cell's fixed cellWidthPx x frameHeightPx window. No screen-position
// parameters — this always draws into its own local OffscreenCanvas at origin (0,0); the caller
// (the on-screen draw pass, §10.1.1, or a future export loop, §10.9) composites the result.
function renderFigureCellFrame(
  sourceBitmap: CanvasImageSource,
  bitmapScale: number,
  frame: CropFrame,
  cellWidthPx: number,
  frameHeightPx: number,
  outputScale = 1 // EX-1 (Prompt 164): output pixels per figure unit; exports pass their export scale, the on-screen path keeps 1
): OffscreenCanvas {
  const length = frameLength(frame) * bitmapScale
  const angle = frameAngle(frame)
  const mid = {
    x: ((frame.leftEdgeCenter.x + frame.rightEdgeCenter.x) / 2) * bitmapScale,
    y: ((frame.leftEdgeCenter.y + frame.rightEdgeCenter.y) / 2) * bitmapScale
  }
  const scale = length === 0 ? 1 : (cellWidthPx * outputScale) / length // output px per source px

  const canvas = new OffscreenCanvas(Math.max(1, Math.round(cellWidthPx * outputScale)), Math.max(1, Math.round(frameHeightPx * outputScale)))
  const ctx = canvas.getContext('2d')
  if (!ctx) return canvas

  ctx.save()
  ctx.translate(canvas.width / 2, canvas.height / 2)
  ctx.rotate(-angle)
  ctx.scale(scale, scale)
  ctx.translate(-mid.x, -mid.y)
  ctx.drawImage(sourceBitmap, 0, 0)
  // A frame that reaches the image's own edge (a full-height lane crop) or sits on a fractional pixel would leave a half-covered, see-through row at the
  // top / bottom (white in the figure and in exports). Stretch the outermost pixel row / column a couple of OUTPUT pixels outward so the edge is solid.
  const srcW = (sourceBitmap as { naturalWidth?: number; width?: number }).naturalWidth ?? (sourceBitmap as { width?: number }).width ?? 0
  const srcH = (sourceBitmap as { naturalHeight?: number; height?: number }).naturalHeight ?? (sourceBitmap as { height?: number }).height ?? 0
  if (srcW > 2 && srcH > 2 && scale > 0) {
    const bleed = Math.ceil(2 / scale) // source px covering about 2 OUTPUT px (scale already includes outputScale, so an export bleeds 2 export px)
    ctx.drawImage(sourceBitmap, 0, 0, srcW, 1, 0, -bleed, srcW, bleed)
    ctx.drawImage(sourceBitmap, 0, srcH - 1, srcW, 1, 0, srcH, srcW, bleed)
    ctx.drawImage(sourceBitmap, 0, 0, 1, srcH, -bleed, 0, bleed, srcH)
    ctx.drawImage(sourceBitmap, srcW - 1, 0, 1, srcH, srcW, 0, bleed, srcH)
  }
  ctx.restore()
  // Prompt 133 (§6B.7): the source bitmap is ALREADY tone-mapped through the display transfer at native depth (main process); there is no adjustment pass here.
  return canvas
}

// Keyed by sourceImage.id -> decoded preview.jpg. Passed in by the caller (an on-screen draw
// pass, or held across a live alignment-handle drag, §10.5) rather than owned here, matching
// §10.5's "activeRenditionCache... captured from the drag's enclosing scope" convention.
export type RenditionCache = Map<string, HTMLImageElement>

// §8.7.1 — the orientation a cell must decode with: a lock snapshot's own recorded value (absent =
// 0, since no image was oriented before schema v20), otherwise the image's current one. Caches are
// keyed on (image, orientation), so undo of an orientation change selects the other bitmap.
function orientationForRender(sourceImage: ImageRow, snapshot?: FigureCropLockSnapshot): number {
  return snapshot ? (snapshot.orientation ?? 0) : sourceImage.orientation
}

// pixel_width as it is at `orientation` (sourceImage's own size is at its CURRENT orientation).
function pixelWidthAt(sourceImage: ImageRow, orientation: number): number {
  return orientationSwapsAxes(orientation) === orientationSwapsAxes(sourceImage.orientation) ? sourceImage.pixel_width : sourceImage.pixel_height
}

// §6B.7 (Prompt 133): the four numbers a cell is shown through - the lock snapshot's own (a locked figure renders identically), else the image's stored ones (the
// main process resolves a NULL window to the full data range). Returned as the cache-key text and the IPC override (null = use the stored numbers).
function displayFor(sourceImage: ImageRow, snapshot?: FigureCropLockSnapshot): { keyText: string; override: DisplayNumbers | null } {
  if (snapshot && snapshot.display_min !== undefined && snapshot.display_max !== undefined) {
    const override = { min: snapshot.display_min, max: snapshot.display_max, gamma: snapshot.display_gamma ?? 1, inverted: snapshot.inverted === 1 }
    return { keyText: `s${override.min}|${override.max}|${override.gamma}|${override.inverted ? 1 : 0}`, override }
  }
  return { keyText: `i${sourceImage.display_min}|${sourceImage.display_max}|${sourceImage.display_gamma}|${snapshot ? snapshot.inverted : sourceImage.inverted}`, override: null }
}

// §8.3.4.2 — keyed on (image, content hash, orientation, the four display numbers): a replaced picture, a display edit, or the undo/redo of either, is a different key.
async function loadRendition(sourceImageId: string, contentHash: string, orientation: number, renditionCache: RenditionCache, display: { keyText: string; override: DisplayNumbers | null }): Promise<HTMLImageElement> {
  const key = `${sourceImageId}:${contentHash}:${orientation}:${display.keyText}`
  const cached = renditionCache.get(key)
  if (cached) return cached
  const dataUrl = await window.api.images.getToneMapped(sourceImageId, 'preview', orientation, display.override)
  const img = await decodeImage(dataUrl)
  renditionCache.set(key, img)
  return img
}

// §6.6's on-screen/editor caller — preview.jpg rendition, matching the §6.4-equivalent
// preview-resolution split this app already uses for the Upload-and-Label canvas.
export async function renderFigureCellFrameForEditor(
  sourceImage: ImageRow,
  frame: CropFrame,
  cellWidthPx: number,
  frameHeightPx: number,
  renditionCache: RenditionCache,
  snapshot?: FigureCropLockSnapshot
): Promise<OffscreenCanvas> {
  const orientation = orientationForRender(sourceImage, snapshot)
  const bitmap = await loadRendition(sourceImage.id, sourceImage.content_hash, orientation, renditionCache, displayFor(sourceImage, snapshot))
  const bitmapScale = bitmap.naturalWidth / pixelWidthAt(sourceImage, orientation)
  return renderFigureCellFrame(
    bitmap,
    bitmapScale,
    frame,
    cellWidthPx,
    frameHeightPx
  )
}

// §6.6's export caller (§6.1's decodeImageCached, full original). **Prompt 21:** this used to
// inherit rasterizeCrop.ts's documented Canvas-decode limitation (§6.1) — Chromium's <img>/canvas
// can't decode TIFF at all — because `getOriginalImageDataUrl` (main, imageRepository.ts) passed
// the original file's raw bytes straight through. Fixed there instead of here: that function now
// routes every source through sharp into a PNG before it ever reaches this `<img>`-based decode,
// so the data URL this fetches is always browser-decodable regardless of the original's format.
export type DecodeCache = Map<string, HTMLImageElement>

async function decodeImageCached(sourceImageId: string, contentHash: string, orientation: number, decodeCache: DecodeCache, display: { keyText: string; override: DisplayNumbers | null }): Promise<HTMLImageElement> {
  const key = `${sourceImageId}:${contentHash}:${orientation}:${display.keyText}`
  const cached = decodeCache.get(key)
  if (cached) return cached
  const dataUrl = await window.api.images.getToneMapped(sourceImageId, 'full', orientation, display.override) // full resolution, native depth -> the one transfer -> 8-bit
  const img = await decodeImage(dataUrl)
  decodeCache.set(key, img)
  return img
}

export async function renderFigureCellFrameForExport(
  sourceImage: ImageRow,
  frame: CropFrame,
  cellWidthPx: number,
  frameHeightPx: number,
  decodeCache: DecodeCache,
  snapshot?: FigureCropLockSnapshot,
  outputScale = 1 // EX-1 (Prompt 164): the crop canvas is cellWidthPx x outputScale by frameHeightPx x outputScale - no 1x intermediate in an export
): Promise<OffscreenCanvas> {
  const bitmap = await decodeImageCached(sourceImage.id, sourceImage.content_hash, orientationForRender(sourceImage, snapshot), decodeCache, displayFor(sourceImage, snapshot))
  return renderFigureCellFrame(
    bitmap,
    1.0,
    frame,
    cellWidthPx,
    frameHeightPx,
    outputScale
  )
}

// §6.6's memoization — module-level, same pattern as this app's other rendering caches. No
// annotation.last_edited_at in the key: the frame is independent of the source annotation after
// insertion (§10.5), so later edits to it must NOT invalidate an already-rendered cell.
const figureCellRenderCache = new Map<string, OffscreenCanvas>()
const CACHE_CAP = 200

// Prompt 177 (CG-4): the shown height follows the cell width, so both are in the key.
function cellFrameCacheKeyFor(cell: FigureCellRow, sourceImage: ImageRow, cellWidthPx: number, snapshot?: FigureCropLockSnapshot): string {
  return [cell.id, snapshot?.crop_frame_json ?? cell.crop_frame_json, cropCellHeightPx(cell, cellWidthPx), cellWidthPx, snapshot ? JSON.stringify(snapshot) : `${sourceImage.orientation}:${sourceImage.last_edited_at}:${sourceImage.content_hash}:${sourceImage.display_min}:${sourceImage.display_max}:${sourceImage.display_gamma}:${sourceImage.inverted}`].join(':')
}

export async function getOrRenderFigureCellBitmap(
  cell: FigureCellRow,
  sourceImage: ImageRow,
  cellWidthPx: number,
  renditionCache: RenditionCache,
  snapshot?: FigureCropLockSnapshot
): Promise<OffscreenCanvas> {
  const key = cellFrameCacheKeyFor(cell, sourceImage, cellWidthPx, snapshot)
  const cached = figureCellRenderCache.get(key)
  if (cached) return cached

  const frame = JSON.parse(snapshot?.crop_frame_json ?? cell.crop_frame_json!) as CropFrame
  const bitmap = await renderFigureCellFrameForEditor(sourceImage, frame, cellWidthPx, cropCellHeightPx(cell, cellWidthPx)!, renditionCache, snapshot)
  figureCellRenderCache.set(key, bitmap)
  if (figureCellRenderCache.size > CACHE_CAP) {
    const oldestKey = figureCellRenderCache.keys().next().value
    if (oldestKey !== undefined) figureCellRenderCache.delete(oldestKey)
  }
  return bitmap
}
