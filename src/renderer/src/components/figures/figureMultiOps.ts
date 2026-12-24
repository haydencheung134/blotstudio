// Prompt 267 (MO-1/MO-2) - multi row / column / cell operations in My Figures: the pure rules FigureGridCanvas uses (kept apart so the
// verify scripts can test them without React).
import type { FigureCellRow } from '../../../../shared/figurePanelTypes'

// Prompt 267 (MO-1) - the pairs of a multi-selection and an operation that do not make sense say why instead of doing a part.
export const MOVE_APART_ROWS_REFUSAL = 'Only rows side by side can be moved together. Select one block of rows to move it.'
export const MOVE_APART_COLUMNS_REFUSAL = 'Only columns side by side can be moved together. Select one block of columns to move it.'
export const COPY_APART_REFUSAL = 'Copy and Cut work on one block of cells. Select one block to copy it.'
export const PASTE_APART_REFUSAL = 'A block of copied cells is pasted onto one cell or one block. Select one cell to paste it there.'

// Prompt 267 (MO-1): Split acts on every merged cell of the selection (was: exactly one merged cell selected).
export const SPLIT_NONE_REASON = 'Select one or more merged cells to split.'
export function canSplitAny(cells: FigureCellRow[]): boolean {
  return cells.some((c) => c.cell_group_id !== null)
}

export function isContiguousRun(indices: number[]): boolean {
  if (indices.length === 0) return false
  const sorted = [...new Set(indices)].sort((a, b) => a - b)
  return sorted[sorted.length - 1] - sorted[0] + 1 === sorted.length
}

// Prompt 267 (MO-1/MO-2) - the boundaries for `+ row above / below` (`+ column left / right`) on several selected rows (columns), as in a
// spreadsheet: each side-by-side run of n selected items gets n new ones before its first (or after its last) item. One insertRows /
// insertColumns call takes them all, so it is one undo step.
export function insertionBoundaries(indices: number[], side: 'before' | 'after'): number[] {
  const sorted = [...new Set(indices)].sort((a, b) => a - b)
  const out: number[] = []
  let start = 0
  for (let i = 1; i <= sorted.length; i++) {
    if (i < sorted.length && sorted[i] === sorted[i - 1] + 1) continue
    const run = sorted.slice(start, i)
    const at = side === 'before' ? run[0] : run[run.length - 1] + 1
    for (let n = 0; n < run.length; n++) out.push(at)
    start = i
  }
  return out
}
