// Prompt 232 (spec 10D AI-19) - the per-pixel value rules of quantification, moved out of measure.ts unchanged (measure.ts re-exports every name), so a read-only
// reader (profileCore.ts, used by the AI assistant server) shares them without importing the app's window reader.

export interface MeasureRegionOptions {
  quantInverted: boolean
  collapseRgb: boolean
  // Prompt 134 (R4): the reference of a FLOAT image's Dark bands (`white - v`) is its brightest FINITE pixel, `image_stats.data_max` - never the display window. Required
  // when a float image is measured inverted (the repository fetches it); uchar / ushort use 255 / 65,535.
  invertWhite?: number
}

// The `white` of `white - v`: 255 / 65,535 for integer data; a float image's data maximum (Prompt 134). Shared by measureRegion and computeProfiles.
export function whitePointOf(raw: { depth: 'uchar' | 'ushort' | 'float'; maxValue: number }, opts: MeasureRegionOptions): number {
  if (raw.depth !== 'float') return raw.maxValue
  if (opts.invertWhite === undefined) {
    if (opts.quantInverted) throw new Error('A float image measured with Dark bands needs its data maximum (invertWhite).')
    return raw.maxValue
  }
  return opts.invertWhite
}

// §8.9.2/§8.9.3 — the effective per-pixel value both measureRegion and computeProfiles (profile.ts)
// use, factored out so a profile plot can never show a value that disagrees with the number beside
// it (§8.9.8). One channel directly, or RGB collapsed as the UNWEIGHTED mean; alpha (if present) is
// never summed or averaged in; invert happens at pixel level, before any aggregation.
//
// Prompt 141 (AN-77): the collapse is decided from the CHANNEL COUNT of the read as well as from the image set. `opts.collapseRgb` only says "this image is not a set member"
// (image_set_id === null); colour is averaged only when the read really HAS colour, i.e. 3 or more channels (the first three; a 4th is alpha). A 1-channel read (a 16-bit
// greyscale image, a float image) is used directly - averaging idx, idx + 1, idx + 2 of a 1-channel buffer is the mean of three NEIGHBOURING pixels.
export function collapsesColour(opts: MeasureRegionOptions, channels: number): boolean {
  return opts.collapseRgb && channels >= 3
}

export function effectivePixelValue(
  pixels: Uint8Array | Uint16Array | Float32Array,
  idx: number,
  maxValue: number,
  opts: MeasureRegionOptions,
  channels: number
): number {
  const v = collapsesColour(opts, channels) ? (pixels[idx] + pixels[idx + 1] + pixels[idx + 2]) / 3 : pixels[idx]
  // `maxValue` is the white of `white - v` (whitePointOf): 255 / 65,535, or a float image's data maximum. It is NOT clamped, because
  // §8.9.1 says negative values are real diagnostics. (Spec text says "clamped"; see the Prompt 117 report - open question.)
  return opts.quantInverted ? maxValue - v : v
}
