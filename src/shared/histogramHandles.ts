// DP-11 (Prompt 150) - the histogram handles' geometry, PURE (svg units = CSS px: the histogram measures its own width and draws the svg 1:1, so these are the on-screen sizes at every strip width).
// Glyphs (DP-22, Prompt 157): rounded Min / Max right triangles and a round Gamma knob; each has a transparent hit target of at least 32 x 28 around it; Min leans LEFT of its value and Max leans RIGHT,
// so when the two are close both stay grabbable; the dashed edge lines are draggable through a 10-unit strip; a press on the plot (not on a handle) takes the NEAREST of Min / Max.
export type HandleName = 'min' | 'max' | 'gamma'

// DP-22 (Prompt 157) amends DP-11's glyph size: Min / Max are softly rounded RIGHT TRIANGLES about 12-14 wide x 12 tall with a 1 px outline in the panel colour; Gamma is a round knob
// (about 10 px). The hit targets, the picking and the edge strips are unchanged (DP-11).
export const HANDLE_GLYPH = { w: 13, h: 12 } as const // the drawn Min / Max triangle
export const HANDLE_CORNER_R = 2 // the rounding of the triangle's corners
export const HANDLE_OUTLINE = 1 // the outline in the panel background colour (drawn centred on the edge, so it adds half of this outside the shape - counted as a whole pixel)
export const GAMMA_KNOB_R = 5 // the Gamma knob: a 10 px circle centred on its value
export const HANDLE_HIT = { w: 32, h: 28 } as const // the transparent target around each (exactly the 32 x 28 minimum)
export const EDGE_HIT_W = 10 // the draggable strip centred on the Min / Max edge lines
// the half-width the picking uses for a leaning triangle's centre (the DP-11 value, kept so nearest-handle picking is unchanged by the smaller glyph)
export const PICK_LEAN = 10
// the size limits the spec requires (the test asserts the real sizes are inside them)
export const MIN_GLYPH = { w: 12, h: 12 } as const
export const MAX_GLYPH = { w: 14, h: 12 } as const
export const MIN_HIT = { w: 32, h: 28 } as const

// where the hit rectangle of a handle sits, as [x0, x1] around the handle's value position x. Min extends mostly to the left, Max mostly to the right, the diamond is centred.
export function hitSpan(kind: HandleName, x: number): [number, number] {
  const w = HANDLE_HIT.w
  if (kind === 'min') return [x - (w - 8), x + 8]
  if (kind === 'max') return [x - 8, x + (w - 8)]
  return [x - w / 2, x + w / 2]
}
// the centre of the drawn glyph (a leaning triangle's centre of mass is half a glyph away from the value line)
export function glyphCentre(kind: HandleName, x: number): number {
  if (kind === 'min') return x - PICK_LEAN
  if (kind === 'max') return x + PICK_LEAN
  return x
}
// The Min triangle: its vertical side on the value line, the base to the left (Max mirrors it), corners rounded by HANDLE_CORNER_R. Returns an svg path `d`. The Gamma knob is a circle
// (`GAMMA_KNOB_R`) centred on its value, drawn by the component.
export function trianglePoints(kind: 'min' | 'max', x: number, y0: number): Array<[number, number]> {
  const { w, h } = HANDLE_GLYPH
  const s = kind === 'min' ? -1 : 1
  return [
    [x, y0],
    [x, y0 + h],
    [x + s * w, y0 + h]
  ]
}
export function roundedPolygonPath(points: ReadonlyArray<readonly [number, number]>, r: number): string {
  const n = points.length
  const f = (v: number): string => (Math.round(v * 100) / 100).toString()
  let d = ''
  for (let i = 0; i < n; i++) {
    const [px, py] = points[(i - 1 + n) % n]
    const [cx, cy] = points[i]
    const [nx, ny] = points[(i + 1) % n]
    const inLen = Math.hypot(cx - px, cy - py)
    const outLen = Math.hypot(nx - cx, ny - cy)
    const ri = Math.min(r, inLen / 2, outLen / 2)
    const ax = cx + ((px - cx) / inLen) * ri
    const ay = cy + ((py - cy) / inLen) * ri
    const bx = cx + ((nx - cx) / outLen) * ri
    const by = cy + ((ny - cy) / outLen) * ri
    d += `${i === 0 ? 'M' : 'L'}${f(ax)} ${f(ay)}Q${f(cx)} ${f(cy)} ${f(bx)} ${f(by)}`
  }
  return `${d}Z`
}
export function glyphPath(kind: 'min' | 'max', x: number, y0: number): string {
  return roundedPolygonPath(trianglePoints(kind, x, y0), HANDLE_CORNER_R)
}
// how far a handle drawn at either END of the plot reaches past it (the Min triangle's base points outward by its whole width, plus its outline); the Gamma knob never sits at an end
// further out than its radius, which is smaller.
export function handleOverhang(): number {
  return Math.max(HANDLE_GLYPH.w, GAMMA_KNOB_R) + HANDLE_OUTLINE
}

// The handle a press at plot x (inside the handle strip) grabs: among the handles whose hit span contains x, the one whose glyph centre is nearest; none if no span contains it.
export function pickHandleAt(x: number, positions: Record<HandleName, number>): HandleName | null {
  let best: HandleName | null = null
  let bestDistance = Infinity
  for (const kind of ['min', 'max', 'gamma'] as const) {
    const [x0, x1] = hitSpan(kind, positions[kind])
    if (x < x0 || x > x1) continue
    const distance = Math.abs(x - glyphCentre(kind, positions[kind]))
    if (distance < bestDistance) {
      best = kind
      bestDistance = distance
    }
  }
  return best
}
// A press on the plot itself: the nearest of Min / Max to x. On a tie between two different edges the left one (Min) wins; when they coincide the side of x decides: left of the shared position -> Min, otherwise Max.
export function nearestEdge(x: number, minX: number, maxX: number): 'min' | 'max' {
  const dMin = Math.abs(x - minX)
  const dMax = Math.abs(x - maxX)
  if (dMin < dMax) return 'min'
  if (dMax < dMin) return 'max'
  if (minX !== maxX) return 'min' // equally far from two different edges: the left one
  return x < minX ? 'min' : 'max'
}
// whether x lies on a draggable edge strip (so the cursor shows ew-resize); returns which edge
export function edgeAt(x: number, minX: number, maxX: number): 'min' | 'max' | null {
  const half = EDGE_HIT_W / 2
  const onMin = Math.abs(x - minX) <= half
  const onMax = Math.abs(x - maxX) <= half
  if (onMin && onMax) return nearestEdge(x, minX, maxX)
  return onMin ? 'min' : onMax ? 'max' : null
}
// double-click resets only that handle: Min -> data min, Max -> data max, Gamma -> 1.00
export function resetPatchFor(kind: HandleName, dataMin: number, dataMax: number): { min?: number; max?: number; gamma?: number } {
  if (kind === 'min') return { min: dataMin }
  if (kind === 'max') return { max: dataMax }
  return { gamma: 1 }
}
