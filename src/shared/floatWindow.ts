// §8.2.5.3 (rev 234) - the display window ("levels") of a float image. Pure: no DOM, no Node, no sharp, so main, renderer and the verify
// scripts all share ONE implementation.
//
// A float image's pixel values are real measurement units (instrument counts), not 0-1. To display one, the value is mapped through the
// window first: t = clamp((v - min) / (max - min), 0, 1). The EXISTING gamma / contrast / brightness / invert chain then runs on t exactly as
// it runs on v/255 for an 8-bit image today. Everything derived from the window (renditions) is therefore an ordinary 8-bit picture and the
// rest of the app needs no float awareness.

export interface DisplayWindow {
  min: number
  max: number
}

export type PixelFormat = 'uchar' | 'ushort' | 'float'

export function isPixelFormat(value: unknown): value is PixelFormat {
  return value === 'uchar' || value === 'ushort' || value === 'float'
}

// A window is usable when both ends are finite and min < max (strictly: a zero-width window divides by zero).
export function isValidWindow(min: number, max: number): boolean {
  return Number.isFinite(min) && Number.isFinite(max) && min < max
}

export function windowToUnit(value: number, min: number, max: number): number {
  const t = (value - min) / (max - min)
  return t <= 0 ? 0 : t >= 1 ? 1 : t
}

// The 8-bit picture a rendition is made from. Non-finite input (the decoder already turns these into 0) is mapped to 0.
export function windowToUint8(values: Float32Array, min: number, max: number): Uint8Array {
  const out = new Uint8Array(values.length)
  const scale = 255 / (max - min)
  for (let i = 0; i < values.length; i++) {
    const t = (values[i] - min) * scale
    out[i] = t <= 0 || Number.isNaN(t) ? 0 : t >= 255 ? 255 : Math.round(t)
  }
  return out
}

// Cache key for window-dependent renditions: the same window always selects the same files, so undo / redo of a window change selects the
// other set instead of regenerating (same idea as the orientation key in §8.7.1). Values are rounded to 6 significant digits.
export function windowKey(min: number, max: number): string {
  const fmt = (v: number): string => {
    const s = Number(v.toPrecision(6)).toString()
    return s.replace('-', 'm').replace('.', 'p').replace('+', '')
  }
  return `w${fmt(min)}_${fmt(max)}`
}

// Statistics of a decoded float image (the JSON sidecar of the decoded-pixel cache, §8.2.5.3).
export interface DecodedStats {
  w: number
  h: number
  min: number
  max: number
  p001: number
  p999: number
  nonFinite: number
}

const HISTOGRAM_BINS = 65536

// min / max / 0.1 and 99.9 percentiles by a 65536-bin histogram over [min, max] (never a full sort: a 100 MB TIFF is ~50 M samples).
// A percentile is the lower edge of the bin in which the cumulative count first reaches the target, interpolated linearly inside the bin.
export function computeStats(values: Float32Array, w: number, h: number, nonFinite: number): DecodedStats {
  let min = Infinity
  let max = -Infinity
  for (let i = 0; i < values.length; i++) {
    const v = values[i]
    if (!Number.isFinite(v)) continue // NaN / Inf are kept in the cache (Prompt 133) but never part of the statistics
    if (v < min) min = v
    if (v > max) max = v
  }
  if (min === Infinity) return { w, h, min: 0, max: 0, p001: 0, p999: 0, nonFinite }
  if (values.length === 0) return { w, h, min: 0, max: 0, p001: 0, p999: 0, nonFinite }
  if (min === max) return { w, h, min, max, p001: min, p999: max, nonFinite }
  const histogram = new Uint32Array(HISTOGRAM_BINS)
  const scale = (HISTOGRAM_BINS - 1) / (max - min)
  for (let i = 0; i < values.length; i++) if (Number.isFinite(values[i])) histogram[Math.floor((values[i] - min) * scale)]++
  const percentile = (fraction: number): number => {
    const target = fraction * (values.length - nonFinite)
    let cumulative = 0
    for (let bin = 0; bin < HISTOGRAM_BINS; bin++) {
      const count = histogram[bin]
      if (cumulative + count >= target && count > 0) {
        const within = (target - cumulative) / count
        return min + (bin + Math.min(1, Math.max(0, within))) / scale
      }
      cumulative += count
    }
    return max
  }
  const p001 = Math.min(max, Math.max(min, percentile(0.001)))
  const p999 = Math.min(max, Math.max(min, percentile(0.999)))
  return { w, h, min, max, p001, p999, nonFinite }
}

// The default window for a float image with no stored window (loose files, legacy rows): the 0.1-99.9 percentile range. A degenerate range
// (a flat image, or both percentiles equal) falls back to min..max, then to a unit-wide window, so the result is always valid.
export function defaultWindowFromStats(stats: Pick<DecodedStats, 'min' | 'max' | 'p001' | 'p999'>): DisplayWindow {
  if (isValidWindow(stats.p001, stats.p999)) return { min: stats.p001, max: stats.p999 }
  if (isValidWindow(stats.min, stats.max)) return { min: stats.min, max: stats.max }
  return { min: stats.min, max: stats.min + 1 }
}

// The window actually used for a row: the stored one when valid, else the default.
export function effectiveWindow(stored: { display_min: number | null; display_max: number | null }, stats: Pick<DecodedStats, 'min' | 'max' | 'p001' | 'p999'>): DisplayWindow {
  if (stored.display_min !== null && stored.display_max !== null && isValidWindow(stored.display_min, stored.display_max)) {
    return { min: stored.display_min, max: stored.display_max }
  }
  return defaultWindowFromStats(stats)
}

// Float -> 8-bit orientation, in plain JS, because sharp cannot carry true float samples (see tiffReader.ts / the Prompt 117 audit).
// Same algebra as imageOrientation.ts: "mirror horizontally if mirror = 1, then rotate clockwise by quarterTurns x 90 degrees".
export function orientFloat(data: Float32Array, width: number, height: number, mirror: 0 | 1, quarterTurns: 0 | 1 | 2 | 3): { data: Float32Array; width: number; height: number } {
  if (mirror === 0 && quarterTurns === 0) return { data, width, height }
  const swap = quarterTurns % 2 === 1
  const outW = swap ? height : width
  const outH = swap ? width : height
  const out = new Float32Array(data.length)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const mx = mirror === 1 ? width - 1 - x : x // after the mirror, still in a width x height grid
      let ox: number
      let oy: number
      switch (quarterTurns) {
        case 0:
          ox = mx
          oy = y
          break
        case 1: // clockwise
          ox = height - 1 - y
          oy = mx
          break
        case 2:
          ox = width - 1 - mx
          oy = height - 1 - y
          break
        default: // 3
          ox = y
          oy = width - 1 - mx
      }
      out[oy * outW + ox] = data[y * width + x]
    }
  }
  return { data: out, width: outW, height: outH }
}
