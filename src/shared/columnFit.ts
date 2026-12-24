// Prompt 180 (UI-38) - double-click a column boundary: the column on its LEFT fits its widest single-column text cell, measured with the
// real text layout (figureCellStyle.ts layoutTextLines, the same maths the canvas and both exports draw with). Pure: the renderer passes a
// canvas measuring context and the text each cell shows; the width is written through the existing one-step updateColumnWidth.
import { layoutTextLines, parseCellStyle, type CellStyle, type MeasureCtx } from './figureCellStyle'
import type { FigureCellRow } from './figurePanelTypes'

// The Cell size Width stepper's range: a fit never sets a width that control cannot show.
export const COLUMN_FIT_MIN = 10
export const COLUMN_FIT_MAX = 500

// The text a cell shows, or null when it shows no measurable text. `computed` = a bound label's resolved text (stored style ranges are
// offsets into stored text, so they do not apply, as when it is drawn).
export interface ShownCellText {
  text: string
  computed: boolean
}

// Which cells take part: a single-column, unmerged text cell with no shape. Merged cells, crop cells and shape cells are ignored (UI-38).
export function cellCountsForColumnFit(cell: FigureCellRow, column: number): boolean {
  return (
    cell.column_start === column &&
    cell.column_span === 1 &&
    cell.row_span === 1 &&
    cell.cell_group_id === null &&
    cell.content_type === 'text' &&
    cell.cell_shape_type === null
  )
}

// The width one cell's text needs: its widest line with no wrapping (only its own hard line breaks), at its font, size, weight, style
// ranges and sub / superscript runs. Cell text has no horizontal padding (layoutTextLines starts a line at the cell's left edge), so none
// is added. A rotated cell needs the width of its rotated text block.
export function textWidthNeeded(measureCtx: MeasureCtx, shown: ShownCellText, style: CellStyle): number {
  const layoutStyle: CellStyle = { ...style, wrap: false, ...(shown.computed ? { styleRanges: [] } : {}) }
  const { lines } = layoutTextLines(measureCtx, shown.text, { x: 0, y: 0, width: 1e6, height: 1e6 }, layoutStyle)
  const widest = lines.reduce((max, line) => Math.max(max, line.totalWidth), 0)
  const angle = ((style.angle ?? 0) * Math.PI) / 180
  if (Math.abs(Math.sin(angle)) < 1e-9) return widest
  const blockHeight = lines.length * style.fontSize * 1.4 // layoutTextLines' line height
  return widest * Math.abs(Math.cos(angle)) + blockHeight * Math.abs(Math.sin(angle))
}

// The fitted width for `column`, or null when the column has no text cell that counts (no change, no undo step).
export function columnFitWidth(
  cells: readonly FigureCellRow[],
  column: number,
  shownTextOf: (cell: FigureCellRow) => ShownCellText | null,
  measureCtx: MeasureCtx
): number | null {
  let widest: number | null = null
  for (const cell of cells) {
    if (!cellCountsForColumnFit(cell, column)) continue
    const shown = shownTextOf(cell)
    if (shown === null || shown.text.trim() === '') continue
    const width = textWidthNeeded(measureCtx, shown, parseCellStyle(cell.style_json))
    widest = widest === null ? width : Math.max(widest, width)
  }
  if (widest === null) return null
  return Math.min(COLUMN_FIT_MAX, Math.max(COLUMN_FIT_MIN, Math.ceil(widest)))
}
