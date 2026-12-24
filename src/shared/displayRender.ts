// DP-12 (Prompt 150) - the fast display pass, PURE (no DOM). `renderDisplay` writes byte-for-byte what `applyDisplayLUT` writes (asserted by verify-display-render-identity), but
//  - writes through a 32-bit view with one packed-grey table lookup per sample for the exact tables (uchar / ushort),
//  - has no per-pixel function call (the float binary search is inlined),
//  - writes into a buffer the caller KEEPS between frames (no allocation per frame),
//  - and `downsampleNative` makes the smaller picture that a drag draws (the final frame is always the full pass).
import type { DisplayLut } from './displayModel'

type Samples = Uint8Array | Uint16Array | Float32Array

const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1

// A grey RGBA pixel (alpha 255) as one little-endian 32-bit word: 0xFFGGGGGG with G repeated.
export function packGrey(g: number): number {
  return (0xff000000 | (g << 16) | (g << 8) | g) >>> 0
}
export function packTable(table: Uint8Array): Uint32Array {
  const out = new Uint32Array(table.length)
  for (let i = 0; i < table.length; i++) out[i] = packGrey(table[i])
  return out
}

// Fills `dst` (RGBA, width x height x 4 bytes, kept by the caller) from the native samples through the table. Returns nothing; the result equals applyDisplayLUT's exactly.
export function renderDisplay(src: Samples, channels: 1 | 3, lut: DisplayLut, dst: Uint8ClampedArray | Uint8Array, packed?: Uint32Array | null): void {
  const pixels = dst.length / 4
  if (lut.kind === 'exact') {
    const table = lut.table
    if (channels === 1 && LITTLE_ENDIAN && packed && dst.byteOffset % 4 === 0) {
      const out = new Uint32Array(dst.buffer, dst.byteOffset, pixels)
      for (let p = 0; p < pixels; p++) out[p] = packed[src[p]]
      return
    }
    if (channels === 1) {
      for (let p = 0, o = 0; p < pixels; p++, o += 4) {
        const g = table[src[p]]
        dst[o] = g
        dst[o + 1] = g
        dst[o + 2] = g
        dst[o + 3] = 255
      }
    } else {
      for (let p = 0, o = 0, i = 0; p < pixels; p++, o += 4, i += 3) {
        dst[o] = table[src[i]]
        dst[o + 1] = table[src[i + 1]]
        dst[o + 2] = table[src[i + 2]]
        dst[o + 3] = 255
      }
    }
    return
  }
  // float: the 255 boundaries, found by an inlined binary search; every non-finite sample is black
  const bounds = lut.bounds
  const inverted = lut.inverted
  const level = (x: number): number => {
    if (x - x !== 0) return 0 // NaN / +-Inf (x - x is NaN for all of them)
    let lo = 0
    let hi = 255
    if (!inverted) {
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
  if (channels === 1) {
    for (let p = 0, o = 0; p < pixels; p++, o += 4) {
      const g = level(src[p])
      dst[o] = g
      dst[o + 1] = g
      dst[o + 2] = g
      dst[o + 3] = 255
    }
  } else {
    for (let p = 0, o = 0, i = 0; p < pixels; p++, o += 4, i += 3) {
      dst[o] = level(src[i])
      dst[o + 1] = level(src[i + 1])
      dst[o + 2] = level(src[i + 2])
      dst[o + 3] = 255
    }
  }
}

// ---------------------------------------------------------------- the drag picture
export interface PreviewSize {
  width: number
  height: number
  factor: number // the integer block size; 1 = no reduction
}
// The picture a drag draws is no larger than the visible canvas x devicePixelRatio: the smallest integer block factor that brings both sides to or under the target.
export function previewSize(srcWidth: number, srcHeight: number, targetWidth: number, targetHeight: number): PreviewSize {
  // rounded UP so the reduced picture never exceeds the target (a drag frame is at most the visible size)
  const factor = Math.max(1, Math.ceil(Math.min(srcWidth / Math.max(1, targetWidth), srcHeight / Math.max(1, targetHeight)) - 1e-9))
  if (factor <= 1) return { width: srcWidth, height: srcHeight, factor: 1 }
  return { width: Math.floor(srcWidth / factor), height: Math.floor(srcHeight / factor), factor }
}

// Averages factor x factor blocks of the native samples (finite samples only for float; a block with none is NaN). Done once per gesture; the result is at native depth, so the
// same table applies to it and the picture drawn during the drag follows the numbers exactly as the full one will.
export function downsampleNative(src: Samples, channels: 1 | 3, width: number, height: number, size: PreviewSize): Samples {
  if (size.factor === 1) return src
  const { width: w, height: h, factor } = size
  const isFloat = src instanceof Float32Array
  const out: Samples = isFloat ? new Float32Array(w * h * channels) : src instanceof Uint16Array ? new Uint16Array(w * h * channels) : new Uint8Array(w * h * channels)
  const area = factor * factor
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < channels; c++) {
        let sum = 0
        let count = 0
        for (let by = 0; by < factor; by++) {
          let i = ((y * factor + by) * width + x * factor) * channels + c
          for (let bx = 0; bx < factor; bx++, i += channels) {
            const v = src[i]
            if (isFloat) {
              if (v - v === 0) {
                sum += v
                count++
              }
            } else {
              sum += v
              count++
            }
          }
        }
        out[(y * w + x) * channels + c] = isFloat ? (count === 0 ? NaN : sum / count) : Math.round(sum / area)
      }
    }
  }
  return out
}

// ---------------------------------------------------------------- the float drag table (DURING a drag only; the release always draws the exact table)
// The exact float path is a binary search per sample. For the duration of a drag a uniform table (16,384 cells) over [min, max] gives the grey level in one multiply and one lookup: cell i holds the exact
// level of the cell's centre, so a sample is wrong by at most one grey level, and only within half a cell of one of the 255 boundaries.
export interface FineLut {
  min: number
  scale: number // cells per raw unit
  cells: number
  table: Uint8Array // [0] = below min, [1..cells] = the cells, [cells + 1] = at or above max
}
export function buildFineLut(lut: Extract<DisplayLut, { kind: 'thresholds' }>, min: number, max: number, cells: number = 16384): FineLut {
  const width = max - min
  const level = (x: number): number => {
    let lo = 0
    let hi = 255
    const bounds = lut.bounds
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
  const table = new Uint8Array(cells + 2)
  table[0] = level(min - width)
  for (let i = 0; i < cells; i++) table[i + 1] = level(min + ((i + 0.5) / cells) * width)
  table[cells + 1] = level(max + width)
  return { min, scale: cells / width, cells, table }
}
export function renderDisplayFine(src: Samples, channels: 1 | 3, fine: FineLut, dst: Uint8ClampedArray | Uint8Array): void {
  const pixels = dst.length / 4
  const { min, scale, cells, table } = fine
  const level = (x: number): number => {
    if (x - x !== 0) return 0 // non-finite: black
    const t = (x - min) * scale
    return t < 0 ? table[0] : t >= cells ? table[cells + 1] : table[1 + (t | 0)]
  }
  for (let p = 0, o = 0, i = 0; p < pixels; p++, o += 4, i += channels) {
    if (channels === 1) {
      const g = level(src[i])
      dst[o] = g
      dst[o + 1] = g
      dst[o + 2] = g
    } else {
      dst[o] = level(src[i])
      dst[o + 1] = level(src[i + 1])
      dst[o + 2] = level(src[i + 2])
    }
    dst[o + 3] = 255
  }
}
