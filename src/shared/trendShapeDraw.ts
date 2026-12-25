// §10.7.12 (rev 221) — drawing a Trend Shape across a cell range: the pure rules (no React, no DB).
//   - which cell the pointer is over, clamped to the grid (the pointer may leave the canvas mid-drag);
//   - the SNAPPED rectangle of whole cells from the press cell to the pointer cell, grown to whole merged blocks;
//   - how many cells' content the draw would replace (the number in the warning);
//   - the pixel rectangle of such a box (the live preview).
import { columnGapAfter, expandRectangleToWholeCells, type FigureLayout, type SelectionBoundingBox } from './figureLayout'
import type { FigureCellRow } from './figurePanelTypes'

export interface CellPos {
  row: number
  col: number
}

// The index of the row / column that contains `pos`, given its boundary array (columnX / rowY: count + 1 entries). A position before the
// first boundary is the first index, one past the last boundary is the last index — never out of range, so a pointer outside the grid
// keeps snapping to the nearest edge cell.
export function clampedIndexAt(pos: number, boundaries: readonly number[]): number {
  const count = boundaries.length - 1
  if (count <= 0) return 0
  if (pos < boundaries[0]) return 0
  for (let i = 0; i < count; i += 1) {
    if (pos >= boundaries[i] && pos < boundaries[i + 1]) return i
  }
  return count - 1
}

export function cellAtPosition(x: number, y: number, layout: Pick<FigureLayout, 'columnX' | 'rowY'>): CellPos {
  return { row: clampedIndexAt(y, layout.rowY), col: clampedIndexAt(x, layout.columnX) }
}

// The snapped rectangle: the box spanned by the press cell and the pointer cell (any direction), grown until every layout-visible cell it
// touches lies completely inside it (a merged block already touched is included whole).
export function snapDrawBox(
  start: CellPos,
  end: CellPos,
  visibleCells: readonly FigureCellRow[],
  rowIndexOfCell: (cell: FigureCellRow) => number
): SelectionBoundingBox {
  return expandRectangleToWholeCells(
    { r0: Math.min(start.row, end.row), r1: Math.max(start.row, end.row), c0: Math.min(start.col, end.col), c1: Math.max(start.col, end.col) },
    visibleCells,
    rowIndexOfCell
  )
}

export function isSingleCellBox(box: SelectionBoundingBox): boolean {
  return box.r0 === box.r1 && box.c0 === box.c1
}

export function cellHasContent(cell: Pick<FigureCellRow, 'content_type' | 'cell_shape_type'>): boolean {
  return cell.content_type !== 'empty' || cell.cell_shape_type !== null
}

// How many layout-visible cells lying wholly inside `box` have content (text, a crop, a bound label, another shape) — the N of
// `This will replace the content of N cells.`. A merged block counts once (its primary cell). `exceptCellId` leaves out the cell a
// Shift-drag expands from: its own shape is what grows, not content being replaced.
export function cellsToReplaceCount(
  box: SelectionBoundingBox,
  visibleCells: readonly FigureCellRow[],
  rowIndexOfCell: (cell: FigureCellRow) => number,
  exceptCellId: string | null = null
): number {
  let count = 0
  for (const cell of visibleCells) {
    if (cell.id === exceptCellId) continue
    const r0 = rowIndexOfCell(cell)
    const r1 = r0 + cell.row_span - 1
    const c0 = cell.column_start
    const c1 = c0 + cell.column_span - 1
    if (r0 >= box.r0 && r1 <= box.r1 && c0 >= box.c0 && c1 <= box.c1 && cellHasContent(cell)) count += 1
  }
  return count
}

// The pixel rectangle of a box of whole cells — the same geometry cellPixelRect gives a merged cell spanning the box (a block owns the gaps
// inside it, never the gap after its last column).
export function boxPixelRect(box: SelectionBoundingBox, layout: FigureLayout): { x: number; y: number; width: number; height: number } {
  const x = layout.columnX[box.c0]
  const y = layout.rowY[box.r0]
  return { x, y, width: layout.columnX[box.c1 + 1] - x - columnGapAfter(layout, box.c1), height: layout.rowY[box.r1 + 1] - y }
}
