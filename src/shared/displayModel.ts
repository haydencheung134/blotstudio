// §6B (rev 241, Prompt 132) - the display-range model as PURE functions: the transfer function, lookup tables, Auto, the Brightness / Contrast window mapping, the
// minimum-width invariant, the gamma slider / handle mappings, the disclosure text and the conversion of the rev-231 gamma / contrast / brightness fields. No
// Electron, no sharp, no React, no DOM: main, renderer and the verify scripts share this one implementation. NOT wired into any rendering path yet (Prompt 133).
import { applyAdjustments } from './adjustments'
import type { PixelFormat } from './floatWindow'

export const GAMMA_MIN = 0.2
export const GAMMA_MAX = 5

export interface DisplayParams {
  min: number
  max: number
  gamma: number
  inverted: boolean
}

// ---------------------------------------------------------------- §6B.2 the transfer function
// window -> clamp -> gamma (output = input^(1/gamma)) -> invert -> quantise to 8 bits, once, at the very end.
export function displayTransfer(x: number, min: number, max: number, gamma: number, inverted: boolean): number {
  let t = (x - min) / (max - min)
  t = Math.max(0, Math.min(1, t))
  if (gamma !== 1) t = Math.pow(t, 1 / gamma)
  if (inverted) t = 1 - t
  return Math.round(t * 255)
}

// §6B.2 invariant: display_max - display_min >= epsilon (1 for integer formats, (data_max - data_min) * 1e-6 for float).
export function minimumWidth(format: PixelFormat, dataMin: number, dataMax: number): number {
  if (format !== 'float') return 1
  const span = dataMax - dataMin
  return span > 0 ? span * 1e-6 : 1e-6
}

// Widens a too-narrow window symmetrically about its centre (used by every write path; handles use the clamp helpers below instead).
export function enforceMinimumWidth(min: number, max: number, epsilon: number): { min: number; max: number } {
  if (max - min >= epsilon) return { min, max }
  const centre = (min + max) / 2
  return { min: centre - epsilon / 2, max: centre + epsilon / 2 }
}

// Handles never cross: moving Min cannot pass Max - epsilon, moving Max cannot pass Min + epsilon.
export function clampMinHandle(newMin: number, max: number, epsilon: number): number {
  return Math.min(newMin, max - epsilon)
}
export function clampMaxHandle(newMax: number, min: number, epsilon: number): number {
  return Math.max(newMax, min + epsilon)
}

export function clampGamma(gamma: number): number {
  return Math.min(GAMMA_MAX, Math.max(GAMMA_MIN, gamma))
}

// ---------------------------------------------------------------- §6B.3 lookup tables - exact for every sample format
// uchar / ushort: an exact table indexed by the stored value. float has no finite index domain, so the table is the 255 RAW-UNIT BOUNDARIES at which the 8-bit output steps
// (Prompt 133 amendment of the original 4 096-bin table, which was only within one grey level for gamma <= ~1.7):
//   output >= j  <=>  round(255 * t^(1/gamma)) >= j  <=>  t >= ((j - 0.5) / 255)^gamma   =>   x_j = min + (max - min) * ((j - 0.5) / 255)^gamma      (j = 1..255)
// and a pixel's output is the number of boundaries at or below it, found by binary search: EXACT at every gamma (up to floating-point noise at the boundary itself).
// Inverted: output >= m  <=>  255 * (1 - s) >= m - 0.5  <=>  x <= min + (max - min) * ((255.5 - m) / 255)^gamma (decreasing in m); the output is the number of those at or above x.
// Every non-finite sample (NaN, +Inf, -Inf) is shown BLACK, whatever Min is and whether or not the image is inverted.
export type DisplayLut =
  | { kind: 'exact'; table: Uint8Array }
  | { kind: 'thresholds'; bounds: Float64Array; inverted: boolean }

export function buildDisplayLUT(format: PixelFormat, params: DisplayParams): DisplayLut {
  const { min, max, gamma, inverted } = params
  if (format === 'uchar' || format === 'ushort') {
    const size = format === 'uchar' ? 256 : 65536
    const table = new Uint8Array(size)
    for (let i = 0; i < size; i++) table[i] = displayTransfer(i, min, max, gamma, inverted)
    return { kind: 'exact', table }
  }
  const width = max - min
  const bounds = new Float64Array(255)
  for (let step = 1; step <= 255; step++) bounds[step - 1] = min + width * Math.pow((inverted ? 255.5 - step : step - 0.5) / 255, gamma)
  return { kind: 'thresholds', bounds, inverted }
}

export function lookup(lut: DisplayLut, x: number): number {
  if (lut.kind === 'exact') return lut.table[x]
  if (!Number.isFinite(x)) return 0 // NaN / +-Inf render black
  const bounds = lut.bounds
  let lo = 0
  let hi = 255
  if (!lut.inverted) {
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (bounds[mid] <= x) lo = mid + 1
      else hi = mid
    }
  } else {
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (x <= bounds[mid]) lo = mid + 1
      else hi = mid
    }
  }
  return lo
}

// src at native depth, `channels` = 1 or 3; dst is RGBA (alpha written 255). This is the only place native-depth pixels become 8-bit for display.
export function applyDisplayLUT(src: Uint8Array | Uint16Array | Float32Array, channels: 1 | 3, lut: DisplayLut, dst: Uint8ClampedArray | Uint8Array): void {
  const pixels = dst.length / 4
  if (channels === 1) {
    for (let p = 0; p < pixels; p++) {
      const g = lookup(lut, src[p])
      const o = p * 4
      dst[o] = g
      dst[o + 1] = g
      dst[o + 2] = g
      dst[o + 3] = 255
    }
  } else {
    for (let p = 0; p < pixels; p++) {
      const o = p * 4
      dst[o] = lookup(lut, src[p * 3])
      dst[o + 1] = lookup(lut, src[p * 3 + 1])
      dst[o + 2] = lookup(lut, src[p * 3 + 2])
      dst[o + 3] = 255
    }
  }
}

// ---------------------------------------------------------------- §6B.4 Auto
export interface AutoStats {
  dataMin: number
  dataMax: number
  pct: Record<string, number>
}
export type AutoMode = 'standard' | 'fullData' | 'fullNominal'

// Always of the WHOLE image (never a crop). The result also means gamma = 1 (the caller sets it). A degenerate percentile range falls back to full data.
export function autoDisplay(stats: AutoStats, mode: AutoMode, nominalMax: number | null): { min: number; max: number } {
  if (mode === 'fullNominal' && nominalMax !== null) return { min: 0, max: nominalMax }
  if (mode === 'standard') {
    const lo = stats.pct['0.1']
    const hi = stats.pct['99.9']
    if (Number.isFinite(lo) && Number.isFinite(hi) && lo < hi) return { min: lo, max: hi }
  }
  return { min: stats.dataMin, max: stats.dataMax }
}

// Prompt 248 (A-1, IM-5 amended): what `Reset` goes to. A 16-bit or float image WITHOUT instrument display values returns to the Auto window its import showed;
// every other image (8-bit, or one with instrument values) returns to the full data range, as before. Whole image, gamma 1.
export function resetWindow(
  stats: AutoStats,
  pixelFormat: string | null | undefined,
  nominalMax: number | null,
  instrument: { min: number | null | undefined; max: number | null | undefined }
): { min: number; max: number } {
  const hasInstrument = instrument.min !== null && instrument.min !== undefined && instrument.max !== null && instrument.max !== undefined
  const raw = pixelFormat === 'ushort' || pixelFormat === 'float'
  const w = raw && !hasInstrument ? autoDisplay(stats, 'standard', nominalMax) : { min: stats.dataMin, max: stats.dataMax }
  return w.max > w.min ? w : { min: w.min, max: w.min + 1 }
}

// ---------------------------------------------------------------- §6B.5 Brightness / Contrast as views onto the window (nothing stored)
// Brightness drag by d: the window moves by -d * fullSpan (brighter = window moves down). Contrast drag by d: the width scales by 2^(-4d).
export function brightnessWindow(min: number, max: number, d: number, fullSpan: number, epsilon: number): { min: number; max: number } {
  const centre = (min + max) / 2 - d * fullSpan
  const half = (max - min) / 2
  return enforceMinimumWidth(centre - half, centre + half, epsilon)
}
export function contrastWindow(min: number, max: number, d: number, epsilon: number): { min: number; max: number } {
  const centre = (min + max) / 2
  const width = (max - min) * Math.pow(2, -d * 4)
  return enforceMinimumWidth(centre - width / 2, centre + width / 2, epsilon)
}

// ---------------------------------------------------------------- §8.6B.3 the gamma slider and §8.6B.2 the gamma handle
// A log-scaled slider over 0.20-5.00: 1.00 is exactly the centre (ln 0.2 = -ln 5), so 0.5 and 2.0 are equidistant from it.
export function gammaToSlider(gamma: number): number {
  const g = clampGamma(gamma)
  return (Math.log(g) - Math.log(GAMMA_MIN)) / (Math.log(GAMMA_MAX) - Math.log(GAMMA_MIN))
}
export function sliderToGamma(position: number): number {
  const p = Math.min(1, Math.max(0, position))
  return Math.exp(Math.log(GAMMA_MIN) + p * (Math.log(GAMMA_MAX) - Math.log(GAMMA_MIN)))
}
// The diamond sits where the transfer curve reaches 0.5 output: input fraction m = 0.5^gamma between Min and Max (output = input^(1/gamma) = 0.5).
export function gammaHandleFraction(gamma: number): number {
  return Math.pow(0.5, gamma)
}
export function gammaFromHandleFraction(m: number): number {
  const clamped = Math.min(1 - 1e-9, Math.max(1e-9, m))
  return clampGamma(Math.log(clamped) / Math.log(0.5))
}

// ---------------------------------------------------------------- §6B.8 disclosure text (a pure function of the stored numbers and the statistics)
export interface DisclosureImage {
  pixelFormat: PixelFormat
  min: number
  max: number
  gamma: number
  inverted: boolean
  nominalMax: number | null
  saturationValue: number | null
  // K-7 (Prompt 285): false = `saturationValue` is the file's maximum value, not a value the file states (default: stated)
  saturationStated?: boolean
}
export interface DisclosureStats {
  dataMin: number
  dataMax: number
  histLo: number
  histHi: number
  histBins: ArrayLike<number>
  nPixels: number
  nAtSaturation: number | null
  nNonFinite?: number // float only: NaN / +-Inf samples (shown black, excluded from the statistics and from measurements)
}

function withCommas(integerText: string): string {
  return integerText.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}
// Integers with thousands separators; float values to four significant figures (trailing zeros trimmed).
export function formatDisplayNumber(value: number, format: PixelFormat): string {
  if (format !== 'float') {
    const rounded = Math.round(value)
    return (rounded < 0 ? '-' : '') + withCommas(String(Math.abs(rounded)))
  }
  if (value === 0) return '0'
  const text = Number(value.toPrecision(4)).toString()
  if (/e/i.test(text)) return text
  const [whole, fraction] = text.replace('-', '').split('.')
  return (value < 0 ? '-' : '') + withCommas(whole) + (fraction ? `.${fraction}` : '')
}
const bitLabel = (format: PixelFormat): string => (format === 'uchar' ? '8-bit' : format === 'ushort' ? '16-bit' : 'float')

// Fractions of the samples below `min` and above `max`, read from the stored histogram (linear inside the bin that contains the edge).
export function clippedFractions(histBins: ArrayLike<number>, histLo: number, histHi: number, min: number, max: number, nPixels: number): { below: number; above: number } {
  if (nPixels <= 0) return { below: 0, above: 0 }
  const bins = histBins.length
  const span = histHi - histLo
  if (span <= 0) {
    const value = histLo
    return { below: value < min ? 1 : 0, above: value > max ? 1 : 0 }
  }
  const cumulativeBelow = (edge: number): number => {
    if (edge <= histLo) return 0
    if (edge >= histHi) return nPixels
    const position = ((edge - histLo) / span) * bins
    const whole = Math.floor(position)
    let sum = 0
    for (let i = 0; i < whole; i++) sum += histBins[i]
    return sum + histBins[whole] * (position - whole)
  }
  return { below: cumulativeBelow(min) / nPixels, above: (nPixels - cumulativeBelow(max)) / nPixels }
}

function percentText(fraction: number, decimals: number): string {
  const percent = fraction * 100
  if (percent > 0 && percent < Math.pow(10, -decimals) / 2) return `<${Math.pow(10, -decimals).toFixed(decimals)}`
  return percent.toFixed(decimals)
}

// Lines of the disclosure (display line, optional inverted line, optional detector-saturation line). Stored numbers + statistics only.
export function disclosureLines(image: DisclosureImage, stats: DisclosureStats | null): string[] {
  const f = image.pixelFormat
  const num = (v: number): string => formatDisplayNumber(v, f)
  const range = `${num(image.min)}–${num(image.max)}`
  const lines: string[] = []
  if (image.gamma !== 1) {
    const g = image.gamma.toFixed(2)
    lines.push(`Display: ${range} (${bitLabel(f)}), midtone gamma ${g} (output = input^(1/${g})) — non-linear; disclose in legend.`)
  } else {
    const fullData = stats !== null && image.min === stats.dataMin && image.max === stats.dataMax
    let text: string
    if (fullData) text = `Display: linear, full data range (${range}, ${bitLabel(f)}).`
    else if (image.nominalMax !== null) text = `Display: linear, ${range} of 0–${num(image.nominalMax)} (${bitLabel(f)}).`
    else text = `Display: linear, ${range} (${bitLabel(f)}).`
    if (stats) {
      const { below, above } = clippedFractions(stats.histBins, stats.histLo, stats.histHi, image.min, image.max, stats.nPixels)
      const parts: string[] = []
      if (below > 0) parts.push(`${percentText(below, 2)}% of pixels shown as black`)
      if (above > 0) parts.push(`${percentText(above, 2)}% ${below > 0 ? '' : 'of pixels '}shown as white`)
      text += parts.length === 0 ? ' No pixels clipped.' : ` ${parts.join(', ')}.`
    }
    lines.push(text)
  }
  if (image.inverted) lines.push('Display: inverted.')
  if (stats && stats.nAtSaturation !== null && stats.nAtSaturation > 0 && image.saturationValue !== null) {
    const n = stats.nAtSaturation
    const share = `${withCommas(String(n))} ${n === 1 ? 'pixel' : 'pixels'} (${percentText(n / Math.max(1, stats.nPixels), 3)}%)`
    if (image.saturationStated === false) lines.push(`At the file's maximum value: ${share}, likely saturated in the scan.`)
    else lines.push(`Detector saturation: ${share} at ${num(image.saturationValue)}.`)
  }
  if (stats && stats.nNonFinite !== undefined && stats.nNonFinite > 0) lines.push(`Non-finite pixels: ${withCommas(String(stats.nNonFinite))} shown as black; excluded from the statistics and from measurements.`)
  return lines
}

// ---------------------------------------------------------------- §6B.9 conversion of the rev-231 fields (gamma / contrast / brightness -> the four numbers)
export type LegacyConversion =
  | { kind: 'exact'; min: number; max: number; gamma: 1 } // gamma = 1, contrast > 0: the old pipeline was a pure window
  | { kind: 'reset' } // contrast = 0: the old image was flat grey - full data range (needs statistics)
  | { kind: 'provisional'; min: number; max: number; gamma: number; gammaClamped: boolean } // gamma != 1: the gamma = 1 window + the clamped legacy gamma, to be refined by the fit

// M = the old LUT's maximum (255 or 65535). Old: out = (v - 0.5) * contrast + 0.5 + (brightness - 1) with v = x / M, clamped: the window edges are where out = 0 and 1.
// KNOWN LIMIT (reported, AN-75): the window is the exact real-number equivalent of the old formula, but the two evaluate it through different floating-point sequences, so at an
// EXACT rounding tie (contrast 2, brightness 0.8 puts x.5 in the output of every input) a table entry can round the other way: +-1 grey level at those entries only.
// Every other setting reproduces the old 8-bit output exactly. No two-parameter window can reproduce an arbitrary tie pattern (a search was tried and removed).
export function legacyToDisplay(gamma: number, contrast: number, brightness: number, nominalMax: number): LegacyConversion {
  if (!(contrast > 0)) return { kind: 'reset' }
  const min = nominalMax * (0.5 + (0.5 - brightness) / contrast)
  const max = nominalMax * (0.5 + (1.5 - brightness) / contrast)
  if (Math.abs(gamma - 1) < 1e-12) return { kind: 'exact', min, max, gamma: 1 }
  const clamped = clampGamma(gamma)
  return { kind: 'provisional', min, max, gamma: clamped, gammaClamped: clamped !== gamma }
}

// A float row's legacy chain ran on the WINDOWED 8-bit picture: t = clamp((v - wMin) / (wMax - wMin)) first, then the same chain. The conversion maps the
// chain's window back into raw units: raw = wMin + t * (wMax - wMin).
export function legacyFloatToDisplay(window: { min: number; max: number }, gamma: number, contrast: number, brightness: number): LegacyConversion {
  const base = legacyToDisplay(gamma, contrast, brightness, 1)
  if (base.kind === 'reset') return base
  const span = window.max - window.min
  const min = window.min + base.min * span
  const max = window.min + base.max * span
  if (base.kind === 'exact') return { kind: 'exact', min, max, gamma: 1 }
  return { kind: 'provisional', min, max, gamma: base.gamma, gammaClamped: base.gammaClamped }
}

export interface FitInput {
  histogram: ArrayLike<number> // 1 024 bins over [histLo, histHi]
  histLo: number
  histHi: number
  // the OLD 8-bit output (0..255) for a raw value x (the legacy chain, inversion included on both sides or neither)
  old8: (x: number) => number
  start: { min: number; max: number; gamma: number }
  epsilon: number // minimum window width
  inverted?: boolean
  maxIterations?: number // default 200
}
export interface FitResult {
  min: number
  max: number
  gamma: number
  maxDeviation: number // max over populated bins of |old8 - new8| (rounded grey levels)
  iterations: number
  changed: boolean // maxDeviation > 2
}

// Minimises sum_b h(b) * (old8(b) - new8(b))^2 over the 1 024 bin centres with a deterministic Nelder-Mead (no randomness, fixed start simplex, <= 200 iterations).
// Coordinates: [(min - start.min) / s, (max - start.max) / s, ln gamma] with s the starting window width, so the three axes are comparable.
export function fitLegacyWithGamma(input: FitInput): FitResult {
  const { histogram, histLo, histHi, old8, start, epsilon } = input
  const inverted = input.inverted === true
  const bins = histogram.length
  const centres = new Float64Array(bins)
  const oldValues = new Float64Array(bins)
  const populated: number[] = []
  for (let i = 0; i < bins; i++) {
    centres[i] = histHi === histLo ? histLo : histLo + ((i + 0.5) / bins) * (histHi - histLo)
    if (histogram[i] > 0) {
      populated.push(i)
      oldValues[i] = old8(centres[i])
    }
  }
  const scale = Math.max(start.max - start.min, epsilon)
  const decode = (p: number[]): { min: number; max: number; gamma: number } => {
    const width = Math.max(epsilon, start.max + p[1] * scale - (start.min + p[0] * scale))
    const min = start.min + p[0] * scale
    return { min, max: min + width, gamma: clampGamma(Math.exp(p[2])) }
  }
  const cost = (p: number[]): number => {
    const { min, max, gamma } = decode(p)
    let sum = 0
    for (const i of populated) {
      const t = Math.max(0, Math.min(1, (centres[i] - min) / (max - min)))
      let v = gamma === 1 ? t : Math.pow(t, 1 / gamma)
      if (inverted) v = 1 - v
      const d = oldValues[i] - v * 255
      sum += histogram[i] * d * d
    }
    return sum
  }
  const x0 = [0, 0, Math.log(clampGamma(start.gamma))]
  const steps = [0.05, 0.05, 0.1]
  let simplex: Array<{ p: number[]; f: number }> = [{ p: x0, f: cost(x0) }]
  for (let k = 0; k < 3; k++) {
    const p = x0.slice()
    p[k] += steps[k]
    simplex.push({ p, f: cost(p) })
  }
  const maxIterations = input.maxIterations ?? 200
  let iterations = 0
  const point = (centroid: number[], worst: number[], factor: number): number[] => centroid.map((c, k) => c + factor * (worst[k] - c))
  for (; iterations < maxIterations; iterations++) {
    simplex.sort((a, b) => a.f - b.f)
    const best = simplex[0]
    const worst = simplex[3]
    if (Math.abs(worst.f - best.f) <= 1e-12 * (1 + Math.abs(best.f))) break
    const centroid = [0, 1, 2].map((k) => (simplex[0].p[k] + simplex[1].p[k] + simplex[2].p[k]) / 3)
    const reflected = point(centroid, worst.p, -1)
    const fr = cost(reflected)
    if (fr < simplex[0].f) {
      const expanded = point(centroid, worst.p, -2)
      const fe = cost(expanded)
      simplex[3] = fe < fr ? { p: expanded, f: fe } : { p: reflected, f: fr }
    } else if (fr < simplex[2].f) {
      simplex[3] = { p: reflected, f: fr }
    } else {
      const contracted = fr < worst.f ? point(centroid, worst.p, -0.5) : point(centroid, worst.p, 0.5)
      const fc = cost(contracted)
      if (fc < Math.min(fr, worst.f)) simplex[3] = { p: contracted, f: fc }
      else simplex = simplex.map((v, idx) => (idx === 0 ? v : { p: v.p.map((c, k) => best.p[k] + 0.5 * (c - best.p[k])), f: NaN })).map((v) => (Number.isNaN(v.f) ? { p: v.p, f: cost(v.p) } : v))
    }
  }
  simplex.sort((a, b) => a.f - b.f)
  const result = decode(simplex[0].p)
  let maxDeviation = 0
  for (const i of populated) {
    const d = Math.abs(oldValues[i] - displayTransfer(centres[i], result.min, result.max, result.gamma, inverted))
    if (d > maxDeviation) maxDeviation = d
  }
  return { ...result, maxDeviation, iterations, changed: maxDeviation > 2 }
}

// The OLD 8-bit output of the rev-231 chain for a raw value x of a source whose old LUT ran over 0..M: round(255 * applyAdjustments(x / M, ...)).
export function legacyOld8(gamma: number, contrast: number, brightness: number, inverted: boolean, nominalMax: number): (x: number) => number {
  return (x) => Math.round(255 * applyAdjustments(Math.max(0, Math.min(1, x / nominalMax)), gamma, contrast, brightness, inverted))
}
// The same for a float row: the chain acted on t = clamp((v - wMin) / (wMax - wMin)).
export function legacyFloatOld8(window: { min: number; max: number }, gamma: number, contrast: number, brightness: number, inverted: boolean): (x: number) => number {
  const span = window.max - window.min
  return (x) => Math.round(255 * applyAdjustments(Math.max(0, Math.min(1, (x - window.min) / span)), gamma, contrast, brightness, inverted))
}

// The memo key of a display (§6B.3 "Rebuild rule"): the four numbers plus the pixel format. Numbers are written with full precision so two different
// settings never share a key.
export function displayKey(format: PixelFormat, params: DisplayParams): string {
  return `${format}|${params.min}|${params.max}|${params.gamma}|${params.inverted ? 1 : 0}`
}
