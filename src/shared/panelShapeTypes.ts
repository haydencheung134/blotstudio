// §10.6 — panel_shapes: floating shapes positioned freely in panel-pixel space, independent of
// figure_cells entirely. Deliberately NOT named "annotations" — that name is already taken by a
// completely unrelated table (§5, a crop region on a source image in Upload-and-Label).

// §10.6.1 (row 45) — widened from just 'rectangle'. 'textBox' is included now even though row 45
// itself only builds 'oval'/'line'/'arrow' — see schema.ts's own rev-9 migration comment for why.
// §10.6.2 (rev 224): 'chart' - the Quantify bar chart as a floating, live-linked object; its settings live in style_json under `chart`.
export type PanelShapeType = 'rectangle' | 'oval' | 'line' | 'arrow' | 'textBox' | 'chart'

// §10.6.1 (row 46) — Text Box's own text formatting fields, reusing figureCellStyle.ts's own
// existing type names directly (FontFamily/FontWeight/FontStyleValue/TextDecorationValue/
// TextAlign/VerticalAlign/VerticalScript/VerticalScriptRange) rather than redeclaring
// structurally-identical unions a second time — same "one definition, not two" principle that
// file's own header comment already establishes for VerticalAlign/VerticalScript. Deliberately NOT
// a second angle/rotation field — a Text Box's text always rotates together with the shape's own
// rotation_deg (the SAME field every other shape type already has), never independently. Also
// deliberately NOT CellBorders — a Text Box's border/fill reuse this interface's own EXISTING
// single borderColor/borderThickness/borderDashed/fill/cornerRadius fields below, unchanged.
import type { FontFamily, FontStyleValue, FontWeight, TextAlign, TextDecorationValue, VerticalAlign, VerticalScript, VerticalScriptRange } from './figureCellStyle'
import { DEFAULT_CELL_STYLE } from './figureCellStyle'
import type { ResolvedChart } from './chartTypes'
export type { FontFamily, FontStyleValue, FontWeight, TextAlign, TextDecorationValue, VerticalAlign, VerticalScript, VerticalScriptRange }

// Same field names/semantics as CellBorderEdge's own color/thickness/dashed (§4.1) — deliberate
// naming consistency, not a new convention. cornerRadius/fill are new, no existing precedent.
export interface PanelShapeStyle {
  borderColor: string
  borderThickness: number
  borderDashed: boolean
  cornerRadius: number
  fill: string | null
  // §10.6.1 (row 46) — Text Box only; meaningless (and never read) for every other shape type,
  // same convention as cornerRadius/fill already being meaningless for Line/Arrow.
  textFontSize: number
  textFontFamily: FontFamily
  textFontWeight: FontWeight
  textFontStyle: FontStyleValue
  textDecoration: TextDecorationValue
  textVerticalScript: VerticalScript
  textVerticalScriptRanges: VerticalScriptRange[]
  textColor: string
  textAlign: TextAlign
  textVerticalAlign: VerticalAlign
  // §10.6.1 (rev 204) — Text Box only. true (the default, and what an old row without the key means) wraps lines at the box
  // width; false = no automatic wrapping, hard newlines only (text may run past the box; alignment stays relative to the box).
  wrapText: boolean
  // Spec Rev 338 FE-4 (Prompt 309): Arrow only - the head's size in percent of today's head (100 = Medium = the size every arrow had before, so an old row
  // without the key draws exactly as before). `Arrow head` in the Shapes tab: Small 60, Medium 100, Large 160, or any number from 20 to 400.
  arrowHeadSize?: number
}

export const DEFAULT_PANEL_SHAPE_STYLE: PanelShapeStyle = {
  borderColor: '#000000',
  borderThickness: 2,
  borderDashed: false,
  cornerRadius: 0,
  fill: null,
  // Mirrors DEFAULT_CELL_STYLE exactly (§10.6.1's own explicit requirement) for every text field
  // that has a same-named or directly-corresponding CellStyle default.
  textFontSize: DEFAULT_CELL_STYLE.fontSize,
  textFontFamily: DEFAULT_CELL_STYLE.fontFamily,
  textFontWeight: DEFAULT_CELL_STYLE.fontWeight,
  textFontStyle: DEFAULT_CELL_STYLE.fontStyle,
  textDecoration: DEFAULT_CELL_STYLE.textDecoration,
  textVerticalScript: DEFAULT_CELL_STYLE.verticalScript,
  textVerticalScriptRanges: [],
  textColor: DEFAULT_CELL_STYLE.color,
  textAlign: DEFAULT_CELL_STYLE.textAlign,
  textVerticalAlign: DEFAULT_CELL_STYLE.verticalAlign,
  wrapText: true
}

// §10.6.1 (row 46) — adapts a PanelShapeStyle's own text* fields into the narrow structural shape
// figureCellStyle.ts's shared layoutTextLines expects (ShapeTextLayoutStyle) — the SAME primitive
// drawCellText itself is built on, reused here rather than a second parallel implementation. See
// FigureGridCanvas.tsx's drawShapeText and figureExport.ts's drawPanelShapeTextSvg/Canvas, the
// three on-screen/SVG/PNG call sites that all funnel through this one adapter.
export function panelShapeTextLayoutStyle(style: PanelShapeStyle): {
  fontSize: number
  fontFamily: FontFamily
  fontWeight: FontWeight
  fontStyle: FontStyleValue
  textAlign: TextAlign
  verticalAlign: VerticalAlign
  verticalScript: VerticalScript
  verticalScriptRanges: VerticalScriptRange[]
  wrap: boolean
} {
  return {
    fontSize: style.textFontSize,
    fontFamily: style.textFontFamily,
    fontWeight: style.textFontWeight,
    fontStyle: style.textFontStyle,
    textAlign: style.textAlign,
    verticalAlign: style.textVerticalAlign,
    verticalScript: style.textVerticalScript,
    verticalScriptRanges: style.textVerticalScriptRanges,
    // the ONE shared layout (layoutTextLines) wraps at the box width only when this is true
    wrap: style.wrapText !== false
  }
}

// Same defaults-merge convention as figureCellStyle.ts's own parseCellStyle — a partial/legacy
// style_json still resolves every field to a real value.
export function parsePanelShapeStyle(styleJson: string): PanelShapeStyle {
  try {
    const parsed = JSON.parse(styleJson) as Partial<PanelShapeStyle>
    return { ...DEFAULT_PANEL_SHAPE_STYLE, ...parsed }
  } catch {
    return DEFAULT_PANEL_SHAPE_STYLE
  }
}

export interface PanelShapeRow {
  id: string
  panel_id: string
  shape_type: PanelShapeType
  x: number
  y: number
  width: number
  height: number
  rotation_deg: number
  style_json: string
  created_at: string
  // §10.6.1 (row 45's schema change, row 46's own feature) — NULL for every non-textBox shape,
  // always; the textBox's own plain-text content otherwise. Same naming convention as
  // figure_cells.text_value.
  text_value: string | null
  // §10.6.2 - attached by main on every read of a panel (never stored): what a `chart` shape draws and shows right now. Undefined for every
  // other shape type, and for a chart whose settings are unusable.
  resolvedChart?: ResolvedChart | null
}

// §10.6's PanelShapeStyle note: cornerRadius is clamped to at most half the shape's own shorter
// side, so a large radius can never invert into a bowtie/self-intersecting path. Used both by the
// style panel's live input clamp AND defensively again at every draw call site (on-screen/SVG/PNG)
// — a shape resized smaller after a large radius was set must never re-produce that self-
// intersecting path just because the panel wasn't the thing that changed it.
export function clampPanelShapeCornerRadius(width: number, height: number, cornerRadius: number): number {
  return Math.max(0, Math.min(cornerRadius, width / 2, height / 2))
}

// §10.6.1 — Arrow's own arrowhead: a filled triangle at the END point, pointing along the line's
// own start->end direction. Points are END-RELATIVE (tip at local (0,0), base further back along
// local -x) — every render call site (on-screen/PNG canvas, already translated+rotated into the
// shape's own frame; SVG, drawn in the shape's own UNROTATED frame then rotated via the same
// `rotate(deg, cx, cy)` transform every other panel shape already uses) just adds its own END
// position, so this one formula can never visually diverge between the three surfaces. Scaled off
// borderThickness, clamped to a sane min/max so a very thin or very thick line still gets a
// legible, not comically huge/tiny, arrowhead — exact factor not specified by the request, chosen
// to look visually reasonable.
export interface ArrowheadTriangle {
  tip: { x: number; y: number }
  base1: { x: number; y: number }
  base2: { x: number; y: number }
}

// FE-4: the `Arrow head` presets (percent of the Medium head) and the number's range.
export const ARROW_HEAD_PRESETS = [
  { key: 'small', label: 'Small', size: 60 },
  { key: 'medium', label: 'Medium', size: 100 },
  { key: 'large', label: 'Large', size: 160 }
] as const
export const ARROW_HEAD_SIZE_DEFAULT = 100
export const ARROW_HEAD_SIZE_MIN = 20
export const ARROW_HEAD_SIZE_MAX = 400

// The stored size as a usable percent: absent / unreadable = Medium (100), clamped to the range.
export function arrowHeadSizeOf(style: Pick<PanelShapeStyle, 'arrowHeadSize'> | null | undefined): number {
  const v = style?.arrowHeadSize
  if (typeof v !== 'number' || !Number.isFinite(v)) return ARROW_HEAD_SIZE_DEFAULT
  return Math.max(ARROW_HEAD_SIZE_MIN, Math.min(ARROW_HEAD_SIZE_MAX, v))
}

export function arrowheadTriangle(borderThickness: number, headSizePct: number = ARROW_HEAD_SIZE_DEFAULT): ArrowheadTriangle {
  // FE-4: the size scales today's head; 100 multiplies by exactly 1, so Medium keeps the old geometry to the bit
  const scale = headSizePct === ARROW_HEAD_SIZE_DEFAULT ? 1 : Math.max(ARROW_HEAD_SIZE_MIN, Math.min(ARROW_HEAD_SIZE_MAX, headSizePct)) / 100
  let length = Math.max(10, Math.min(28, borderThickness * 4)) * scale
  let width = length * 0.7
  // §10.6.1 (rev 204): the head's base is never narrower than the stroke, so the shaft always tucks inside the head and the
  // arrow stays pointy. Normal thicknesses keep today's size exactly; a very thick stroke scales the head up with it.
  if (width < borderThickness) {
    width = borderThickness
    length = width / 0.7
  }
  return {
    tip: { x: 0, y: 0 },
    base1: { x: -length, y: width / 2 },
    base2: { x: -length, y: -width / 2 }
  }
}

// A butt-capped stroke may poke at most this far into the head, so no seam shows between shaft and head.
export const ARROW_SHAFT_OVERLAP = 0.5

// The x at which an arrow's shaft stroke ENDS: the head's BASE (plus the tiny overlap), never the tip, so the shaft's blunt end
// cannot show past the head. `startX` < `endX` (the tip sits exactly at `endX`); a shaft shorter than the head collapses to
// the start. ONE helper for the on-screen canvas, the SVG export and the PNG export.
export function arrowShaftEndX(startX: number, endX: number, borderThickness: number, headSizePct: number = ARROW_HEAD_SIZE_DEFAULT): number {
  const headLength = -arrowheadTriangle(borderThickness, headSizePct).base1.x
  return Math.max(startX, endX - headLength + ARROW_SHAFT_OVERLAP)
}

// §10.6.1 (rev 204): while a Text Box is in edit mode its COMMITTED text is not drawn on the canvas (the edit overlay shows
// the live text); every other shape, and the container fill/border, draw as usual. Redrawn on commit / cancel.
export function shapeTextToDraw(shapeId: string, committedText: string | null, editingShapeId: string | null): string | null {
  return editingShapeId !== null && editingShapeId === shapeId ? null : committedText
}

export interface PanelShapeGeometry {
  x: number
  y: number
  width: number
  height: number
  rotation_deg: number
}

// §10.6's rotation handle — "a small circular glyph on a short connecting line above the shape's
// own top-center edge... rotating together with the shape." In the shape's own LOCAL (unrotated)
// frame, top-center sits at (0, -height/2); the handle sits further out along local -y by a fixed
// screen-space gap. Rotated into world/panel space by the shape's current rotation_deg, matching
// the same translate/rotate-around-center convention every other rotated element in this module
// uses (rotationPivot, §10.7.7/§6.6).
export const PANEL_SHAPE_ROTATION_HANDLE_GAP_PX = 24

export function panelShapeRotationHandlePosition(shape: PanelShapeGeometry, renderScale: number): { x: number; y: number } {
  const cx = shape.x + shape.width / 2
  const cy = shape.y + shape.height / 2
  const rad = (shape.rotation_deg * Math.PI) / 180
  // Local "up" from top-center, offset further up by the fixed screen-space gap (converted to
  // logical/panel-space units by dividing out renderScale, so the gap stays a constant SCREEN
  // distance regardless of zoom — matching lockIconAnchorLocal's own screen-space gap convention).
  const localUpLen = shape.height / 2 + PANEL_SHAPE_ROTATION_HANDLE_GAP_PX / renderScale
  const dx = Math.sin(rad) * localUpLen
  const dy = -Math.cos(rad) * localUpLen
  return { x: cx + dx, y: cy + dy }
}

// Inverse of the rotation handle's own position formula above: given the shape's center and the
// pointer's current world/panel-space position, what rotation_deg would place the handle exactly
// there? rawAngle = atan2(pointer - center) is the STANDARD screen-space angle (0 = +x/"east", 90
// = +y/"south", since y increases downward); rotation_deg is defined (rectangleCorners, §5.2.1) as
// the LOCAL +x axis's angle relative to world +x. The handle's own local direction is (0,-1)
// ("up"), which after rotating by rad points at (sin(rad), -cos(rad)) — solving for rad such that
// this equals the pointer's own direction gives rad = rawAngle + 90°. Verified: pointer directly
// above center (rawAngle=-90°) -> rotation_deg=0 (handle sits at "up" when unrotated, correct);
// pointer directly right of center (rawAngle=0°) -> rotation_deg=90 (handle sits at "right" when
// rotated a quarter-turn, correct).
export function rotationDegFromPointer(center: { x: number; y: number }, pointer: { x: number; y: number }): number {
  const rawAngleDeg = (Math.atan2(pointer.y - center.y, pointer.x - center.x) * 180) / Math.PI
  return rawAngleDeg + 90
}
