// §10.5.2 (rev 237) - the height handles on the whole top and bottom edge of an inserted crop cell, as PURE geometry (no React, no DOM).
//
// A crop cell shows a window onto the source image: `frame` = the window's left / right edge CENTRES in source pixels, `frame_height_px` = the window's
// height in cell pixels, scale `s = cellWidthPx / |P_R - P_L|`. A height drag keeps s, the angle and the length, and only changes how much image the
// window shows at the dragged edge: the centre line moves by half the height change along the frame's "up" normal.
import type { CropFrame } from './figureCellFrame'
import { MIN_CROP_SIZE } from './cropGeometry'

// The sign of the user-specified direction: dragging a handle INWARDS (towards the crop's centre) makes the frame TALLER. One place to flip it.
export const HEIGHT_DRAG_INWARD_GROWS = true

export const HEIGHT_MIN = MIN_CROP_SIZE
// No upper bound existed for `frame_height_px` (the audit found none), so this is a sanity cap against a runaway drag, not a spec number.
export const HEIGHT_MAX = 10000

export type HeightEdge = 'top' | 'bottom'

// `dyPx` = how far the pointer has moved DOWN since mousedown, in logical (zoom-corrected) pixels. Down is inward for the top handle, up is inward for the bottom.
export function inwardDeltaFor(edge: HeightEdge, dyPx: number): number {
  return edge === 'top' ? dyPx : -dyPx
}

export interface HeightHandleResult {
  frame: CropFrame
  frameHeightPx: number
  // The change actually applied after clamping (new height - start height).
  dh: number
}

export function computeHeightHandleFrame(
  dragStartFrame: CropFrame,
  cellWidthPx: number,
  edge: HeightEdge,
  inwardDeltaPx: number,
  startHeightPx: number,
  maxHeightPx: number = HEIGHT_MAX
): HeightHandleResult {
  const requested = HEIGHT_DRAG_INWARD_GROWS ? inwardDeltaPx : -inwardDeltaPx
  const newHeight = Math.min(maxHeightPx, Math.max(HEIGHT_MIN, startHeightPx + requested))
  const dh = newHeight - startHeightPx
  const left = dragStartFrame.leftEdgeCenter
  const right = dragStartFrame.rightEdgeCenter
  const length = Math.hypot(right.x - left.x, right.y - left.y)
  if (length === 0 || cellWidthPx <= 0 || dh === 0) return { frame: { leftEdgeCenter: { ...left }, rightEdgeCenter: { ...right } }, frameHeightPx: newHeight, dh }
  const ux = (right.x - left.x) / length
  const uy = (right.y - left.y) / length
  // "Up" in the cell, in image coordinates (y grows downwards): the unit vector turned -90 degrees.
  const upX = uy
  const upY = -ux
  const s = cellWidthPx / length
  const sign = edge === 'top' ? 1 : -1
  const shiftX = sign * upX * (dh / (2 * s))
  const shiftY = sign * upY * (dh / (2 * s))
  return {
    frame: { leftEdgeCenter: { x: left.x + shiftX, y: left.y + shiftY }, rightEdgeCenter: { x: right.x + shiftX, y: right.y + shiftY } },
    frameHeightPx: newHeight,
    dh
  }
}

// The row's manual height (`figure_rows.height_override`, a FLOOR over the content height, §10.1 / §10.7.2) after a height drag that changed the crop by `dh`:
//  - no override (null): nothing to do, `changed: false`;
//  - otherwise it moves by the same dh, and is cleared (null) when the result is not above the row's new content height, so the row visibly follows the drag.
export function rowOverrideAfterHeightDrag(startOverride: number | null, dh: number, contentHeightAfter: number): { override: number | null; changed: boolean } {
  if (startOverride === null || dh === 0) return { override: startOverride, changed: false }
  const moved = startOverride + dh
  return moved > contentHeightAfter + 1e-9 ? { override: moved, changed: true } : { override: null, changed: true }
}
