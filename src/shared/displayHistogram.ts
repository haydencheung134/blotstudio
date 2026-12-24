// §8.6B.2 / §8.6B.4 / §8.6B.6 (Prompt 135) - the PURE logic of the display-range tool: the histogram view (re-binning for `Zoom to window`, log y), the handle <-> number mappings
// (Min / Max triangles and the Gamma diamond), the transfer curve, the clipped-percentage readout, the Brightness / Contrast drag, the clipping overlay classification and
// its pixel pass, and the saturation badge text. No React, no DOM: the Adjustments panel, the Channels strip and the canvas share these and `verify-display-histogram`
// tests them. Everything here works from the STORED statistics (`image_stats`) and the four numbers - no pixel is ever re-read (AN-72).
import {
  brightnessWindow,
  clippedFractions,
  contrastWindow,
  displayTransfer,
  gammaFromHandleFraction,
  gammaHandleFraction,
  type DisplayParams
} from './displayModel'
import { commitMax, commitMin, type FieldScale } from './displayPanel'
import type { PixelFormat } from './floatWindow'

export interface HistogramStats {
  dataMin: number
  dataMax: number
  histLo: number
  histHi: number
  histBins: ArrayLike<number>
  nPixels: number
  nAtSaturation?: number | null
}

// The number of columns the plot draws (the stored histogram has 1,024 bins; the drawn one is re-binned to this many).
export const PLOT_BINS = 256

// The drawing box of the histogram svg (1 svg unit = 1 CSS px, Prompt 150). W = the content width before the first measure. The horizontal layout (the plot spanning the content width,
// the handles overhanging into the panel padding) is `histogramGeometry` in shared/displayLayout.ts (DP-21, Prompt 157; it replaces the fixed 24 px PAD of DP-4).
// GRAPH_H = the whole graph block (the Zoom row above the plot, the plot, the handle strip, the label row): the placeholder states reserve exactly this height (DP-28).
export const HISTOGRAM_LAYOUT = { W: 300, ZOOM_ROW_H: 22, PLOT_H: 64, HANDLE_H: 28, TICK_H: 16, TICK_LIFT: 10 } as const
// Prompt 255 (HT-1): the tick numbers sit TICK_LIFT px higher than the top of their row: just under the lower ends of the Min / Max handles (glyph bottom 80, label box top 82, a 2 px gap).
// Before: the label box started at the row top = 28 px under the plot's bottom edge (the axis); now 18 px.
export const GRAPH_H = HISTOGRAM_LAYOUT.ZOOM_ROW_H + HISTOGRAM_LAYOUT.PLOT_H + HISTOGRAM_LAYOUT.HANDLE_H + HISTOGRAM_LAYOUT.TICK_H

// ---------------------------------------------------------------- the x range of the plot
// Normally the whole data range; `Zoom to window` shows [min - 10% width, max + 10% width] (§8.6B.2). A degenerate range is widened so the axis is never zero-width.
export function plotRange(params: Pick<DisplayParams, 'min' | 'max'>, stats: Pick<HistogramStats, 'dataMin' | 'dataMax'>, zoomToWindow: boolean): { lo: number; hi: number } {
  let lo = stats.dataMin
  let hi = stats.dataMax
  if (zoomToWindow) {
    const pad = (params.max - params.min) * 0.1
    lo = params.min - pad
    hi = params.max + pad
  } else {
    // the handles may sit outside the data range (e.g. a full detector range): keep them on the axis
    lo = Math.min(lo, params.min)
    hi = Math.max(hi, params.max)
  }
  if (!(hi > lo)) return { lo: lo - 0.5, hi: lo + 0.5 }
  return { lo, hi }
}

// ---------------------------------------------------------------- the x-axis scale (DP-8, Prompt 142)
// 3 to 5 ROUND tick values across the shown axis range [lo, hi] (1 / 2 / 5 x 10^k steps), each with its label. Pure: the histogram draws them under the handle strip.
export interface AxisTick {
  value: number
  label: string
  fraction: number // 0..1 across [lo, hi]
}
function ticksFor(lo: number, hi: number, step: number): number[] {
  const out: number[] = []
  const first = Math.ceil(lo / step - 1e-9)
  const last = Math.floor(hi / step + 1e-9)
  for (let k = first; k <= last; k++) out.push(Number((k * step).toPrecision(12)))
  return out
}
export function formatTickLabel(value: number, step: number, format: PixelFormat): string {
  const abs = Math.abs(value)
  if (abs >= 1e6) return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 }).format(value)
  if (format !== 'float' && step >= 1) return new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(Math.round(value))
  if (value === 0) return '0'
  // decimals follow the step so neighbouring labels differ (step 0.002 -> 3 decimals); very small / very large floats go to a short exponent form
  if (abs < 1e-4 || abs >= 1e5) return Number(value.toPrecision(3)).toExponential().replace('e+', 'e')
  const decimals = Math.min(6, Math.max(0, -Math.floor(Math.log10(step) + 1e-9)))
  return new Intl.NumberFormat('en-US', { minimumFractionDigits: 0, maximumFractionDigits: decimals }).format(value)
}
// The log axis's ticks: 0 and every power of ten that is on the axis (-1000 ... -10 -1 0 1 10 100 1000 ...), thinned to every second / third power when there are more than `maxTicks`
// (0 and the lowest kept first, so the labels stay 0 1 100 10000 rather than drifting). The values are exact powers of ten, so the labels are plain integers.
function logAxisTicks(lo: number, hi: number, format: PixelFormat, maxTicks: number): AxisTick[] {
  const tLo = xAxisTransform(lo, 'log')
  const tHi = xAxisTransform(hi, 'log')
  const all: number[] = []
  const lowK = Math.floor(Math.log10(1 + Math.max(0, -lo)) - 1e-9)
  for (let k = lowK; k >= 0; k--) all.push(-Math.pow(10, k))
  if (lo <= 0 && hi >= 0) all.push(0)
  const highK = Math.floor(Math.log10(1 + Math.max(0, hi)) + 1e-9)
  for (let k = 0; k <= highK; k++) all.push(Math.pow(10, k))
  const inRange = all.filter((v) => v >= lo - 1e-9 && v <= hi + 1e-9)
  let every = 1
  while (Math.ceil(inRange.length / every) > maxTicks && every < 12) every++
  const kept = inRange.filter((_, i) => i % every === 0)
  return kept.map((value) => ({ value, label: formatTickLabel(value, 1, format), fraction: (xAxisTransform(value, 'log') - tLo) / (tHi - tLo) }))
}

export function axisTicks(lo: number, hi: number, format: PixelFormat, maxTicks: number = 5, xScale: XScale = 'linear'): AxisTick[] {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return []
  if (xScale === 'log' && hi > lo) return logAxisTicks(lo, hi, format, maxTicks)
  if (!(hi > lo)) return [{ value: lo, label: formatTickLabel(lo, 1, format), fraction: 0.5 }]
  const span = hi - lo
  // the candidate round steps (1 / 2 / 5 x 10^k) from coarse to fine: the coarsest one that still gives at least 3 ticks, and never more than `maxTicks`
  const base = Math.floor(Math.log10(span))
  const steps: number[] = []
  for (let k = base + 1; k >= base - 2; k--) for (const m of [5, 2, 1]) steps.push(m * Math.pow(10, k))
  let step = steps[steps.length - 1]
  let values = ticksFor(lo, hi, step)
  for (const candidate of steps) {
    const list = ticksFor(lo, hi, candidate)
    if (list.length >= 3) {
      step = list.length <= maxTicks ? candidate : candidate * 2 // too many: every second round value (0.2 -> 0.4)
      values = ticksFor(lo, hi, step)
      break
    }
    step = candidate
    values = list // fewer than 3 so far: remember the best (finest) so far
  }
  return values.map((value) => ({ value, label: formatTickLabel(value, step, format), fraction: (value - lo) / span }))
}

// ---------------------------------------------------------------- the x-axis scale: linear, or logarithmic (user request 2026-12-17)
// `log` is a log10(1 + |v|) axis with the sign kept (the same "1 +" as the y axis), so 0 is a real place on it and the ticks read 0, 1, 10, 100, 1000 ...; a float image with
// negative values mirrors it (-100 -10 -1 0 1 10 100). The handles, the curve and the columns all go through the same two functions, so the plot stays consistent.
export type XScale = 'linear' | 'log'
export function xAxisTransform(value: number, scale: XScale): number {
  return scale === 'log' ? Math.sign(value) * Math.log10(1 + Math.abs(value)) : value
}
export function xAxisInverse(t: number, scale: XScale): number {
  return scale === 'log' ? Math.sign(t) * (Math.pow(10, Math.abs(t)) - 1) : t
}

// ---------------------------------------------------------------- re-binning (Zoom to window) and the y axis
// The stored histogram (uniform bins over [histLo, histHi]) re-binned into `bins` uniform columns over [lo, hi]. Counts inside a stored bin are taken as uniformly spread, so the
// total inside the overlap is exact; nothing outside [histLo, histHi] exists (those columns are empty). No pixel is read.
export function rebin(histBins: ArrayLike<number>, histLo: number, histHi: number, lo: number, hi: number, bins: number = PLOT_BINS, xScale: XScale = 'linear'): number[] {
  if (xScale === 'log') return rebinLog(histBins, histLo, histHi, lo, hi, bins)
  const out = new Array<number>(bins).fill(0)
  const stored = histBins.length
  const span = histHi - histLo
  if (stored === 0 || !(hi > lo)) return out
  if (span <= 0) {
    // every sample has the same value: all of the mass sits in one column
    const total = Array.from({ length: stored }, (_, i) => histBins[i]).reduce((a, b) => a + b, 0)
    if (histLo >= lo && histLo <= hi) out[Math.min(bins - 1, Math.floor(((histLo - lo) / (hi - lo)) * bins))] += total
    return out
  }
  const storedWidth = span / stored
  const outWidth = (hi - lo) / bins
  for (let i = 0; i < stored; i++) {
    const count = histBins[i]
    if (!count) continue
    const a = histLo + i * storedWidth
    const b = a + storedWidth
    const first = Math.max(0, Math.floor((a - lo) / outWidth))
    const last = Math.min(bins - 1, Math.floor((b - lo) / outWidth - 1e-12))
    for (let j = first; j <= last; j++) {
      const colA = lo + j * outWidth
      const overlap = Math.min(b, colA + outWidth) - Math.max(a, colA)
      if (overlap > 0) out[j] += count * (overlap / storedWidth)
    }
  }
  return out
}

// The same re-binning with the columns uniform on the LOG axis: column j covers the values between xAxisInverse of its two edges (so a column low on the axis is narrow in value, a
// column high on it wide). Counts inside a stored bin are still taken as uniformly spread in value, so the total inside the overlap is exact.
function rebinLog(histBins: ArrayLike<number>, histLo: number, histHi: number, lo: number, hi: number, bins: number): number[] {
  const out = new Array<number>(bins).fill(0)
  const stored = histBins.length
  if (stored === 0 || !(hi > lo)) return out
  const tLo = xAxisTransform(lo, 'log')
  const tHi = xAxisTransform(hi, 'log')
  const edges = Array.from({ length: bins + 1 }, (_, j) => xAxisInverse(tLo + ((tHi - tLo) * j) / bins, 'log'))
  const columnOf = (value: number): number => {
    const t = (xAxisTransform(value, 'log') - tLo) / (tHi - tLo)
    return Math.max(0, Math.min(bins - 1, Math.floor(t * bins)))
  }
  const span = histHi - histLo
  if (span <= 0) {
    const total = Array.from({ length: stored }, (_, i) => histBins[i]).reduce((a, b) => a + b, 0)
    if (histLo >= lo && histLo <= hi) out[columnOf(histLo)] += total
    return out
  }
  const storedWidth = span / stored
  for (let i = 0; i < stored; i++) {
    const count = histBins[i]
    if (!count) continue
    const a = histLo + i * storedWidth
    const b = a + storedWidth
    if (b <= lo || a >= hi) continue
    for (let j = columnOf(Math.max(a, lo)); j <= columnOf(Math.min(b, hi)); j++) {
      const overlap = Math.min(b, edges[j + 1]) - Math.max(a, edges[j])
      if (overlap > 0) out[j] += count * (overlap / storedWidth)
    }
  }
  return out
}

// log y by default (`log10(1 + count)`): a blot's background peak is 10^3-10^5 times taller than its band tail.
export function yTransform(count: number, logY: boolean): number {
  return logY ? Math.log10(1 + count) : count
}

export interface HistogramColumns {
  lo: number
  hi: number
  heights: number[] // 0..1 of the tallest column, after the y transform
}
export function histogramColumns(stats: HistogramStats, params: Pick<DisplayParams, 'min' | 'max'>, opts: { zoomToWindow: boolean; logY: boolean; bins?: number; xScale?: XScale }): HistogramColumns {
  const { lo, hi } = plotRange(params, stats, opts.zoomToWindow)
  const counts = rebin(stats.histBins, stats.histLo, stats.histHi, lo, hi, opts.bins ?? PLOT_BINS, opts.xScale ?? 'linear')
  const ys = counts.map((c) => yTransform(c, opts.logY))
  const top = Math.max(...ys, 0)
  return { lo, hi, heights: top > 0 ? ys.map((y) => y / top) : ys.map(() => 0) }
}

// DP-29 (Prompt 157): the COMBINED graph of a set - every targeted channel's histogram on ONE shared raw-value axis. The axis is the union of the channels' data ranges (and the lead's
// Min / Max, like `plotRange`); `Zoom to window` shows the lead's window +-10%. Each channel is re-binned onto that axis, log-y, and normalised to ITS OWN peak (so a channel with
// far fewer pixels, or a narrower range, is still readable next to the others). One series = exactly `histogramColumns`.
export interface OverlayColumns {
  lo: number
  hi: number
  series: number[][] // per channel, 0..1 of that channel's own tallest column
}
export function overlayRange(series: ReadonlyArray<Pick<HistogramStats, 'dataMin' | 'dataMax'>>, params: Pick<DisplayParams, 'min' | 'max'>, zoomToWindow: boolean): { lo: number; hi: number } {
  const finite = series.filter((s) => Number.isFinite(s.dataMin) && Number.isFinite(s.dataMax))
  if (finite.length === 0) return plotRange(params, { dataMin: params.min, dataMax: params.max }, zoomToWindow)
  const union = { dataMin: Math.min(...finite.map((s) => s.dataMin)), dataMax: Math.max(...finite.map((s) => s.dataMax)) }
  return plotRange(params, union, zoomToWindow)
}
export function overlayColumns(series: ReadonlyArray<HistogramStats>, params: Pick<DisplayParams, 'min' | 'max'>, opts: { zoomToWindow: boolean; bins?: number; xScale?: XScale }): OverlayColumns {
  const { lo, hi } = overlayRange(series, params, opts.zoomToWindow)
  return {
    lo,
    hi,
    series: series.map((s) => {
      const ys = rebin(s.histBins, s.histLo, s.histHi, lo, hi, opts.bins ?? PLOT_BINS, opts.xScale ?? 'linear').map((c) => yTransform(c, true))
      const top = Math.max(...ys, 0)
      return top > 0 ? ys.map((y) => y / top) : ys.map(() => 0)
    })
  }
}

// ---------------------------------------------------------------- handle <-> number mappings
export function valueToFraction(value: number, lo: number, hi: number, xScale: XScale = 'linear'): number {
  const a = xAxisTransform(lo, xScale)
  return (xAxisTransform(value, xScale) - a) / (xAxisTransform(hi, xScale) - a)
}
export function fractionToValue(fraction: number, lo: number, hi: number, xScale: XScale = 'linear'): number {
  const a = xAxisTransform(lo, xScale)
  return xAxisInverse(a + fraction * (xAxisTransform(hi, xScale) - a), xScale)
}
// The Gamma diamond sits at fraction m = 0.5^gamma from Min to Max (the input that maps to mid-grey; Photoshop Levels convention).
export function diamondValue(params: DisplayParams): number {
  return params.min + (params.max - params.min) * gammaHandleFraction(params.gamma)
}

export type HandleKind = 'min' | 'max' | 'gamma'
// A drag of one handle to the data value `value`: the changed numbers only. Min / Max respect the minimum-width invariant and the field range and never cross; dragging Min or Max
// leaves gamma alone, which keeps the diamond at the SAME FRACTION between them (§8.6B.2). Dragging the diamond sets gamma = ln(m) / ln(0.5), clamped 0.20-5.00.
export function dragHandle(kind: HandleKind, value: number, params: DisplayParams, scale: FieldScale): Partial<DisplayParams> {
  if (kind === 'min') return { min: commitMin(value, params, scale) }
  if (kind === 'max') return { max: commitMax(value, params, scale) }
  const m = (value - params.min) / (params.max - params.min)
  return { gamma: Math.round(gammaFromHandleFraction(m) * 100) / 100 }
}

// ---------------------------------------------------------------- the transfer curve over the plot
// `n + 1` points across [lo, hi]: x as a fraction of the plot, y = the display output 0..1 (after gamma and invert). The same `displayTransfer` the canvas applies.
export function curvePoints(params: DisplayParams, lo: number, hi: number, n: number = 64, xScale: XScale = 'linear'): Array<{ x: number; y: number }> {
  const out: Array<{ x: number; y: number }> = []
  for (let i = 0; i <= n; i++) {
    const x = i / n
    out.push({ x, y: displayTransfer(fractionToValue(x, lo, hi, xScale), params.min, params.max, params.gamma, params.inverted) / 255 })
  }
  return out
}

// ---------------------------------------------------------------- the clipped readout under the plot
export interface ClippedReadout {
  below: number // fraction at or below Min
  above: number // fraction at or above Max
  belowText: string
  aboveText: string
  warn: boolean // orange above 1%
}
function percentText(fraction: number): string {
  const percent = fraction * 100
  if (percent > 0 && percent < 0.005) return '<0.01'
  return percent.toFixed(2)
}
export function clippedReadout(stats: HistogramStats, params: Pick<DisplayParams, 'min' | 'max'>): ClippedReadout {
  const f = clippedFractions(stats.histBins, stats.histLo, stats.histHi, params.min, params.max, stats.nPixels)
  return { below: f.below, above: f.above, belowText: `${percentText(f.below)}% black`, aboveText: `${percentText(f.above)}% white`, warn: f.below > 0.01 || f.above > 0.01 }
}

// ---------------------------------------------------------------- the detector-saturation badge (AN-74)
// K-7 (Prompt 285): `fileMax` = no stated value, the count is of pixels at the file's maximum value (likely saturated in the scan)
export function saturationBadge(nAtSaturation: number | null | undefined, fileMax = false): { text: string; tooltip: string } | null {
  if (!nAtSaturation || nAtSaturation <= 0) return null
  if (fileMax) {
    return {
      text: `${nAtSaturation.toLocaleString('en-US')} pixel${nAtSaturation === 1 ? '' : 's'} at the file's maximum`,
      tooltip: "These pixels are at the largest value the file can hold, so they are likely saturated in the scan and their true intensity is unknown. Saturated bands cannot be quantified."
    }
  }
  const text = `${nAtSaturation.toLocaleString('en-US')} saturated pixel${nAtSaturation === 1 ? '' : 's'}`
  return { text, tooltip: 'These pixels reached the detector maximum, so their true intensity is unknown. Saturated bands cannot be quantified.' }
}

// ---------------------------------------------------------------- Brightness / Contrast (§8.6B.4, §6B.5): spring-returning relative sliders
// Both sliders run over -BC_RANGE..+BC_RANGE and rest at 0. A drag is evaluated against the window the drag STARTED from (so the slider is relative, like ImageJ's), never the
// previous frame's result. Only Min / Max are stored.
export const BC_RANGE = 0.5
export const BC_STEP = 0.005
export function brightnessDrag(start: Pick<DisplayParams, 'min' | 'max'>, d: number, stats: Pick<HistogramStats, 'dataMin' | 'dataMax'>, scale: FieldScale): { min: number; max: number } {
  const span = stats.dataMax - stats.dataMin
  return brightnessWindow(start.min, start.max, d, span > 0 ? span : scale.epsilon * 1000, scale.epsilon)
}
export function contrastDrag(start: Pick<DisplayParams, 'min' | 'max'>, d: number, scale: FieldScale): { min: number; max: number } {
  return contrastWindow(start.min, start.max, d, scale.epsilon)
}

// ---------------------------------------------------------------- the clipping overlay (§8.6B.6)
export type ClipClass = 0 | 1 | 2 | 3 // none | at or below Min | at or above Max | detector saturation
export const CLIP_NONE = 0
export const CLIP_LOW = 1
export const CLIP_HIGH = 2
export const CLIP_SATURATED = 3
export const OVERLAY_COLOURS = { low: [0, 80, 255], high: [255, 30, 30], saturated: [255, 0, 255] } as const
export interface ClipColours {
  low: readonly number[]
  high: readonly number[]
  saturated: readonly number[]
}

// Overlay colours that stay readable on a TINTED picture (user feedback 2026-12-05: red clipping vanishes on a Red or Heatmap tint). `palettes` are the RGBA tables (256 x 4) of the
// tints on show (a lone image's tint; a set's visible channels - GREY_RAMP for an untinted one). Each class keeps its usual colour unless the picture can show a colour within
// CLIP_CLASH_DISTANCE of it (RGB distance); then it takes the candidate furthest from every colour the picture can show, never one another class already uses. No palette = the usual
// colours (an untinted picture is unchanged). Examples: Red on black -> red becomes white; Red on white -> black; Heatmap -> red becomes white and blue becomes cyan; Blue -> blue becomes white.
export const CLIP_CLASH_DISTANCE = 150
const CLIP_CANDIDATES = {
  high: [OVERLAY_COLOURS.high, [255, 255, 255], [0, 0, 0]],
  low: [OVERLAY_COLOURS.low, [0, 255, 255], [255, 255, 255], [0, 0, 0]],
  saturated: [OVERLAY_COLOURS.saturated, [255, 255, 255], [0, 0, 0], [0, 255, 255]]
} as const
export const GREY_RAMP: Uint8ClampedArray = (() => {
  const t = new Uint8ClampedArray(256 * 4)
  for (let v = 0; v < 256; v++) t.set([v, v, v, 255], v * 4)
  return t
})()
function nearestDistance(colour: readonly number[], palettes: ReadonlyArray<ArrayLike<number>>): number {
  let best = Infinity
  for (const table of palettes)
    for (let i = 0; i + 2 < table.length; i += 4) {
      const d = Math.hypot(table[i] - colour[0], table[i + 1] - colour[1], table[i + 2] - colour[2])
      if (d < best) best = d
    }
  return best
}
export function clipColoursFor(palettes: ReadonlyArray<ArrayLike<number>>): ClipColours {
  if (palettes.length === 0) return OVERLAY_COLOURS
  const used: Array<readonly number[]> = []
  const pick = (candidates: ReadonlyArray<readonly number[]>): readonly number[] => {
    const free = candidates.filter((c) => !used.some((u) => u[0] === c[0] && u[1] === c[1] && u[2] === c[2]))
    const distances = free.map((c) => nearestDistance(c, palettes))
    let index = 0 // the usual colour (first) while it is free and clear of the picture
    if (free[0] !== candidates[0] || distances[0] < CLIP_CLASH_DISTANCE) for (let i = 1; i < free.length; i++) if (distances[i] > distances[index]) index = i
    used.push(free[index])
    return free[index]
  }
  const high = pick(CLIP_CANDIDATES.high)
  const low = pick(CLIP_CANDIDATES.low)
  const saturated = pick(CLIP_CANDIDATES.saturated)
  return { low, high, saturated }
}

// K-7 (Prompt 285): the pixels at or above a value in the decoded picture already in memory (a colour picture on its brightest channel, as the overlay classifies it)
export function countAtOrAbove(src: Uint8Array | Uint16Array | Float32Array, channels: 1 | 3, value: number): number {
  let n = 0
  if (channels === 1) {
    for (let p = 0; p < src.length; p++) if (src[p] >= value) n++
  } else {
    for (let o = 0; o + 2 < src.length; o += 3) if (Math.max(src[o], src[o + 1], src[o + 2]) >= value) n++
  }
  return n
}

// A sample's class. Saturation outranks the window classes (it is drawn even inside the window); non-finite samples (float) are not classified (they render black already).
export function classifyClipping(value: number, min: number, max: number, saturationValue: number | null): ClipClass {
  if (!Number.isFinite(value)) return CLIP_NONE
  if (saturationValue !== null && value >= saturationValue) return CLIP_SATURATED
  if (value <= min) return CLIP_LOW
  if (value >= max) return CLIP_HIGH
  return CLIP_NONE
}

// The second pass over the SAME native buffer: paints the overlay colours into an RGBA buffer that `applyDisplayLUT` already filled. Blue / red replace the pixel; saturation
// is magenta HATCHED (diagonal stripes, so the picture stays readable underneath). A colour image is classified on its brightest channel.
export function applyClippingOverlay(
  src: Uint8Array | Uint16Array | Float32Array,
  channels: 1 | 3,
  width: number,
  params: Pick<DisplayParams, 'min' | 'max'>,
  saturationValue: number | null,
  rgba: Uint8ClampedArray | Uint8Array,
  colours: ClipColours = OVERLAY_COLOURS,
  saturatedMask: SaturatedMask | null = null
): void {
  const pixels = rgba.length / 4
  const at = saturatedMask ? maskSampler(saturatedMask, width, pixels / Math.max(1, width)) : null
  for (let p = 0; p < pixels; p++) {
    const value = channels === 1 ? src[p] : Math.max(src[p * 3], src[p * 3 + 1], src[p * 3 + 2])
    // Prompt 301 (DC-1): with a full-resolution mask the magenta comes from it (the detector analysis), the window classes from these samples
    const cls = at ? (at(p) ? CLIP_SATURATED : classifyClipping(value, params.min, params.max, null)) : classifyClipping(value, params.min, params.max, saturationValue)
    paintClipClass(cls, p, width, rgba, colours)
  }
}
// Prompt 301 (DC-1): the detector analysis's mask on some grid (1 = clipped at the detector), read by nearest sample onto another grid of the same picture
export interface SaturatedMask {
  data: Uint8Array
  width: number
  height: number
}
export function maskSampler(mask: SaturatedMask, gridWidth: number, gridHeight: number): (p: number) => boolean {
  if (mask.width === gridWidth && mask.height === gridHeight) return (p) => mask.data[p] === 1
  const xs = new Int32Array(gridWidth)
  for (let x = 0; x < gridWidth; x++) xs[x] = Math.min(mask.width - 1, Math.floor(((x + 0.5) * mask.width) / gridWidth))
  return (p) => {
    const y = Math.floor(p / gridWidth)
    const sy = Math.min(mask.height - 1, Math.floor(((y + 0.5) * mask.height) / gridHeight))
    return mask.data[sy * mask.width + xs[p - y * gridWidth]] === 1
  }
}
// the pixels of each class an overlay painted (for the DC-4 legend chip)
export function countClipClasses(classes: Uint8Array): { saturated: number; high: number; low: number } {
  let saturated = 0
  let high = 0
  let low = 0
  for (let p = 0; p < classes.length; p++) {
    if (classes[p] === CLIP_SATURATED) saturated++
    else if (classes[p] === CLIP_HIGH) high++
    else if (classes[p] === CLIP_LOW) low++
  }
  return { saturated, high, low }
}
// paints one pixel's class (the colours and hatching of the overlay); shared by the lone-image pass and the set pass below
function paintClipClass(cls: ClipClass, p: number, width: number, rgba: Uint8ClampedArray | Uint8Array, colours: ClipColours): void {
  if (cls === CLIP_NONE) return
  let colour: readonly number[]
  if (cls === CLIP_SATURATED) {
    const x = p % width
    const y = Math.floor(p / width)
    if (((x + y) & 3) >= 2) return // the gaps of the hatching keep the underlying picture
    colour = colours.saturated
  } else {
    colour = cls === CLIP_LOW ? colours.low : colours.high
  }
  const o = p * 4
  rgba[o] = colour[0]
  rgba[o + 1] = colour[1]
  rgba[o + 2] = colour[2]
}

// The clipping overlay of a SET (user request 2026-12-05; the Prompt 135 deferral lifted): every VISIBLE channel is classified on its OWN native samples with its OWN Min / Max and
// detector maximum - never on the 8-bit blended picture - mapped onto the composite grid by the nearest sample. Per pixel: saturated (hatched magenta) if ANY channel is at its
// detector maximum; else red if ANY channel is at or above its Max; else blue only if EVERY channel is at or below its Min (a pixel dark in one channel but carrying signal in another
// is not clipped). Painted into `rgba` (a copy of the composite: the overlay is drawn on the canvas only, never into the picture the figure / export paths read).
export interface ClipChannel {
  src: Uint8Array | Uint16Array | Float32Array
  channels: 1 | 3
  width: number
  height: number
  min: number
  max: number
  saturationValue: number | null
  saturatedMask?: SaturatedMask | null // Prompt 301 (DC-1): the channel's full-resolution detector mask (replaces saturationValue when given)
}
export function compositeClipClasses(layers: readonly ClipChannel[], gridWidth: number, gridHeight: number): Uint8Array {
  const out = new Uint8Array(gridWidth * gridHeight)
  if (layers.length === 0) return out
  const lowCount = new Uint8Array(gridWidth * gridHeight)
  for (const layer of layers) {
    const xs = new Int32Array(gridWidth)
    for (let x = 0; x < gridWidth; x++) xs[x] = Math.min(layer.width - 1, Math.floor(((x + 0.5) * layer.width) / gridWidth))
    const masked = layer.saturatedMask ? maskSampler(layer.saturatedMask, gridWidth, gridHeight) : null
    for (let y = 0; y < gridHeight; y++) {
      const sy = Math.min(layer.height - 1, Math.floor(((y + 0.5) * layer.height) / gridHeight))
      const row = sy * layer.width
      for (let x = 0; x < gridWidth; x++) {
        const s = row + xs[x]
        const value = layer.channels === 1 ? layer.src[s] : Math.max(layer.src[s * 3], layer.src[s * 3 + 1], layer.src[s * 3 + 2])
        const cls = masked ? (masked(y * gridWidth + x) ? CLIP_SATURATED : classifyClipping(value, layer.min, layer.max, null)) : classifyClipping(value, layer.min, layer.max, layer.saturationValue)
        const p = y * gridWidth + x
        if (cls === CLIP_SATURATED) out[p] = CLIP_SATURATED
        else if (cls === CLIP_HIGH) {
          if (out[p] !== CLIP_SATURATED) out[p] = CLIP_HIGH
        } else if (cls === CLIP_LOW) lowCount[p]++
      }
    }
  }
  for (let p = 0; p < out.length; p++) if (out[p] === CLIP_NONE && lowCount[p] === layers.length) out[p] = CLIP_LOW
  return out
}
export function paintClipClasses(classes: Uint8Array, width: number, rgba: Uint8ClampedArray | Uint8Array, colours: ClipColours = OVERLAY_COLOURS): void {
  for (let p = 0; p < classes.length; p++) paintClipClass(classes[p] as ClipClass, p, width, rgba, colours)
}

// ---------------------------------------------------------------- the x-axis labels (DP-16, Prompt 152)
// The labels are HTML text under the graph at a fixed AXIS_FONT_PX (never scaled with the svg), in the row BELOW the handle strip (PLOT_H + HANDLE_H), so a label never sits on a handle's hit
// area. The number of labels follows the width: the most labels (up to 5) for which every neighbouring pair keeps `minGap` pixels between its text boxes.
export const AXIS_FONT_PX = 12
export const AXIS_CHAR_PX = 7.2 // the width of one digit / separator at AXIS_FONT_PX (tabular)
export const AXIS_MIN_GAP = 10
export interface PlacedTick extends AxisTick {
  x: number // the label's centre in px from the left of the whole graph (inside 0..totalWidth, kept so the text box stays inside)
  width: number
}
export function fitAxisTicks(lo: number, hi: number, format: PixelFormat, plotWidth: number, pad: number, opts: { minGap?: number; charPx?: number; maxTicks?: number; xScale?: XScale } = {}): PlacedTick[] {
  const minGap = opts.minGap ?? AXIS_MIN_GAP
  const charPx = opts.charPx ?? AXIS_CHAR_PX
  const totalWidth = plotWidth + 2 * pad
  const place = (ticks: AxisTick[]): PlacedTick[] =>
    ticks.map((tick) => {
      const width = tick.label.length * charPx
      const centre = pad + tick.fraction * plotWidth
      return { ...tick, width, x: Math.max(width / 2, Math.min(totalWidth - width / 2, centre)) }
    })
  const fits = (placed: PlacedTick[]): boolean => placed.every((t, i) => i === 0 || t.x - t.width / 2 - (placed[i - 1].x + placed[i - 1].width / 2) >= minGap)
  for (let n = opts.maxTicks ?? 5; n >= 2; n--) {
    const placed = place(axisTicks(lo, hi, format, n, opts.xScale ?? 'linear'))
    if (fits(placed)) return placed
  }
  return place(axisTicks(lo, hi, format, 2, opts.xScale ?? 'linear')).slice(0, 1)
}
