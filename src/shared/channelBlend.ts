// §8.7 Multi-channel composite blend — the ONE implementation (pure, no DOM/Node APIs, matching
// the same rationale as shared/adjustments.ts's LUT: usable from the live "Assign Channels"
// preview today, and any future export/figure-cell multi-channel rendering path later, without a
// second blend implementation). Callers apply the shared LUT (buildAdjustmentLUT/applyLUT, §6.3)
// to each channel's own pixel buffer FIRST — this module only tints and blends already-adjusted
// pixels, it does not itself touch gamma/contrast/brightness/invert.

import { heatmapLut, isHeatmapTint } from './channelColors'

export interface ChannelLayer {
  // RGBA, already LUT-adjusted. Usually R===G===B (this app's usual gel/blot scans are
  // greyscale), but NOT guaranteed — a genuinely coloured source is reachable via §10.4.1's
  // direct image input path, and the untinted blend below reads R/G/B independently precisely
  // because this can't be assumed. Only the tinted blend collapses to R-as-intensity, by design
  // (a tint deliberately replaces the source's own colour with the picked one).
  pixels: Uint8ClampedArray
  colorHex: string // '#rrggbb' — ignored for blending purposes while tintOff is true (still carried through so re-enabling tint doesn't lose the choice)
  // §8.7 — default false (tinted). true: contributes its own adjusted colour directly (no tint
  // multiply), blended by equal-weighted average among the other untinted channels instead of
  // additively.
  tintOff?: boolean
  // Prompt 144: the member's own Invert flag. `pixels` is the member's picture AS IT WOULD LOOK ALONE (its own transfer, Invert included). The blend works on the channel's
  // light-on-dark form (255 - pixel for an inverted member); see `compositeChannelLayers`.
  inverted?: boolean
  // the Heatmap tint (shared/channelColors.ts): the layer is coloured by the heatmap scale instead of one colour (ignored while tintOff is true)
  heatmap?: boolean
}

// Prompt 144 (CH-3): `positive` = no visible channel is inverted (blend shown as is); `negative` = EVERY visible channel is inverted (the blend is shown as its negative, so an
// inverted set reads like its inverted members); `mixed` = both kinds (blend shown without inversion; the panel says so).
export type CompositePolarity = 'none' | 'positive' | 'negative' | 'mixed'
// UI-27 (Prompt 173, amends CH-5 / CH-7): the TINT polarity of a picture = Bands: Dark (`images.quant_inverted`, the Quantify switch) XOR Invert. Every `inverted` flag this module
// reads (a layer, a lone tint, a tint pair) is this value: a Bands: Dark picture with Invert off is dark bands on white, so it is tinted like an inverted one (white background, coloured
// band); with Invert on it looks light-on-dark on screen and is tinted as a normal one. Bands: Bright = the Invert flag unchanged (byte-identical to before).
export function tintPolarity(inverted: boolean, bandsDark: boolean): boolean {
  return inverted !== bandsDark
}

export function compositePolarity(layers: ReadonlyArray<Pick<ChannelLayer, 'inverted'>>): CompositePolarity {
  if (layers.length === 0) return 'none'
  const inverted = layers.filter((l) => l.inverted === true).length
  return inverted === 0 ? 'positive' : inverted === layers.length ? 'negative' : 'mixed'
}

function hexToUnitRgb(hex: string): [number, number, number] {
  const r = parseInt(hex.slice(1, 3), 16) / 255
  const g = parseInt(hex.slice(3, 5), 16) / 255
  const b = parseInt(hex.slice(5, 7), 16) / 255
  return [r, g, b]
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v))
}

// §8.7 - Prompt 144 (CH-3) polarity rule (the TINTED half of the all-inverted case was replaced by Prompt 153 / CH-5, see `compositeChannelLayers` below). Every channel is first put in its LIGHT-ON-DARK form: `pos = inverted ? 255 - pixel : pixel`. Tinted channels then blend additively
// as `outputRGB = pos/255 * channelColorRGB` (summed, clamped); untinted channels by the equal-weighted average of `pos` among themselves (1/N each); both sums are combined and
// clamped in the same final pass. When EVERY visible channel is inverted the finished blend is NEGATED (255 - value), so:
//   * a composite whose only visible channel is untinted (or tinted white) is PIXEL-IDENTICAL to that channel's own rendering, whatever its Min / Max / Gamma / Invert
//     (pos = pixel for a normal channel; 255 - (255 - pixel) = pixel for an inverted one);
//   * a tinted single channel differs from its own rendering only by the tint;
//   * an all-inverted set is the negative of the same set un-inverted;
//   * mixed Invert flags blend in the light-on-dark form without negation (reported to the user).
// Before Prompt 144 the tint formula read `1 - pixel/255` (it assumed every layer was a dark-band-on-white picture), which made a normal (light-on-dark) channel's composite the
// NEGATIVE of the channel alone - the "combined image looks like an inversion of its members" defect.
// A channel with tintOff contributes nothing to the tinted sum and vice versa - never double-counted.
//
// `layers` must all share the same pixel dimensions when this is called. This function never resamples; §8.7's reference-resolution step (the caller's responsibility)
// resamples every toggled-on channel to the set's starred member's resolution BEFORE building the layers passed in here.
// CH-5 (Prompt 153, supersedes the negation of the finished TINTED blend of Prompt 144): a tint is a TWO-TONE pair that follows the channel's own Invert.
//   not inverted -> background black, ink = the colour          inverted -> background white, ink = the colour (White's ink is BLACK, so a white tint reads as dark bands on white)
export interface TintPair {
  background: string
  ink: string
}
export function tintPair(colorHex: string, inverted: boolean): TintPair {
  if (isHeatmapTint(colorHex)) return inverted ? { background: '#ff0000', ink: '#000080' } : { background: '#000080', ink: '#ff0000' } // the scale's two ends
  const white = colorHex.toLowerCase() === '#ffffff'
  if (!inverted) return { background: '#000000', ink: colorHex }
  return { background: '#ffffff', ink: white ? '#000000' : colorHex }
}
// the tooltip of a swatch: `Red on black` / `Red on white` (`White on black` / `Black on white`)
export function tintPairLabel(colorName: string, colorHex: string, inverted: boolean): string {
  if (isHeatmapTint(colorHex)) return inverted ? 'Heatmap, reversed (red background, strongest bands blue)' : 'Heatmap (blue at low signal, red at high)'
  const white = colorHex.toLowerCase() === '#ffffff'
  const name = inverted && white ? 'Black' : colorName.charAt(0).toUpperCase() + colorName.slice(1)
  return `${name} on ${inverted ? 'white' : 'black'}`
}

// CH-5 rule of the blend. Every channel is first put in its light-on-dark form `pos` (255 - pixel for an inverted member).
//   * no visible channel inverted (or mixed): UNCHANGED from Prompt 144 - tinted layers add as pos/255 x colour, untinted layers average, summed and clamped, no negation.
//   * EVERY visible channel inverted: tinted layers are SUBTRACTIVE ON WHITE: per RGB component  out = 255 - sum_i (pos_i / 255) x (255 - ink_i),  clamped 0..255, where ink_i is the
//     tint pair's ink (the colour; black for a white tint). A lone inverted White channel therefore equals the channel alone; a lone inverted Red channel has a pure white background and
//     full-signal bands exactly the swatch red; Red + Green overlap toward dark, not toward white. Untinted layers keep the Prompt 144 rule (their averaged light-on-dark value, negated).
//   * a set that mixes tinted and untinted layers while all are inverted: the tinted result T and the untinted result U are both pictures on white, so they combine MULTIPLICATIVELY,
//     out = T x U / 255 (like stacking two transparencies). Example: T = (255, 100, 100) (a red channel), U = (128, 128, 128) (an Original channel) -> (128, 50, 50).
// A channel with tintOff contributes nothing to the tinted sum and vice versa - never double-counted.
//
// `layers` must all share the same pixel dimensions when this is called. This function never resamples; §8.7's reference-resolution step (the caller's responsibility)
// resamples every toggled-on channel to the set's starred member's resolution BEFORE building the layers passed in here.
// HEATMAP layers (user request 2026-12-05): each is its own colour picture `heat(pixel)` (the scale applied to the layer's rendered value, Invert included). Several heatmap layers
// average. Combined with the rest of the blend R (the rules above, run on the non-heatmap layers): R + H, clamped, when not every visible layer is inverted; R x H / 255 when every
// one is (both are pictures on a light background then, like CH-5's tinted x untinted rule). A set whose only visible layers are heatmap layers shows exactly H, so a lone heatmap
// channel is pixel-identical to the scale applied to that channel alone. Without heatmap layers the result is unchanged, byte for byte.
export function compositeChannelLayers(layers: ChannelLayer[], pixelCount: number): Uint8ClampedArray {
  const heat = layers.filter((l) => l.heatmap === true && !l.tintOff)
  const rest = heat.length > 0 ? layers.filter((l) => !(l.heatmap === true && !l.tintOff)) : layers
  const negative = compositePolarity(layers) === 'negative'
  const out = blendLayers(rest, pixelCount, negative)
  if (heat.length === 0) return out
  const lut = heatmapLut()
  const h = new Float32Array(pixelCount * 3)
  for (const layer of heat) {
    const px = layer.pixels
    for (let i = 0, p = 0; i < pixelCount; i++, p += 4) {
      const v = px[p] * 3
      h[i * 3] += lut[v]
      h[i * 3 + 1] += lut[v + 1]
      h[i * 3 + 2] += lut[v + 2]
    }
  }
  const n = heat.length
  for (let i = 0, p = 0; i < pixelCount; i++, p += 4) {
    for (let c = 0; c < 3; c++) {
      const hv = h[i * 3 + c] / n
      if (rest.length === 0) out[p + c] = Math.round(hv)
      else out[p + c] = negative ? Math.round((out[p + c] * hv) / 255) : Math.min(255, out[p + c] + Math.round(hv))
    }
  }
  return out
}

function blendLayers(layers: ChannelLayer[], pixelCount: number, negative: boolean): Uint8ClampedArray {
  const out = new Uint8ClampedArray(pixelCount * 4)
  for (let p = 3; p < out.length; p += 4) out[p] = 255 // opaque even with zero layers

  const tinted = layers.filter((l) => !l.tintOff)
  const untinted = layers.filter((l) => l.tintOff)
  if (tinted.length === 0 && untinted.length === 0) return out

  const acc = new Float32Array(pixelCount * 3) // light-on-dark RGB accumulator (tinted when not subtractive, plus untinted), pre-clamp
  const sub = negative && tinted.length > 0 ? new Float32Array(pixelCount * 3) : null // subtractive sum on white, in 0..255 units

  for (const layer of tinted) {
    const px = layer.pixels
    if (sub) {
      const [ir, ig, ib] = hexToUnitRgb(tintPair(layer.colorHex, true).ink)
      const wr = 255 * (1 - ir)
      const wg = 255 * (1 - ig)
      const wb = 255 * (1 - ib)
      for (let i = 0, p = 0; i < pixelCount; i++, p += 4) {
        const intensity = (255 - px[p]) / 255 // every layer is inverted in this branch: pos = 255 - pixel
        sub[i * 3] += intensity * wr
        sub[i * 3 + 1] += intensity * wg
        sub[i * 3 + 2] += intensity * wb
      }
      continue
    }
    const [cr, cg, cb] = hexToUnitRgb(layer.colorHex)
    for (let i = 0, p = 0; i < pixelCount; i++, p += 4) {
      // The adjusted grey value, in its light-on-dark form, IS the intensity (the tint replaces the source's own colour)
      const intensity = (layer.inverted ? 255 - px[p] : px[p]) / 255
      acc[i * 3] += intensity * cr
      acc[i * 3 + 1] += intensity * cg
      acc[i * 3 + 2] += intensity * cb
    }
  }

  // untintedWeight: EQUAL split by default, matching the user's own worked example (2 untinted
  // channels -> 50% each) — flagged as a possible future refinement (per-channel opacity), not
  // built now since nothing beyond equal-split was actually requested.
  // Row 41 fix — untinted ("Original") layers are NOT necessarily greyscale (ChannelLayer's own
  // R===G===B comment only holds for this app's usual gel/blot scans; a genuinely coloured source
  // is reachable via §10.4.1's direct image input path). Weight R/G/B independently instead of
  // reading only px[p] (R) and broadcasting it into all three — the prior version silently
  // collapsed colour to grey for any source where R, G, B actually differ.
  const untintedWeight = untinted.length > 0 ? 1 / untinted.length : 0
  for (const layer of untinted) {
    const px = layer.pixels
    for (let i = 0, p = 0; i < pixelCount; i++, p += 4) {
      const flip = layer.inverted === true
      acc[i * 3] += ((flip ? 255 - px[p] : px[p]) / 255) * untintedWeight
      acc[i * 3 + 1] += ((flip ? 255 - px[p + 1] : px[p + 1]) / 255) * untintedWeight
      acc[i * 3 + 2] += ((flip ? 255 - px[p + 2] : px[p + 2]) / 255) * untintedWeight
    }
  }

  for (let i = 0, p = 0; i < pixelCount; i++, p += 4) {
    for (let c = 0; c < 3; c++) {
      const light = Math.round(clamp01(acc[i * 3 + c]) * 255) // the light-on-dark result of the layers in `acc`
      let value: number
      if (sub) {
        const t = Math.max(0, Math.min(255, 255 - sub[i * 3 + c])) // the tinted result on white
        value = untinted.length > 0 ? Math.round((t * (255 - light)) / 255) : Math.round(t)
      } else {
        value = negative ? 255 - light : light
      }
      out[p + c] = value
    }
  }
  return out
}

// ---------------------------------------------------------------- a lone image's tint (user request 2026-12-05)
// A single image can carry the same tint as a set channel (the same two columns, channel_color / channel_tint_off). Its picture is EXACTLY what the composite of a set holding only
// that image (as its one visible channel) would show: every pixel is independent in that case, so the blend is run ONCE on a 256-value ramp and the result used as a table - byte
// for byte `compositeChannelLayers([layer])` (verify-lone-tint), without the full-size float buffers on a large image. Untinted images never come here (they stay byte-identical).
export interface LoneTint {
  colorHex: string // '#rrggbb' or the Heatmap sentinel
  inverted: boolean
}
const loneTintTables = new Map<string, Uint8ClampedArray>()
export function loneTintTable(tint: LoneTint): Uint8ClampedArray {
  const key = `${tint.colorHex.toLowerCase()}|${tint.inverted}`
  let table = loneTintTables.get(key)
  if (!table) {
    const ramp = new Uint8ClampedArray(256 * 4)
    for (let v = 0; v < 256; v++) ramp.set([v, v, v, 255], v * 4)
    const heatmap = isHeatmapTint(tint.colorHex)
    table = compositeChannelLayers([{ pixels: ramp, colorHex: heatmap ? '#ffffff' : tint.colorHex, tintOff: false, inverted: tint.inverted, heatmap }], 256)
    loneTintTables.set(key, table)
  }
  return table
}
// Tints an RGBA buffer IN PLACE. The intensity is the pixel's luminance (Rec. 709 weights, integer, exact for a grey pixel: R = G = B = v gives v), so a grey picture saved as RGB
// (a PNG, say) tints exactly like a single-channel one and a genuinely coloured picture tints by its brightness (user feedback 2026-12-05: PNGs had no tint row).
export function applyLoneTint(rgba: Uint8ClampedArray | Uint8Array, tint: LoneTint): void {
  const table = loneTintTable(tint)
  for (let p = 0; p < rgba.length; p += 4) {
    const t = Math.floor((2126 * rgba[p] + 7152 * rgba[p + 1] + 722 * rgba[p + 2] + 5000) / 10000) * 4
    rgba[p] = table[t]
    rgba[p + 1] = table[t + 1]
    rgba[p + 2] = table[t + 2]
  }
}
// the tint a lone image's picture gets, or null (Original / no colour)
export function loneTintOf(row: { channel_color: string | null; channel_tint_off: number } | null, inverted: boolean): LoneTint | null {
  if (!row || row.channel_tint_off === 1 || !row.channel_color) return null
  return { colorHex: row.channel_color, inverted }
}
