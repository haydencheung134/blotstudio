// Prompt 301 (spec Rev 337 DC-1..DC-5) - detector-level clipping, counted on the FULL-RESOLUTION native samples of an image. Pure: main decodes the samples
// (displayEngine.readNative 'full') and calls analyseDetectorClipping once per image (cached there by content hash + channel); the renderer gets the summary
// and a mask on its working grid. A colour picture is judged on its brightest channel per pixel (as the clipping overlay classifies it).
//
//   stated    the file / instrument states the detector maximum (images.saturation_value): pixels at or above it
//   file-max  no stated value, the pixels at the file's nominal maximum (65,535 / 4,095 / 255 for 8-bit instrument data) - K-7 of Prompt 285
//   plateau   DC-2, no stated value and nothing at the nominal maximum: the image's highest value M is a flat top (see isPlateau)
//   none      nothing clipped (also every 8-bit export / lossy source, IR-3: never counted)
// Precedence stated > file-max > plateau. Float images: exact equality.
import type { ScanSaturation } from './sourceKind'
import { pointInPolygon } from './cropGeometry'
import type { Point } from './annotationTypes'

export type DetectorClippingKind = 'stated' | 'file-max' | 'plateau' | 'none'

// DC-2 thresholds (the contract's DEFAULTs)
export const PLATEAU_MIN_PIXELS = 20
export const PLATEAU_RATIO = 8
export const PLATEAU_NEIGHBOUR_VALUES = 32
export const PLATEAU_MIN_GROUP = 3

export interface DetectorClippingSummary {
  kind: DetectorClippingKind
  maxValue: number | null // the value counted (the stated value, the file's maximum, or the plateau's M); null for none
  count: number // full-resolution pixels at or above maxValue (plateau: equal to M)
  fraction: number // count / (width * height)
  width: number
  height: number
}

export interface DetectorClippingAnalysis extends DetectorClippingSummary {
  // one bit per full-resolution pixel (row-major, bit p & 7 of byte p >> 3); null when count is 0
  mask: Uint8Array | null
}

type Samples = Uint8Array | Uint16Array | Float32Array

function valueAt(src: Samples, channels: 1 | 3, p: number): number {
  if (channels === 1) return src[p]
  const o = p * 3
  return Math.max(src[o], src[o + 1], src[o + 2])
}

// the 32 highest distinct values below m that occur, with their counts (any sample type; floats by exact equality)
function neighbourCounts(src: Samples, channels: 1 | 3, pixels: number, m: number): number[] {
  const top: number[] = [] // ascending, distinct, at most PLATEAU_NEIGHBOUR_VALUES
  for (let p = 0; p < pixels; p++) {
    const v = valueAt(src, channels, p)
    if (!(v < m) || !Number.isFinite(v)) continue
    if (top.length === PLATEAU_NEIGHBOUR_VALUES && v <= top[0]) continue
    let i = top.length
    while (i > 0 && top[i - 1] > v) i--
    if (i > 0 && top[i - 1] === v) continue
    top.splice(i, 0, v)
    if (top.length > PLATEAU_NEIGHBOUR_VALUES) top.shift()
  }
  const counts = new Map<number, number>(top.map((v) => [v, 0]))
  const lowest = top.length > 0 ? top[0] : Infinity
  for (let p = 0; p < pixels; p++) {
    const v = valueAt(src, channels, p)
    if (v >= lowest && v < m) {
      const c = counts.get(v)
      if (c !== undefined) counts.set(v, c + 1)
    }
  }
  return [...counts.values()]
}

export function median(values: readonly number[]): number {
  if (values.length === 0) return 0
  const s = [...values].sort((a, b) => a - b)
  const mid = s.length >> 1
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

// a 4-connected group of PLATEAU_MIN_GROUP or more pixels equal to m (early exit as soon as one is found)
function hasGroup(src: Samples, channels: 1 | 3, width: number, height: number, m: number): boolean {
  const pixels = width * height
  const seen = new Uint8Array(pixels)
  const stack: number[] = []
  for (let start = 0; start < pixels; start++) {
    if (seen[start] || valueAt(src, channels, start) !== m) continue
    seen[start] = 1
    stack.length = 0
    stack.push(start)
    let size = 0
    while (stack.length > 0) {
      const p = stack.pop() as number
      size++
      if (size >= PLATEAU_MIN_GROUP) return true
      const x = p % width
      const neighbours = [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p >= width ? p - width : -1, p + width < pixels ? p + width : -1]
      for (const q of neighbours) {
        if (q < 0 || seen[q] || valueAt(src, channels, q) !== m) continue
        seen[q] = 1
        stack.push(q)
      }
    }
  }
  return false
}

// DC-2: is the image's highest value M a detector plateau? All of: at least 20 pixels equal M; that count is at least 8 x the median count of the 32 highest
// distinct values below M that occur (no value below M: median 0); at least one 4-connected group of 3 or more pixels equals M.
export function plateauOf(src: Samples, channels: 1 | 3, width: number, height: number): { value: number; count: number } | null {
  const pixels = width * height
  let m = -Infinity
  for (let p = 0; p < pixels; p++) {
    const v = valueAt(src, channels, p)
    if (Number.isFinite(v) && v > m) m = v
  }
  if (!Number.isFinite(m)) return null
  let count = 0
  for (let p = 0; p < pixels; p++) if (valueAt(src, channels, p) === m) count++
  if (count < PLATEAU_MIN_PIXELS) return null
  if (count < PLATEAU_RATIO * median(neighbourCounts(src, channels, pixels, m))) return null
  if (!hasGroup(src, channels, width, height, m)) return null
  return { value: m, count }
}

function buildMask(src: Samples, channels: 1 | 3, pixels: number, test: (v: number) => boolean): { mask: Uint8Array; count: number } {
  const mask = new Uint8Array((pixels + 7) >> 3)
  let count = 0
  for (let p = 0; p < pixels; p++)
    if (test(valueAt(src, channels, p))) {
      mask[p >> 3] |= 1 << (p & 7)
      count++
    }
  return { mask, count }
}

// DC-1 / DC-2: the one analysis of an image (full-resolution oriented samples + what the stored row says about its source, sourceKind.scanSaturation)
export function analyseDetectorClipping(src: Samples, channels: 1 | 3, width: number, height: number, scan: ScanSaturation): DetectorClippingAnalysis {
  const pixels = width * height
  const result = (kind: DetectorClippingKind, maxValue: number | null, built: { mask: Uint8Array; count: number } | null): DetectorClippingAnalysis => {
    const count = built?.count ?? 0
    return { kind, maxValue, count, fraction: pixels > 0 ? count / pixels : 0, width, height, mask: count > 0 && built ? built.mask : null }
  }
  if (scan.kind === 'cannot') return result('none', null, null) // IR-3: an 8-bit export or a lossy source is never counted
  if (scan.kind === 'stated') return result('stated', scan.value, buildMask(src, channels, pixels, (v) => v >= scan.value))
  if (scan.kind === 'fileMax') {
    const built = buildMask(src, channels, pixels, (v) => v >= scan.value)
    if (built.count > 0) return result('file-max', scan.value, built)
  }
  const plateau = plateauOf(src, channels, width, height)
  if (plateau) return result('plateau', plateau.value, buildMask(src, channels, pixels, (v) => v === plateau.value))
  return result('none', null, null)
}

export function summaryOf(a: DetectorClippingAnalysis): DetectorClippingSummary {
  return { kind: a.kind, maxValue: a.maxValue, count: a.count, fraction: a.fraction, width: a.width, height: a.height }
}

export function maskBit(mask: Uint8Array, p: number): boolean {
  return (mask[p >> 3] & (1 << (p & 7))) !== 0
}

// DC-1: the overlay's mask on the renderer's grid (its working picture, gridWidth x gridHeight over the same oriented image): a grid pixel is marked when ANY
// full-resolution clipped pixel falls inside it (so a clipped pixel never disappears in the area-averaged working picture). 1 = clipped.
export function maskOnGrid(a: Pick<DetectorClippingAnalysis, 'mask' | 'width' | 'height'>, gridWidth: number, gridHeight: number): Uint8Array {
  const out = new Uint8Array(gridWidth * gridHeight)
  if (!a.mask) return out
  const { mask, width, height } = a
  const xs = new Int32Array(width)
  for (let x = 0; x < width; x++) xs[x] = Math.min(gridWidth - 1, Math.floor((x * gridWidth) / width))
  for (let byte = 0; byte < mask.length; byte++) {
    const bits = mask[byte]
    if (bits === 0) continue
    for (let b = 0; b < 8; b++) {
      if ((bits & (1 << b)) === 0) continue
      const p = byte * 8 + b
      if (p >= width * height) break
      const y = Math.floor(p / width)
      const gy = Math.min(gridHeight - 1, Math.floor((y * gridHeight) / height))
      out[gy * gridWidth + xs[p - y * width]] = 1
    }
  }
  return out
}

// DC-5: clipped full-resolution pixels inside a polygon (oriented source pixels; a pixel is inside when its CENTRE is, exactly as measure.ts includes pixels)
export function countInPolygon(a: Pick<DetectorClippingAnalysis, 'mask' | 'width' | 'height'>, corners: readonly Point[]): number {
  if (!a.mask || corners.length < 3) return 0
  const xs = corners.map((p) => p.x)
  const ys = corners.map((p) => p.y)
  const x0 = Math.max(0, Math.floor(Math.min(...xs)))
  const x1 = Math.min(a.width - 1, Math.ceil(Math.max(...xs)))
  const y0 = Math.max(0, Math.floor(Math.min(...ys)))
  const y1 = Math.min(a.height - 1, Math.ceil(Math.max(...ys)))
  const poly = corners as Point[]
  let n = 0
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      const p = y * a.width + x
      if (maskBit(a.mask, p) && pointInPolygon({ x: x + 0.5, y: y + 0.5 }, poly)) n++
    }
  return n
}
// the same polygon's clipped pixels AND all its pixels (centre inside, within the image): the passport's pixelsInCrop / fractionInCrop
export function polygonClipping(a: Pick<DetectorClippingAnalysis, 'mask' | 'width' | 'height'>, corners: readonly Point[]): { clipped: number; total: number } {
  if (corners.length < 3) return { clipped: 0, total: 0 }
  const xs = corners.map((p) => p.x)
  const ys = corners.map((p) => p.y)
  const x0 = Math.max(0, Math.floor(Math.min(...xs)))
  const x1 = Math.min(a.width - 1, Math.ceil(Math.max(...xs)))
  const y0 = Math.max(0, Math.floor(Math.min(...ys)))
  const y1 = Math.min(a.height - 1, Math.ceil(Math.max(...ys)))
  const poly = corners as Point[]
  let clipped = 0
  let total = 0
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      if (!pointInPolygon({ x: x + 0.5, y: y + 0.5 }, poly)) continue
      total++
      if (a.mask && maskBit(a.mask, y * a.width + x)) clipped++
    }
  return { clipped, total }
}
// DC-5: the passport panel's record for a crop frame (polygon in oriented source pixels)
export function detectorClippingRecord(a: DetectorClippingAnalysis, corners: readonly Point[]): DetectorClippingRecord {
  const { clipped, total } = polygonClipping(a, corners)
  return { maxValue: a.maxValue, kind: a.kind, pixelsInCrop: clipped, fractionInCrop: total > 0 ? clipped / total : 0, pixelsInImage: a.count }
}
export function countInRect(a: Pick<DetectorClippingAnalysis, 'mask' | 'width' | 'height'>, rect: { x: number; y: number; width: number; height: number }): number {
  return countInPolygon(a, [
    { x: rect.x, y: rect.y },
    { x: rect.x + rect.width, y: rect.y },
    { x: rect.x + rect.width, y: rect.y + rect.height },
    { x: rect.x, y: rect.y + rect.height }
  ])
}

// ---------------------------------------------------------------- DC-3 wording
function withCommas(n: number): string {
  return String(Math.round(Math.abs(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}
function valueText(v: number): string {
  if (Number.isInteger(v)) return (v < 0 ? '-' : '') + withCommas(v)
  return String(Number(v.toPrecision(4)))
}
// percentages as the Display details lines give them (three decimals, `<0.001` below half of that)
export function clippingPercentText(fraction: number): string {
  const percent = fraction * 100
  if (percent > 0 && percent < 0.0005) return '<0.001'
  return percent.toFixed(3)
}
export function detectorClippingLine(s: Pick<DetectorClippingSummary, 'kind' | 'maxValue' | 'count' | 'fraction'>): string | null {
  if (s.kind === 'none' || s.maxValue === null) return null
  const share = `${withCommas(s.count)} ${s.count === 1 ? 'pixel' : 'pixels'} (${clippingPercentText(s.fraction)}%)`
  const v = valueText(s.maxValue)
  if (s.kind === 'stated') return `At the detector's maximum (${v}, stated by the instrument): ${share}`
  if (s.kind === 'file-max') return `At the file's maximum value (${v}): ${share}, likely saturated in the scan`
  return `Flat-topped at ${v}: ${share}, likely clipped by the detector (no maximum stated)`
}
export const DETECTOR_COUNTING_TEXT = 'Counting…'
// DC-4 / DC-5 tooltips and lines
export function regionClippedTooltip(n: number): string {
  return `${withCommas(n)} ${n === 1 ? 'pixel' : 'pixels'} in this region ${n === 1 ? 'is' : 'are'} clipped at the detector: its value is a lower bound`
}
export function legendClippingLine(panelLabel: string, n: number): string {
  return `Panel ${panelLabel}: ${withCommas(n)} ${n === 1 ? 'pixel' : 'pixels'} clipped at the detector.`
}
export function legendChipRows(counts: { saturated: number; high: number; low: number }): string[] {
  const rows: string[] = []
  if (counts.saturated > 0) rows.push(`Magenta: clipped at the detector ${withCommas(counts.saturated)}`)
  if (counts.high > 0) rows.push(`Red: above Max ${withCommas(counts.high)}`)
  if (counts.low > 0) rows.push(`Blue: below Min ${withCommas(counts.low)}`)
  return rows
}

// the passport panel record (DC-5; the Open Blot panel carries the same object)
export interface DetectorClippingRecord {
  maxValue: number | null
  kind: DetectorClippingKind
  pixelsInCrop: number
  fractionInCrop: number
  pixelsInImage: number
}
