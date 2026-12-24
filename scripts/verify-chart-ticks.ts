// Prompt 185 (CHT-1) - the x axis of a chart: one short tick at each bar's centre, the number just under it. ONE layout (layoutChart) is drawn by the editor
// canvas, the PNG export (both drawChartCanvas) and the SVG export (drawChartSvg); the TIFF export is the PNG raster. The check runs the real drawing code with a
// recording canvas context and a recording SVG document (plain Node, no DOM), and compares what each surface drew with the layout and with each other.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-chart-ticks.js
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { drawChartCanvas, drawChartSvg, type ChartModel } from '../src/renderer/src/components/figures/chartDraw'
import { X_LABEL_GAP, X_TICK_LENGTH, layoutChart, xLabelBaselineOffset, type ChartLayoutInput } from '../src/shared/chartLayout'
import { parsePanelShapeStyle } from '../src/shared/panelShapeTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const near = (a: number, b: number, eps = 1e-6): boolean => Math.abs(a - b) <= eps

const measure = (text: string, fontSize: number): number => text.length * fontSize * 0.55
const base = (over: Partial<ChartLayoutInput> = {}): ChartLayoutInput => ({
  width: 240,
  height: 150,
  bars: [
    { label: '1', value: 10, colour: '#2563eb' },
    { label: '2', value: 40, colour: '#f97316' },
    { label: '3', value: -20, colour: '#16a34a' },
    { label: '4', value: null, colour: '#db2777' }
  ],
  yTitle: 'Normalised to C2',
  fontSize: 12,
  textColour: '#000000',
  lineColour: '#000000',
  lineThickness: 1,
  barWidthPct: 60,
  valueLabels: false,
  startAtZero: true,
  measure,
  ...over
})

interface Seg {
  x1: number
  y1: number
  x2: number
  y2: number
}
interface Label {
  text: string
  x: number
  y: number
}
interface Drawn {
  segs: Seg[]
  labels: Label[]
}

// ---- canvas: a context that records the path segments and the text with the current translation applied ----
function drawOnCanvas(model: ChartModel, shape: { x: number; y: number; width: number; height: number }): Drawn {
  const segs: Seg[] = []
  const labels: Label[] = []
  const stack: Array<{ tx: number; ty: number }> = []
  let tx = 0
  let ty = 0
  let from: { x: number; y: number } | null = null
  const ctx = {
    save: (): void => void stack.push({ tx, ty }),
    restore: (): void => {
      const top = stack.pop()!
      tx = top.tx
      ty = top.ty
    },
    translate: (x: number, y: number): void => {
      tx += x
      ty += y
    },
    rotate: (): void => undefined,
    setLineDash: (): void => undefined,
    beginPath: (): void => {
      from = null
    },
    moveTo: (x: number, y: number): void => {
      from = { x: x + tx, y: y + ty }
    },
    lineTo: (x: number, y: number): void => {
      if (from) segs.push({ x1: from.x, y1: from.y, x2: x + tx, y2: y + ty })
    },
    stroke: (): void => undefined,
    fillRect: (): void => undefined,
    strokeRect: (): void => undefined,
    fillText: (text: string, x: number, y: number): void => void labels.push({ text, x: x + tx, y: y + ty })
  }
  drawChartCanvas(ctx as unknown as CanvasRenderingContext2D, { ...shape, rotation_deg: 0 }, model, parsePanelShapeStyle('{}'), false)
  return { segs, labels }
}

// ---- SVG: a document whose elements record their attributes ----
interface FakeNode {
  name: string
  attrs: Record<string, string>
  children: FakeNode[]
  textContent: string
  setAttribute: (k: string, v: string) => void
  append: (...n: FakeNode[]) => void
}
function fakeNode(name: string): FakeNode {
  const node: FakeNode = {
    name,
    attrs: {},
    children: [],
    textContent: '',
    setAttribute: (k, v) => {
      node.attrs[k] = v
    },
    append: (...n) => void node.children.push(...n)
  }
  return node
}
function drawOnSvg(model: ChartModel, shape: { x: number; y: number; width: number; height: number }): Drawn {
  ;(globalThis as unknown as { document: unknown }).document = { createElementNS: (_ns: string, name: string) => fakeNode(name) }
  const root = fakeNode('svg')
  drawChartSvg(root as unknown as SVGElement, { ...shape, rotation_deg: 0 }, model, parsePanelShapeStyle('{}'))
  const group = root.children[0]
  const [, gx, gy] = /translate\(([-\d.]+), ([-\d.]+)\)/.exec(group.attrs.transform)!.map(Number) as unknown as [unknown, number, number]
  const segs: Seg[] = []
  const labels: Label[] = []
  for (const child of group.children) {
    if (child.name === 'line') segs.push({ x1: Number(child.attrs.x1) + gx, y1: Number(child.attrs.y1) + gy, x2: Number(child.attrs.x2) + gx, y2: Number(child.attrs.y2) + gy })
    if (child.name === 'text') labels.push({ text: child.textContent, x: Number(child.attrs.x) + gx, y: Number(child.attrs.y) + gy })
  }
  return { segs, labels }
}

const sameSeg = (a: Seg, b: Seg): boolean => near(a.x1, b.x1) && near(a.y1, b.y1) && near(a.x2, b.x2) && near(a.y2, b.y2)

function checkChart(name: string, input: ChartLayoutInput, shape: { x: number; y: number; width: number; height: number }): void {
  const layout = layoutChart(input)
  const model: ChartModel = { kind: 'chart', width: input.width, height: input.height, layout, input, fontFamily: 'sans-serif', notice: null }
  const bottom = layout.plot.y + layout.plot.height
  const ticks = layout.lines.filter((l) => l.role === 'xtick')
  const labels = layout.texts.filter((t) => t.role === 'xlabel')
  assert(ticks.length === input.bars.length && labels.length === input.bars.length, `${name}: one tick and one label per bar, null-valued bars too`)
  ticks.forEach((t, i) => {
    assert(near(t.x1, t.x2) && near(t.y1, bottom) && near(t.y2, bottom + X_TICK_LENGTH), `${name}: tick ${i + 1} hangs ${X_TICK_LENGTH} px straight down from the x axis`)
    assert(near(t.x1, labels[i].x) && labels[i].anchor === 'middle', `${name}: label ${i + 1} is centred on its tick`)
    assert(near(labels[i].y, bottom + xLabelBaselineOffset(input.fontSize)), `${name}: label ${i + 1} baseline is the tick + ${X_LABEL_GAP} px + the digit height under the axis`)
  })
  const bars = layout.bars
  for (const bar of bars) {
    const tick = ticks[bar.index]
    assert(near(tick.x1, bar.x + bar.width / 2), `${name}: bar ${bar.index + 1}'s tick is at the bar's centre`)
  }
  // the label (descenders included) and the tick stay inside the chart box: nothing clips
  assert(labels.every((t) => t.y + input.fontSize * 0.25 <= input.height + 1e-6) && ticks.every((t) => t.y2 <= input.height + 1e-6), `${name}: ticks and labels sit inside the box (no clipping)`)
  assert(layout.plot.y + layout.plot.height < input.height, `${name}: the plot leaves room under it`)

  const canvas = drawOnCanvas(model, shape)
  const svg = drawOnSvg(model, shape)
  const at = (l: { x: number; y: number }): Label => ({ text: '', x: l.x + shape.x, y: l.y + shape.y })
  ticks.forEach((t, i) => {
    const want = { x1: t.x1 + shape.x, y1: t.y1 + shape.y, x2: t.x2 + shape.x, y2: t.y2 + shape.y }
    assert(canvas.segs.some((s) => sameSeg(s, want)), `${name}: the canvas (editor and PNG) draws tick ${i + 1} where the layout says`)
    assert(svg.segs.some((s) => sameSeg(s, want)), `${name}: the SVG draws tick ${i + 1} where the layout says`)
    const lab = at(labels[i])
    const c = canvas.labels.find((l) => l.text === labels[i].text && near(l.x, lab.x) && near(l.y, lab.y))
    const v = svg.labels.find((l) => l.text === labels[i].text && near(l.x, lab.x) && near(l.y, lab.y))
    assert(c !== undefined && v !== undefined, `${name}: label ${i + 1} is drawn at the same place by the canvas and the SVG`)
  })
  assert(canvas.segs.length === svg.segs.length && canvas.labels.length === svg.labels.length, `${name}: canvas and SVG draw the same number of lines and texts`)
  assert(canvas.segs.every((s, i) => sameSeg(s, svg.segs[i])), `${name}: canvas and SVG draw the same lines in the same order`)
}

checkChart('mixed values', base(), { x: 0, y: 0, width: 240, height: 150 })
checkChart('moved box', base(), { x: 37, y: 91, width: 240, height: 150 })
checkChart('all positive, small font', base({ fontSize: 8, bars: [{ label: 'a', value: 3, colour: '#000' }, { label: 'b', value: 9, colour: '#000' }] }), { x: 5, y: 5, width: 240, height: 150 })
checkChart('large font', base({ fontSize: 24, height: 220, width: 320 }), { x: 0, y: 0, width: 320, height: 220 })
checkChart('lane aligned', base({ lanePlotWidth: 160, width: 220, bars: [{ label: '1', value: 5, colour: '#000', laneU: 0.1 }, { label: '2', value: 6, colour: '#000', laneU: 0.5 }, { label: '3', value: 7, colour: '#000', laneU: 0.9 }] }), { x: 12, y: 8, width: 220, height: 150 })
checkChart('negative only, zero line at the top', base({ bars: [{ label: '1', value: -5, colour: '#000' }, { label: '2', value: -9, colour: '#000' }] }), { x: 0, y: 0, width: 240, height: 150 })

// ---- the numbers are close to the axis: closer than before (a baseline of 1.1 x font size + 2 px), and the tick is drawn ----
{
  const fs = 12
  assert(xLabelBaselineOffset(fs) < fs * 1.1 + 2, 'the number sits closer to the x axis than the old 1.1 x font size + 2 px')
  assert(xLabelBaselineOffset(fs) - fs * 0.72 >= X_TICK_LENGTH, 'but its top is still below the end of the tick')
}

// ---- zero inside the scale: the ticks hang from a bottom axis line, not from thin air ----
{
  const L = layoutChart(base())
  const bottom = L.plot.y + L.plot.height
  assert(L.zeroY !== null && L.zeroY < bottom - 1, 'mixed values: zero is above the bottom of the plot')
  assert(L.lines.some((l) => l.role === 'axis' && near(l.y1, bottom) && near(l.x1, L.plot.x) && near(l.x2, L.plot.x + L.plot.width)), 'a bottom axis line is drawn for the ticks to hang from')
  const pos = layoutChart(base({ bars: [{ label: '1', value: 5, colour: '#000' }, { label: '2', value: 8, colour: '#000' }] }))
  assert(pos.lines.filter((l) => l.role === 'axis').length === 1, 'all positive: the zero line IS the bottom axis, no extra line')
}

// ---- Save as new figure (textInCells): the labels are cells of the figure, so there are no ticks or labels in the chart ----
{
  const L = layoutChart(base({ textInCells: true }))
  assert(!L.lines.some((l) => l.role === 'xtick') && !L.texts.some((t) => t.role === 'xlabel'), 'textInCells: no x ticks or x labels (the cells carry them)')
}

// ---- one geometry: no theme colours, and every export path draws through chartDraw ----
{
  const draw = readFileSync(join(process.cwd(), 'src/renderer/src/components/figures/chartDraw.ts'), 'utf8')
  assert(!/var\(--bs|useTheme|themes'/.test(draw), 'chartDraw uses no theme tokens: charts never follow the app theme')
  const exp = readFileSync(join(process.cwd(), 'src/renderer/src/components/figures/figureExport.ts'), 'utf8')
  assert(/drawChartSvg\(root, shape, chartModelForRow/.test(exp) && /drawChartCanvas\(ctx, shape, chartModelForRow/.test(exp), 'the SVG export draws charts with drawChartSvg and the PNG export with drawChartCanvas, both from chartModelForRow')
  const grid = readFileSync(join(process.cwd(), 'src/renderer/src/components/figures/FigureGridCanvas.tsx'), 'utf8')
  assert(/drawChartCanvas\(/.test(grid), 'the editor draws charts with the same drawChartCanvas')
  const tiffSrc = readFileSync(join(process.cwd(), 'src/main/export/figureTiff.ts'), 'utf8')
  assert(/figurePngToTiff\(png: Uint8Array\)/.test(tiffSrc), 'the TIFF export only re-encodes the figure PNG (the same pixels as PNG)')
  assert(!/drawChart/.test(readFileSync(join(process.cwd(), 'src/main/export/figureTiff.ts'), 'utf8')), 'the TIFF writer draws no chart of its own (it encodes the renderer\'s raster)')
}

// ---- CHT-2 (source level): the Chart settings are an expandable group of the right Details strip, in place, one level; the Shapes tab no longer repeats them ----
{
  const src = (rel: string): string => readFileSync(join(process.cwd(), 'src/renderer/src/components/figures', rel), 'utf8')
  const strip = src('FigureDetailsStrip.tsx')
  assert(/<InspectorSection title="Chart"[^>]*>\s*<ViewOnlyFieldset>\s*<ChartInspector chart=\{selectedChart\} \/>/.test(strip) && /selectedChart\.panelId === panelId/.test(strip), 'the Details strip holds a `Chart` group with the chart inspector, for the selected chart of the open figure only')
  assert(!/<ChartInspector/.test(src('TrendShapesPanel.tsx')), 'the Shapes tab no longer shows the chart settings (the strip replaces them, nothing is duplicated)')
  const insp = src('ChartInspector.tsx')
  assert(!/bs-trend-shapes-section-label">Chart</.test(insp), 'the inspector draws no heading of its own (the group title is the heading)')
  for (const label of ['Chart value', 'Chart axis minimum', 'Chart axis maximum', 'Chart bar width', 'Chart font size', 'Value labels', 'Detach', 'Refresh', 'Relink', 'Align to lanes', 'Reset']) {
    assert(insp.includes(label), `the group keeps the control: ${label}`)
  }
  assert(/barColours: \{ \[key\]: color \}/.test(insp) && /barColours: \{ \[key\]: null \}/.test(insp), 'a bar colour and its Reset are each one style patch (one undo step)')
  const section = readFileSync(join(process.cwd(), 'src/renderer/src/components/canvas/InspectorSection.tsx'), 'utf8')
  assert(/aria-expanded=\{open\}/.test(section) && /\{open && </.test(section), 'the group opens and closes in place (a toggle, no navigation)')
}

console.log('verify-chart-ticks: all checks passed')
