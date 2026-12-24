// §8.7.1 (rev 174) — image orientation algebra, shared by main (repository rewrite, decode) and
// renderer (UI). Pure: no DB, no sharp, no DOM.
//
// Encoding: orientation = mirror * 4 + quarterTurns — "take the stored file's pixels, mirror
// horizontally if mirror = 1, then rotate clockwise by quarterTurns x 90 degrees".
//
// Coordinates are continuous pixel-EDGE coordinates on a 0..W / 0..H grid (the same convention
// every annotation / MW-mark / quantification geometry already uses; checked against
// cropGeometry.ts's rectangleCorners and the rasteriser's `+ 0.5` pixel-centre sampling).

import type { AnnotationGeometry, AnnotationTool, Point, RectangleGeometry, RectilinearCropGeometry } from './annotationTypes'
import type { CropFrame } from './figureCellFrame'

export type OrientationOp = 'rotateCW' | 'rotateCCW' | 'flipH' | 'flipV'

// 'reset' (not a geometric op itself) returns an image to orientation 0; it is carried out as the
// sequence of real ops below so every coordinate goes through the same transforms.
export type OrientationRequest = OrientationOp | 'reset'

// Ops that undo `orientation` (back to the stored file's own orientation). Chosen so the common
// histories are undone by the SAME flip that made them, which keeps crop / figure-cell content
// exactly as it was: a single flipH or flipV is undone by itself (not by a 180-degree turn plus
// the other flip, which would leave crop content turned 180 degrees), and flipH followed by a
// rotation is undone by flipH plus the opposite rotation. Pixels, sizes and positions come back
// exactly for every orientation; only odd mixes of flipV with rotations can return a crop's
// internal reading direction turned 180 degrees (orientation alone does not record the history).
export function opsToReset(orientation: number): OrientationOp[] {
  const { mirror, quarterTurns } = decodeOrientation(orientation)
  if (mirror === 0) return Array.from({ length: quarterTurns }, () => 'rotateCCW' as const)
  if (quarterTurns === 0) return ['flipH']
  if (quarterTurns === 2) return ['flipV']
  return ['flipH', quarterTurns === 1 ? 'rotateCW' : 'rotateCCW']
}

export const ORIENTATION_OPS: readonly OrientationOp[] = ['rotateCW', 'rotateCCW', 'flipH', 'flipV']

// §8.3.4.1 — the shortest sequence of ops that takes an image from orientation `from` to `to`
// (breadth-first over the 8 states; every op is applied through the same transforms as the rotate /
// flip buttons, so everything on the image follows the picture). Empty when already equal.
export function opsBetween(from: number, to: number): OrientationOp[] {
  const start = encodeOrientation(decodeOrientation(from))
  const goal = encodeOrientation(decodeOrientation(to))
  if (start === goal) return []
  const queue: Array<{ state: number; ops: OrientationOp[] }> = [{ state: start, ops: [] }]
  const seen = new Set<number>([start])
  for (let head = 0; head < queue.length; head++) {
    const { state, ops } = queue[head]
    for (const op of ORIENTATION_OPS) {
      const next = applyOrientationOp(state, op)
      if (seen.has(next)) continue
      if (next === goal) return [...ops, op]
      seen.add(next)
      queue.push({ state: next, ops: [...ops, op] })
    }
  }
  return []
}

export interface OrientationParts {
  mirror: 0 | 1
  quarterTurns: 0 | 1 | 2 | 3
}

export function decodeOrientation(orientation: number): OrientationParts {
  const value = Number.isInteger(orientation) && orientation >= 0 && orientation < 8 ? orientation : 0
  return { mirror: value >= 4 ? 1 : 0, quarterTurns: (value % 4) as 0 | 1 | 2 | 3 }
}

export function encodeOrientation(parts: OrientationParts): number {
  return parts.mirror * 4 + parts.quarterTurns
}

// Operations on the current (m, q). Each is applied on top of whatever was already done.
export function applyOrientationOp(orientation: number, op: OrientationOp): number {
  const { mirror, quarterTurns } = decodeOrientation(orientation)
  switch (op) {
    case 'rotateCW':
      return encodeOrientation({ mirror, quarterTurns: ((quarterTurns + 1) % 4) as 0 | 1 | 2 | 3 })
    case 'rotateCCW':
      return encodeOrientation({ mirror, quarterTurns: ((quarterTurns + 3) % 4) as 0 | 1 | 2 | 3 })
    case 'flipH':
      return encodeOrientation({ mirror: (1 - mirror) as 0 | 1, quarterTurns: ((4 - quarterTurns) % 4) as 0 | 1 | 2 | 3 })
    case 'flipV':
      return encodeOrientation({ mirror: (1 - mirror) as 0 | 1, quarterTurns: ((6 - quarterTurns) % 4) as 0 | 1 | 2 | 3 })
  }
}

export function inverseOrientationOp(op: OrientationOp): OrientationOp {
  if (op === 'rotateCW') return 'rotateCCW'
  if (op === 'rotateCCW') return 'rotateCW'
  return op
}

export function opSwapsAxes(op: OrientationOp): boolean {
  return op === 'rotateCW' || op === 'rotateCCW'
}

export function orientationSwapsAxes(orientation: number): boolean {
  return decodeOrientation(orientation).quarterTurns % 2 === 1
}

// Stored-file size -> oriented size.
export function orientedSize(sourceWidth: number, sourceHeight: number, orientation: number): { width: number; height: number } {
  return orientationSwapsAxes(orientation) ? { width: sourceHeight, height: sourceWidth } : { width: sourceWidth, height: sourceHeight }
}

// Size after applying `op` to an image currently `width` x `height`.
export function sizeAfterOp(width: number, height: number, op: OrientationOp): { width: number; height: number } {
  return opSwapsAxes(op) ? { width: height, height: width } : { width, height }
}

// --- point / vector transforms, on the CURRENT width x height grid ---------------------------

export function transformPoint(op: OrientationOp, width: number, height: number, p: Point): Point {
  switch (op) {
    case 'rotateCW':
      return { x: height - p.y, y: p.x }
    case 'rotateCCW':
      return { x: p.y, y: width - p.x }
    case 'flipH':
      return { x: width - p.x, y: p.y }
    case 'flipV':
      return { x: p.x, y: height - p.y }
  }
}

export function transformVector(op: OrientationOp, v: Point): Point {
  switch (op) {
    case 'rotateCW':
      return { x: -v.y, y: v.x }
    case 'rotateCCW':
      return { x: v.y, y: -v.x }
    case 'flipH':
      return { x: -v.x, y: v.y }
    case 'flipV':
      return { x: v.x, y: -v.y }
  }
}

// Normalise to (-180, 180].
export function normaliseDegrees(deg: number): number {
  let value = ((deg % 360) + 360) % 360 // [0, 360)
  if (value > 180) value -= 360
  return value
}

function transformRectangle(op: OrientationOp, width: number, height: number, g: RectangleGeometry): RectangleGeometry {
  const centre = transformPoint(op, width, height, { x: g.x + g.width / 2, y: g.y + g.height / 2 })
  let rotationDeg: number
  if (op === 'rotateCW') rotationDeg = g.rotationDeg + 90
  else if (op === 'rotateCCW') rotationDeg = g.rotationDeg - 90
  else rotationDeg = -g.rotationDeg
  return {
    x: centre.x - g.width / 2,
    y: centre.y - g.height / 2,
    width: g.width,
    height: g.height,
    rotationDeg: normaliseDegrees(rotationDeg)
  }
}

// lineCrop / twoLineRect: map both points, halfWidth unchanged. flipH additionally SWAPS which
// mapped point is "left" (otherwise the left-to-right reading direction reverses, and the crop
// content comes out rotated 180 degrees instead of mirrored). Verified against deriveInitialFrame
// in scripts/verify-image-orientation.ts. (Rectangles do not need this: their negated rotationDeg
// already encodes the mirror, because the rectangle's local x axis is -L(x) under flipH.)
function transformRectilinear(op: OrientationOp, width: number, height: number, g: RectilinearCropGeometry): RectilinearCropGeometry {
  const left = transformPoint(op, width, height, g.leftPoint)
  const right = transformPoint(op, width, height, g.rightPoint)
  return op === 'flipH'
    ? { leftPoint: right, rightPoint: left, halfWidth: g.halfWidth }
    : { leftPoint: left, rightPoint: right, halfWidth: g.halfWidth }
}

export function transformGeometry(
  tool: AnnotationTool,
  geometry: AnnotationGeometry,
  op: OrientationOp,
  width: number,
  height: number
): AnnotationGeometry {
  return tool === 'rectangle'
    ? transformRectangle(op, width, height, geometry as RectangleGeometry)
    : transformRectilinear(op, width, height, geometry as RectilinearCropGeometry)
}

// figure_cells.crop_frame_json — same point transform; flipH swaps the two points' roles.
export function transformFrame(frame: CropFrame, op: OrientationOp, width: number, height: number): CropFrame {
  const left = transformPoint(op, width, height, frame.leftEdgeCenter)
  const right = transformPoint(op, width, height, frame.rightEdgeCenter)
  return op === 'flipH' ? { leftEdgeCenter: right, rightEdgeCenter: left } : { leftEdgeCenter: left, rightEdgeCenter: right }
}

// --- stored file <-> oriented space (decode-time) ---------------------------------------------

// Maps a point in the ORIENTED image back into the stored file's pixel space.
export function orientedPointToSource(orientation: number, sourceWidth: number, sourceHeight: number, p: Point): Point {
  const { mirror, quarterTurns } = decodeOrientation(orientation)
  let { width, height } = orientedSize(sourceWidth, sourceHeight, orientation)
  let point = p
  // Undo the clockwise turns: rotate counter-clockwise quarterTurns times.
  for (let i = 0; i < quarterTurns; i++) {
    point = transformPoint('rotateCCW', width, height, point)
    ;[width, height] = [height, width]
  }
  return mirror === 1 ? transformPoint('flipH', width, height, point) : point
}

// Axis-aligned rectangle in oriented space -> axis-aligned rectangle in stored-file space.
export function orientedRectToSource(
  orientation: number,
  sourceWidth: number,
  sourceHeight: number,
  rect: { left: number; top: number; width: number; height: number }
): { left: number; top: number; width: number; height: number } {
  const a = orientedPointToSource(orientation, sourceWidth, sourceHeight, { x: rect.left, y: rect.top })
  const b = orientedPointToSource(orientation, sourceWidth, sourceHeight, { x: rect.left + rect.width, y: rect.top + rect.height })
  return {
    left: Math.round(Math.min(a.x, b.x)),
    top: Math.round(Math.min(a.y, b.y)),
    width: Math.round(Math.abs(b.x - a.x)),
    height: Math.round(Math.abs(b.y - a.y))
  }
}

// Reference implementation on a plain grid (used by the verify script and as the spec of the
// decode step): oriented[y][x] for a source grid, mirror first, then rotate clockwise.
export function orientGrid<T>(grid: readonly (readonly T[])[], orientation: number): T[][] {
  const { mirror, quarterTurns } = decodeOrientation(orientation)
  let current: T[][] = grid.map((row) => (mirror === 1 ? [...row].reverse() : [...row]))
  for (let i = 0; i < quarterTurns; i++) {
    const h = current.length
    const w = current[0].length
    const next: T[][] = Array.from({ length: w }, () => new Array<T>(h))
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) next[x][h - 1 - y] = current[y][x]
    current = next
  }
  return current
}
