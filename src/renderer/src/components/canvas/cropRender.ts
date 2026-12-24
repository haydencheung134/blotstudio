import { polygonCornersFor, rectangleCorners, rotate, toRectangleShape, type RectHandle } from '../../../../shared/cropGeometry'
import type { AnnotationGeometry, AnnotationTool, Point, RectangleGeometry, RectilinearCropGeometry } from '../../../../shared/annotationTypes'

// §8.3.0 rev 3: lineCrop/twoLineRect now get the identical 8-handle set rectangle already had
// (via the §5.2 adapter) — no more separate taper/bound handle ids.
export type CropHandleId = RectHandle
export interface CropHandle {
  id: CropHandleId
  pos: Point
}

const HANDLE_VISIBLE_SIZE = 8 // px, screen space — §8.3.2's exact 8x8 handle spec
const HANDLE_HIT_SIZE = 12 // px, screen space — §8.3.2's exact 12x12 forgiving hit region

// §8.3.2: NW/NE/SE/SW corners + N/S/E/W edge midpoints, in the rectangle's own rotated frame.
// §8.3.0 rev 3: reused as-is for lineCrop/twoLineRect too, by converting through the §5.2
// adapter first (toRectangleShape) — one handle-position function for all three tools now.
export function getRectangleHandles(g: RectangleGeometry): CropHandle[] {
  const [nw, ne, se, sw] = rectangleCorners(g)
  const mid = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
  return [
    { id: 'NW', pos: nw },
    { id: 'N', pos: mid(nw, ne) },
    { id: 'NE', pos: ne },
    { id: 'E', pos: mid(ne, se) },
    { id: 'SE', pos: se },
    { id: 'S', pos: mid(se, sw) },
    { id: 'SW', pos: sw },
    { id: 'W', pos: mid(sw, nw) }
  ]
}

export function getHandlesFor(tool: AnnotationTool, geometry: AnnotationGeometry): CropHandle[] {
  const rectShape = tool === 'rectangle' ? (geometry as RectangleGeometry) : toRectangleShape(geometry as RectilinearCropGeometry)
  return getRectangleHandles(rectShape)
}

// §8.3.2: rotation used by cursorForHandle — every tool's live rotationDeg via toRectangleShape().
export function rotationDegFor(tool: AnnotationTool, geometry: AnnotationGeometry): number {
  if (tool === 'rectangle') return (geometry as RectangleGeometry).rotationDeg
  return toRectangleShape(geometry as RectilinearCropGeometry).rotationDeg
}

export function hitTestHandle(handles: CropHandle[], screenPoint: Point, renderScale: number, hitSizePx: number = HANDLE_HIT_SIZE): CropHandleId | null {
  const halfHit = (hitSizePx / 2) / renderScale
  for (const h of handles) {
    if (Math.abs(screenPoint.x - h.pos.x) <= halfHit && Math.abs(screenPoint.y - h.pos.y) <= halfHit) return h.id
  }
  return null
}

function strokePolygon(ctx: CanvasRenderingContext2D, corners: Point[], renderScale: number, color: string, dashed: boolean, opacity = 1): void {
  ctx.save()
  ctx.strokeStyle = color
  ctx.lineWidth = 1.5
  ctx.globalAlpha = opacity
  ctx.setLineDash(dashed ? [5, 4] : [])
  ctx.beginPath()
  corners.forEach((c, i) => {
    const x = c.x * renderScale
    const y = c.y * renderScale
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  })
  ctx.closePath()
  ctx.stroke()
  ctx.restore()
}

function drawHandleSquare(ctx: CanvasRenderingContext2D, pos: Point, renderScale: number): void {
  const x = pos.x * renderScale
  const y = pos.y * renderScale
  const half = HANDLE_VISIBLE_SIZE / 2
  ctx.save()
  ctx.fillStyle = '#ffffff'
  ctx.strokeStyle = '#2563eb'
  ctx.lineWidth = 1.5
  ctx.fillRect(x - half, y - half, HANDLE_VISIBLE_SIZE, HANDLE_VISIBLE_SIZE)
  ctx.strokeRect(x - half, y - half, HANDLE_VISIBLE_SIZE, HANDLE_VISIBLE_SIZE)
  ctx.restore()
}

// §8.3.0: Line Crop / 2-Line Rect first-drag visual — "thick line with feet," fixed screen-space
// size regardless of zoom (stroke/foot lengths are NOT multiplied by renderScale, only the
// endpoint positions are converted world->screen). Signals the drag defines length/angle only —
// thickness is determined afterward (Line Crop: automatically on release; 2-Line Rect: by the
// second drag).
export function drawThickLineWithFeet(ctx: CanvasRenderingContext2D, leftPoint: Point, rightPoint: Point, renderScale: number): void {
  const a = { x: leftPoint.x * renderScale, y: leftPoint.y * renderScale }
  const b = { x: rightPoint.x * renderScale, y: rightPoint.y * renderScale }
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len = Math.hypot(dx, dy) || 1
  const perp = { x: -dy / len, y: dx / len }
  const footHalf = 5 // 10px total, screen-space

  ctx.save()
  ctx.strokeStyle = '#2563eb'
  ctx.lineWidth = 3 // screen-space, not scaled
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(a.x, a.y)
  ctx.lineTo(b.x, b.y)
  ctx.stroke()

  for (const pt of [a, b]) {
    ctx.beginPath()
    ctx.moveTo(pt.x - perp.x * footHalf, pt.y - perp.y * footHalf)
    ctx.lineTo(pt.x + perp.x * footHalf, pt.y + perp.y * footHalf)
    ctx.stroke()
  }
  ctx.restore()
}

// §8.3.5 rev 7: corrected from an earlier build pass that anchored this to the top-LEFT corner
// (a mistake — it needed a large 34px gap purely to avoid colliding with the name bubble, which
// also sits top-left). The icon no longer shares a corner with the bubble, so it reuses the
// bubble's own NAME_BUBBLE_GAP_PX-equivalent 6px screen-space gap convention directly.
const LOCK_ICON_GAP_PX = 6

// Anchored to the crop's own top-RIGHT corner and rotated with it — the same rotated-corner
// approach as the name bubble (§8.3.9), just the opposite side, so the two never need
// special-case spacing to avoid overlapping. The icon's own bottom-left corner sits at this
// point, offset perpendicular-outward ("up" relative to the crop's own current angle) by
// LOCK_ICON_GAP_PX, then rotated by angleDeg around that same point. Returned in LOCAL
// (renderScale-applied) pixel space, and shared by both the draw call below and the click
// hit-test in useCropCanvasInteraction.ts, so the two are never computed two different ways.
export function lockIconAnchorLocal(tool: AnnotationTool, geometry: AnnotationGeometry, renderScale: number): { anchor: Point; angleDeg: number } {
  const corners = polygonCornersFor(tool, geometry) // [topLeft, topRight, botRight, botLeft]
  const topRightLocal = { x: corners[1].x * renderScale, y: corners[1].y * renderScale }
  const angleDeg = tool === 'rectangle' ? (geometry as RectangleGeometry).rotationDeg : toRectangleShape(geometry as RectilinearCropGeometry).rotationDeg
  const rad = (angleDeg * Math.PI) / 180
  const up = rotate({ x: 0, y: -1 }, rad)
  const anchor = { x: topRightLocal.x + up.x * LOCK_ICON_GAP_PX, y: topRightLocal.y + up.y * LOCK_ICON_GAP_PX }
  return { anchor, angleDeg }
}

// §8.3.5: 16x16 interactive icon (selected) / 10x10 badge (locked, unselected). Anchored to the
// crop's top-right corner (lockIconAnchorLocal above) and rotated with it, rather than a fixed
// axis-aligned bounding-box corner — so it stays glued to the crop's own top edge at any angle,
// the same way the name bubble does.
export function drawLockGlyph(ctx: CanvasRenderingContext2D, anchor: Point, angleDeg: number, locked: boolean, interactive: boolean): void {
  // Kept at 16/10 to match the click hit-region in useCropCanvasInteraction.ts (iconSize = 16).
  const size = interactive ? 16 : 10
  ctx.save()
  ctx.translate(anchor.x, anchor.y)
  ctx.rotate((angleDeg * Math.PI) / 180)
  // Local frame from here on: (0,0) is the icon's own bottom-left corner (the anchor), same
  // "transform-origin: bottom left" convention as the name bubble.
  const x = 0
  const y = -size
  ctx.globalAlpha = interactive ? 1 : 0.7
  // Opaque white chip behind the glyph so 🔒/🔓 stays legible over any image content.
  ctx.fillStyle = '#ffffff'
  ctx.strokeStyle = '#1a1a1a'
  ctx.lineWidth = 1
  ctx.fillRect(x, y, size, size)
  ctx.strokeRect(x, y, size, size)
  // Same 🔒 / 🔓 padlock emoji the My Figures toolbar and the crop card's lock control use.
  ctx.fillStyle = '#1a1a1a'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = `${Math.round(size * 0.72)}px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif`
  ctx.fillText(locked ? '🔒' : '🔓', x + size / 2, y + size / 2 + size * 0.06)
  ctx.restore()
}

// New: faint dotted rule-of-thirds gridlines, shown only while a crop's shape is actively being
// manipulated (drawn, resized, moved) — a common image-crop-tool convention to aid alignment
// mid-gesture. Interpolated along the polygon's own (possibly rotated) edges, not axis-aligned,
// so it stays correctly aligned at any rotation.
export function drawGridlines(ctx: CanvasRenderingContext2D, corners: Point[], renderScale: number): void {
  const [tl, tr, br, bl] = corners
  const lerp = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
  ctx.save()
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.6)'
  ctx.lineWidth = 1
  ctx.setLineDash([2, 3])
  for (const t of [1 / 3, 2 / 3]) {
    const top = lerp(tl, tr, t)
    const bottom = lerp(bl, br, t)
    ctx.beginPath()
    ctx.moveTo(top.x * renderScale, top.y * renderScale)
    ctx.lineTo(bottom.x * renderScale, bottom.y * renderScale)
    ctx.stroke()

    const left = lerp(tl, bl, t)
    const right = lerp(tr, br, t)
    ctx.beginPath()
    ctx.moveTo(left.x * renderScale, left.y * renderScale)
    ctx.lineTo(right.x * renderScale, right.y * renderScale)
    ctx.stroke()
  }
  ctx.restore()
}

export interface OverlayDrawState {
  tool: AnnotationTool
  geometry: AnnotationGeometry
  isLocked: boolean
  isOrphaned: boolean
  isSelected: boolean
  showHandles: boolean
}

// §8.3.0's "thick line with feet" (Line Crop's only drag, 2-Line Rect's first drag) vs. a live
// full-shape preview (Rectangle's drag, 2-Line Rect's AWAITING_SECOND_DIMENSION, once a live
// thickness is known). `opacity` drives §8.3.0's blink-caret while awaiting the second dimension.
export type DrawingPreview =
  | { kind: 'thickLine'; leftPoint: Point; rightPoint: Point }
  | { kind: 'shape'; tool: AnnotationTool; geometry: AnnotationGeometry; opacity?: number }

export function drawCropOverlay(
  ctx: CanvasRenderingContext2D,
  canvasWidth: number,
  canvasHeight: number,
  renderScale: number,
  items: OverlayDrawState[],
  preview: DrawingPreview | null,
  duplicateGhost: { tool: AnnotationTool; geometry: AnnotationGeometry } | null,
  gridPreview: { tool: AnnotationTool; geometry: AnnotationGeometry } | null
): void {
  ctx.clearRect(0, 0, canvasWidth, canvasHeight)

  for (const item of items) {
    const corners = polygonCornersFor(item.tool, item.geometry)
    const color = item.isOrphaned ? '#f97316' : item.isSelected ? '#2563eb' : item.isLocked ? '#f59e0b' : 'rgba(37, 99, 235, 0.55)'
    strokePolygon(ctx, corners, renderScale, color, false)

    if (item.showHandles && !item.isLocked) {
      for (const handle of getHandlesFor(item.tool, item.geometry)) {
        drawHandleSquare(ctx, handle.pos, renderScale)
      }
    }

    if (item.isLocked || item.isSelected) {
      const { anchor, angleDeg } = lockIconAnchorLocal(item.tool, item.geometry, renderScale)
      drawLockGlyph(ctx, anchor, angleDeg, item.isLocked, item.isSelected)
    }
  }

  // Faint dotted gridlines while a shape is actively being drawn/resized/moved — gone the
  // instant the gesture ends (this is only ever non-null mid-drag, per the interaction hook).
  if (gridPreview) {
    drawGridlines(ctx, polygonCornersFor(gridPreview.tool, gridPreview.geometry), renderScale)
  }

  if (preview) {
    if (preview.kind === 'thickLine') {
      drawThickLineWithFeet(ctx, preview.leftPoint, preview.rightPoint, renderScale)
    } else {
      strokePolygon(ctx, polygonCornersFor(preview.tool, preview.geometry), renderScale, '#2563eb', true, preview.opacity ?? 1)
    }
  }

  if (duplicateGhost) {
    strokePolygon(ctx, polygonCornersFor(duplicateGhost.tool, duplicateGhost.geometry), renderScale, '#16a34a', true) // §8.3.3: dashed export-green duplicate-drag ghost
  }
}
