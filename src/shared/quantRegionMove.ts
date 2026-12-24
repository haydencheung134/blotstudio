// §8.9.15 - moving SEVERAL quantification regions as a group: the drag delta / arrow-key nudge clamped as a group (no region may leave the image, the
// relative layout is kept), the nudge step, and the Alt-drag duplicate plan (Entry order, copies are Signal). Pure; the geometry maths is the shared
// crop geometry (translateGeometry / computeBoundingBox) so regions and crops move identically.
import { computeBoundingBox, translateGeometry } from './cropGeometry'
import type { AnnotationGeometry, AnnotationTool, Point } from './annotationTypes'

export interface MovableRegion {
  id: string
  tool: AnnotationTool
  geometry: AnnotationGeometry
  // Signal rows only; Background = null. Used to order duplicates.
  entryNumber?: number | null
}

// The largest shift of `delta` toward the requested one that keeps EVERY region's bounding box inside [0, width] x [0, height]. The same shift is
// applied to all of them, so the layout is kept. A region already partly outside the image is not pulled back in (the clamp only stops it going
// further out); an image smaller than the group's extent leaves the delta as the group's own limits allow.
export function clampGroupDelta(regions: readonly MovableRegion[], delta: Point, imageWidth: number, imageHeight: number): Point {
  if (regions.length === 0) return { x: 0, y: 0 }
  let minDx = -Infinity
  let maxDx = Infinity
  let minDy = -Infinity
  let maxDy = Infinity
  for (const r of regions) {
    const b = computeBoundingBox(r.tool, r.geometry)
    // allowed dx: b.minX + dx >= 0  and  b.maxX + dx <= width  (but never forbid the null move for an already-outside region)
    minDx = Math.max(minDx, Math.min(0, -b.minX))
    maxDx = Math.min(maxDx, Math.max(0, imageWidth - b.maxX))
    minDy = Math.max(minDy, Math.min(0, -b.minY))
    maxDy = Math.min(maxDy, Math.max(0, imageHeight - b.maxY))
  }
  const clamp = (v: number, lo: number, hi: number): number => (lo > hi ? 0 : Math.min(hi, Math.max(lo, v)))
  return { x: clamp(delta.x, minDx, maxDx), y: clamp(delta.y, minDy, maxDy) }
}

export interface MovedRegion {
  id: string
  tool: AnnotationTool
  geometry: AnnotationGeometry
}

// Every region shifted by the same (clamped) delta. An all-zero result means nothing moves (the caller writes nothing).
export function moveRegionsAsGroup(regions: readonly MovableRegion[], delta: Point, imageWidth: number, imageHeight: number): { delta: Point; moved: MovedRegion[] } {
  const clamped = clampGroupDelta(regions, delta, imageWidth, imageHeight)
  if (clamped.x === 0 && clamped.y === 0) return { delta: clamped, moved: [] }
  return { delta: clamped, moved: regions.map((r) => ({ id: r.id, tool: r.tool, geometry: translateGeometry(r.tool, r.geometry, clamped) })) }
}

// Arrow key -> shift in image pixels: 1 px, Shift = 10 px.
export const NUDGE_STEP = 1
export const NUDGE_STEP_SHIFT = 10
export type NudgeKey = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight'
export function nudgeDelta(key: NudgeKey, shift: boolean): Point {
  const step = shift ? NUDGE_STEP_SHIFT : NUDGE_STEP
  return key === 'ArrowUp' ? { x: 0, y: -step } : key === 'ArrowDown' ? { x: 0, y: step } : key === 'ArrowLeft' ? { x: -step, y: 0 } : { x: step, y: 0 }
}
export function isNudgeKey(key: string): key is NudgeKey {
  return key === 'ArrowUp' || key === 'ArrowDown' || key === 'ArrowLeft' || key === 'ArrowRight'
}

// A run of arrow presses is ONE undo step: presses within this window, on the same selection, merge into the previous history command.
export const NUDGE_MERGE_WINDOW_MS = 1200
export function nudgeMergeKey(imageId: string, ids: readonly string[]): string {
  return `quant-nudge:${imageId}:${[...ids].sort().join(',')}`
}

// Alt-drag duplicate: the copies are drafted in the SOURCE Entry order (Signal rows by entry number, Backgrounds after, in the order given), shifted
// by the same group delta. They are created as Signal regions (a Background is duplicated as a Signal), numbered consecutively by createQuantRegions.
export function planDuplicates(regions: readonly MovableRegion[], delta: Point, imageWidth: number, imageHeight: number): Array<{ tool: AnnotationTool; geometry: AnnotationGeometry }> {
  const clamped = clampGroupDelta(regions, delta, imageWidth, imageHeight)
  const ordered = [...regions].sort((a, b) => (a.entryNumber ?? Number.MAX_SAFE_INTEGER) - (b.entryNumber ?? Number.MAX_SAFE_INTEGER))
  return ordered.map((r) => ({ tool: r.tool, geometry: translateGeometry(r.tool, r.geometry, clamped) }))
}

// Ctrl/Cmd+A: every region of the active channel layer (Signal and Background), in table order.
export function selectAllRegionIds(regions: ReadonlyArray<{ id: string; image_id: string }>, activeImageId: string | null): string[] {
  return regions.filter((r) => activeImageId === null || r.image_id === activeImageId).map((r) => r.id)
}

// Prompt 195 (KB-3, Alt+2 - ImageJ's `Select Next Lane`, planner default): the copy of ONE region one lane to its right. It is shifted along the image
// x axis by the region's own bounding width (so it sits just beside it), keeps its shape and angle, and is refused (null) when it would leave the image.
// Same geometry as an Alt-drag duplicate dropped there. The copy is always a Signal region (the caller creates it as one).
export const LANE_EDGE_EPSILON = 1e-6
export function laneCopyPlan(region: MovableRegion, imageWidth: number): { tool: AnnotationTool; geometry: AnnotationGeometry } | null {
  const box = computeBoundingBox(region.tool, region.geometry)
  const shift = box.maxX - box.minX
  if (!(shift > 0)) return null
  if (box.maxX + shift > imageWidth + LANE_EDGE_EPSILON) return null
  return { tool: region.tool, geometry: translateGeometry(region.tool, region.geometry, { x: shift, y: 0 }) }
}
