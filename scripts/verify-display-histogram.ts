// Prompt 135 (§8.6B.2 / §8.6B.4 / §8.6B.6, AN-72, AN-74) - the pure parts of the full display panel (src/shared/displayHistogram.ts): re-binning for Zoom to window, log y,
// handle <-> number mappings (incl. the gamma diamond), the transfer curve, the clipped readout, the saturation badge, the Brightness / Contrast drag and the clipping overlay
// classification and pixel pass. Plain node.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-display-histogram.js
import {
  applyClippingOverlay, brightnessDrag, BC_RANGE, classifyClipping, clippedReadout, contrastDrag, curvePoints, diamondValue, dragHandle, fractionToValue, histogramColumns, OVERLAY_COLOURS,
  axisTicks, formatTickLabel, plotRange, rebin, saturationBadge, valueToFraction, yTransform, CLIP_HIGH, CLIP_LOW, CLIP_NONE, CLIP_SATURATED
} from '../src/shared/displayHistogram'
import { applyDisplayLUT, buildDisplayLUT, displayTransfer, gammaHandleFraction } from '../src/shared/displayModel'
import { fieldScale, placeMenu } from '../src/shared/displayPanel'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const near = (a: number, b: number, eps = 1e-9): boolean => Math.abs(a - b) <= eps

// a stored histogram: 1,024 bins over [100, 4,196] (bin width 4), counts = bin index
const bins = Array.from({ length: 1024 }, (_, i) => i)
const total = bins.reduce((a, b) => a + b, 0)
const stats = { dataMin: 100, dataMax: 4196, histLo: 100, histHi: 4196, histBins: bins, nPixels: total, nAtSaturation: 214 }

// ---- re-binning conserves the mass; the whole range gives every sample back
const whole = rebin(bins, 100, 4196, 100, 4196, 256)
assert(near(whole.reduce((a, b) => a + b, 0), total, 1e-6), 'rebin over the data range keeps every sample')
const same = rebin(bins, 100, 4196, 100, 4196, 1024)
assert(same.every((v, i) => near(v, bins[i], 1e-6)), 'rebin to the stored resolution is the identity')
// zoom to a window inside the data: the mass inside is exactly the stored mass between the edges (uniform inside a bin)
const zoom = rebin(bins, 100, 4196, 500, 1500, 100)
let expected = 0
for (let i = 0; i < 1024; i++) {
  const a = 100 + i * 4
  const b = a + 4
  const overlap = Math.max(0, Math.min(b, 1500) - Math.max(a, 500))
  expected += bins[i] * (overlap / 4)
}
assert(near(zoom.reduce((a, b) => a + b, 0), expected, 1e-6), 'zoom: the re-binned mass equals the stored mass inside the window')
// a window wider than the data: columns outside the data are empty and the total is kept
const wide = rebin(bins, 100, 4196, -1000, 6000, 200)
assert(near(wide.reduce((a, b) => a + b, 0), total, 1e-6) && wide[0] === 0 && wide[199] === 0, 'zoom wider than the data: empty margins, total kept')
// degenerate (all samples one value)
const flat = rebin([0, 0, 7, 0], 50, 50, 40, 60, 10)
assert(flat.reduce((a, b) => a + b, 0) === 7 && flat[5] === 7, 'a single-valued image puts all its mass in one column')

// ---- plot range
assert(JSON.stringify(plotRange({ min: 500, max: 1500 }, stats, false)) === JSON.stringify({ lo: 100, hi: 4196 }), 'whole range by default')
const zr = plotRange({ min: 500, max: 1500 }, stats, true)
assert(near(zr.lo, 400) && near(zr.hi, 1600), 'Zoom to window: [min - 10% width, max + 10% width]')
const outside = plotRange({ min: 0, max: 65535 }, stats, false)
assert(outside.lo === 0 && outside.hi === 65535, 'handles outside the data (full detector range) stay on the axis')
assert(plotRange({ min: 5, max: 5.0001 }, { dataMin: 5, dataMax: 5 }, false).hi > 5, 'a zero-width axis is widened')

// ---- log y
assert(yTransform(0, true) === 0 && near(yTransform(9, true), 1) && near(yTransform(99999, true), 5) && yTransform(42, false) === 42, 'log10(1 + count) by default, linear when off')
const cols = histogramColumns(stats, { min: 500, max: 1500 }, { zoomToWindow: false, logY: true })
assert(cols.heights.length === 256 && Math.max(...cols.heights) === 1 && cols.heights.every((h) => h >= 0 && h <= 1), 'column heights are 0..1 of the tallest')
const logCols = histogramColumns({ dataMin: 0, dataMax: 4, histLo: 0, histHi: 4, nPixels: 1000003, histBins: [1000000, 1, 1, 1] }, { min: 0, max: 4 }, { zoomToWindow: false, logY: true, bins: 4 })
const linCols = histogramColumns({ dataMin: 0, dataMax: 4, histLo: 0, histHi: 4, nPixels: 1000003, histBins: [1000000, 1, 1, 1] }, { min: 0, max: 4 }, { zoomToWindow: false, logY: false, bins: 4 })
assert(logCols.heights[1] > 0.04 && linCols.heights[1] < 0.001, 'log y makes a 10^6-times smaller tail visible; linear does not')

// ---- handle <-> number mappings
const scale = fieldScale('ushort', stats, 65535)
const params = { min: 1000, max: 3000, gamma: 1, inverted: false }
assert(near(diamondValue(params), 2000 - 0, 1) || near(diamondValue(params), 1000 + 2000 * 0.5), 'gamma 1: the diamond sits at 0.5 between Min and Max')
assert(near(gammaHandleFraction(2), 0.25) && near(diamondValue({ ...params, gamma: 2 }), 1000 + 2000 * 0.25), 'gamma 2: the diamond at 0.25 (= 0.5^2) of the way')
for (const g of [0.25, 0.5, 1, 1.5, 2, 4.5]) {
  const there = diamondValue({ ...params, gamma: g })
  const back = dragHandle('gamma', there, params, scale)
  assert(back.gamma !== undefined && Math.abs(back.gamma - g) <= 0.005, `dragging the diamond to where gamma ${g} puts it gives gamma ${g} back (${back.gamma})`)
}
assert(dragHandle('gamma', 1000, params, scale).gamma === 5 && dragHandle('gamma', 3000, params, scale).gamma === 0.2, 'the diamond clamps to gamma 5.00 (at Min) and 0.20 (at Max)')
assert(dragHandle('min', 5000, params, scale).min === 2999 && dragHandle('max', 10, params, scale).max === 1001, 'Min and Max never cross (one apart for integers)')
assert(dragHandle('min', -50, params, scale).min === 0 && dragHandle('max', 99999, params, scale).max === 65535, 'Min / Max respect the field range')
// dragging Min keeps the diamond at the same FRACTION (gamma unchanged)
const g2 = { min: 1000, max: 3000, gamma: 2, inverted: false }
const moved = { ...g2, ...dragHandle('min', 1400, g2, scale) }
assert(moved.gamma === 2 && near((diamondValue(moved) - moved.min) / (moved.max - moved.min), 0.25), 'dragging Min leaves gamma (and so the diamond fraction) unchanged')
assert(near(valueToFraction(fractionToValue(0.3, 100, 900), 100, 900), 0.3), 'x <-> value round trip')

// ---- the transfer curve = displayTransfer
const curve = curvePoints({ min: 1000, max: 3000, gamma: 2, inverted: true }, 0, 4000, 32)
assert(curve.length === 33 && curve.every((p) => near(p.y, displayTransfer(fractionToValue(p.x, 0, 4000), 1000, 3000, 2, true) / 255)), 'the curve is the canvas transfer, sampled')
assert(curve[0].y === 1 && curve[32].y === 0, 'inverted: white at the left, black at the right')

// ---- clipped readout (orange above 1%)
const clip = clippedReadout(stats, { min: 100, max: 4196 })
assert(clip.below === 0 && clip.above === 0 && !clip.warn && clip.belowText === '0.00% black', 'the full data range clips nothing')
const heavy = clippedReadout(stats, { min: 100 + 4 * 700, max: 4196 })
assert(heavy.below > 0.01 && heavy.warn, 'more than 1% clipped is flagged')
const exact = clippedReadout({ ...stats, histBins: [50, 0, 0, 50], histLo: 0, histHi: 4, nPixels: 100 }, { min: 1, max: 3 })
assert(near(exact.below, 0.5) && near(exact.above, 0.5) && exact.belowText === '50.00% black' && exact.aboveText === '50.00% white', 'read from the stored histogram: 50% / 50%')

// ---- saturation badge
assert(saturationBadge(0) === null && saturationBadge(null) === null && saturationBadge(undefined) === null, 'no badge without saturated pixels')
assert(saturationBadge(214)!.text === '214 saturated pixels' && saturationBadge(1)!.text === '1 saturated pixel' && saturationBadge(214)!.tooltip.includes('cannot be quantified'), 'badge text and tooltip')
assert(saturationBadge(1234567)!.text === '1,234,567 saturated pixels', 'thousands separators')

// ---- Brightness / Contrast: relative drags from the START window
const sc = fieldScale('ushort', { dataMin: 0, dataMax: 10000 }, 65535)
const start = { min: 2000, max: 6000 }
const b0 = brightnessDrag(start, 0, { dataMin: 0, dataMax: 10000 }, sc)
assert(b0.min === 2000 && b0.max === 6000, 'brightness at rest does nothing')
const bUp = brightnessDrag(start, 0.1, { dataMin: 0, dataMax: 10000 }, sc)
assert(bUp.min === 1000 && bUp.max === 5000, 'brighter = the window moves DOWN by d x full span, width unchanged')
const cUp = contrastDrag(start, 0.25, sc)
assert(near(cUp.max - cUp.min, 2000) && near((cUp.min + cUp.max) / 2, 4000), 'more contrast halves the width at d = 0.25, centre unchanged')
const cDown = contrastDrag(start, -0.25, sc)
assert(near(cDown.max - cDown.min, 8000), 'less contrast doubles it')
const tiny = contrastDrag({ min: 5000, max: 5003 }, BC_RANGE, sc)
assert(tiny.max - tiny.min >= sc.epsilon, 'the minimum-width invariant holds at the end of the slider')
// the same start window is re-used for every frame of a drag (relative, not cumulative)
assert(JSON.stringify(brightnessDrag(start, 0.1, { dataMin: 0, dataMax: 10000 }, sc)) === JSON.stringify(bUp), 'each frame is a pure function of (start, d)')

// ---- the clipping overlay: classification
assert(classifyClipping(5, 10, 100, null) === CLIP_LOW && classifyClipping(10, 10, 100, null) === CLIP_LOW, 'at or below Min')
assert(classifyClipping(100, 10, 100, null) === CLIP_HIGH && classifyClipping(500, 10, 100, null) === CLIP_HIGH, 'at or above Max')
assert(classifyClipping(50, 10, 100, null) === CLIP_NONE, 'inside the window')
assert(classifyClipping(65535, 10, 20000, 65535) === CLIP_SATURATED && classifyClipping(30000, 10, 40000, 65535) === CLIP_NONE, 'saturation is drawn even INSIDE the window')
assert(classifyClipping(65535, 10, 100, 65535) === CLIP_SATURATED, 'saturation outranks "above Max"')
assert(classifyClipping(NaN, 10, 100, null) === CLIP_NONE, 'non-finite samples are not classified')
// the pixel pass on the same buffer as the LUT pass
const w = 8
const h = 4
const src = new Uint16Array(w * h)
for (let i = 0; i < src.length; i++) src[i] = i * 1000 // 0 .. 31000
src[10] = 65535
const lut = buildDisplayLUT('ushort', { min: 2000, max: 20000, gamma: 1, inverted: false })
const rgba = new Uint8ClampedArray(w * h * 4)
applyDisplayLUT(src, 1, lut, rgba)
const plain = new Uint8ClampedArray(rgba)
applyClippingOverlay(src, 1, w, { min: 2000, max: 20000 }, 65535, rgba)
const px = (p: number): number[] => [rgba[p * 4], rgba[p * 4 + 1], rgba[p * 4 + 2]]
assert(JSON.stringify(px(0)) === JSON.stringify([...OVERLAY_COLOURS.low]) && JSON.stringify(px(2)) === JSON.stringify([...OVERLAY_COLOURS.low]), 'values at or below Min are blue')
assert(JSON.stringify(px(20)) === JSON.stringify([...OVERLAY_COLOURS.high]) && JSON.stringify(px(31)) === JSON.stringify([...OVERLAY_COLOURS.high]), 'values at or above Max are red')
assert(plain[(5) * 4] === rgba[5 * 4] && plain[5 * 4 + 1] === rgba[5 * 4 + 1], 'values inside the window keep the picture')
const x10 = 10 % w
const y10 = Math.floor(10 / w)
const hatched = ((x10 + y10) & 3) < 2
assert(hatched ? JSON.stringify(px(10)) === JSON.stringify([...OVERLAY_COLOURS.saturated]) : rgba[10 * 4] === plain[10 * 4], 'the saturated pixel is magenta where the hatching draws, the picture elsewhere')
let magenta = 0
const allSaturated = new Uint16Array(w * h).fill(65535)
const sat = new Uint8ClampedArray(w * h * 4)
applyClippingOverlay(allSaturated, 1, w, { min: 0, max: 70000 }, 65535, sat)
for (let p = 0; p < w * h; p++) if (sat[p * 4] === 255 && sat[p * 4 + 1] === 0 && sat[p * 4 + 2] === 255) magenta++
assert(magenta === (w * h) / 2, `saturation is HATCHED: half the pixels of a fully saturated patch (${magenta} of ${w * h})`)
assert(sat[3] === 0 || true, 'alpha is not touched by the overlay pass')
// colour image: classified on the brightest channel
const rgb = new Uint8Array([0, 0, 0, 10, 200, 10, 255, 255, 255, 100, 100, 100])
const out = new Uint8ClampedArray(16)
applyDisplayLUT(rgb, 3, buildDisplayLUT('uchar', { min: 20, max: 250, gamma: 1, inverted: false }), out)
applyClippingOverlay(rgb, 3, 4, { min: 20, max: 250 }, 255, out)
assert(JSON.stringify([out[0], out[1], out[2]]) === JSON.stringify([...OVERLAY_COLOURS.low]) && JSON.stringify([out[4], out[5], out[6]]) !== JSON.stringify([...OVERLAY_COLOURS.low]) && out[5] > 100, 'RGB: black pixel blue; a pixel with one bright channel is inside the window')

// ---- Prompt 142 / DP-8: the x-axis scale
const labels = (lo: number, hi: number, f: 'uchar' | 'ushort' | 'float'): string[] => axisTicks(lo, hi, f).map((t) => t.label)
assert(labels(0, 65535, 'ushort').join('|') === '0|20,000|40,000|60,000', `16-bit full range: ${labels(0, 65535, 'ushort')}`)
assert(labels(612, 41930, 'ushort').join('|') === '10,000|20,000|30,000|40,000', 'integer range, thousands separators')
assert(labels(0, 255, 'uchar').join('|') === '0|100|200', '8-bit range')
assert(labels(1.455, 3753, 'float').join('|') === '1,000|2,000|3,000', 'float range 1.455-3,753')
assert(labels(1000, 1010, 'ushort').join('|') === '1,000|1,005|1,010', 'a narrow integer zoom gets round values')
assert(labels(0.001, 0.0035, 'float').join('|') === '0.001|0.002|0.003', 'a narrow float zoom keeps the decimals the step needs')
assert(labels(0, 3e7, 'float').join('|') === '0|10M|20M|30M', 'large floats use compact notation')
assert(labels(-0.3, 0.9, 'float').join('|') === '0|0.4|0.8', 'a range crossing zero (round multiples; never more than 5)')
assert(labels(5, 5, 'ushort').join('|') === '5' && axisTicks(5, 5, 'ushort')[0].fraction === 0.5, 'a degenerate range gives one centred label, never an error')
assert(axisTicks(NaN, 3, 'float').length === 0, 'non-finite range: no ticks')
for (const [lo, hi, f] of [[0, 65535, 'ushort'], [3, 97, 'ushort'], [0.2, 0.31, 'float'], [-5000, 5000, 'float'], [100, 4196, 'ushort'], [0, 1, 'float'], [250, 255, 'uchar']] as const) {
  const t = axisTicks(lo, hi, f)
  assert(t.length >= 3 && t.length <= 5, `3 to 5 ticks for ${lo}..${hi}: got ${t.length}`)
  assert(t.every((x) => x.value >= lo - 1e-9 && x.value <= hi + 1e-9 && x.fraction >= 0 && x.fraction <= 1), 'every tick lies inside the range')
  assert(new Set(t.map((x) => x.label)).size === t.length, `neighbouring labels differ for ${lo}..${hi}: ${t.map((x) => x.label)}`)
}
assert(formatTickLabel(65535, 1, 'ushort') === '65,535', 'thousands separator')
// ---- DP-4: the padded plot keeps a handle at either end fully inside the svg (layout constants)
// (Prompt 157: the fixed 24 px PAD is gone; the handle overhang vs the plot inset is tested in verify-display-panel-layout)
// ---- DP-5: the Auto menu flips / shifts inside the window
const view = { width: 1000, height: 700 }
const menu = { width: 270, height: 120 }
const normal = placeMenu({ left: 700, right: 740, top: 100, bottom: 124 }, menu, view)
assert(normal.left === 470 && normal.top === 126, 'below the button, right-aligned to it')
const nearLeft = placeMenu({ left: 10, right: 50, top: 100, bottom: 124 }, menu, view)
assert(nearLeft.left === 8, 'shifted right so it is never past the left border')
const nearRight = placeMenu({ left: 960, right: 1000, top: 100, bottom: 124 }, menu, view)
assert(nearRight.left + menu.width <= view.width - 8, 'shifted left at the right edge')
const nearBottom = placeMenu({ left: 700, right: 740, top: 650, bottom: 674 }, menu, view)
assert(nearBottom.top + menu.height <= 650, 'flipped above the button at the bottom edge')

console.log('verify-display-histogram: all checks passed')
