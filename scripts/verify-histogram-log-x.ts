// User request 2026-12-17 - the display histogram's x axis can be logarithmic (0 1 10 100 1000 ...): the axis maps, the ticks, the re-binning (no count lost or invented), the
// handle <-> number round trip and the curve, all with the linear axis left exactly as it was.
import { AXIS_FONT_PX, AXIS_MIN_GAP, axisTicks, curvePoints, fitAxisTicks, fractionToValue, histogramColumns, overlayColumns, rebin, valueToFraction, xAxisInverse, xAxisTransform } from '../src/shared/displayHistogram'

let failures = 0
function check(cond: boolean, label: string): void {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const near = (a: number, b: number, eps = 1e-9): boolean => Math.abs(a - b) <= eps

// the axis maps
check(xAxisTransform(0, 'log') === 0 && near(xAxisTransform(9, 'log'), 1) && near(xAxisTransform(999, 'log'), 3), 'log axis: 0 -> 0, 9 -> 1, 999 -> 3 (log10 of 1 + value)')
check(near(xAxisTransform(-99, 'log'), -2) && near(xAxisInverse(-2, 'log'), -99), 'a negative value mirrors it')
check([-5000, -1, 0, 3, 250, 65535].every((v) => near(xAxisInverse(xAxisTransform(v, 'log'), 'log'), v, 1e-6)), 'transform and inverse round-trip')
check(xAxisTransform(123, 'linear') === 123 && valueToFraction(25, 0, 100) === 0.25 && fractionToValue(0.25, 0, 100) === 25, 'the linear axis is unchanged')
check(near(valueToFraction(fractionToValue(0.3, 0, 65535, 'log'), 0, 65535, 'log'), 0.3), 'handle fraction <-> value round-trips on the log axis')
check(near(valueToFraction(9, 0, 99, 'log'), 0.5) && fractionToValue(0, 0, 99, 'log') === 0 && near(fractionToValue(1, 0, 99, 'log'), 99), 'on 0..99 the value 9 is the middle of the axis')

// the ticks
const labels = (lo: number, hi: number, scale: 'linear' | 'log', max = 5): string => axisTicks(lo, hi, 'ushort', max, scale).map((t) => t.label).join(' ')
check(labels(0, 1000, 'log') === '0 1 10 100 1,000', `0..1000: "${labels(0, 1000, 'log')}"`)
check(labels(0, 65535, 'log').split(' ').length <= 5 && labels(0, 65535, 'log').startsWith('0 1'), `0..65535 keeps at most 5 labels, starting 0 1: "${labels(0, 65535, 'log')}"`)
check(labels(-1000, 1000, 'log', 9) === '-1,000 -100 -10 -1 0 1 10 100 1,000', `negative values mirror: "${labels(-1000, 1000, 'log', 9)}"`)
const t = axisTicks(0, 1000, 'ushort', 5, 'log')
check(t[0].fraction === 0 && near(t[t.length - 1].fraction, 1) && t.every((x, i) => i === 0 || x.fraction > t[i - 1].fraction), 'tick fractions run 0..1 in order')
check(labels(0, 4000, 'linear') === axisTicks(0, 4000, 'ushort', 5).map((x) => x.label).join(' '), 'the linear ticks are unchanged')
for (const width of [140, 220, 420]) {
  const placed = fitAxisTicks(0, 65535, 'ushort', width, 8, { xScale: 'log' })
  check(placed.length >= 1 && placed.every((p, i) => i === 0 || p.x - p.width / 2 >= placed[i - 1].x + placed[i - 1].width / 2), `width ${width}: log labels never overlap (${placed.map((p) => p.label).join(' ')})`)
}

// X-2 (Prompt 260): the tick text is 12 px and neighbouring labels keep the wider minimum gap, linear and log, inside the graph
for (const scale of ['linear', 'log'] as const) {
  for (const width of [140, 220, 420]) {
    const placed = fitAxisTicks(0, 65535, 'ushort', width, 8, { xScale: scale })
    const total = width + 16
    check(AXIS_FONT_PX >= 12 && placed.every((p, i) => (i === 0 || p.x - p.width / 2 - (placed[i - 1].x + placed[i - 1].width / 2) >= AXIS_MIN_GAP - 1e-9) && p.x - p.width / 2 >= -1e-9 && p.x + p.width / 2 <= total + 1e-9), `${scale} width ${width}: 12 px labels keep ${AXIS_MIN_GAP} px apart and inside the graph (${placed.map((p) => p.label).join(' ')})`)
  }
}

// the re-binning
const bins = Array.from({ length: 1024 }, (_, i) => (i % 7) + 1) // lots of counts everywhere over 0..4096
const total = bins.reduce((a, b) => a + b, 0)
const sum = (a: number[]): number => a.reduce((x, y) => x + y, 0)
check(near(sum(rebin(bins, 0, 4096, 0, 4096, 256, 'log')), total, 1e-6), 'the log re-binning keeps every count')
check(near(sum(rebin(bins, 0, 4096, 0, 4096, 256, 'linear')), total, 1e-6) && JSON.stringify(rebin(bins, 0, 4096, 0, 4096, 256)) === JSON.stringify(rebin(bins, 0, 4096, 0, 4096, 256, 'linear')), 'linear is the default and unchanged')
const low = rebin(bins, 0, 4096, 0, 4096, 256, 'log')
check(low[0] < low[128] && low[128] < low[255], 'on a log axis the high columns are wider in value, so they take more counts')
// a spike at value 10 lands in the column for 10, not the one a linear axis gives
const spike = new Array<number>(1000).fill(0)
spike[10] = 500 // bin 10 of 1000 over 0..1000: value 10..11
const col = (scale: 'linear' | 'log'): number => rebin(spike, 0, 1000, 0, 1000, 100, scale).findIndex((c) => c > 0)
check(col('linear') === 1 && col('log') === 34, `a spike at 10 moves from linear column ${col('linear')} to log column ${col('log')} (expected 1 and 34)`)
check(near(sum(rebin(spike, 0, 1000, 0, 1000, 100, 'log')), 500, 1e-6), 'the spike keeps its 500 counts')
check(near(sum(rebin([0, 0, 7, 0], 50, 50, 0, 100, 10, 'log')), 7), 'a flat sample (one value) keeps its mass on the log axis')
check(sum(rebin(bins, 0, 4096, 5000, 6000, 50, 'log')) === 0, 'columns past the stored range are empty')

// the columns, the overlay and the curve
const stats = { dataMin: 0, dataMax: 4096, histLo: 0, histHi: 4096, histBins: bins, nPixels: total }
const cols = histogramColumns(stats, { min: 0, max: 4096 }, { zoomToWindow: false, logY: true, xScale: 'log' })
check(cols.heights.length === 256 && Math.max(...cols.heights) === 1 && cols.lo === 0 && cols.hi === 4096, 'histogramColumns on the log axis: 256 columns, the tallest is 1')
const multi = overlayColumns([stats, stats], { min: 0, max: 4096 }, { zoomToWindow: false, xScale: 'log' })
check(multi.series.length === 2 && JSON.stringify(multi.series[0]) === JSON.stringify(cols.heights), 'the overlay on the log axis matches the single graph')
const curve = curvePoints({ min: 10, max: 1000, gamma: 1, inverted: false }, 0, 4096, 32, 'log')
check(curve.length === 33 && curve[0].y === 0 && curve[32].y === 1, 'the curve runs 0..1 over the log axis')
const x10 = valueToFraction(10, 0, 4096, 'log')
const point = curve.find((p) => p.x >= x10)!
check(point.y < 0.05, `the curve is still 0 at the Min value (fraction ${x10.toFixed(3)}, y ${point.y.toFixed(3)})`)

console.log(failures === 0 ? 'verify-histogram-log-x: all checks passed' : `verify-histogram-log-x: ${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
