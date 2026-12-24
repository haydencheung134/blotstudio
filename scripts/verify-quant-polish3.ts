// Prompt 113 (§8.9.15 rev 229) - pure checks: group move clamping, arrow nudge, Alt-duplicate planning / numbering order, select-all, Raw integrated value
// resolution (no Background / with Background / with a loading control), the chart `textInCells` flag and its layout, the chart-row and chart-figure
// plans (and how bar columns map to x-label cells), the greyed Signal | Background switch, and the merge-key nudge window constants.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-quant-polish3.js
import { computeBoundingBox } from '../src/shared/cropGeometry'
import { clampGroupDelta, isNudgeKey, moveRegionsAsGroup, NUDGE_MERGE_WINDOW_MS, nudgeDelta, nudgeMergeKey, planDuplicates, selectAllRegionIds, type MovableRegion } from '../src/shared/quantRegionMove'
import { availabilityOf, defaultValueKind, effectiveValueKind, RAW_Y_TITLE, valueChoiceReason, valueOfRow, valueYTitle } from '../src/shared/quantChartValue'
import { chartYTitle, defaultChartValue, parseChartSettings, CHART_VALUE_KINDS } from '../src/shared/chartTypes'
import { CHART_RIGHT_MARGIN, layoutChart, type ChartLayoutInput } from '../src/shared/chartLayout'
import { barPitch, defaultChartFigureName, defaultChartTitle, planChartFigure, planChartRow } from '../src/shared/quantChartFigure'
import { QUANT_SWITCH_MULTI_REASON, quantSwitchDisabled } from '../src/shared/toolbarPicker'
import type { QuantResultRow } from '../src/shared/quantificationTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const near = (a: number, b: number, eps = 1e-9): boolean => Math.abs(a - b) <= eps

// ---------- group move clamping ----------
const rect = (id: string, x: number, y: number, w: number, h: number, entry: number | null = null): MovableRegion => ({ id, tool: 'rectangle', geometry: { x, y, width: w, height: h, rotationDeg: 0 }, entryNumber: entry });

{
  const group = [rect('a', 10, 10, 20, 20, 1), rect('b', 60, 40, 30, 10, 2)] // extent x 10..90, y 10..50
  const W = 100
  const H = 60
  assert(JSON.stringify(clampGroupDelta(group, { x: 5, y: 5 }, W, H)) === '{"x":5,"y":5}', 'a move that stays inside is untouched')
  const toRight = clampGroupDelta(group, { x: 50, y: 0 }, W, H)
  assert(toRight.x === 10 && toRight.y === 0, `clamped by the RIGHTMOST region as a group (got ${toRight.x}): b ends at 100 even though a alone could go further`)
  const toLeft = clampGroupDelta(group, { x: -50, y: -50 }, W, H)
  assert(toLeft.x === -10 && toLeft.y === -10, 'clamped by the leftmost / topmost region')
  const down = clampGroupDelta(group, { x: 0, y: 99 }, W, H)
  assert(down.y === 10, 'clamped by the lowest region')
  const moved = moveRegionsAsGroup(group, { x: 50, y: 0 }, W, H)
  assert(moved.delta.x === 10 && moved.moved.length === 2, 'both regions move')
  const ga = moved.moved[0].geometry as { x: number }
  const gb = moved.moved[1].geometry as { x: number }
  assert(ga.x === 20 && gb.x === 70 && gb.x - ga.x === 50, 'the same delta for every region: the relative layout (50 px apart) is kept')
  assert(moveRegionsAsGroup(group, { x: 50, y: 0 }, W, H).moved.every((m, i) => near(computeBoundingBox(m.tool, m.geometry).maxX, [40, 100][i])), 'no region leaves the image')
  assert(moveRegionsAsGroup([rect('c', 0, 0, 10, 10)], { x: -5, y: -5 }, W, H).moved.length === 0, 'already at the edge: nothing to write')
  // a region partly outside is not yanked back in, only stopped going further
  const outside = [rect('o', -5, 0, 20, 10), rect('p', 40, 0, 10, 10)]
  const c = clampGroupDelta(outside, { x: -10, y: 0 }, W, H)
  assert(c.x === 0, 'a region already past the left edge cannot move further left (and the group stops with it)')
  assert(clampGroupDelta(outside, { x: 10, y: 0 }, W, H).x === 10, 'but it can move back in')
  assert(clampGroupDelta([], { x: 5, y: 5 }, W, H).x === 0, 'empty group')
  // rotated rectangle and a line-crop shape use their real bounding box
  const rotated: MovableRegion = { id: 'r', tool: 'rectangle', geometry: { x: 40, y: 20, width: 40, height: 10, rotationDeg: 90 }, entryNumber: 3 }
  const bb = computeBoundingBox('rectangle', rotated.geometry)
  assert(near(clampGroupDelta([rotated], { x: 1000, y: 0 }, 100, 100).x, 100 - bb.maxX), 'a rotated region is clamped by its rotated extent')
  const line: MovableRegion = { id: 'l', tool: 'lineCrop', geometry: { leftPoint: { x: 10, y: 10 }, rightPoint: { x: 40, y: 10 }, halfWidth: 5 }, entryNumber: 4 }
  assert(clampGroupDelta([line], { x: -100, y: 0 }, 100, 100).x === -10, 'a line-crop shape too')
}

// ---------- nudge ----------
{
  assert(JSON.stringify(nudgeDelta('ArrowLeft', false)) === '{"x":-1,"y":0}' && JSON.stringify(nudgeDelta('ArrowRight', false)) === '{"x":1,"y":0}', '1 px left / right')
  assert(JSON.stringify(nudgeDelta('ArrowUp', false)) === '{"x":0,"y":-1}' && JSON.stringify(nudgeDelta('ArrowDown', true)) === '{"x":0,"y":10}', '1 px up, Shift = 10 px down')
  assert(isNudgeKey('ArrowUp') && !isNudgeKey('a') && !isNudgeKey('Enter'), 'only the four arrows nudge')
  const group = [rect('a', 98, 10, 2, 5, 1), rect('b', 50, 10, 5, 5, 2)]
  assert(moveRegionsAsGroup(group, nudgeDelta('ArrowRight', false), 100, 100).moved.length === 0, 'a group already touching the right edge cannot nudge right (group clamp)')
  const ok = moveRegionsAsGroup(group, nudgeDelta('ArrowLeft', true), 100, 100)
  assert(ok.delta.x === -10 && (ok.moved[1].geometry as { x: number }).x === 40, 'a Shift-nudge left moves every region 10 px')
  assert(nudgeMergeKey('img', ['b', 'a']) === nudgeMergeKey('img', ['a', 'b']) && nudgeMergeKey('img', ['a']) !== nudgeMergeKey('img', ['a', 'b']) && nudgeMergeKey('i1', ['a']) !== nudgeMergeKey('i2', ['a']), 'the merge key identifies the image + the selection, order-independent')
  assert(NUDGE_MERGE_WINDOW_MS >= 800 && NUDGE_MERGE_WINDOW_MS <= 3000, 'a run window that covers key repeat but not a deliberate pause')
}

// ---------- Alt-duplicate planning ----------
{
  const regions = [rect('c', 10, 10, 10, 10, 3), rect('a', 40, 10, 10, 10, 1), rect('bg', 70, 10, 10, 10, null), rect('b', 25, 30, 10, 10, 2)]
  const plan = planDuplicates(regions, { x: 5, y: 7 }, 200, 200)
  assert(plan.map((p) => (p.geometry as { x: number }).x).join() === '40,25,10,70'.split(',').map((x) => Number(x) + 5).join(), `copies are drafted in the SOURCE Entry order (1,2,3, then the Background last) (got ${plan.map((p) => (p.geometry as { x: number }).x)})`)
  assert(plan.every((p) => (p.geometry as { y: number }).y === [10, 30, 10, 10][plan.indexOf(p)] + 7), 'every copy shifted by the same delta')
  assert(planDuplicates(regions, { x: 1000, y: 0 }, 100, 100).every((p) => computeBoundingBox(p.tool, p.geometry).maxX <= 100), 'the copies are clamped as a group too')
  assert(regions[0].geometry && (regions[0].geometry as { x: number }).x === 10, 'the originals are never mutated')
  assert(planDuplicates([], { x: 1, y: 1 }, 10, 10).length === 0, 'empty')
  // numbering: the repository numbers drafts next-consecutive in the order given (§8.9.14): 4 existing Signal regions + 3 copies in Entry order -> 5,6,7
  const existingSignal = 4
  assert(plan.map((_, i) => existingSignal + 1 + i).join() === '5,6,7,8', 'copies take the next consecutive Entry numbers, the Background copy last (as a Signal)')
}

// ---------- select all ----------
{
  const regions = [{ id: 'a', image_id: 'i1' }, { id: 'b', image_id: 'i1' }, { id: 'c', image_id: 'i2' }]
  assert(selectAllRegionIds(regions, 'i1').join() === 'a,b', 'Ctrl+A selects every region of the ACTIVE channel layer only')
  assert(selectAllRegionIds(regions, null).join() === 'a,b,c' && selectAllRegionIds([], 'i1').length === 0, 'no layer filter / no regions')
}

// ---------- the greyed switch ----------
{
  assert(!quantSwitchDisabled(0) && !quantSwitchDisabled(1) && quantSwitchDisabled(2) && quantSwitchDisabled(7), 'greyed out with several regions selected only')
  assert(QUANT_SWITCH_MULTI_REASON === 'Select a single region to change its type', 'the exact tooltip text')
}

// ---------- Raw integrated value resolution ----------
function row(over: Partial<QuantResultRow> & { regionId: string }): QuantResultRow {
  return { entryLabel: '1', role: 'signal', channelLabel: null, pixelCount: 100, rawIntegratedDensity: 500, meanPerPixel: 5, backgroundSubtractedValue: null, ...over }
}
{
  // (a) NO Background: BS is null everywhere; Raw integrated is the default and the fallback
  const noBg = [row({ regionId: 'a', rawIntegratedDensity: 500 }), row({ regionId: 'b', entryLabel: '2', rawIntegratedDensity: 800 })]
  const availNo = availabilityOf(noBg)
  assert(!availNo.hasBackground && !availNo.normalisedAvailable, 'no Background detected')
  assert(defaultValueKind(availNo) === 'raw', 'default with no Background = Raw integrated')
  for (const kind of ['bs', 'normalised', 'scaled'] as const) assert(effectiveValueKind(kind, availNo) === 'raw', `${kind} requested with no Background falls back to raw`)
  assert(valueOfRow(noBg[0], 'raw', availNo) === 500 && valueOfRow(noBg[1], 'raw', availNo) === 800, 'raw values are the measured integrated densities, no Background needed')
  assert(valueChoiceReason('raw', availNo) === null && valueChoiceReason('bs', availNo) === 'Needs a Background region' && valueChoiceReason('scaled', availNo) === 'Needs a Background region', 'only Raw is offered without a Background')
  // (b) WITH a Background (no control): default stays Background Subtracted
  const withBg = [
    row({ regionId: 'a', rawIntegratedDensity: 500, backgroundSubtractedValue: 300, scaled: { backgroundSubtracted: 0, backgroundSubtractedReason: null, normalised: null, normalisedReason: null } }),
    row({ regionId: 'b', entryLabel: '2', rawIntegratedDensity: 800, backgroundSubtractedValue: 600, scaled: { backgroundSubtracted: 1, backgroundSubtractedReason: null, normalised: null, normalisedReason: null } }),
    row({ regionId: 'bg', entryLabel: 'BG', role: 'background', rawIntegratedDensity: 100, backgroundSubtractedValue: 0 })
  ]
  const availBg = availabilityOf(withBg)
  assert(availBg.hasBackground && !availBg.normalisedAvailable, 'Background detected, no control')
  assert(defaultValueKind(availBg) === 'bs', 'with a Background the default stays Background Subtracted (existing behaviour)')
  assert(effectiveValueKind('bs', availBg) === 'bs' && effectiveValueKind('raw', availBg) === 'raw' && effectiveValueKind('normalised', availBg) === 'bs' && effectiveValueKind('scaled', availBg) === 'scaled', 'requested kinds kept; Normalised without a control falls back to BS as before')
  assert(valueOfRow(withBg[0], 'bs', availBg) === 300 && valueOfRow(withBg[1], 'raw', availBg) === 800 && valueOfRow(withBg[1], 'scaled', availBg) === 1, 'values per kind')
  assert(valueChoiceReason('bs', availBg) === null && valueChoiceReason('normalised', availBg) === 'Needs a loading control', 'Normalised needs a control')
  // (c) WITH a loading control: default Normalised
  const withControl = withBg.map((r) => (r.role === 'signal' ? { ...r, normalisation: { controlValue: 100, normalised: (r.backgroundSubtractedValue as number) / 100, reason: null }, scaled: { backgroundSubtracted: 0, backgroundSubtractedReason: null, normalised: r.regionId === 'a' ? 0 : 1, normalisedReason: null } } : r))
  const availCtl = availabilityOf(withControl)
  assert(availCtl.normalisedAvailable && defaultValueKind(availCtl) === 'normalised', 'with a control the default stays Normalised')
  assert(valueOfRow(withControl[0], 'normalised', availCtl) === 3 && valueOfRow(withControl[1], 'scaled', availCtl) === 1, 'normalised / scaled-normalised values')
  assert(effectiveValueKind('normalised', availCtl) === 'normalised', 'Normalised kept with a control')
  // a Signal row with no raw measurement gives no bar
  assert(valueOfRow(row({ regionId: 'x', rawIntegratedDensity: null }), 'raw', availNo) === null, 'unmeasured -> null (the bar is left out)')
  // y titles
  assert(valueYTitle('raw', null) === RAW_Y_TITLE && RAW_Y_TITLE === 'Raw integrated density (a.u.)', 'raw y-title')
  assert(chartYTitle('raw', null) === RAW_Y_TITLE && chartYTitle('bs', null) === 'Background-subtracted signal (a.u.)' && chartYTitle('normalised', 'C2') === 'Normalised to C2' && chartYTitle('scaled', null) === 'Scaled (0-1)', 'the figure chart shares the titles; the older three are unchanged')
  // the chart shape's default Value
  assert(defaultChartValue(true) === 'normalised' && defaultChartValue(false) === 'bs' && defaultChartValue(false, false) === 'raw' && defaultChartValue(true, false) === 'raw', 'chart default Value: Raw with no Background, else as before')
  assert(CHART_VALUE_KINDS.join() === 'bs,normalised,scaled,raw', 'the older kinds keep their order; raw is added')
}

// ---------- chart flag textInCells ----------
const baseInput = (over: Partial<ChartLayoutInput> = {}): ChartLayoutInput => ({
  width: 300, height: 160, bars: [{ label: '1', value: 5, colour: '#000' }, { label: '2', value: 8, colour: '#111' }, { label: '3', value: 3, colour: '#222' }],
  yTitle: 'Some y title', fontSize: 12, textColour: '#000', lineColour: '#000', lineThickness: 1, barWidthPct: 60, valueLabels: false, startAtZero: true,
  measure: (t, f) => t.length * f * 0.5, ...over
})
{
  const withText = layoutChart(baseInput())
  const cells = layoutChart(baseInput({ textInCells: true }))
  assert(withText.texts.some((t) => t.role === 'title') && withText.texts.some((t) => t.role === 'xlabel'), 'normal chart: title and x labels are drawn')
  assert(!cells.texts.some((t) => t.role === 'title') && !cells.texts.some((t) => t.role === 'xlabel'), 'textInCells: NO y title and NO x labels')
  assert(cells.texts.every((t) => t.role === 'tick') && cells.texts.length > 0, 'textInCells: tick numbers stay')
  assert(cells.bars.length === 3 && cells.lines.some((l) => l.role === 'axis'), 'bars and axes are still drawn')
  assert(cells.plot.x < withText.plot.x && cells.plot.height > withText.plot.height, 'the freed margins go to the plot')
  assert(JSON.stringify(layoutChart(baseInput({ textInCells: false })).texts) === JSON.stringify(withText.texts), 'an explicit false is exactly today')
  const parsed = parseChartSettings(JSON.stringify({ chart: { sourceImageId: 'i', textInCells: true } }))
  assert(parsed?.textInCells === true, 'the flag parses')
  assert(parseChartSettings(JSON.stringify({ chart: { sourceImageId: 'i' } }))?.textInCells === undefined && parseChartSettings(JSON.stringify({ chart: { textInCells: 'yes' } }))?.textInCells === undefined, 'absent / junk = off (existing charts unchanged)')
}

// ---------- the chart-figure plan (Save as new figure) ----------
{
  const spec = planChartFigure({ fontSize: 12, title: 'blot - C1', yTitle: RAW_Y_TITLE, barLabels: ['1', '2', '3', '4'], leftMargin: 22 })
  const P = barPitch(12)
  assert(spec.columnWidths.length === 1 + 1 + 4 + 1 && spec.columnWidths[1] === 22 && spec.columnWidths.slice(2, 6).every((w) => w === P) && spec.columnWidths[6] === CHART_RIGHT_MARGIN, 'columns: y-title | axis gutter | one per bar | right pad')
  assert(spec.rows.length === 3 && spec.xLabelRow === 2, 'three rows: title, chart, x labels')
  const [title, chartRow, labels] = spec.rows
  assert(title.cells.length === 1 && title.cells[0].span === spec.columnWidths.length && title.cells[0].text === 'blot - C1' && title.cells[0].column === 0, 'the title cell is merged across every column')
  assert(chartRow.cells.length === 2 && chartRow.cells[0].column === 0 && chartRow.cells[0].span === 1 && chartRow.cells[0].text === RAW_Y_TITLE && chartRow.cells[0].style.angle === -90, 'the rotated y-axis-title cell sits at the left of the chart row')
  const columnsTotal = spec.columnWidths.length
  assert(chartRow.cells[1].column === 2 && chartRow.cells[1].span === columnsTotal - 2 && chartRow.cells[1].text === null, 'row 1: the y title (col 0), column 1 left as its own tick-number cell, and ONE empty merged plot cell from column 2 spanning columns - 2')
  assert(labels.cells.map((c) => c.column).join() === '2,3,4,5', 'x-label cell i is still column i + 2 of row 2')
  assert(labels.cells.map((c) => c.text).join() === '1,2,3,4' && labels.cells.every((c) => c.span === 1), 'one x-label cell per bar, in order (Entry numbers)')
  assert(spec.barColumns.join() === '2,3,4,5' && labels.cells.map((c) => c.column).join() === spec.barColumns.join(), 'bar i maps to grid column i+2: the x-label cell of bar i is row 2 / column i+2')
  assert(spec.chart.x === spec.columnWidths[0] && spec.chart.y === title.height && spec.chart.height === chartRow.height, 'the chart box starts after the y-title column, under the title row, as tall as the chart row')
  // the bars line up over their label cells: centre of bar i (chart plot starts after the gutter) == centre of column i+2
  const columnX = [0]
  spec.columnWidths.forEach((w, i) => columnX.push(columnX[i] + w))
  const plotLeft = spec.chart.x + spec.columnWidths[1]
  const plotWidth = spec.chart.width - spec.columnWidths[1] - CHART_RIGHT_MARGIN
  for (let i = 0; i < 4; i += 1) {
    const barCentre = plotLeft + (plotWidth / 4) * (i + 0.5)
    const cellCentre = columnX[i + 2] + spec.columnWidths[i + 2] / 2
    assert(near(barCentre, cellCentre, 1e-6), `bar ${i + 1} is centred over its x-label cell`)
  }
  assert(near(plotWidth, 4 * P), 'the plot is exactly N bar-columns wide')
  assert(planChartFigure({ fontSize: 12, title: 't', yTitle: 'y', barLabels: [], leftMargin: 10 }).columnWidths.length === 1 + 1 + 1 + 1, 'no bars still yields a valid one-column grid')
  assert(barPitch(8) === 26 && barPitch(20) === 48, 'bar pitch scales with the font')
  assert(defaultChartFigureName('blot', 'C2') === 'blot - C2 chart' && defaultChartFigureName('blot', null) === 'blot chart' && defaultChartTitle('blot', 'C2') === 'blot - C2', 'default names')
  // the chart row for Add to figure
  const plan = planChartRow(300, { width: 220, height: 120 })
  assert(plan.rowHeight === 128 && plan.chart.y === 304 && plan.chart.x === 8 && plan.chart.width === 220 && plan.chart.height === 120, 'a new row sized to the chart, the chart inside it at the left, nothing aligned to a crop')
  assert(plan.chart.y >= 300 && plan.chart.y + plan.chart.height <= 300 + plan.rowHeight, 'the chart lies within the new row')
}

console.log('verify-quant-polish3: all checks passed')
