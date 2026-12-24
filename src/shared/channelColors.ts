// §8.7: fixed swatch list — the conventional pseudo-colours for fluorescence channel overlays —
// rather than an arbitrary colour picker.
import type { ChannelSlot } from './imageTypes'

export type { ChannelSlot }

export interface ChannelColorSwatch {
  name: string
  hex: string
}

export const CHANNEL_COLOR_SWATCHES: ChannelColorSwatch[] = [
  { name: 'red', hex: '#ff0000' },
  { name: 'green', hex: '#00ff00' },
  { name: 'blue', hex: '#0000ff' },
  { name: 'magenta', hex: '#ff00ff' },
  { name: 'cyan', hex: '#00ffff' },
  { name: 'yellow', hex: '#ffff00' },
  { name: 'white', hex: '#ffffff' }
]

// The one canonical list of slot values (schema §4: images.channel_slot) — every consumer that
// needs "all slots" (the assignment dropdown, the composite preview's assigned-slot list)
// iterates this, rather than each re-deriving its own copy. rev 234 (§8.2.5.5): raised from C1..C4 to C1..C8 (the Odyssey M and other scanners
// write up to 8 channels); persisted sets were never capped (ChannelSlot is `C${number}`), this list is the convenience list.
export const CHANNEL_SLOTS: readonly ChannelSlot[] = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8']
export const MAX_CHANNELS = CHANNEL_SLOTS.length

export function channelSwatchByHex(hex: string | null): ChannelColorSwatch | undefined {
  return CHANNEL_COLOR_SWATCHES.find((s) => s.hex.toLowerCase() === hex?.toLowerCase())
}

// ---------------------------------------------------------------- the Heatmap tint (user request 2026-12-05, after Prompt 157)
// A channel tint that is a colour SCALE, not one colour: dark blue at zero signal, through blue, green, yellow and orange, to red at the strongest. Stored as the sentinel
// `channel_color = 'heatmap'` (no schema change; the column is free TEXT). The scale is applied to the channel's own rendered pixel - the picture AS IT LOOKS ALONE, Invert included -
// so with Invert on the scale is REVERSED (white background -> red, the strongest dark band -> dark blue), as the user chose. Never themed (image pixels).
export const HEATMAP_TINT = 'heatmap'
export function isHeatmapTint(color: string | null | undefined): boolean {
  return color === HEATMAP_TINT
}
export const HEATMAP_STOPS: ReadonlyArray<{ at: number; rgb: readonly [number, number, number] }> = [
  { at: 0, rgb: [0, 0, 128] }, // dark blue
  { at: 0.2, rgb: [0, 0, 255] }, // blue
  { at: 0.45, rgb: [0, 220, 0] }, // green
  { at: 0.65, rgb: [255, 255, 0] }, // yellow
  { at: 0.82, rgb: [255, 140, 0] }, // orange
  { at: 1, rgb: [255, 0, 0] } // red
]
let heatmapTable: Uint8Array | null = null
// 256 x RGB: the colour of every 8-bit value (linear interpolation between the stops)
export function heatmapLut(): Uint8Array {
  if (heatmapTable) return heatmapTable
  const t = new Uint8Array(256 * 3)
  for (let v = 0; v < 256; v++) {
    const x = v / 255
    let k = 0
    while (k < HEATMAP_STOPS.length - 2 && x > HEATMAP_STOPS[k + 1].at) k++
    const a = HEATMAP_STOPS[k]
    const b = HEATMAP_STOPS[k + 1]
    const f = (x - a.at) / (b.at - a.at)
    for (let c = 0; c < 3; c++) t[v * 3 + c] = Math.round(a.rgb[c] + (b.rgb[c] - a.rgb[c]) * Math.max(0, Math.min(1, f)))
  }
  heatmapTable = t
  return t
}
const hexOf = (rgb: readonly number[]): string => `#${rgb.map((c) => c.toString(16).padStart(2, '0')).join('')}`
// the swatch / chip of the Heatmap tint: the scale as a gradient, low end first (reversed when the channel is inverted, like its picture)
export function heatmapGradientCss(inverted: boolean): string {
  const stops = (inverted ? [...HEATMAP_STOPS].reverse().map((s) => ({ at: 1 - s.at, rgb: s.rgb })) : HEATMAP_STOPS).map((s) => `${hexOf(s.rgb)} ${Math.round(s.at * 100)}%`)
  return `linear-gradient(135deg, ${stops.join(', ')})`
}
// where ONE colour is needed for a channel (a quantification badge, the channel's histogram in the display graph): a Heatmap channel uses its orange
export const HEATMAP_SOLID = '#ff8c00'
export function solidChannelColor(color: string | null | undefined): string | null {
  if (color === null || color === undefined) return null
  return isHeatmapTint(color) ? HEATMAP_SOLID : color
}
