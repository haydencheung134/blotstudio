// §10.4.2 (rev 225) - drawing an armed crop across cells of ONE row: the pure rules (no React, no DB).
//   - the snapped box: whole cells from the press column to the pointer column, in the PRESS row only (vertical pointer movement is ignored),
//     grown to whole merged blocks; a block that spans several rows would make the box multi-row, so there is no valid box then (null);
//   - the target size: the crop fills the box's WIDTH, its height is round(width / aspect) - the aspect ratio is never changed.
import { snapDrawBox, type CellPos } from './trendShapeDraw'
import type { SelectionBoundingBox } from './figureLayout'
import type { FigureCellRow } from './figurePanelTypes'

export function singleRowDrawBox(
  start: CellPos,
  endCol: number,
  visibleCells: readonly FigureCellRow[],
  rowIndexOfCell: (cell: FigureCellRow) => number
): SelectionBoundingBox | null {
  const box = snapDrawBox(start, { row: start.row, col: endCol }, visibleCells, rowIndexOfCell)
  return box.r0 === start.row && box.r1 === start.row ? box : null
}

export function cropTargetSize(widthPx: number, aspect: number): { width: number; height: number } {
  const width = Math.max(1, widthPx)
  const height = aspect > 0 && Number.isFinite(aspect) ? Math.max(1, Math.round(width / aspect)) : width
  return { width, height }
}
