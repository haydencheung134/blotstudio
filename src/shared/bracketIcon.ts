// Spec Rev 338 FE-1 (Prompt 308): the 16 px icon of a bracket entry in the Borders menu. It is drawn with the SAME geometry the figure and the exports use
// (borderLineFor + bracketTicksFor, figureLayout.ts), on a small cell, so the icon shows the real shape: the painted side(s) and the ticks into the cell
// (positive) or out of it (negative).
import { borderLineFor, bracketTicksFor, type CellPixelRect, type LineCoords } from './figureLayout'
import type { CellBorderEdge, CellBorders } from './figureCellStyle'

export type BracketEdge = 'top' | 'left' | 'bottom' | 'right'

export interface BracketIconGeometry {
  size: number
  cell: CellPixelRect // the small cell, drawn faint
  lines: LineCoords[] // the painted border line of every edge
  ticks: LineCoords[] // two ticks per painted edge
}

const ICON_SIZE = 16
const ICON_INSET = 2.5 // room for an outward tick on every side
const ICON_TICK = 2.5 // tick length in icon px (the stored value is in figure px; the icon shows the direction, not the length)
// The icon's lines are drawn at 60 % of the edge (Borders' `Width %` / `Height %`), so the ticks at their ends stay visible even when all four sides are
// painted (at 100 % a tick would lie on the neighbouring side's line, as it does in the figure).
export const BRACKET_ICON_LENGTH_PCT = 60

export function bracketIconGeometry(edges: readonly BracketEdge[], bracketValue: number): BracketIconGeometry {
  const cell: CellPixelRect = { x: ICON_INSET, y: ICON_INSET, width: ICON_SIZE - 2 * ICON_INSET, height: ICON_SIZE - 2 * ICON_INSET }
  const full: CellBorderEdge = { lengthPct: BRACKET_ICON_LENGTH_PCT, dashed: false, color: '#000000', thickness: 1 }
  const borders: CellBorders = { top: full, left: full, bottom: full, right: full }
  // 0 (no bracket yet) shows the default direction, into the cell
  const value = bracketValue < 0 ? -ICON_TICK : ICON_TICK
  const lines: LineCoords[] = []
  const ticks: LineCoords[] = []
  for (const edge of edges) {
    const line = borderLineFor(edge, cell, cell.y, cell.height, borders)
    lines.push(line)
    ticks.push(...bracketTicksFor(edge, line, value))
  }
  return { size: ICON_SIZE, cell, lines, ticks }
}
