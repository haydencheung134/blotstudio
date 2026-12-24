// Prompt 297 (wave 296, spec Rev 337 OB-4 / OB-V2 `Rebuild`) - the REFERENCE re-implementation of recipe.json: it turns a source's region.bin into the panel, so
// anyone can check that panel.png was made from the raw samples. Pure TypeScript on typed arrays only (no Node, no DOM): the viewer (P299) inlines this file.
//
// What the app really does (read from the code, 2026-12-24): the display transfer is applied to every NATIVE sample of the oriented source first (main process,
// displayEngine.displayBitmapCached -> 8-bit), then the browser canvas draws that 8-bit picture through the crop frame's affine map with image smoothing on
// (Chromium: bilinear, and trilinear mipmapping when it draws the picture smaller), twice: source -> crop canvas, crop canvas -> figure (near 1:1). This file
// does the same steps in the same order, the canvas resampling as one step.

import type { OpenBlotRecipe, OpenBlotSampleType, RecipeCropStep, RecipeDisplayStep } from './openBlotTypes'

export interface RegionSamples {
  width: number
  height: number
  channels: 1 | 3
  samples: Uint8Array | Uint16Array | Float32Array
}

export interface RebuiltPanel {
  width: number
  height: number
  channels: 1 | 3
  pixels: Uint8Array // 8-bit, row-major, channels interleaved
}

// region.bin bytes -> typed samples (little-endian, as OB-3a writes them)
export function decodeRegion(bytes: Uint8Array, width: number, height: number, channels: 1 | 3, sampleType: OpenBlotSampleType): RegionSamples {
  const n = width * height * channels
  if (sampleType === 'uint8') return { width, height, channels, samples: bytes.subarray(0, n) }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (sampleType === 'uint16') {
    const out = new Uint16Array(n)
    for (let i = 0; i < n; i++) out[i] = view.getUint16(i * 2, true)
    return { width, height, channels, samples: out }
  }
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) out[i] = view.getFloat32(i * 4, true)
  return { width, height, channels, samples: out }
}

// The app's transfer (shared/displayModel.ts displayTransfer): window -> clamp -> gamma -> invert -> round to 8 bits; a non-finite sample is black.
export function displayValue(v: number, step: Pick<RecipeDisplayStep, 'min' | 'max' | 'gamma' | 'inverted'>): number {
  if (!Number.isFinite(v)) return 0
  let t = (v - step.min) / (step.max - step.min)
  t = Math.max(0, Math.min(1, t))
  if (step.gamma !== 1) t = Math.pow(t, 1 / step.gamma)
  if (step.inverted) t = 1 - t
  return Math.round(t * 255)
}

function applyDisplay(region: RegionSamples, step: RecipeDisplayStep): Uint8Array {
  const src = region.samples
  const out = new Uint8Array(src.length)
  if (src instanceof Float32Array) {
    for (let i = 0; i < src.length; i++) out[i] = displayValue(src[i], step)
    return out
  }
  // integer samples: one table, exactly as the app builds it
  const table = new Uint8Array(src instanceof Uint16Array ? 65536 : 256)
  for (let i = 0; i < table.length; i++) table[i] = displayValue(i, step)
  for (let i = 0; i < src.length; i++) out[i] = table[src[i]]
  return out
}

// Bilinear sample of one channel at a continuous position (pixel centres at +0.5), edges clamped.
function bilinear(src: Float64Array | Uint8Array | Uint16Array | Float32Array, w: number, h: number, ch: number, c: number, px: number, py: number): number {
  const fx = px - 0.5
  const fy = py - 0.5
  const x0 = Math.floor(fx)
  const y0 = Math.floor(fy)
  const tx = fx - x0
  const ty = fy - y0
  const cx0 = x0 < 0 ? 0 : x0 >= w ? w - 1 : x0
  const cy0 = y0 < 0 ? 0 : y0 >= h ? h - 1 : y0
  const cx1 = x0 + 1 < 0 ? 0 : x0 + 1 >= w ? w - 1 : x0 + 1
  const cy1 = y0 + 1 < 0 ? 0 : y0 + 1 >= h ? h - 1 : y0 + 1
  const p00 = src[(cy0 * w + cx0) * ch + c]
  const p10 = src[(cy0 * w + cx1) * ch + c]
  const p01 = src[(cy1 * w + cx0) * ch + c]
  const p11 = src[(cy1 * w + cx1) * ch + c]
  return p00 * (1 - tx) * (1 - ty) + p10 * tx * (1 - ty) + p01 * (1 - tx) * ty + p11 * tx * ty
}

// One level of a mipmap pyramid: each value the mean of a 2 x 2 block of the level above (an odd last row / column is dropped).
interface Level {
  data: Float64Array | Uint8Array | Uint16Array | Float32Array
  w: number
  h: number
}
function halve(l: Level, ch: number): Level {
  const w = Math.max(1, Math.floor(l.w / 2))
  const h = Math.max(1, Math.floor(l.h / 2))
  const out = new Float64Array(w * h * ch)
  const x1 = (x: number): number => Math.min(l.w - 1, 2 * x + 1)
  const y1 = (y: number): number => Math.min(l.h - 1, 2 * y + 1)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < ch; c++) {
    const d = l.data
    out[(y * w + x) * ch + c] = (d[(2 * y * l.w + 2 * x) * ch + c] + d[(2 * y * l.w + x1(x)) * ch + c] + d[(y1(y) * l.w + 2 * x) * ch + c] + d[(y1(y) * l.w + x1(x)) * ch + c]) / 4
  }
  return { data: out, w, h }
}

// How many source pixels one output pixel spans ALONG the crop (top edge length / output width): the app draws the crop with one uniform scale, set by its length.
export function sourcePixelsPerOutputPixel(step: Pick<RecipeCropStep, 'corners' | 'outputWidth'>): number {
  const [tl, tr] = step.corners
  return Math.hypot(tr[0] - tl[0], tr[1] - tl[1]) / step.outputWidth
}

// `bilinear`: one bilinear sample per output pixel. `trilinear-mipmap` (what the browser canvas does when it draws a picture SMALLER than it is): a pyramid of
// 2 x 2 means; with s = source pixels per output pixel and L = log2(s), a bilinear sample in level floor(L) and one in level floor(L) + 1, mixed by the
// fraction of L (L <= 0: plain bilinear in the full picture). A point (px, py) of the full picture is (px / 2^k, py / 2^k) in level k.
function applyCrop(values: Uint8Array | Uint16Array | Float32Array, w: number, h: number, ch: 1 | 3, step: RecipeCropStep): Float64Array {
  const [tl, tr, , bl] = step.corners
  const W = step.outputWidth
  const H = step.outputHeight
  const lod = step.sampling === 'trilinear-mipmap' ? Math.log2(sourcePixelsPerOutputPixel(step)) : 0
  const lo = lod > 0 ? Math.floor(lod) : 0
  const mix = lod > 0 ? lod - lo : 0
  const levels: Level[] = [{ data: values, w, h }]
  while (levels.length <= lo + 1 && lod > 0) levels.push(halve(levels[levels.length - 1], ch))
  const out = new Float64Array(W * H * ch)
  for (let y = 0; y < H; y++) {
    const fy = (y + 0.5) / H
    for (let x = 0; x < W; x++) {
      const fx = (x + 0.5) / W
      const px = tl[0] + (tr[0] - tl[0]) * fx + (bl[0] - tl[0]) * fy
      const py = tl[1] + (tr[1] - tl[1]) * fx + (bl[1] - tl[1]) * fy
      for (let c = 0; c < ch; c++) {
        if (lod <= 0) {
          out[(y * W + x) * ch + c] = bilinear(values, w, h, ch, c, px, py)
          continue
        }
        const a = levels[lo]
        const b = levels[lo + 1]
        const va = bilinear(a.data, a.w, a.h, ch, c, px / 2 ** lo, py / 2 ** lo)
        const vb = bilinear(b.data, b.w, b.h, ch, c, px / 2 ** (lo + 1), py / 2 ** (lo + 1))
        out[(y * W + x) * ch + c] = va * (1 - mix) + vb * mix
      }
    }
  }
  return out
}

// Runs the recipe's steps in their listed order. A `crop` on 8-bit values (after `display`) rounds to whole levels, as the canvas does.
export function rebuildPanel(region: RegionSamples, recipe: OpenBlotRecipe): RebuiltPanel {
  let values: Uint8Array | Uint16Array | Float32Array = region.samples
  let w = region.width
  let h = region.height
  let displayed = false
  for (const step of recipe.steps) {
    if (step.op === 'display') {
      values = applyDisplay({ ...region, width: w, height: h, samples: values }, step)
      displayed = true
    } else if (step.op === 'crop') {
      const sampled = applyCrop(values, w, h, region.channels, step)
      const next = displayed ? new Uint8Array(sampled.length) : new Float32Array(sampled.length)
      for (let i = 0; i < sampled.length; i++) next[i] = displayed ? Math.round(sampled[i]) : sampled[i]
      values = next
      w = step.outputWidth
      h = step.outputHeight
    }
  }
  if (!displayed) throw new Error('recipe has no display step')
  return { width: w, height: h, channels: region.channels, pixels: values as Uint8Array }
}

// OB-V2 verdict numbers: the mean absolute difference (levels, 0..255) and the share of values within 4 levels. A greyscale rebuild is compared with every
// channel of an RGB / RGBA published panel; alpha is ignored.
export interface PanelDifference {
  meanAbsDiff: number
  shareWithin4: number
  maxAbsDiff: number
  matches: boolean // OB-V2: mean <= 2 and at least 99 % within 4
}
export function comparePanels(rebuilt: RebuiltPanel, published: { width: number; height: number; channels: number; pixels: Uint8Array | Uint8ClampedArray }): PanelDifference {
  if (rebuilt.width !== published.width || rebuilt.height !== published.height) return { meanAbsDiff: 255, shareWithin4: 0, maxAbsDiff: 255, matches: false }
  const colourChannels = published.channels === 4 || published.channels === 2 ? published.channels - 1 : published.channels
  let sum = 0
  let within = 0
  let n = 0
  let max = 0
  for (let p = 0; p < rebuilt.width * rebuilt.height; p++) {
    for (let c = 0; c < colourChannels; c++) {
      const a = rebuilt.pixels[p * rebuilt.channels + (rebuilt.channels === 1 ? 0 : Math.min(c, rebuilt.channels - 1))]
      const b = published.pixels[p * published.channels + c]
      const d = Math.abs(a - b)
      sum += d
      if (d <= 4) within++
      if (d > max) max = d
      n++
    }
  }
  const meanAbsDiff = n > 0 ? sum / n : 0
  const shareWithin4 = n > 0 ? within / n : 1
  return { meanAbsDiff, shareWithin4, maxAbsDiff: max, matches: meanAbsDiff <= 2 && shareWithin4 >= 0.99 }
}
