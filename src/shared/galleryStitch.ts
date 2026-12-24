// §10A.5 - `Copy as one image`: the checked figures laid out in a tidy grid with small gaps. Cells are uniform (the largest figure's size), every figure is
// scaled to fit its cell (never enlarged) and centred, rows fill left to right in the given (sort) order. The canvas is capped so a huge selection
// cannot ask for an impossible bitmap. Pure.

export interface Size {
  width: number
  height: number
}
export interface Placement {
  x: number
  y: number
  width: number
  height: number
}
export interface StitchLayout {
  width: number
  height: number
  columns: number
  rows: number
  gap: number
  scale: number // < 1 when the canvas had to be shrunk to the cap
  placements: Placement[]
}

export const MAX_STITCH_EDGE = 16000

// A grid shape that keeps the picture roughly square-ish for the cell aspect: columns = ceil(sqrt(n * cellAspect-corrected)), at least 1.
export function stitchColumns(count: number, cell: Size): number {
  if (count <= 1) return 1
  const aspect = cell.width > 0 && cell.height > 0 ? cell.width / cell.height : 1
  // for wide cells prefer fewer columns, for tall cells more, so the whole picture is close to square
  const columns = Math.round(Math.sqrt(count / aspect))
  return Math.min(count, Math.max(1, columns))
}

export function stitchLayout(sizes: readonly Size[], maxEdge = MAX_STITCH_EDGE): StitchLayout {
  const valid = sizes.map((s) => ({ width: Math.max(1, s.width), height: Math.max(1, s.height) }))
  if (valid.length === 0) return { width: 1, height: 1, columns: 1, rows: 1, gap: 0, scale: 1, placements: [] }
  const cell = { width: Math.max(...valid.map((s) => s.width)), height: Math.max(...valid.map((s) => s.height)) }
  const columns = stitchColumns(valid.length, cell)
  const rows = Math.ceil(valid.length / columns)
  const gap = Math.max(4, Math.round(Math.min(cell.width, cell.height) * 0.03))
  const naturalW = columns * cell.width + (columns - 1) * gap
  const naturalH = rows * cell.height + (rows - 1) * gap
  const scale = Math.min(1, maxEdge / Math.max(naturalW, naturalH))
  const placements = valid.map((s, i) => {
    const col = i % columns
    const row = Math.floor(i / columns)
    const w = s.width * scale
    const h = s.height * scale
    const cellX = col * (cell.width + gap) * scale
    const cellY = row * (cell.height + gap) * scale
    return { x: Math.round(cellX + (cell.width * scale - w) / 2), y: Math.round(cellY + (cell.height * scale - h) / 2), width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) }
  })
  return { width: Math.max(1, Math.round(naturalW * scale)), height: Math.max(1, Math.round(naturalH * scale)), columns, rows, gap: Math.round(gap * scale), scale, placements }
}
