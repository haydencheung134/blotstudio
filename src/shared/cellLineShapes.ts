// Prompt 180 (SH-1, SH-2) - the stroked Trend Shapes: curly brace, plain square bracket, square bracket with an outward centre tick, each in
// four orientations (the side the shape OPENS to). One geometry function feeds every surface: it returns an SVG path `d` in the cell's own
// coordinates at the shape's REAL size, used as <path d> in the SVG export and as `new Path2D(d)` on screen and in the PNG export.
// Nothing is ever drawn under a non-uniform scale, so the line weight is the same at the ends and the middle however far the shape is stretched.
// "Stretching changes only the length": the leg / curl / tick sizes are fixed; only the straight runs along the length grow.
import type { CellPixelRect } from './figureLayout'

export type LineShapeKind = 'brace' | 'bracket' | 'bracketTick'
export type LineShapeOpening = 'down' | 'up' | 'left' | 'right'

export const LINE_CELL_SHAPE_TYPES = [
  'braceOpenDown',
  'braceOpenUp',
  'braceOpenLeft',
  'braceOpenRight',
  'bracketOpenDown',
  'bracketOpenUp',
  'bracketOpenLeft',
  'bracketOpenRight',
  'bracketTickOpenDown',
  'bracketTickOpenUp',
  'bracketTickOpenLeft',
  'bracketTickOpenRight'
] as const
export type LineCellShapeType = (typeof LINE_CELL_SHAPE_TYPES)[number]

// SH-2: 1 pt in figure units (the figure is 96 units per inch, so 1 pt = 96 / 72). User decision 2026-12-07: "Fixed 1 pt".
export const LINE_SHAPE_WEIGHT = 96 / 72
// Fixed sizes across the length axis (figure units), independent of how far the shape is stretched.
export const BRACKET_LEG = 6 // a bracket's end legs
export const BRACKET_TICK = 6 // the centre tick, pointing away from the opening
export const BRACE_CURL = 5 // a brace's end curl and centre cusp depth (each side of the spine)
// Along the length the shape stops half a line weight plus 1 unit short of the cell's edges, so the cell clip never shaves a stroke end and
// two shapes in adjacent cells do not touch.
export const LINE_SHAPE_END_INSET = LINE_SHAPE_WEIGHT / 2 + 1

export function isLineCellShapeType(value: string | null | undefined): value is LineCellShapeType {
  return value !== null && value !== undefined && (LINE_CELL_SHAPE_TYPES as readonly string[]).includes(value)
}

export function lineShapeParts(shapeType: LineCellShapeType): { kind: LineShapeKind; opening: LineShapeOpening } {
  const kind: LineShapeKind = shapeType.startsWith('bracketTick') ? 'bracketTick' : shapeType.startsWith('bracket') ? 'bracket' : 'brace'
  const opening = shapeType.slice(shapeType.indexOf('Open') + 4).toLowerCase() as LineShapeOpening
  return { kind, opening }
}

export function lineShapeLabel(shapeType: LineCellShapeType): string {
  const { kind, opening } = lineShapeParts(shapeType)
  const name = kind === 'brace' ? 'Curly brace' : kind === 'bracket' ? 'Square bracket' : 'Square bracket with tick'
  return `${name}, opening ${opening}`
}

// One path command in the cell's coordinates. Q carries its control point then its end point.
export type LinePathCommand = { op: 'M' | 'L'; x: number; y: number } | { op: 'Q'; cx: number; cy: number; x: number; y: number }

export interface LineShapeGeometry {
  commands: LinePathCommand[]
  d: string
  // The stroke's join and cap for every surface (SVG attributes / canvas lineJoin / lineCap).
  lineJoin: 'miter' | 'round'
  lineCap: 'butt'
}

type Canon = { op: 'M' | 'L'; u: number; v: number } | { op: 'Q'; cu: number; cv: number; u: number; v: number }

// The shape in its own frame: u runs along the length (0..L), v across it, the spine at v = 0, the opening at +v.
function canonicalCommands(kind: LineShapeKind, length: number): Canon[] {
  const u0 = 0
  const u1 = length
  const uc = length / 2
  if (kind === 'brace') {
    const q = Math.max(0, Math.min(BRACE_CURL, length / 4)) // a very short brace shrinks its curls so the path never folds back
    return [
      { op: 'M', u: u0, v: q },
      { op: 'Q', cu: u0, cv: 0, u: u0 + q, v: 0 },
      { op: 'L', u: uc - q, v: 0 },
      { op: 'Q', cu: uc, cv: 0, u: uc, v: -q },
      { op: 'Q', cu: uc, cv: 0, u: uc + q, v: 0 },
      { op: 'L', u: u1 - q, v: 0 },
      { op: 'Q', cu: u1, cv: 0, u: u1, v: q }
    ]
  }
  const legs: Canon[] = [
    { op: 'M', u: u0, v: BRACKET_LEG },
    { op: 'L', u: u0, v: 0 },
    { op: 'L', u: u1, v: 0 },
    { op: 'L', u: u1, v: BRACKET_LEG }
  ]
  if (kind === 'bracket') return legs
  return [...legs, { op: 'M', u: uc, v: 0 }, { op: 'L', u: uc, v: -BRACKET_TICK }]
}

// The shape's extent across its length, [min, max] in v (used to centre it in the cell).
export function lineShapeDepthRange(kind: LineShapeKind, length: number): [number, number] {
  if (kind === 'brace') {
    const q = Math.max(0, Math.min(BRACE_CURL, length / 4))
    return [-q, q]
  }
  return [kind === 'bracketTick' ? -BRACKET_TICK : 0, BRACKET_LEG]
}

function fmt(n: number): string {
  const r = Math.round(n * 1000) / 1000
  return Object.is(r, -0) ? '0' : String(r)
}

export function lineCellShapeGeometry(rect: CellPixelRect, shapeType: LineCellShapeType): LineShapeGeometry {
  const { kind, opening } = lineShapeParts(shapeType)
  const horizontal = opening === 'down' || opening === 'up'
  const along = horizontal ? rect.width : rect.height
  const length = Math.max(0, along - 2 * LINE_SHAPE_END_INSET)
  const [vMin, vMax] = lineShapeDepthRange(kind, length)
  const vMid = (vMin + vMax) / 2
  // +v (the opening) points down / up / left / right on the page; the shape's depth range is centred on the cell's middle across its length.
  const sign = opening === 'down' || opening === 'right' ? 1 : -1
  const map = (u: number, v: number): { x: number; y: number } =>
    horizontal
      ? { x: rect.x + LINE_SHAPE_END_INSET + u, y: rect.y + rect.height / 2 + sign * (v - vMid) }
      : { x: rect.x + rect.width / 2 + sign * (v - vMid), y: rect.y + LINE_SHAPE_END_INSET + u }
  const commands: LinePathCommand[] = canonicalCommands(kind, length).map((c) => {
    const p = map(c.u, c.v)
    if (c.op !== 'Q') return { op: c.op, x: p.x, y: p.y }
    const cp = map(c.cu, c.cv)
    return { op: 'Q', cx: cp.x, cy: cp.y, x: p.x, y: p.y }
  })
  const d = commands.map((c) => (c.op === 'Q' ? `Q${fmt(c.cx)} ${fmt(c.cy)} ${fmt(c.x)} ${fmt(c.y)}` : `${c.op}${fmt(c.x)} ${fmt(c.y)}`)).join(' ')
  return { commands, d, lineJoin: kind === 'brace' ? 'round' : 'miter', lineCap: 'butt' }
}

// The canvas half of "one function, three renderers": strokes the shared path on a 2D context (on screen and the PNG export alike).
// `weight` is the line weight in the context's current units (figure units; the caller's uniform render / export scale does the rest).
export interface LineStrokeContext {
  strokeStyle: string | CanvasGradient | CanvasPattern
  lineWidth: number
  lineJoin: CanvasLineJoin
  lineCap: CanvasLineCap
  miterLimit: number
  save(): void
  restore(): void
  setLineDash(segments: number[]): void
  stroke(path: Path2D): void
}

export function strokeLineCellShape(ctx: LineStrokeContext, shapeType: LineCellShapeType, color: string, rect: CellPixelRect): void {
  const geometry = lineCellShapeGeometry(rect, shapeType)
  ctx.save()
  ctx.setLineDash([])
  ctx.strokeStyle = color
  ctx.lineWidth = LINE_SHAPE_WEIGHT
  ctx.lineJoin = geometry.lineJoin
  ctx.lineCap = geometry.lineCap
  ctx.miterLimit = 10
  ctx.stroke(new Path2D(geometry.d))
  ctx.restore()
}
