import { polygonCornersFor } from '../../../../shared/cropGeometry'
import { drawGridlines, drawThickLineWithFeet, type DrawingPreview } from './cropRender'
import type { AnnotationGeometry, AnnotationTool, Point } from '../../../../shared/annotationTypes'
import type { QuantRole } from '../../../../shared/quantificationTypes'
import { contrastTextFor } from '../../../../shared/quantLayers'

// §8.9.6: quantification regions render at full visual weight, never muted the way ordinary
// figure crops are while this mode is active (ImageCanvas.tsx handles the crop side of that via
// a canvas-filter wrap around its own drawCropOverlay call — this module only ever draws at full
// strength). Same primary blue as the rest of this app's crop/handle language (§3.3) for the
// outline; the fill is the ONLY role cue (§8.9.6: "No outline-style distinction... confirmed
// explicitly during design") — Signal and Background share one outline treatment, differing only
// in this subtle fill tint and their badge's text label ("1" vs "BG (C1)" vs "BG", §8.9.7).
const REGION_STROKE = '#2563eb'
const SIGNAL_FILL = 'rgba(37, 99, 235, 0.14)'
const BACKGROUND_FILL = 'rgba(100, 116, 139, 0.18)'
const BADGE_BG = '#2563eb'
const BADGE_TEXT = '#ffffff'
const PREVIEW_STROKE = '#2563eb'
const DUPLICATE_GHOST_STROKE = '#16a34a' // §8.3.3's export-green duplicate-drag ghost, reused as-is

export interface QuantRegionDrawItem {
  id: string
  tool: AnnotationTool
  geometry: AnnotationGeometry
  role: QuantRole
  entryLabel: string
  isSelected: boolean
  // §8.9.13 (combined view) — the owning layer's channel colour, and how strongly to draw it (1 = engaged, dimmed for the
  // other layers). Absent = the single-layer look (blue, full strength).
  layerColor?: string
  alpha?: number
}

function strokeAndFillPolygon(
  ctx: CanvasRenderingContext2D,
  corners: Point[],
  renderScale: number,
  strokeColor: string,
  fillColor: string | null,
  lineWidth: number,
  dashed: boolean,
  glow: boolean
): void {
  ctx.save()
  ctx.beginPath()
  corners.forEach((c, i) => {
    const x = c.x * renderScale
    const y = c.y * renderScale
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  })
  ctx.closePath()
  if (fillColor) {
    ctx.fillStyle = fillColor
    ctx.fill()
  }
  if (glow) {
    ctx.shadowColor = strokeColor
    ctx.shadowBlur = 10
  }
  ctx.strokeStyle = strokeColor
  ctx.lineWidth = lineWidth
  ctx.setLineDash(dashed ? [5, 4] : [])
  ctx.stroke()
  ctx.restore()
}

// §8.9.6/§8.9.7: one small badge per region showing its Entry label, anchored near the shape's
// own top-left corner (polygonCornersFor's corners[0]) — a simpler, non-rotation-aware anchor
// than the crop lock icon/name bubble's own rotated-frame convention (§8.3.5/§8.3.9); acceptable
// here since the badge is a small read-only label, not an interactive/precision-anchored control.
function drawBadge(ctx: CanvasRenderingContext2D, topLeft: Point, renderScale: number, label: string, background = BADGE_BG, textColor = BADGE_TEXT): void {
  const x = topLeft.x * renderScale
  const y = topLeft.y * renderScale
  ctx.save()
  ctx.font = 'bold 11px system-ui, sans-serif'
  const paddingX = 5
  const height = 16
  const width = ctx.measureText(label).width + paddingX * 2
  const top = y - height - 3
  ctx.fillStyle = background
  ctx.fillRect(x, top, width, height)
  ctx.fillStyle = textColor
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.fillText(label, x + paddingX, top + height / 2 + 1)
  ctx.restore()
}

// Draws the committed region list (full weight, badges, role-tinted fill, selection glow) plus
// whichever live drag preview/ghost/gridlines the interaction hook currently reports — the same
// generic (tool, geometry)-only preview/gridPreview/duplicateGhost shapes useCropCanvasInteraction
// already produces for crop drawing, reused unchanged here since they carry no entity-specific
// data (§8.9.5/§8.9.9). Callers must NOT also pass these to drawCropOverlay while in Quantify
// mode, or the same live shape would be drawn twice.
export function drawQuantOverlay(
  ctx: CanvasRenderingContext2D,
  renderScale: number,
  items: QuantRegionDrawItem[],
  preview: DrawingPreview | null,
  duplicateGhosts: ReadonlyArray<{ tool: AnnotationTool; geometry: AnnotationGeometry }>,
  gridPreview: { tool: AnnotationTool; geometry: AnnotationGeometry } | null
): void {
  // Dimmed layers first, so the engaged layer's regions always paint on top of them.
  const ordered = [...items].sort((a, b) => (a.alpha ?? 1) - (b.alpha ?? 1))
  for (const item of ordered) {
    const corners = polygonCornersFor(item.tool, item.geometry)
    const fill = item.role === 'signal' ? SIGNAL_FILL : BACKGROUND_FILL
    const stroke = item.layerColor ?? REGION_STROKE
    ctx.save()
    ctx.globalAlpha = item.alpha ?? 1
    strokeAndFillPolygon(ctx, corners, renderScale, stroke, fill, item.isSelected ? 2.5 : 1.5, false, item.isSelected)
    drawBadge(ctx, corners[0], renderScale, item.entryLabel, item.layerColor ?? BADGE_BG, item.layerColor ? contrastTextFor(item.layerColor) : BADGE_TEXT)
    ctx.restore()
  }

  if (gridPreview) {
    drawGridlines(ctx, polygonCornersFor(gridPreview.tool, gridPreview.geometry), renderScale)
  }

  if (preview) {
    if (preview.kind === 'thickLine') {
      drawThickLineWithFeet(ctx, preview.leftPoint, preview.rightPoint, renderScale)
    } else {
      strokeAndFillPolygon(ctx, polygonCornersFor(preview.tool, preview.geometry), renderScale, PREVIEW_STROKE, null, 1.5, true, false)
    }
  }

  for (const ghost of duplicateGhosts) {
    strokeAndFillPolygon(ctx, polygonCornersFor(ghost.tool, ghost.geometry), renderScale, DUPLICATE_GHOST_STROKE, null, 1.5, true, false)
  }
}
