// §10.6.2 - the figure-derived defaults of a new chart: axis text in the figure's default font family and its typical cell font size; axis /
// tick lines in the figure's default border colour and thickness (the new-cell border defaults). Pure.

import { DEFAULT_CELL_STYLE, parseCellStyle } from './figureCellStyle'
import { CHART_FONT_SIZE_MAX, CHART_FONT_SIZE_MIN } from './chartTypes'

export const FIGURE_DEFAULT_FONT_FAMILY = DEFAULT_CELL_STYLE.fontFamily
export const FIGURE_DEFAULT_BORDER_COLOUR = DEFAULT_CELL_STYLE.borders.top.color
export const FIGURE_DEFAULT_BORDER_THICKNESS = DEFAULT_CELL_STYLE.borders.top.thickness
export const FIGURE_DEFAULT_TEXT_COLOUR = DEFAULT_CELL_STYLE.color

// The most common font size among the figure's text cells (ties -> the larger count's first seen; none -> the default cell size).
export function typicalCellFontSize(cells: ReadonlyArray<{ content_type: string; style_json: string }>): number {
  const counts = new Map<number, number>()
  for (const cell of cells) {
    if (cell.content_type !== 'text') continue
    const size = parseCellStyle(cell.style_json).fontSize
    if (Number.isFinite(size)) counts.set(size, (counts.get(size) ?? 0) + 1)
  }
  let best = DEFAULT_CELL_STYLE.fontSize
  let bestCount = 0
  for (const [size, count] of counts) {
    if (count > bestCount) {
      best = size
      bestCount = count
    }
  }
  return Math.min(CHART_FONT_SIZE_MAX, Math.max(CHART_FONT_SIZE_MIN, best))
}
