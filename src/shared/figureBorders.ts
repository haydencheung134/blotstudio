// §10.7.5 — the pure geometry of the Borders presets (Outside / Inside / All / None / single side),
// extracted from FigureGridCanvas so it can be verified without React.
//
// Rule (rev 193): the range a preset works on is the selection GROWN TO WHOLE MERGES, exactly as Copy and
// Cut grow it (cellsCapturedByCopy): start from the union of the resolved selected cells' full extents
// (columns by column_span as before, rows now by row_span too), then grow until every layout-visible cell
// it touches lies completely inside. The preset is applied to every cell inside that grown range, so a
// vertical merge that reaches the bottom of the selection sits ON the bottom edge (it gets its bottom
// border from Outside/Bottom), and a selection that stops inside a vertical merge is grown to the merge's
// last row and the bottom border goes on the grown range's edge, never outside it. With no merge, or a
// merge that does not make the range grow, the range and the written cells are exactly the selection.
import { cellsCapturedByCopy } from './figureLayout'
import type { FigureCellRow } from './figurePanelTypes'

export type BorderPresetKey = 'none' | 'all' | 'outside' | 'inside' | 'top' | 'bottom' | 'left' | 'right'
export type BorderEdgeKey = 'top' | 'left' | 'bottom' | 'right'

export interface BorderCellExtent {
  rowIndex: number
  rowSpan: number
  columnStart: number
  columnSpan: number
}

export interface BorderBox {
  r0: number
  r1: number
  c0: number
  c1: number
}

export function bordersBoundingBox(cells: readonly BorderCellExtent[]): BorderBox | null {
  if (cells.length === 0) return null
  let r0 = Infinity
  let r1 = -Infinity
  let c0 = Infinity
  let c1 = -Infinity
  for (const cell of cells) {
    r0 = Math.min(r0, cell.rowIndex)
    r1 = Math.max(r1, cell.rowIndex + cell.rowSpan - 1)
    c0 = Math.min(c0, cell.columnStart)
    c1 = Math.max(c1, cell.columnStart + cell.columnSpan - 1)
  }
  return { r0, r1, c0, c1 }
}

// Which edges of `cell` the preset sets ('on' = the preset's border style, 'off' = no border).
export function presetEdges(preset: BorderPresetKey, cell: BorderCellExtent, box: BorderBox): Partial<Record<BorderEdgeKey, 'on' | 'off'>> {
  const isTopRow = cell.rowIndex === box.r0
  const isBottomRow = cell.rowIndex + cell.rowSpan - 1 === box.r1
  const isLeftCol = cell.columnStart === box.c0
  const isRightCol = cell.columnStart + cell.columnSpan - 1 === box.c1
  const out: Partial<Record<BorderEdgeKey, 'on' | 'off'>> = {}
  switch (preset) {
    case 'none':
      out.top = out.left = out.bottom = out.right = 'off'
      break
    case 'all':
      out.top = out.left = out.bottom = out.right = 'on'
      break
    case 'outside':
      if (isTopRow) out.top = 'on'
      if (isBottomRow) out.bottom = 'on'
      if (isLeftCol) out.left = 'on'
      if (isRightCol) out.right = 'on'
      break
    case 'inside':
      if (!isTopRow) out.top = 'on'
      if (!isBottomRow) out.bottom = 'on'
      if (!isLeftCol) out.left = 'on'
      if (!isRightCol) out.right = 'on'
      break
    case 'top':
      if (isTopRow) out.top = 'on'
      break
    case 'bottom':
      if (isBottomRow) out.bottom = 'on'
      break
    case 'left':
      if (isLeftCol) out.left = 'on'
      break
    case 'right':
      if (isRightCol) out.right = 'on'
      break
  }
  return out
}

// The cells a preset writes (the grown range's cells) and the edges each one gets.
export function planBorderPreset(
  preset: BorderPresetKey,
  selected: ReadonlyArray<{ cell: FigureCellRow; rowIndex: number }>,
  visibleCells: readonly FigureCellRow[],
  rowIndexOfCell: (cell: FigureCellRow) => number
): Array<{ cell: FigureCellRow; edges: Partial<Record<BorderEdgeKey, 'on' | 'off'>> }> {
  const raw = bordersBoundingBox(selected.map(({ cell, rowIndex }) => ({ rowIndex, rowSpan: cell.row_span, columnStart: cell.column_start, columnSpan: cell.column_span })))
  if (!raw) return []
  const { box, cells } = cellsCapturedByCopy(raw, visibleCells, rowIndexOfCell)
  return cells.map((cell) => ({
    cell,
    edges: presetEdges(preset, { rowIndex: rowIndexOfCell(cell), rowSpan: cell.row_span, columnStart: cell.column_start, columnSpan: cell.column_span }, box)
  }))
}

// Rev 315 BD-1 (Prompt 249) - Borders on ANY selection of one or more cells (a Ctrl-click / Ctrl-drag selection that is not one rectangle).
// Excel-like: the selected cells (already whole merges) form groups that share edges. For each edge of a selected cell, look at the grid slots along
// it: a slot that is not selected (or lies outside the grid) makes the edge part of the group's OUTLINE; a selected slot makes it an INSIDE edge
// (shared by two selected cells). Outside = outline edges, Inside = shared edges, All = both, Top / Bottom / Left / Right = that side of the outline,
// None = every edge of every selected cell cleared. A merged cell's edge that is partly outline and partly shared counts as both. A single rectangle
// goes through planBorderPreset instead (BD-2: exactly today's result).
export function planBorderPresetForSelection(
  preset: BorderPresetKey,
  selected: ReadonlyArray<{ cell: FigureCellRow; rowIndex: number }>
): Array<{ cell: FigureCellRow; edges: Partial<Record<BorderEdgeKey, 'on' | 'off'>> }> {
  const taken = new Set<string>()
  for (const { cell, rowIndex } of selected) {
    for (let r = rowIndex; r < rowIndex + cell.row_span; r++) for (let c = cell.column_start; c < cell.column_start + cell.column_span; c++) taken.add(`${r}:${c}`)
  }
  return selected.map(({ cell, rowIndex }) => {
    const edges: Partial<Record<BorderEdgeKey, 'on' | 'off'>> = {}
    const rowEnd = rowIndex + cell.row_span - 1
    const colEnd = cell.column_start + cell.column_span - 1
    const sides: Record<BorderEdgeKey, Array<[number, number]>> = { top: [], bottom: [], left: [], right: [] }
    for (let c = cell.column_start; c <= colEnd; c++) {
      sides.top.push([rowIndex - 1, c])
      sides.bottom.push([rowEnd + 1, c])
    }
    for (let r = rowIndex; r <= rowEnd; r++) {
      sides.left.push([r, cell.column_start - 1])
      sides.right.push([r, colEnd + 1])
    }
    for (const edge of ['top', 'left', 'bottom', 'right'] as const) {
      const neighbours = sides[edge].map(([r, c]) => taken.has(`${r}:${c}`))
      const outline = neighbours.some((n) => !n)
      const shared = neighbours.some((n) => n)
      let on = false
      if (preset === 'none') edges[edge] = 'off'
      else if (preset === 'all') on = true
      else if (preset === 'outside') on = outline
      else if (preset === 'inside') on = shared
      else on = preset === edge && outline
      if (on) edges[edge] = 'on'
    }
    return { cell, edges }
  })
}
