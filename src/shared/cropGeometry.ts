import type { AnnotationGeometry, AnnotationTool, Point, RectangleGeometry, RectilinearCropGeometry } from './annotationTypes'

export function distance(a: Point, b: Point): number { return Math.hypot(b.x - a.x, b.y - a.y) }
// §10.6.1 — Line/Arrow's own hit-test (a bounding-box test is meaningless for a near-zero-area
// shape). Same closest-point-on-segment projection mwMarkRender.ts's own (module-private) copy
// already uses for its connector-line hit-tests — kept as a second small copy here rather than
// importing across renderer modules for one pure geometry helper.
export function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lenSq = dx * dx + dy * dy
  if (lenSq === 0) return distance(p, a)
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq
  t = Math.max(0, Math.min(1, t))
  const proj = { x: a.x + t * dx, y: a.y + t * dy }
  return distance(p, proj)
}
export function rotate(point: Point, radians: number): Point {
  return { x: point.x * Math.cos(radians) - point.y * Math.sin(radians), y: point.x * Math.sin(radians) + point.y * Math.cos(radians) }
}

// §5.2 — converts lineCrop/twoLineRect's {leftPoint, rightPoint, halfWidth} shape to/from
// rectangle's {x, y, width, height, rotationDeg} shape, so both tools can reuse rectangle's
// corner computation and resize algorithms unchanged rather than a second parallel geometry path.
export function toRectangleShape(g: RectilinearCropGeometry): RectangleGeometry {
  let a = g.leftPoint
  let b = g.rightPoint
  let angleDeg = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI
  // Normalized to (-90, 90] — otherwise a line drawn "backwards" (right-to-left, or bottom-to-
  // top) produces an angle near ±180°, and since rectangleCorners()'s corner order is fixed in
  // the rectangle's own LOCAL frame (corners[0] is always local top-left), that rotation swaps
  // which SCREEN corner each index lands on: the name bubble (anchored to corners[0]) and lock
  // icon (anchored to corners[1]) would render at the wrong corner, upside down, even though the
  // crop's own visible outline looks identical either way (a rectangle is symmetric under 180°
  // rotation about its own centre). Swapping which endpoint anchors the rotation picks the other,
  // equivalent parameterization of the same physical line — this only affects the derived
  // RectangleGeometry returned here, never `g.leftPoint`/`g.rightPoint` themselves.
  if (angleDeg <= -90 || angleDeg > 90) {
    ;[a, b] = [b, a]
    angleDeg = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI
  }
  const length = distance(a, b)
  const cx = (a.x + b.x) / 2
  const cy = (a.y + b.y) / 2
  return { x: cx - length / 2, y: cy - g.halfWidth, width: length, height: g.halfWidth * 2, rotationDeg: angleDeg }
}

export function fromRectangleShape(rect: RectangleGeometry): RectilinearCropGeometry {
  const cx = rect.x + rect.width / 2
  const cy = rect.y + rect.height / 2
  const rad = (rect.rotationDeg * Math.PI) / 180
  const halfLen = rect.width / 2
  const d = { x: Math.cos(rad), y: Math.sin(rad) }
  return {
    leftPoint: { x: cx - d.x * halfLen, y: cy - d.y * halfLen },
    rightPoint: { x: cx + d.x * halfLen, y: cy + d.y * halfLen },
    halfWidth: rect.height / 2
  }
}

export function rectangleCorners(g: RectangleGeometry): Point[] {
  const center = { x: g.x + g.width / 2, y: g.y + g.height / 2 }; const rad = g.rotationDeg * Math.PI / 180
  return [{ x: -g.width / 2, y: -g.height / 2 }, { x: g.width / 2, y: -g.height / 2 }, { x: g.width / 2, y: g.height / 2 }, { x: -g.width / 2, y: g.height / 2 }].map((p) => {
    const r = rotate(p, rad); return { x: center.x + r.x, y: center.y + r.y }
  })
}
// §5.2.1 — no longer takes topFrac/bottomFrac: every shape is always its own full extent now
// (§5.1), so every tool's corners come from rectangleCorners(), just with a different
// geometry-to-rectangle-shape step first for lineCrop/twoLineRect.
export function polygonCornersFor(tool: AnnotationTool, geometry: AnnotationGeometry): Point[] {
  if (tool === 'rectangle') return rectangleCorners(geometry as RectangleGeometry)
  return rectangleCorners(toRectangleShape(geometry as RectilinearCropGeometry))
}
export function pointInPolygon(pt: Point, corners: Point[]): boolean {
  let inside = false
  for (let i = 0; i < corners.length; i += 1) { const j = (i + corners.length - 1) % corners.length; const a = corners[i]; const b = corners[j]; if ((a.y > pt.y) !== (b.y > pt.y) && pt.x < ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y) + a.x) inside = !inside }
  return inside
}
// §8.3.3 — merged: lineCrop and twoLineRect are the same shape now (§5.1), so one case covers both.
export function translateGeometry(tool: AnnotationTool, geometry: AnnotationGeometry, delta: Point): AnnotationGeometry {
  if (tool === 'rectangle') { const g = geometry as RectangleGeometry; return { ...g, x: g.x + delta.x, y: g.y + delta.y } }
  const g = geometry as RectilinearCropGeometry
  return { ...g, leftPoint: { x: g.leftPoint.x + delta.x, y: g.leftPoint.y + delta.y }, rightPoint: { x: g.rightPoint.x + delta.x, y: g.rightPoint.y + delta.y } }
}
// §8.5 — scales a geometry by independent per-axis factors, rotationDeg unchanged (only
// meaningful under the uniform-scale assumption spec's own text flags: a genuinely different
// aspect ratio between source/target can distort a ROTATED shape on propagation — an accepted,
// documented v1 limitation, not solved further here). `rectangle` scales x/y/width/height
// directly, per §8.5's own literal pseudocode; `lineCrop`/`twoLineRect` reuse the SAME §5.2
// adapter every other shared corner/resize algorithm already goes through (toRectangleShape ->
// scale that shape's own x/y/width/height -> fromRectangleShape) rather than inventing a second,
// parallel leftPoint/rightPoint/halfWidth scaling formula — spec's own pseudocode only spells out
// the rectangle-shape fields, so this is the most consistent extension of it.
export function scaleAnnotationGeometry(tool: AnnotationTool, geometry: AnnotationGeometry, scaleX: number, scaleY: number): AnnotationGeometry {
  if (tool === 'rectangle') {
    const g = geometry as RectangleGeometry
    return { x: g.x * scaleX, y: g.y * scaleY, width: g.width * scaleX, height: g.height * scaleY, rotationDeg: g.rotationDeg }
  }
  const rect = toRectangleShape(geometry as RectilinearCropGeometry)
  return fromRectangleShape({ x: rect.x * scaleX, y: rect.y * scaleY, width: rect.width * scaleX, height: rect.height * scaleY, rotationDeg: rect.rotationDeg })
}

export function computeBoundingBox(tool: AnnotationTool, geometry: AnnotationGeometry): { minX: number; maxX: number; minY: number; maxY: number } {
  const points = polygonCornersFor(tool, geometry); const xs = points.map((p) => p.x); const ys = points.map((p) => p.y); return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) }
}

// §8.3.0 — Line Crop's default halfWidth on release: proportional to the image's own size (2.5%
// of its shorter pixel dimension, i.e. 5% total thickness), not a fixed pixel value, so a
// freshly-drawn crop looks proportionally similar regardless of source resolution.
export const DEFAULT_HALFWIDTH_FRACTION = 0.025
export function defaultHalfWidthFor(imagePixelWidth: number, imagePixelHeight: number): number {
  return Math.min(imagePixelWidth, imagePixelHeight) * DEFAULT_HALFWIDTH_FRACTION
}

// §8.3.0 — 2-Line Rect's second drag: only the component of the mouse position perpendicular to
// the FIXED first-drag axis matters, so the angle inherited from the first drag can never change
// no matter which direction the second drag actually moves.
export function perpendicularHalfWidth(leftPoint: Point, rightPoint: Point, mouseWorld: Point): number {
  const dx = rightPoint.x - leftPoint.x
  const dy = rightPoint.y - leftPoint.y
  const len = Math.hypot(dx, dy)
  if (len === 0) return 0
  const perp = { x: -dy / len, y: dx / len }
  const mid = { x: (leftPoint.x + rightPoint.x) / 2, y: (leftPoint.y + rightPoint.y) / 2 }
  const v = { x: mouseWorld.x - mid.x, y: mouseWorld.y - mid.y }
  return Math.abs(v.x * perp.x + v.y * perp.y)
}

// §8.3.0/§8.3.2 — shared minimum size guard for drawing and resizing.
export const MIN_CROP_SIZE = 5

// §8.3.4 — paste/duplicate helpers: center a geometry at an absolute source-space point.
export function centerAtPoint(tool: AnnotationTool, geometry: AnnotationGeometry, targetCenter: Point): AnnotationGeometry {
  const bbox = computeBoundingBox(tool, geometry)
  const current = { x: (bbox.minX + bbox.maxX) / 2, y: (bbox.minY + bbox.maxY) / 2 }
  return translateGeometry(tool, geometry, { x: targetCenter.x - current.x, y: targetCenter.y - current.y })
}

// §8.3.4 — translation-only clamp so a paste stays visible; never resizes.
export function clampToImageBounds(tool: AnnotationTool, geometry: AnnotationGeometry, width: number, height: number): AnnotationGeometry {
  const bbox = computeBoundingBox(tool, geometry)
  let dx = 0
  let dy = 0
  if (bbox.minX < 0) dx = -bbox.minX
  if (bbox.maxX > width) dx = Math.min(dx, width - bbox.maxX)
  if (bbox.minY < 0) dy = -bbox.minY
  if (bbox.maxY > height) dy = Math.min(dy, height - bbox.maxY)
  return translateGeometry(tool, geometry, { x: dx, y: dy })
}

// §8.3.2 — Rectangle-only corner/edge resize handles.
export type RectCornerHandle = 'NW' | 'NE' | 'SE' | 'SW'
export type RectEdgeHandle = 'N' | 'S' | 'E' | 'W'
export type RectHandle = RectCornerHandle | RectEdgeHandle

const CORNER_OPPOSITE: Record<RectCornerHandle, RectCornerHandle> = { NW: 'SE', NE: 'SW', SE: 'NW', SW: 'NE' }
const CORNER_LOCAL_OFFSET: Record<RectCornerHandle, Point> = {
  NW: { x: -0.5, y: -0.5 },
  NE: { x: 0.5, y: -0.5 },
  SE: { x: 0.5, y: 0.5 },
  SW: { x: -0.5, y: 0.5 }
}
const EDGE_LOCAL_ANCHOR_UNIT: Record<RectEdgeHandle, Point> = {
  N: { x: 0, y: 0.5 },
  S: { x: 0, y: -0.5 },
  E: { x: -0.5, y: 0 },
  W: { x: 0.5, y: 0 }
}

// §8.3.2's Shift+corner fixed-aspect-ratio resize — `lockedAspectRatio`, when given, is
// `rect.width / rect.height` captured ONCE by the caller at drag start (a live-recomputed ratio
// would make the constraint slide as the shape itself changes size during the very drag it's
// constraining, per spec's own explicit reasoning) — this function itself stays stateless,
// exactly like every other call here. Width-driven: `candidateHeight = candidateWidth /
// lockedAspectRatio`, derived rather than independently dragged, so the anchor corner (opposite
// the dragged one) stays fixed exactly as an unmodified corner drag does. Undefined (the default)
// reproduces the exact prior free-resize behaviour byte-for-byte — this is a strict superset, not
// a parallel code path.
export function resizeRectangleByCorner(rect: RectangleGeometry, corner: RectCornerHandle, mouseWorldPos: Point, lockedAspectRatio?: number): RectangleGeometry {
  const cx = rect.x + rect.width / 2
  const cy = rect.y + rect.height / 2
  const rad = (rect.rotationDeg * Math.PI) / 180

  const anchorOffset = CORNER_LOCAL_OFFSET[CORNER_OPPOSITE[corner]]
  const anchorWorldDelta = rotate({ x: anchorOffset.x * rect.width, y: anchorOffset.y * rect.height }, rad)
  const anchorWorld = { x: cx + anchorWorldDelta.x, y: cy + anchorWorldDelta.y }

  const local = rotate({ x: mouseWorldPos.x - anchorWorld.x, y: mouseWorldPos.y - anchorWorld.y }, -rad)

  const newWidth = Math.max(MIN_CROP_SIZE, Math.abs(local.x))
  // Same MIN_CROP_SIZE floor applies to the derived height as to any other resize (spec's own
  // note) — reachable at the floor if lockedAspectRatio is large enough that width/ratio would
  // otherwise fall below it, same accepted "stops shrinking, doesn't invert" behaviour the floor
  // already has for free resize.
  const newHeight = lockedAspectRatio !== undefined ? Math.max(MIN_CROP_SIZE, newWidth / lockedAspectRatio) : Math.max(MIN_CROP_SIZE, Math.abs(local.y))

  const signX = local.x === 0 ? 1 : Math.sign(local.x)
  const signY = local.y === 0 ? 1 : Math.sign(local.y)
  const centerOffsetLocal = { x: (signX * newWidth) / 2, y: (signY * newHeight) / 2 }
  const centerWorldDelta = rotate(centerOffsetLocal, rad)
  const newCenter = { x: anchorWorld.x + centerWorldDelta.x, y: anchorWorld.y + centerWorldDelta.y }

  return {
    x: newCenter.x - newWidth / 2,
    y: newCenter.y - newHeight / 2,
    width: newWidth,
    height: newHeight,
    rotationDeg: rect.rotationDeg
  }
}

// §8.3.2 rev 7: N/S only now — height-only resize, never rotates. E/W moved to
// resizeRectangleByEdgeWithRotation below, which is no longer the same algorithm.
export type RectNSHandle = 'N' | 'S'
export type RectEWHandle = 'E' | 'W'

export function resizeRectangleByEdge(rect: RectangleGeometry, edge: RectNSHandle, mouseWorldPos: Point): RectangleGeometry {
  const cx = rect.x + rect.width / 2
  const cy = rect.y + rect.height / 2
  const rad = (rect.rotationDeg * Math.PI) / 180

  const anchorUnit = EDGE_LOCAL_ANCHOR_UNIT[edge]
  const anchorWorldDelta = rotate({ x: anchorUnit.x * rect.width, y: anchorUnit.y * rect.height }, rad)
  const anchorWorld = { x: cx + anchorWorldDelta.x, y: cy + anchorWorldDelta.y }

  const local = rotate({ x: mouseWorldPos.x - anchorWorld.x, y: mouseWorldPos.y - anchorWorld.y }, -rad)

  const newHeight = Math.max(MIN_CROP_SIZE, Math.abs(local.y))
  const newWidth = rect.width
  const signY = local.y === 0 ? 1 : Math.sign(local.y)
  const centerOffsetLocal = { x: 0, y: (signY * newHeight) / 2 }

  const centerWorldDelta = rotate(centerOffsetLocal, rad)
  const newCenter = { x: anchorWorld.x + centerWorldDelta.x, y: anchorWorld.y + centerWorldDelta.y }

  return { x: newCenter.x - newWidth / 2, y: newCenter.y - newHeight / 2, width: newWidth, height: newHeight, rotationDeg: rect.rotationDeg }
}

// §8.3.2 rev 7 — new: E/W now rotates too, matching lineCrop/twoLineRect's own E/W endpoint
// handles (§8.3.0). The opposite edge's midpoint is the anchor (fixed for the whole gesture, per
// the rectangle's angle AT DRAG START); the dragged edge's midpoint follows the mouse directly —
// no anchor-relative local-space projection, unlike every other resize function here — which is
// the exact same rule as lineCrop's leftPoint/rightPoint endpoint drag, deliberately reused so
// both produce identical emergent rotate+resize behaviour. height is unaffected.
export function resizeRectangleByEdgeWithRotation(rect: RectangleGeometry, edge: RectEWHandle, mouseWorldPos: Point): RectangleGeometry {
  const cx = rect.x + rect.width / 2
  const cy = rect.y + rect.height / 2
  const rad = (rect.rotationDeg * Math.PI) / 180 // angle AT DRAG START — anchorWorld below is fixed for the whole gesture

  const anchorUnit = EDGE_LOCAL_ANCHOR_UNIT[edge] // the OPPOSITE edge's midpoint
  const anchorWorldDelta = rotate({ x: anchorUnit.x * rect.width, y: anchorUnit.y * rect.height }, rad)
  const anchorWorld = { x: cx + anchorWorldDelta.x, y: cy + anchorWorldDelta.y }

  const draggedWorld = mouseWorldPos

  const newWidth = Math.max(MIN_CROP_SIZE, distance(anchorWorld, draggedWorld))
  const newCenter = { x: (anchorWorld.x + draggedWorld.x) / 2, y: (anchorWorld.y + draggedWorld.y) / 2 }

  // rotationDeg is, by construction (rectangleCorners, §5.2.1), the angle of the LOCAL +x axis —
  // which always points from the W edge to the E edge — relative to world +x. The vector from
  // whichever point is currently on the W side to whichever is on the E side directly IS that
  // angle, so no separate rotation formula is needed beyond picking the right vector direction.
  const newRotationRad =
    edge === 'E'
      ? Math.atan2(draggedWorld.y - anchorWorld.y, draggedWorld.x - anchorWorld.x) // anchor is W-side (fixed), dragged is E-side
      : Math.atan2(anchorWorld.y - draggedWorld.y, anchorWorld.x - draggedWorld.x) // edge === 'W' — anchor is E-side (fixed), dragged is W-side

  return {
    x: newCenter.x - newWidth / 2, // unrotated-frame convention (§5.2.1) — correct regardless of the new angle
    y: newCenter.y - rect.height / 2, // height unaffected, so this stays anchored to the ORIGINAL height
    width: newWidth,
    height: rect.height,
    rotationDeg: (newRotationRad * 180) / Math.PI
  }
}

// §10.6.1 (rev 207) — E/W handle of a BOX panel shape (Text Box, Rectangle, Oval): WIDTH ONLY. The opposite edge's midpoint is
// the anchor and stays put on screen; the pointer is projected onto the box's own x axis (the exact mirror of
// resizeRectangleByEdge's N/S, which is height-only), so the angle is unchanged and a rotated box resizes along its own axes.
// (resizeRectangleByEdgeWithRotation above is the CROP rectangle's rule — E/W swivels, like Line Crop's endpoints — and stays
// as it is; before this fix the canvas wrongly sent every panel shape's E/W handles to it.)
export function resizeRectangleByEdgeWidthOnly(rect: RectangleGeometry, edge: RectEWHandle, mouseWorldPos: Point): RectangleGeometry {
  const cx = rect.x + rect.width / 2
  const cy = rect.y + rect.height / 2
  const rad = (rect.rotationDeg * Math.PI) / 180

  const anchorUnit = EDGE_LOCAL_ANCHOR_UNIT[edge]
  const anchorWorldDelta = rotate({ x: anchorUnit.x * rect.width, y: anchorUnit.y * rect.height }, rad)
  const anchorWorld = { x: cx + anchorWorldDelta.x, y: cy + anchorWorldDelta.y }

  const local = rotate({ x: mouseWorldPos.x - anchorWorld.x, y: mouseWorldPos.y - anchorWorld.y }, -rad)

  const newWidth = Math.max(MIN_CROP_SIZE, Math.abs(local.x))
  const signX = local.x === 0 ? 1 : Math.sign(local.x)
  const centerWorldDelta = rotate({ x: (signX * newWidth) / 2, y: 0 }, rad)
  const newCenter = { x: anchorWorld.x + centerWorldDelta.x, y: anchorWorld.y + centerWorldDelta.y }

  return { x: newCenter.x - newWidth / 2, y: newCenter.y - rect.height / 2, width: newWidth, height: rect.height, rotationDeg: rect.rotationDeg }
}

// §10.6.1 (rev 207) — all eight handles of a BOX panel shape in one pure function: corners change both dimensions, N/S height
// only, E/W width only; the angle never changes and the anchor (opposite corner / edge midpoint) does not move on screen.
// Line / Arrow are NOT box shapes: they keep their two endpoint handles (resizeRectangleByEdgeWithRotation) and never come here.
export function resizeBoxShapeByHandle(rect: RectangleGeometry, handle: RectHandle, mouseWorldPos: Point): RectangleGeometry {
  if (handle === 'N' || handle === 'S') return resizeRectangleByEdge(rect, handle, mouseWorldPos)
  if (handle === 'E' || handle === 'W') return resizeRectangleByEdgeWidthOnly(rect, handle, mouseWorldPos)
  return resizeRectangleByCorner(rect, handle, mouseWorldPos)
}

// §8.3.0/§8.3.2 — resize of a lineCrop/twoLineRect by one of its handles, extracted from
// useCropCanvasInteraction's computeHandleResult so it can be tested without React. W/E move the
// matching endpoint directly; corners and N/S go through the §5.2 rectangle adapter.
export type LineShapeHandle = 'W' | 'E' | RectCornerHandle | RectNSHandle
const LINE_CORNERS: readonly string[] = ['NW', 'NE', 'SE', 'SW']

export function resizeLineShapeByHandle(g: RectilinearCropGeometry, handle: LineShapeHandle, world: Point, shiftHeld: boolean): { geometry?: RectilinearCropGeometry } {
  if (handle === 'W') {
    if (distance(world, g.rightPoint) < MIN_CROP_SIZE) return {}
    return { geometry: { ...g, leftPoint: world } }
  }
  if (handle === 'E') {
    if (distance(g.leftPoint, world) < MIN_CROP_SIZE) return {}
    return { geometry: { ...g, rightPoint: world } }
  }
  const rectShape = toRectangleShape(g)
  const resized = LINE_CORNERS.includes(handle)
    ? resizeRectangleByCorner(rectShape, handle as RectCornerHandle, world, shiftHeld ? rectShape.width / rectShape.height : undefined)
    : resizeRectangleByEdge(rectShape, handle as RectNSHandle, world)
  // toRectangleShape normalises a backwards-drawn line (right-to-left / bottom-to-top) to an angle in
  // (-90, 90], and fromRectangleShape returns points in that normalised order. Restore the DRAWN order so a
  // resize never exchanges leftPoint/rightPoint (row 11b): figure-cell frames derive their left-to-right
  // direction from the stored order (figureCellFrame.ts). The resize keeps the rectangle's rotation, so the
  // new direction is either the old one or exactly opposite; the dot product tells which.
  const next = fromRectangleShape(resized)
  const before = { x: g.rightPoint.x - g.leftPoint.x, y: g.rightPoint.y - g.leftPoint.y }
  const after = { x: next.rightPoint.x - next.leftPoint.x, y: next.rightPoint.y - next.leftPoint.y }
  if (before.x * after.x + before.y * after.y < 0) return { geometry: { ...next, leftPoint: next.rightPoint, rightPoint: next.leftPoint } }
  return { geometry: next }
}

// §8.3.2 — rotation-aware cursor selection for the 8 resize handles.
const HANDLE_BASE_ANGLE: Record<RectHandle, number> = { NW: 315, N: 0, NE: 45, E: 90, SE: 135, S: 180, SW: 225, W: 270 }
const CURSOR_BY_NEAREST_45: Record<number, string> = {
  0: 'ns-resize',
  45: 'nesw-resize',
  90: 'ew-resize',
  135: 'nwse-resize'
}

export function cursorForHandle(handleId: RectHandle, rotationDeg: number): string {
  const effectiveAngle = (HANDLE_BASE_ANGLE[handleId] + rotationDeg) % 360
  const nearest45 = (Math.round(effectiveAngle / 45) * 45) % 180
  return CURSOR_BY_NEAREST_45[nearest45] ?? 'ns-resize'
}

// §5.3 — MW-mark inclusion ("green connector"). Duck-typed on just the two fields each caller
// actually has (a mark row and an annotation row/live-geometry pair), so neither this module nor
// its callers need to import mw_marks' or annotations' full row shapes.
export interface MarkPositionLike {
  position: Point
}
export interface AnnotationLike {
  tool: AnnotationTool
  geometry: AnnotationGeometry
}

// Returns the mark's position as a fraction (0=one edge, 1=the other) along the annotation's
// perpendicular width, or null if the mark falls outside the shape entirely. Factored out from
// isMarkConnected so figure rendering (§8.4.1, not built yet) can reuse the exact same position
// math, not just the pass/fail boolean. Only `rectangle` uses the simpler point-in-polygon
// fallback (always 0.5) — MW marks are a lineCrop/twoLineRect-oriented concept in practice.
export function markFrac(mark: MarkPositionLike, annotation: AnnotationLike): number | null {
  if (annotation.tool === 'rectangle') {
    return pointInPolygon(mark.position, polygonCornersFor(annotation.tool, annotation.geometry)) ? 0.5 : null
  }

  const g = annotation.geometry as RectilinearCropGeometry
  const dx = g.rightPoint.x - g.leftPoint.x
  const dy = g.rightPoint.y - g.leftPoint.y
  const len = Math.hypot(dx, dy)
  if (len === 0) return null
  const d = { x: dx / len, y: dy / len }
  const perp = { x: -d.y, y: d.x }

  const vx = mark.position.x - g.leftPoint.x
  const vy = mark.position.y - g.leftPoint.y
  const localX = vx * d.x + vy * d.y
  const localY = vx * perp.x + vy * perp.y

  if (localX < 0 || localX > len) return null
  if (localY < -g.halfWidth || localY > g.halfWidth) return null

  return (localY + g.halfWidth) / (2 * g.halfWidth)
}

// Simplified: with top_frac/bottom_frac removed (§5.1), every shape is always its own full
// extent, so a non-null frac (which already only returns non-null for a point genuinely inside
// the shape) is sufficient on its own — no separate frac-range check needed.
export function isMarkConnected(mark: MarkPositionLike, annotation: AnnotationLike): boolean {
  return markFrac(mark, annotation) !== null
}
