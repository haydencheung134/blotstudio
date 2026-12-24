// §8.9.15 - the figure grids the Quantify chart strip builds. Pure: from measured numbers (the chart's left margin, its size) to a plain spec the main
// process applies in ONE undo step.
//
// SAVE AS NEW FIGURE - columns / rows (every width and height in panel px):
//
//   col 0            col 1          col 2 .. col N+1 (one per bar)          col N+2
//   y-title column   axis gutter    bar column i  (pitch P px)              right pad (6)
//   +-----------------------------------------------------------------------------------+
//   | row 0   TITLE cell, merged across every column                                    |
//   +----------+--------------------------------------------------------------+---------+
//   | row 1    | tick     | ONE merged, empty PLOT cell across cols 2..N+2. The CHART shape  |
//   | y title  | numbers  | floats over cols 1..N+2 (x = width of col 0): it draws the tick   |
//   | (rotated)| (cell)   | numbers in col 1, the y axis ON the plot cell's left border, the  |
//   |          |          | x axis ON its bottom border, and the bars (textInCells).          |
//   +----------+--------------------------------------------------------------+---------+
//   | row 2    |  (empty) | x-label cell for bar 1 | bar 2 | ... | bar N       |  (empty)|
//   +----------+----------+------------------------+-------+-----+-------------+---------+
//
// Row 1 is therefore three cells: the y-title (column 0), the tick-number cell (column 1, empty, unmerged) and the merged plot cell (column 2, span columns - 2;
// Split gives the separate cells back).
//
// The chart box is Lm + N*P + 6 wide where Lm is the chart's own left margin (tick numbers + axis), so its plot is exactly N*P wide and bar i is centred
// over column i + 2: x-label cell i is the cell in column i + 2 of row 2. (If the live values later change how wide the tick numbers are, the margin
// can move by a few px; the user can nudge a column width.)
import { CHART_RIGHT_MARGIN } from './chartLayout'

export interface SpecCell {
  column: number
  span: number // > 1 = merged across `span` columns starting at `column`
  text: string | null
  style: Record<string, unknown>
}
export interface SpecRow {
  height: number
  cells: SpecCell[] // columns not listed here are empty cells
}
export interface ChartFigureSpec {
  columnWidths: number[]
  rows: SpecRow[]
  chart: { x: number; y: number; width: number; height: number }
  // Which grid column carries each bar (bar i -> barColumns[i]); the x-label cell of bar i is row 2 at that column.
  barColumns: number[]
  xLabelRow: number
}

export interface ChartFigureInput {
  fontSize: number
  title: string
  yTitle: string
  barLabels: readonly string[]
  // layoutChart(...).plot.x for this chart (tick numbers + axis gutter), measured by the renderer.
  leftMargin: number
}

const MIN_PITCH = 26

export function barPitch(fontSize: number): number {
  return Math.max(MIN_PITCH, Math.round(fontSize * 2.4))
}

function textStyle(fontSize: number, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { wrap: false, fontSize, ...extra }
}

export function planChartFigure(input: ChartFigureInput): ChartFigureSpec {
  const f = input.fontSize
  const n = Math.max(1, input.barLabels.length)
  const pitch = barPitch(f)
  const yTitleWidth = Math.round(f * 2.4)
  const gutter = Math.max(1, Math.round(input.leftMargin))
  const columnWidths = [yTitleWidth, gutter, ...Array.from({ length: n }, () => pitch), CHART_RIGHT_MARGIN]
  const columns = columnWidths.length
  const titleHeight = Math.round(f * 2.4)
  const chartHeight = Math.max(150, Math.round(f * 12))
  const labelHeight = Math.round(f * 2.2)
  const barColumns = Array.from({ length: n }, (_, i) => i + 2)
  const rows: SpecRow[] = [
    { height: titleHeight, cells: [{ column: 0, span: columns, text: input.title, style: textStyle(f, { fontWeight: 'bold' }) }] },
    {
      height: chartHeight,
      cells: [
        { column: 0, span: 1, text: input.yTitle, style: textStyle(f, { angle: -90, allowOverlap: true, angleAnchor: { text: 'middle', x: 0.5, y: 0.5 } }) },
        { column: 2, span: columns - 2, text: null, style: { wrap: false } }
      ]
    },
    { height: labelHeight, cells: input.barLabels.map((label, i) => ({ column: barColumns[i], span: 1, text: label, style: textStyle(f) })) }
  ]
  return {
    columnWidths,
    rows,
    chart: { x: yTitleWidth, y: titleHeight, width: gutter + n * pitch + CHART_RIGHT_MARGIN, height: chartHeight },
    barColumns,
    xLabelRow: 2
  }
}

// ADD TO FIGURE: one new row appended at the bottom of an existing figure, merged across ALL its columns, `rowHeight` tall. The chart is placed over it
// at the left (no crop / lane alignment). The caller supplies the row's top y (the layout's current bottom).
export interface ChartRowPlan {
  rowHeight: number
  chart: { x: number; y: number; width: number; height: number }
}
export const CHART_ROW_PAD = 8
export function planChartRow(gridBottom: number, chartSize: { width: number; height: number }): ChartRowPlan {
  const rowHeight = Math.round(chartSize.height + CHART_ROW_PAD)
  return { rowHeight, chart: { x: CHART_ROW_PAD, y: Math.round(gridBottom + CHART_ROW_PAD / 2), width: chartSize.width, height: chartSize.height } }
}

export function defaultChartFigureName(imageName: string, channelLabel: string | null): string {
  return `${imageName}${channelLabel ? ` - ${channelLabel}` : ''} chart`
}
export function defaultChartTitle(imageName: string, channelLabel: string | null): string {
  return `${imageName}${channelLabel ? ` - ${channelLabel}` : ''}`
}
