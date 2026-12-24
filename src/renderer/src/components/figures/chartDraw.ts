// §10.6.2 - draws the floating `chart` panel shape. ONE model (buildChartModel -> the pure shared layoutChart) is drawn by the on-screen canvas,
// the PNG export (both Canvas 2D: drawChartCanvas) and the SVG export (drawChartSvg: real <line>/<rect>/<text> elements - vector, never a
// raster), so the four surfaces agree. Never throws: unusable settings / no data draw the `Unavailable` placeholder.

import { barsFromSnapshot, CHART_UNAVAILABLE_TEXT, chartBarColour, parseChartSettings, chartYTitle, type ChartBarData, type ChartSettings, type ResolvedChart } from '../../../../shared/chartTypes'
import { layoutChart, type ChartLayout, type ChartLayoutInput } from '../../../../shared/chartLayout'
import { cellPixelRect, isLayoutVisible, type FigureLayout } from '../../../../shared/figureLayout'
import type { CellGroupRow, FigureCellRow, FigureRowRow } from '../../../../shared/figurePanelTypes'
import { parsePanelShapeStyle, type PanelShapeRow, type PanelShapeStyle } from '../../../../shared/panelShapeTypes'
import { computeQuantStatistics, groupChartInput } from '../../../../shared/quantStats'

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

let measureCtx: OffscreenCanvasRenderingContext2D | null = null
function getMeasureCtx(): OffscreenCanvasRenderingContext2D {
  if (!measureCtx) measureCtx = new OffscreenCanvas(1, 1).getContext('2d')!
  return measureCtx
}

export function chartFont(fontSize: number, family: string): string {
  return `${fontSize}px ${family}`
}

// One measurer for every surface, so layout never differs between canvas / SVG / PNG.
export function makeChartMeasurer(family: string): (text: string, fontSize: number) => number {
  return (text, fontSize) => {
    const ctx = getMeasureCtx()
    ctx.font = chartFont(fontSize, family)
    return ctx.measureText(text).width
  }
}

export type ChartModel =
  | { kind: 'unavailable' }
  | {
      kind: 'chart'
      width: number
      height: number
      layout: ChartLayout
      input: ChartLayoutInput
      fontFamily: string
      notice: string | null
    }

export interface ChartModelOptions {
  // The aligned crop cell's current width in panel px (null = the cell is not available / alignment off).
  lanePlotWidth: number | null
}

export function chartBarsFor(settings: ChartSettings, resolved: ResolvedChart | null | undefined): { bars: ChartBarData[]; valueKind: ChartSettings['value']; controlLabel: string | null } | null {
  // A live link with no regions yet still draws its (empty) axes; a changed / detached link falls back to the stored snapshot when it
  // has no bars of its own.
  if (resolved && (resolved.state === 'live' || resolved.bars.length > 0)) {
    return { bars: resolved.bars, valueKind: resolved.valueKind, controlLabel: resolved.controlLabel }
  }
  if (settings.snapshot) return { bars: barsFromSnapshot(settings.snapshot), valueKind: settings.snapshot.valueKind, controlLabel: settings.snapshot.controlLabel }
  return null
}

// Prompt 305 (spec Rev 338 RS-4): the chart object's `Show: Groups` - its own bars' values per replicate group (no control group and no pooled blots: those
// belong to the Quantify Statistics); null = draw the lanes (`Show: Lanes`, or no group with a name). DEFAULT: Groups when any group has n >= 2.
export function chartGroupsFor(settings: ChartSettings, bars: readonly ChartBarData[]): ChartLayoutInput['groups'] | null {
  const grouped = bars.filter((b) => typeof b.group === 'string' && b.group.trim() !== '' && b.value !== null && Number.isFinite(b.value))
  if (grouped.length === 0 || settings.show === 'lanes') return null
  // DEFAULTED (Prompt 305): a chart whose text lives in cells (Save as new figure: one label cell per lane) keeps Lanes unless Groups is chosen
  if (settings.textInCells === true && settings.show !== 'groups') return null
  const stats = computeQuantStatistics(grouped.map((b) => ({ group: b.group as string, value: b.value as number, imageId: 'chart' })), null)
  if (settings.show !== 'groups' && !stats.groups.some((g) => g.n >= 2)) return null
  const firstBar = (name: string): number => bars.findIndex((b) => (b.group ?? '').trim().toLowerCase() === name.trim().toLowerCase())
  return groupChartInput(stats, settings.errorBars ?? 'sd', settings.showNs === true, (name) => {
    const i = firstBar(name)
    return i >= 0 ? chartBarColour(settings, bars[i], i) : '#6b7280'
  })
}

function layoutInputFor(
  settings: ChartSettings,
  data: { bars: ChartBarData[]; valueKind: ChartSettings['value']; controlLabel: string | null },
  style: PanelShapeStyle,
  width: number,
  height: number,
  lanePlotWidth: number | null
): ChartLayoutInput {
  const fontFamily = style.textFontFamily
  return {
    width: Math.max(1, width),
    height: Math.max(1, height),
    bars: data.bars.map((b, i) => ({ label: b.label, value: b.value, colour: chartBarColour(settings, b, i), laneU: b.laneU })),
    yTitle: chartYTitle(data.valueKind, data.controlLabel),
    fontSize: settings.fontSize,
    textColour: style.textColor,
    lineColour: style.borderColor,
    lineThickness: style.borderThickness,
    barWidthPct: settings.barWidthPct,
    valueLabels: settings.valueLabels,
    yMin: settings.yMin,
    yMax: settings.yMax,
    startAtZero: settings.startAtZero,
    lanePlotWidth,
    textInCells: settings.textInCells === true,
    measure: makeChartMeasurer(fontFamily),
    ...(lanePlotWidth === null ? groupsOrNothing(settings, data.bars) : {})
  }
}

function groupsOrNothing(settings: ChartSettings, bars: readonly ChartBarData[]): Pick<ChartLayoutInput, 'groups'> {
  const groups = chartGroupsFor(settings, bars)
  return groups ? { groups } : {}
}

export function buildChartModel(shape: Pick<PanelShapeRow, 'style_json' | 'width' | 'height'> & { resolvedChart?: ResolvedChart | null }, style: PanelShapeStyle, options: ChartModelOptions): ChartModel {
  const settings = parseChartSettings(shape.style_json, style.textFontSize)
  if (!settings) return { kind: 'unavailable' }
  const data = chartBarsFor(settings, shape.resolvedChart)
  if (!data) return { kind: 'unavailable' }
  const resolved = shape.resolvedChart
  const aligned = settings.alignCellId !== null && resolved?.lane.ok === true && options.lanePlotWidth !== null && options.lanePlotWidth > 0
  const fontFamily = style.textFontFamily
  const input = layoutInputFor(settings, data, style, shape.width, shape.height, aligned ? options.lanePlotWidth : null)
  return {
    kind: 'chart',
    width: input.width,
    height: input.height,
    layout: layoutChart(input),
    input,
    fontFamily,
    notice: resolved?.state === 'sourceChanged' ? (resolved.notice ?? 'Source changed') : null
  }
}

// Aligning a chart to a cell: where the chart's box must sit so its plot lies exactly over the cell's columns (the plot's left edge is set by
// the layout's own margin, so ask the layout). x / width in panel space; height is untouched.
export function alignedChartBox(shape: PanelShapeRow, cellRect: { x: number; width: number }): { x: number; width: number } | null {
  const style = parsePanelShapeStyle(shape.style_json)
  const settings = parseChartSettings(shape.style_json, style.textFontSize)
  if (!settings) return null
  const data = chartBarsFor(settings, shape.resolvedChart) ?? { bars: [], valueKind: settings.value, controlLabel: null }
  const layout = layoutChart(layoutInputFor(settings, data, style, shape.width, shape.height, cellRect.width))
  return { x: cellRect.x - layout.plot.x, width: layout.plot.x + cellRect.width + 6 }
}

// Current pixel width of every visible cell, by id - what lane alignment needs ("the plot is the aligned cell's width"). Computed from the same
// layout the grid / both exports draw, so a resized column or merge re-flows the bars on the next draw with nothing stored.
export function cellWidthLookup(rows: FigureRowRow[], cellsByRow: Map<string, FigureCellRow[]>, groupsById: Map<string, CellGroupRow>, layout: FigureLayout): Map<string, number> {
  const widths = new Map<string, number>()
  rows.forEach((row, rowIndex) => {
    for (const cell of cellsByRow.get(row.id) ?? []) {
      if (!isLayoutVisible(cell, groupsById)) continue
      widths.set(cell.id, cellPixelRect(cell, layout, rowIndex).width)
    }
  })
  return widths
}

export function laneWidthFor(shape: Pick<PanelShapeRow, 'style_json'>, widths: ReadonlyMap<string, number>): number | null {
  const settings = parseChartSettings(shape.style_json)
  if (!settings || settings.alignCellId === null) return null
  return widths.get(settings.alignCellId) ?? null
}

export function chartModelForRow(shape: PanelShapeRow & { resolvedChart?: ResolvedChart | null }, options: ChartModelOptions): ChartModel {
  return buildChartModel(shape, parsePanelShapeStyle(shape.style_json), options)
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Canvas 2D (on-screen + PNG)

// Draws in the chart's own frame translated to its box origin; the caller has already rotated about the box centre.
function drawModelCanvas(ctx: Ctx2D, model: ChartModel, style: PanelShapeStyle, width: number, height: number, includeNotice: boolean): void {
  if (model.kind === 'unavailable') {
    ctx.save()
    ctx.setLineDash([4, 3])
    ctx.strokeStyle = '#9ca3af'
    ctx.lineWidth = 1
    ctx.strokeRect(0.5, 0.5, Math.max(0, width - 1), Math.max(0, height - 1))
    ctx.setLineDash([])
    ctx.fillStyle = '#6b7280'
    ctx.font = chartFont(Math.max(9, style.textFontSize), style.textFontFamily)
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(CHART_UNAVAILABLE_TEXT, width / 2, height / 2)
    ctx.restore()
    return
  }
  const { layout, input, fontFamily } = model
  ctx.save()
  ctx.lineCap = 'butt'
  ctx.setLineDash([])
  for (const bar of layout.bars) {
    ctx.fillStyle = bar.colour
    ctx.fillRect(bar.x, bar.y, bar.width, bar.height)
  }
  ctx.strokeStyle = input.lineColour
  ctx.lineWidth = input.lineThickness
  for (const line of layout.lines) {
    ctx.beginPath()
    ctx.moveTo(line.x1, line.y1)
    ctx.lineTo(line.x2, line.y2)
    ctx.stroke()
  }
  // Prompt 305 (RS-4): the replicate dots (white, outlined in the line colour, so a dot reads on any bar colour)
  for (const dot of layout.dots) {
    ctx.beginPath()
    ctx.arc(dot.x, dot.y, dot.r, 0, Math.PI * 2)
    ctx.fillStyle = '#ffffff'
    ctx.fill()
    ctx.lineWidth = Math.max(0.75, input.lineThickness)
    ctx.stroke()
  }
  ctx.fillStyle = input.textColour
  ctx.font = chartFont(input.fontSize, fontFamily)
  ctx.textBaseline = 'alphabetic'
  for (const t of layout.texts) {
    ctx.save()
    ctx.translate(t.x, t.y)
    if (t.rotate !== 0) ctx.rotate((t.rotate * Math.PI) / 180)
    ctx.textAlign = t.anchor === 'middle' ? 'center' : t.anchor === 'end' ? 'right' : 'left'
    ctx.fillText(t.text, 0, 0)
    ctx.restore()
  }
  if (includeNotice && model.notice) {
    ctx.font = `italic ${Math.max(9, input.fontSize - 1)}px ${fontFamily}`
    ctx.fillStyle = '#b45309'
    ctx.textAlign = 'right'
    ctx.fillText(model.notice, width - 4, Math.max(10, input.fontSize))
  }
  ctx.restore()
}

export function drawChartCanvas(
  ctx: Ctx2D,
  shape: { x: number; y: number; width: number; height: number; rotation_deg: number },
  model: ChartModel,
  style: PanelShapeStyle,
  includeNotice: boolean
): void {
  ctx.save()
  ctx.translate(shape.x + shape.width / 2, shape.y + shape.height / 2)
  ctx.rotate((shape.rotation_deg * Math.PI) / 180)
  ctx.translate(-shape.width / 2, -shape.height / 2)
  drawModelCanvas(ctx, model, style, shape.width, shape.height, includeNotice)
  ctx.restore()
}

// ---------------------------------------------------------------------------------------------------------------------------------
// SVG (vector)

const SVG_NS = 'http://www.w3.org/2000/svg'

function el(name: string, attrs: Record<string, string | number | undefined>): SVGElement {
  const node = document.createElementNS(SVG_NS, name)
  for (const [key, value] of Object.entries(attrs)) if (value !== undefined) node.setAttribute(key, String(value))
  return node as SVGElement
}

export function drawChartSvg(root: SVGElement, shape: { x: number; y: number; width: number; height: number; rotation_deg: number }, model: ChartModel, style: PanelShapeStyle): void {
  const cx = shape.x + shape.width / 2
  const cy = shape.y + shape.height / 2
  const rotate = shape.rotation_deg !== 0 ? `rotate(${shape.rotation_deg}, ${cx}, ${cy}) ` : ''
  const group = el('g', { transform: `${rotate}translate(${shape.x}, ${shape.y})` })
  if (model.kind === 'unavailable') {
    group.append(el('rect', { x: 0.5, y: 0.5, width: Math.max(0, shape.width - 1), height: Math.max(0, shape.height - 1), fill: 'none', stroke: '#9ca3af', 'stroke-width': 1, 'stroke-dasharray': '4,3' }))
    const text = el('text', { x: shape.width / 2, y: shape.height / 2, 'text-anchor': 'middle', 'dominant-baseline': 'middle', 'font-size': Math.max(9, style.textFontSize), 'font-family': style.textFontFamily, fill: '#6b7280' })
    text.textContent = CHART_UNAVAILABLE_TEXT
    group.append(text)
    root.append(group)
    return
  }
  const { layout, input, fontFamily } = model
  for (const bar of layout.bars) group.append(el('rect', { x: bar.x, y: bar.y, width: bar.width, height: bar.height, fill: bar.colour }))
  for (const line of layout.lines) {
    group.append(el('line', { x1: line.x1, y1: line.y1, x2: line.x2, y2: line.y2, stroke: input.lineColour, 'stroke-width': input.lineThickness, 'stroke-linecap': 'butt' }))
  }
  for (const dot of layout.dots) group.append(el('circle', { cx: dot.x, cy: dot.y, r: dot.r, fill: '#ffffff', stroke: input.lineColour, 'stroke-width': Math.max(0.75, input.lineThickness) }))
  for (const t of layout.texts) {
    const node = el('text', {
      x: t.x,
      y: t.y,
      'text-anchor': t.anchor,
      'dominant-baseline': 'alphabetic',
      'font-size': input.fontSize,
      'font-family': fontFamily,
      fill: input.textColour,
      transform: t.rotate !== 0 ? `rotate(${t.rotate}, ${t.x}, ${t.y})` : undefined
    })
    node.textContent = t.text
    group.append(node)
  }
  root.append(group)
}
