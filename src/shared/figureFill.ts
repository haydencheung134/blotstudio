// §10.7.10 (rev 205) — the cell fill pass, shared by the on-screen canvas, the SVG export and the PNG export so the three can
// never disagree. Pure: it reads only the style JSON and the layout.
//
// Draw order (back to front): panel background < FILL (this pass, drawn first) < selection tint / text / crop content <
// plain gridlines < explicit borders. The fill pass is a whole-grid pass of its own (not drawn cell by cell) so a later
// neighbour's fill can never paint over an earlier cell's border or gridline on a shared seam.
import { cellPixelRect, isLayoutVisible, type CellPixelRect, type FigureLayout } from './figureLayout'
import { parseCellStyle } from './figureCellStyle'
import type { CellGroupRow, FigureCellRow, FigureRowRow } from './figurePanelTypes'

export interface CellFillRect {
  cellId: string
  rect: CellPixelRect
  color: string
}

// A stored fill is only honoured when it is a real colour string; null / '' / anything else paints nothing.
export function validFillColor(value: unknown): string | null {
  return typeof value === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(value.trim()) ? value.trim() : null
}

// One rectangle per VISIBLE cell with a fill, in reading order. A merged cell is one primary cell whose rect already spans the
// whole merged rectangle (cellPixelRect), so it fills the full merge; the cells a merge covers are not visible and add nothing.
export function cellFillRects(
  rows: readonly FigureRowRow[],
  cellsByRow: ReadonlyMap<string, FigureCellRow[]>,
  groupsById: Map<string, CellGroupRow>,
  layout: FigureLayout
): CellFillRect[] {
  const result: CellFillRect[] = []
  rows.forEach((row, rowIndex) => {
    for (const cell of cellsByRow.get(row.id) ?? []) {
      if (!isLayoutVisible(cell, groupsById)) continue
      const color = validFillColor(parseCellStyle(cell.style_json).fillColor)
      if (color === null) continue
      result.push({ cellId: cell.id, rect: cellPixelRect(cell, layout, rowIndex), color })
    }
  })
  return result
}
