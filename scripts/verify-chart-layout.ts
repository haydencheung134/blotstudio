// Prompt 107 (§10.6.2 rev 224) - pure checks for the floating `chart` shape: nice ticks (positive / negative / mixed / tiny / huge / equal /
// single / fixed min-max), bar + label layout, lane projection through the crop frame, value defaults, tolerant settings parsing.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-chart-layout.js
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  CHART_UNAVAILABLE_TEXT,
  chartYTitle,
  defaultChartValue,
  entryColour,
  parseChartSettings,
  snapshotFromResolved,
  barsFromSnapshot
} from '../src/shared/chartTypes'
import { defaultChartSize, formatTicks, formatValueLabel, layoutChart, niceScale, tickDecimals, type ChartLayoutInput } from '../src/shared/chartLayout'
import { LANE_MAX_ROTATION_DEG, laneAvailability, projectToCellFraction, regionCentre } from '../src/shared/chartLanes'
import type { CropFrame } from '../src/shared/figureCellFrame'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const near = (a: number, b: number, eps = 1e-6): boolean => Math.abs(a - b) <= eps

// ---------- nice ticks ----------
function checkScale(name: string, dataMin: number, dataMax: number, opts: { fixedMin?: number; fixedMax?: number; includeZero: boolean }) {
  const s = niceScale(dataMin, dataMax, opts)
  assert(s.ticks.length >= 4 && s.ticks.length <= 6, `${name}: 4-6 ticks (got ${s.ticks.length}: ${s.ticks.join(',')})`)
  const mantissa = s.step / 10 ** Math.floor(Math.log10(s.step) + 1e-9)
  assert([1, 2, 5].some((m) => near(mantissa, m, 1e-6)), `${name}: step ${s.step} is 1/2/5 x 10^k`)
  for (let i = 1; i < s.ticks.length; i += 1) assert(near(s.ticks[i] - s.ticks[i - 1], s.step, s.step * 1e-6), `${name}: ticks evenly spaced`)
  return s
}
{
  let s = checkScale('all positive', 3, 87, { includeZero: true })
  assert(s.min === 0 && s.max >= 87, 'all positive: zero line included, data never clipped')
  s = checkScale('all negative', -87, -3, { includeZero: true })
  assert(s.max === 0 && s.min <= -87, 'all negative: zero included at the top, data never clipped')
  s = checkScale('mixed', -40, 120, { includeZero: true })
  assert(s.min <= -40 && s.max >= 120 && s.ticks.includes(0), 'mixed: both ends covered and zero is a tick')
  s = checkScale('tiny', 0.00012, 0.00048, { includeZero: true })
  assert(s.max >= 0.00048 && s.min === 0, 'tiny values scale')
  s = checkScale('huge', 2_500_000, 9_900_000, { includeZero: true })
  assert(s.max >= 9_900_000, 'huge values scale')
  s = checkScale('equal values', 7, 7, { includeZero: true })
  assert(s.min === 0 && s.max >= 7, 'equal positive values still get a sane range from 0')
  s = checkScale('equal values, no zero', 7, 7, { includeZero: false })
  assert(s.min < 7 && s.max > 7, 'equal values without zero are opened around the value')
  s = checkScale('single zero value', 0, 0, { includeZero: true })
  assert(s.min === 0 && s.max > 0, 'a single zero value: a range above zero')
  s = checkScale('single negative', -5, -5, { includeZero: true })
  assert(s.max === 0 && s.min <= -5, 'a single negative value hangs from zero')
  s = niceScale(3, 87, { fixedMin: 0, fixedMax: 100, includeZero: true })
  assert(s.min === 0 && s.max === 100 && s.ticks.length >= 4 && s.ticks.length <= 6, 'fixed 0..100: the ends are exactly as asked')
  s = niceScale(3, 87, { fixedMin: 10, fixedMax: 95, includeZero: true })
  assert(s.min === 10 && s.max === 95 && s.ticks.every((t) => t >= 10 && t <= 95), 'fixed 10..95: ticks stay inside the fixed ends')
  s = niceScale(3, 87, { fixedMax: 50, includeZero: true })
  assert(s.max === 50 && s.min === 0, 'only Max fixed: min stays automatic')
  s = niceScale(3, 87, { fixedMin: 50, fixedMax: 10, includeZero: true })
  assert(s.max >= 87, 'an impossible fixed pair (min >= max) is ignored: automatic scale')
  s = niceScale(45, 90, { includeZero: false })
  assert(s.min > 0 && s.min <= 45 && s.max >= 90 && s.ticks.length >= 4 && s.ticks.length <= 6, 'Axis starts at 0 OFF: the scale fits the data (does not reach down to 0)')
  // never -0, never NaN
  s = niceScale(-40, 120, { includeZero: true })
  assert(s.ticks.every((t) => Number.isFinite(t) && !Object.is(t, -0)), 'no NaN / -0 ticks')
  s = niceScale(NaN, NaN, { includeZero: true })
  assert(Number.isFinite(s.min) && Number.isFinite(s.max), 'no data at all still yields a finite scale')
}

// ---------- tick formatting ----------
{
  assert(tickDecimals(5) === 0 && tickDecimals(0.5) === 1 && tickDecimals(0.2) === 1 && tickDecimals(0.05) === 2 && tickDecimals(10) === 0, 'fewest decimals from the step')
  const s = niceScale(0, 1, { includeZero: true })
  const labels = formatTicks(s.ticks, s.step)
  assert(new Set(labels).size === labels.length, 'tick labels are distinct')
  assert(labels.every((l) => l.length <= 4), `0..1 labels are short: ${labels.join(' ')}`)
  const big = niceScale(0, 4_000_000, { includeZero: true })
  const bigLabels = formatTicks(big.ticks, big.step)
  assert(bigLabels.includes('2e6') && bigLabels.includes('0'), `large values use the 1e6 style: ${bigLabels.join(' ')}`)
  const half = niceScale(0, 3_500_000, { includeZero: true })
  assert(formatTicks(half.ticks, half.step).some((l) => /^\d(\.\d)?e6$/.test(l)), 'scientific labels keep a short mantissa')
  const tiny = niceScale(0, 0.0005, { includeZero: true })
  assert(formatTicks(tiny.ticks, tiny.step).some((l) => /e-4$/.test(l)), 'tiny values use e-notation')
  assert(formatValueLabel(0, false) === '0' && formatValueLabel(123.456, false) === '123' && formatValueLabel(0.012345, false) === '0.0123', 'value labels: three significant digits')
  assert(formatValueLabel(2_345_678, true) === '2.35e6', 'value labels follow a scientific axis')
}

// ---------- layout ----------
const measure = (text: string, fontSize: number): number => text.length * fontSize * 0.55
function base(over: Partial<ChartLayoutInput> = {}): ChartLayoutInput {
  return {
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
  }
}
{
  const L = layoutChart(base())
  assert(L.bars.length === 3, 'a bar with no value draws nothing (but keeps its slot)')
  assert(L.zeroY !== null && L.lines.some((l) => l.role === 'zero' && near(l.y1, L.zeroY as number)), 'the zero line is drawn')
  const b1 = L.bars[0]
  const b3 = L.bars[2]
  assert(b1.y + b1.height <= (L.zeroY as number) + 1e-6 && b3.y >= (L.zeroY as number) - 1e-6, 'positive bars rise from zero, negative bars hang below it')
  assert(L.bars.every((b) => b.y >= L.plot.y - 1e-6 && b.y + b.height <= L.plot.y + L.plot.height + 1e-6), 'no bar is clipped by the plot')
  const slot = L.plot.width / 4
  assert(near(L.bars[0].x + L.bars[0].width / 2, L.plot.x + slot * 0.5) && near(L.bars[1].x + L.bars[1].width / 2, L.plot.x + slot * 1.5), 'evenly spaced centres')
  assert(near(L.bars[0].width, slot * 0.6), 'bar width = 60 % of the pitch')
  assert(L.texts.filter((t) => t.role === 'xlabel').length === 4, 'one x label per entry')
  const title = L.texts.find((t) => t.role === 'title')
  assert(title !== undefined && title.rotate === -90 && title.text === 'Normalised to C2', 'rotated y axis title')
  assert(L.plot.x > 0 && L.plot.x + L.plot.width <= 240 && L.plot.y + L.plot.height <= 150, 'the plot sits inside the chart box')
  const long = layoutChart(base({ yTitle: 'Background-subtracted signal (a.u.)', height: 70 }))
  assert((long.texts.find((t) => t.role === 'title')?.text ?? '').length < 'Background-subtracted signal (a.u.)'.length, 'a title too long for the plot is shortened, not overflowing')
  const labelled = layoutChart(base({ valueLabels: true }))
  const vl = labelled.texts.filter((t) => t.role === 'value')
  assert(vl.length === 3, 'value labels for bars that have a value')
  const pos = vl[0]
  assert(pos.y < labelled.bars[0].y, 'value label above a positive bar')
  assert(vl[2].y > labelled.bars[2].y + labelled.bars[2].height, 'value label below a negative bar')
  const w50 = layoutChart(base({ barWidthPct: 50 }))
  assert(near(w50.bars[0].width, (w50.plot.width / 4) * 0.5), 'bar width follows the stepper')
  // fixed scale below the data: bars are clamped to the plot and marked
  const fixed = layoutChart(base({ yMax: 20 }))
  assert(fixed.bars[1].clipped && near(fixed.bars[1].y, fixed.plot.y), 'a bar beyond a fixed Max is clamped to the plot top and flagged')
  const empty = layoutChart(base({ bars: [] }))
  assert(empty.bars.length === 0 && empty.lines.length > 0, 'no bars at all still draws the axis')
  assert(Number.isFinite(defaultChartSize(5, 12).width) && defaultChartSize(30, 12).width <= 420, 'default size is bounded')
}

// ---------- lane alignment: layout ----------
{
  const lanes = base({
    lanePlotWidth: 300,
    width: 340,
    bars: [
      { label: '1', value: 5, colour: '#000', laneU: 0.1 },
      { label: '2', value: 6, colour: '#000', laneU: 0.3 },
      { label: '3', value: 7, colour: '#000', laneU: 0.7 }
    ]
  })
  const L = layoutChart(lanes)
  assert(near(L.plot.width, 300), 'the plot is exactly the cell width wide')
  assert(near(L.bars[0].x + L.bars[0].width / 2, L.plot.x + 30) && near(L.bars[1].x + L.bars[1].width / 2, L.plot.x + 90) && near(L.bars[2].x + L.bars[2].width / 2, L.plot.x + 210), 'bars centred on their lane fractions')
  assert(near(L.bars[0].width, 60 * 0.6), 'bar width = 60 % of the lane pitch (smallest gap, 60 px)')
  const single = layoutChart(base({ lanePlotWidth: 200, bars: [{ label: '1', value: 5, colour: '#000', laneU: 0.5 }] }))
  assert(near(single.bars[0].width, 200 * 0.6), 'one bar: the pitch is the plot width')
  const clamp = layoutChart(base({ lanePlotWidth: 100, bars: [{ label: '1', value: 5, colour: '#000', laneU: 1.4 }, { label: '2', value: 5, colour: '#000', laneU: null }] }))
  assert(near(clamp.bars[0].x + clamp.bars[0].width / 2, clamp.plot.x + 100), 'a region beyond the crop is held at the plot edge')
  assert(Number.isFinite(clamp.bars[1].x), 'a region that cannot be projected falls back to an even slot')
  // moving the chart moves nothing inside it (layout is in the chart-local frame)
  assert(JSON.stringify(layoutChart(lanes)) === JSON.stringify(layoutChart(lanes)), 'layout is deterministic')
}

// ---------- lane projection through the crop frame ----------
{
  const frame: CropFrame = { leftEdgeCenter: { x: 100, y: 200 }, rightEdgeCenter: { x: 300, y: 200 } }
  assert(near(projectToCellFraction({ x: 100, y: 200 }, frame)!, 0) && near(projectToCellFraction({ x: 300, y: 250 }, frame)!, 1) && near(projectToCellFraction({ x: 200, y: 0 }, frame)!, 0.5), 'unrotated: left edge 0, right edge 1, the middle 0.5 whatever the height')
  assert(near(projectToCellFraction({ x: 150, y: 200 }, frame)!, 0.25), 'unrotated: a quarter of the way')
  assert(projectToCellFraction({ x: 400, y: 200 }, frame)! > 1 && projectToCellFraction({ x: 0, y: 200 }, frame)! < 0, 'a region beyond the crop falls outside 0..1')
  // panned / zoomed: a narrower window (zoomed in) magnifies the spread; panning shifts it
  const zoomed: CropFrame = { leftEdgeCenter: { x: 150, y: 200 }, rightEdgeCenter: { x: 250, y: 200 } }
  assert(near(projectToCellFraction({ x: 150, y: 200 }, zoomed)!, 0) && near(projectToCellFraction({ x: 200, y: 200 }, zoomed)!, 0.5) && near(projectToCellFraction({ x: 125, y: 200 }, zoomed)!, -0.25), 'zoomed: the frame is half as long, so the same x spreads twice as far')
  const panned: CropFrame = { leftEdgeCenter: { x: 120, y: 200 }, rightEdgeCenter: { x: 320, y: 200 } }
  assert(near(projectToCellFraction({ x: 120, y: 200 }, panned)!, 0) && near(projectToCellFraction({ x: 200, y: 200 }, panned)! - projectToCellFraction({ x: 200, y: 200 }, frame)!, -0.1), 'panned right by 20 px: every region moves left by 20/200 of the cell')
  // rotated 90 degrees: the cell's x axis runs DOWN the source image (left edge on top)
  const rotated: CropFrame = { leftEdgeCenter: { x: 200, y: 100 }, rightEdgeCenter: { x: 200, y: 300 } }
  assert(near(projectToCellFraction({ x: 50, y: 100 }, rotated)!, 0) && near(projectToCellFraction({ x: 400, y: 300 }, rotated)!, 1) && near(projectToCellFraction({ x: 0, y: 200 }, rotated)!, 0.5), 'rotated 90: lanes are read down the source image')
  // a diagonal frame is consistent with the rendered mapping: the point on the frame's own axis at t is t
  const diag: CropFrame = { leftEdgeCenter: { x: 0, y: 0 }, rightEdgeCenter: { x: 300, y: 400 } }
  assert(near(projectToCellFraction({ x: 150, y: 200 }, diag)!, 0.5) && near(projectToCellFraction({ x: 60, y: 80 }, diag)!, 0.2), 'a tilted frame: a point on the axis at t maps to t')
  assert(projectToCellFraction({ x: 1, y: 1 }, { leftEdgeCenter: { x: 5, y: 5 }, rightEdgeCenter: { x: 5, y: 5 } }) === null, 'a degenerate frame cannot project')
  // region centres
  assert(JSON.stringify(regionCentre('rectangle', { x: 10, y: 20, width: 30, height: 40, rotationDeg: 33 })) === JSON.stringify({ x: 25, y: 40 }), 'rectangle centre')
  assert(JSON.stringify(regionCentre('lineCrop', { leftPoint: { x: 10, y: 10 }, rightPoint: { x: 30, y: 50 }, halfWidth: 5 })) === JSON.stringify({ x: 20, y: 30 }), 'line crop centre = mid of its centreline')

  // availability
  const ok = laneAvailability({ cellIsCrop: true, cellImageId: 'A', sourceImageId: 'A', frame })
  assert(ok.ok, 'an unrotated crop of the source image can be aligned')
  assert(laneAvailability({ cellIsCrop: true, cellImageId: 'A', sourceImageId: 'A', frame: rotated }).ok, 'exactly a quarter turn is allowed')
  const back: CropFrame = { leftEdgeCenter: { x: 300, y: 200 }, rightEdgeCenter: { x: 100, y: 200 } }
  const backResult = laneAvailability({ cellIsCrop: true, cellImageId: 'A', sourceImageId: 'A', frame: back })
  assert(!backResult.ok && /quarter turn/.test(backResult.reason), 'rotated 180: disabled, with a reason')
  const mism = laneAvailability({ cellIsCrop: true, cellImageId: 'B', sourceImageId: 'A', frame })
  assert(!mism.ok && /different image/.test(mism.reason), 'a cell of another image: disabled, with a reason')
  const nocrop = laneAvailability({ cellIsCrop: false, cellImageId: null, sourceImageId: 'A', frame: null })
  assert(!nocrop.ok && /no crop/.test(nocrop.reason), 'a cell with no crop: disabled, with a reason')
  assert(!laneAvailability({ cellIsCrop: true, cellImageId: 'A', sourceImageId: null, frame }).ok, 'a detached chart cannot align')
  assert(LANE_MAX_ROTATION_DEG > 90, 'tolerance above 90')
}

// ---------- value defaults, titles, colours ----------
assert(defaultChartValue(true) === 'normalised' && defaultChartValue(false) === 'bs', 'default Value: Normalised when a loading control exists, else Background Subtracted')
assert(chartYTitle('bs', null) === 'Background-subtracted signal (a.u.)' && chartYTitle('normalised', 'C2') === 'Normalised to C2' && chartYTitle('scaled', null) === 'Scaled (0-1)', 'y titles follow the Value')
assert(entryColour(0) === '#2563eb' && entryColour(8) === '#2563eb' && entryColour(9) === '#f97316' && entryColour(-1) === '#dc2626', 'Entry colours cycle like the Quantify plots')

// ---------- tolerant settings ----------
{
  assert(parseChartSettings('not json') === null && parseChartSettings('{}') === null && parseChartSettings('{"chart":5}') === null && parseChartSettings('{"chart":[1]}') === null && parseChartSettings('null') === null && parseChartSettings('"x"') === null, 'missing / invalid chart settings parse to null (the Unavailable placeholder), never throw')
  const s = parseChartSettings(JSON.stringify({ chart: { sourceImageId: 'i1', regionIds: 'all', value: 'wat', barWidthPct: 900, fontSize: -4, barColour: 'red', valueLabels: 'yes', yMin: 'x', yMax: 5 } }), 12)!
  assert(s.value === 'bs' && s.barWidthPct === 100 && s.fontSize === 4 && s.barColour === 'entry' && s.valueLabels === false && s.yMin === undefined && s.yMax === 5, 'invalid fields fall back to defaults or are clamped')
  const t = parseChartSettings(JSON.stringify({ chart: { sourceImageId: '', regionIds: ['a', 3, 'b'], barColour: '#abc123', alignCellId: 'c1', snapshot: { bars: [{ regionId: 'a', label: '1', value: 2, colourIndex: 1, laneU: 0.5 }, { value: 'bad' }], valueKind: 'scaled', controlLabel: 'C2' } } }), 11)!
  assert(t.sourceImageId === null && JSON.stringify(t.regionIds) === '["a","b"]' && t.barColour === '#abc123' && t.alignCellId === 'c1' && t.fontSize === 11, 'a blank source is detached; non-string region ids dropped; fallback font size')
  assert(t.snapshot?.bars.length === 2 && t.snapshot.bars[1].value === null && t.snapshot.valueKind === 'scaled', 'snapshot parsed tolerantly')
  assert(JSON.stringify(barsFromSnapshot(snapshotFromResolved({ bars: barsFromSnapshot(t.snapshot!), valueKind: 'scaled', controlLabel: 'C2' })).map((b) => b.regionId)) === '["a",""]', 'snapshot round-trips')
  assert(CHART_UNAVAILABLE_TEXT === 'Unavailable', 'placeholder text')
}

// ---------- wiring: all four surfaces draw the SAME layout ----------
{
  const root = join(__dirname, '..', '..')
  const exp = readFileSync(join(root, 'src/renderer/src/components/figures/figureExport.ts'), 'utf8')
  const draw = readFileSync(join(root, 'src/renderer/src/components/figures/chartDraw.ts'), 'utf8')
  const grid = readFileSync(join(root, 'src/renderer/src/components/figures/FigureGridCanvas.tsx'), 'utf8')
  assert(draw.includes('layoutChart(') && draw.includes('export function drawChartCanvas') && draw.includes('export function drawChartSvg'), 'one draw module wraps the one layout for canvas + SVG')
  assert(exp.includes('drawChartSvg(') && exp.includes('drawChartCanvas('), 'SVG and PNG export draw charts through it')
  assert(grid.includes('drawChartCanvas('), 'the on-screen canvas draws charts through it')
  assert(!draw.includes("rasterize") && !draw.includes('drawImage'), 'chart text and lines are never rasterised in the SVG path')
}

console.log('verify-chart-layout: all checks passed')
