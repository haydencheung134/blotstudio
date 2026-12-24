// §8.9.15 - the Quantify chart strip's actions on the active channel's bar graph: `Add to figure` (the figure chooser, which appends a bottom row),
// `Copy as image` (a PNG of the shared chart layout on the clipboard) and `Save as new figure` (a new figure whose text lives in cells).
import { buildChartModel, makeChartMeasurer } from '../figures/chartDraw'
import { BRACKET_ROW, layoutChart } from '../../../../shared/chartLayout'
import { entryColour } from '../../../../shared/chartTypes'
import { bracketLayout, groupChartInput, type QuantStatistics, type QuantStatsViewSettings } from '../../../../shared/quantStats'
import { drawChartCanvas } from '../figures/chartDraw'
import { defaultChartSize } from '../../../../shared/chartLayout'
import { defaultChartSettings, type ChartBarData, type ChartSettings, type ChartValueKind } from '../../../../shared/chartTypes'
import { FIGURE_DEFAULT_BORDER_COLOUR, FIGURE_DEFAULT_BORDER_THICKNESS, FIGURE_DEFAULT_FONT_FAMILY, FIGURE_DEFAULT_TEXT_COLOUR } from '../../../../shared/chartDefaults'
import { defaultChartFigureName, defaultChartTitle, planChartFigure } from '../../../../shared/quantChartFigure'
import { availabilityOf, defaultValueKind, effectiveValueKind, valueOfRow, valueYTitle, type ValueKind } from '../../../../shared/quantChartValue'
import { DEFAULT_PANEL_SHAPE_STYLE } from '../../../../shared/panelShapeTypes'
import type { QuantResultRow } from '../../../../shared/quantificationTypes'
import { notifyDataChanged } from '../../state/dataInvalidation'
import { requestNavigateToFigure } from '../../state/navigateToFigure'
import { runMutation } from '../../state/mutationRunner'
import { requestSendChart } from '../../state/sendChart'
import { showToast } from '../../state/toast'
import { userErrorText } from '../../../../shared/userErrorText'

export interface QuantChartSource {
  imageId: string
  imageName: string
  channelLabel: string | null
  results: readonly QuantResultRow[]
  // The Value the bar graph is showing (null = the automatic default).
  choice: ValueKind | null
  // Prompt 305 (RS-4): the chart shows Groups (the Statistics); Copy as image then copies that chart
  groups?: { stats: QuantStatistics; view: QuantStatsViewSettings; yTitle: string } | null
}

export interface QuantChartData {
  bars: ChartBarData[]
  kind: ValueKind
  yTitle: string
}

const CHART_FONT_SIZE = 12

// The bars of the whole channel (every Signal row that has a value for the Value) - the same numbers the on-screen bar graph and the live chart plot.
export function chartDataFor(results: readonly QuantResultRow[], choice: ValueKind | null): QuantChartData {
  const avail = availabilityOf(results)
  const kind = effectiveValueKind(choice ?? defaultValueKind(avail), avail)
  const bars: ChartBarData[] = []
  results.forEach((row, index) => {
    if (row.role !== 'signal') return
    const value = valueOfRow(row, kind, avail)
    if (value === null) return
    bars.push({ regionId: row.regionId, label: row.entryLabel, value, colourIndex: index, laneU: null })
  })
  return { bars, kind, yTitle: valueYTitle(kind, null) }
}

export function hasSignalRegions(results: readonly QuantResultRow[]): boolean {
  return results.some((r) => r.role === 'signal')
}
export const NO_SIGNAL_REASON = 'Draw at least one Signal region first'

// A throw-away chart "shape" drawn from the numbers in hand (no figure involved): the shared layout, so Copy as image matches the figure export.
function chartShapeFor(data: QuantChartData, textInCells: boolean): { shape: { x: number; y: number; width: number; height: number; rotation_deg: number; style_json: string }; settings: ChartSettings } {
  const size = defaultChartSize(data.bars.length, CHART_FONT_SIZE)
  const settings: ChartSettings = {
    ...defaultChartSettings(CHART_FONT_SIZE),
    value: data.kind as ChartValueKind,
    textInCells,
    snapshot: { bars: data.bars.map((b) => ({ ...b })), valueKind: data.kind as ChartValueKind, controlLabel: null }
  }
  const style = { ...DEFAULT_PANEL_SHAPE_STYLE, borderColor: FIGURE_DEFAULT_BORDER_COLOUR, borderThickness: FIGURE_DEFAULT_BORDER_THICKNESS, textColor: FIGURE_DEFAULT_TEXT_COLOUR, textFontFamily: FIGURE_DEFAULT_FONT_FAMILY, textFontSize: CHART_FONT_SIZE, chart: settings }
  return { shape: { x: 0, y: 0, width: size.width, height: size.height, rotation_deg: 0, style_json: JSON.stringify(style) }, settings }
}

export function addToFigure(source: QuantChartSource): void {
  if (!hasSignalRegions(source.results)) return
  requestSendChart({ imageId: source.imageId, value: chartDataFor(source.results, source.choice).kind })
}

const COPY_SCALE = 3

// MOT-5 (Prompt 280): true when the picture is on the clipboard; the button then says `Copied` on itself (the `Copied` toast is dropped). Errors still toast.
export async function copyChartAsImage(source: QuantChartSource): Promise<boolean> {
  if (source.groups) return copyGroupChartAsImage(source.groups)
  const data = chartDataFor(source.results, source.choice)
  if (data.bars.length === 0) {
    showToast(NO_SIGNAL_REASON, 'error')
    return false
  }
  try {
    const { shape } = chartShapeFor(data, false)
    const style = { ...DEFAULT_PANEL_SHAPE_STYLE, textFontFamily: FIGURE_DEFAULT_FONT_FAMILY, textFontSize: CHART_FONT_SIZE, borderColor: FIGURE_DEFAULT_BORDER_COLOUR, borderThickness: FIGURE_DEFAULT_BORDER_THICKNESS, textColor: FIGURE_DEFAULT_TEXT_COLOUR }
    const model = buildChartModel(shape, style, { lanePlotWidth: null })
    const canvas = new OffscreenCanvas(Math.round(shape.width * COPY_SCALE), Math.round(shape.height * COPY_SCALE))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('No 2D context')
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.scale(COPY_SCALE, COPY_SCALE)
    drawChartCanvas(ctx, shape, model, style, false)
    await window.api.export.copyImageToClipboard(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer())
    return true
  } catch (error) {
    showToast(userErrorText(error) ?? 'Could not copy.', 'error')
    return false
  }
}

// Prompt 305 (RS-4): the Groups chart as a PNG - the shared layout drawn with the figure rules (white, the figure font and colours, never the app theme)
async function copyGroupChartAsImage(groups: NonNullable<QuantChartSource['groups']>): Promise<boolean> {
  try {
    const size = defaultChartSize(groups.stats.groups.length, CHART_FONT_SIZE)
    const levels = bracketLayout(groups.stats, groups.view.showNs).reduce((m, b) => Math.max(m, b.level + 1), 0)
    const height = size.height + levels * BRACKET_ROW(CHART_FONT_SIZE)
    const shape = { x: 0, y: 0, width: size.width, height, rotation_deg: 0 }
    const style = { ...DEFAULT_PANEL_SHAPE_STYLE, textFontFamily: FIGURE_DEFAULT_FONT_FAMILY, textFontSize: CHART_FONT_SIZE, borderColor: FIGURE_DEFAULT_BORDER_COLOUR, borderThickness: FIGURE_DEFAULT_BORDER_THICKNESS, textColor: FIGURE_DEFAULT_TEXT_COLOUR }
    const input = {
      width: size.width,
      height,
      bars: [],
      yTitle: groups.yTitle,
      fontSize: CHART_FONT_SIZE,
      textColour: FIGURE_DEFAULT_TEXT_COLOUR,
      lineColour: FIGURE_DEFAULT_BORDER_COLOUR,
      lineThickness: FIGURE_DEFAULT_BORDER_THICKNESS,
      barWidthPct: 60,
      valueLabels: false,
      startAtZero: true,
      measure: makeChartMeasurer(FIGURE_DEFAULT_FONT_FAMILY),
      groups: groupChartInput(groups.stats, groups.view.errorBars, groups.view.showNs, (_name, i) => entryColour(i))
    }
    const model = { kind: 'chart' as const, width: size.width, height, layout: layoutChart(input), input, fontFamily: FIGURE_DEFAULT_FONT_FAMILY, notice: null }
    const canvas = new OffscreenCanvas(Math.round(size.width * COPY_SCALE), Math.round(height * COPY_SCALE))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('No 2D context')
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.scale(COPY_SCALE, COPY_SCALE)
    drawChartCanvas(ctx, shape, model, style, false)
    await window.api.export.copyImageToClipboard(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer())
    return true
  } catch (error) {
    showToast(userErrorText(error) ?? 'Could not copy.', 'error')
    return false
  }
}

// The folder the new figure goes in: the folder of the figure edited most recently (the "current / last figure folder").
async function lastFigureFolder(): Promise<string | null> {
  const items = await window.api.filesystem.list()
  const figures = items.filter((i) => i.type === 'figurePanel' && i.is_archived === 0)
  figures.sort((a, b) => (a.last_edited_at < b.last_edited_at ? 1 : a.last_edited_at > b.last_edited_at ? -1 : 0))
  return figures[0]?.parent_id ?? null
}

export async function saveAsNewFigure(source: QuantChartSource): Promise<void> {
  const data = chartDataFor(source.results, source.choice)
  if (data.bars.length === 0) return showToast(NO_SIGNAL_REASON, 'error')
  try {
    // The chart's own left margin (tick numbers + axis) decides the axis-gutter column, so the x-label cells line up under the bars.
    const { shape, settings } = chartShapeFor(data, true)
    const style = { ...DEFAULT_PANEL_SHAPE_STYLE, textFontFamily: FIGURE_DEFAULT_FONT_FAMILY, textFontSize: CHART_FONT_SIZE }
    const model = buildChartModel(shape, style, { lanePlotWidth: null })
    if (model.kind !== 'chart') throw new Error('The chart could not be laid out.')
    const spec = planChartFigure({
      fontSize: settings.fontSize,
      title: defaultChartTitle(source.imageName, source.channelLabel),
      yTitle: data.yTitle,
      barLabels: data.bars.map((b) => b.label),
      leftMargin: model.layout.plot.x
    })
    const parentId = await lastFigureFolder()
    const created = await runMutation(() =>
      window.api.figurePanels.createChartFigure({
        parentId,
        name: defaultChartFigureName(source.imageName, source.channelLabel),
        sourceImageId: source.imageId,
        value: data.kind as ChartValueKind,
        spec,
        fontSize: settings.fontSize,
        borderColor: FIGURE_DEFAULT_BORDER_COLOUR,
        borderThickness: FIGURE_DEFAULT_BORDER_THICKNESS,
        textColor: FIGURE_DEFAULT_TEXT_COLOUR,
        fontFamily: FIGURE_DEFAULT_FONT_FAMILY
      })
    )
    for (const table of ['filesystem_items', 'figure_panels', 'figure_rows', 'figure_cells', 'cell_groups', 'panel_shapes']) notifyDataChanged(table)
    requestNavigateToFigure({ panelId: created.id, name: created.name, isTemplate: false, shapeId: created.shapeId })
  } catch (error) {
    showToast(userErrorText(error) ?? 'Could not create the figure.', 'error')
  }
}
