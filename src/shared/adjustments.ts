// §6/§6.3 — pure, no DOM/Node APIs, so both the main process (future crop rasterization/export)
// and the renderer (live canvas preview) import the exact same implementation. This is the ONE
// shared LUT implementation every adjustment-consuming feature calls, not reimplemented per call
// site.

export interface AdjustmentParams {
  gamma: number
  contrast: number
  brightness: number
  inverted: boolean
}

export const DEFAULT_ADJUSTMENTS: AdjustmentParams = {
  gamma: 1.0,
  contrast: 1.0,
  brightness: 1.0,
  inverted: false
}

// §6 exact per-pixel formula, applied in this exact order.
export function applyAdjustments(
  v: number,
  gamma: number,
  contrast: number,
  brightness: number,
  inverted: boolean
): number {
  // 1. gamma
  v = Math.pow(v, 1.0 / gamma)
  // 2. contrast (pivot at mid-grey 0.5)
  v = (v - 0.5) * contrast + 0.5
  // 3. brightness (additive offset; brightness=1 => 0 offset)
  v = v + (brightness - 1.0)
  // 4. clamp
  v = Math.max(0, Math.min(1, v))
  // 5. invert (applied last, after clamping)
  if (inverted) v = 1 - v
  return v
}

export type Lut = Uint8ClampedArray | Uint16Array

// §6.3. maxValue: 255 for 8-bit sources/renditions, 65535 for 16-bit sources (§6.2, future).
export function buildAdjustmentLUT(
  gamma: number,
  contrast: number,
  brightness: number,
  inverted: boolean,
  maxValue: 255 | 65535
): Lut {
  const size = maxValue + 1
  const lut: Lut = maxValue === 255 ? new Uint8ClampedArray(size) : new Uint16Array(size)
  for (let i = 0; i <= maxValue; i++) {
    const v = applyAdjustments(i / maxValue, gamma, contrast, brightness, inverted)
    lut[i] = Math.round(v * maxValue)
  }
  return lut
}

// §6.3. Works identically whether pixelBuffer is Canvas ImageData.data (Uint8ClampedArray, RGBA,
// channels=4 with alpha skipped) or a raw sharp buffer (Uint8Array/Uint16Array, channels=1 or 3,
// no alpha to skip) — the alpha-skip only applies when channels>=4.
export function applyLUT(
  pixelBuffer: Uint8ClampedArray | Uint8Array | Uint16Array,
  channels: number,
  lut: Lut
): void {
  const channelsToTouch = Math.min(channels, 3) // never touch alpha, even when present
  for (let i = 0; i < pixelBuffer.length; i += channels) {
    for (let c = 0; c < channelsToTouch; c++) {
      pixelBuffer[i + c] = lut[pixelBuffer[i + c]]
    }
  }
}
