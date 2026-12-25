// User request 2026-12-05 (after Prompt 157): "add clipping option to multichannel image set, add colour tint to single images". User decisions: a former channel keeps its old tint
// when it becomes a lone image (no data change); a set's clipping overlay checks EVERY visible channel. Covers: the lone tint is byte-for-byte the one-channel composite (every swatch,
// Heatmap, both Invert states), untinted / RGB images skip it, the set classification rule (saturated > high on ANY channel; low only when ALL are low; own native samples, own window,
// nearest-sample grid), the overlay never reaches the encoded composite, and the wiring of both panels. Plain node.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-lone-tint-set-clipping.js
import { readFileSync } from 'node:fs'
import { CHANNEL_COLOR_SWATCHES, HEATMAP_TINT } from '../src/shared/channelColors'
import { applyLoneTint, compositeChannelLayers, loneTintOf, loneTintTable } from '../src/shared/channelBlend'
import { CLIP_HIGH, CLIP_LOW, CLIP_NONE, CLIP_SATURATED, GREY_RAMP, OVERLAY_COLOURS, applyClippingOverlay, clipColoursFor, compositeClipClasses, paintClipClasses } from '../src/shared/displayHistogram'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const eq = (a: ArrayLike<number>, b: ArrayLike<number>): boolean => a.length === b.length && Array.from(a).every((x, i) => x === b[i])

// ---- the lone tint = the one-channel composite, byte for byte
const n = 300
const picture = new Uint8ClampedArray(n * 4)
for (let i = 0; i < n; i++) picture.set([(i * 37) % 256, (i * 37) % 256, (i * 37) % 256, 255], i * 4)
let combos = 0
for (const hex of [...CHANNEL_COLOR_SWATCHES.map((s) => s.hex), HEATMAP_TINT]) {
  for (const inverted of [false, true]) {
    const heatmap = hex === HEATMAP_TINT
    const expected = compositeChannelLayers([{ pixels: picture, colorHex: heatmap ? '#ffffff' : hex, tintOff: false, inverted, heatmap }], n)
    const got = picture.slice()
    applyLoneTint(got, { colorHex: hex, inverted })
    assert(eq(got, expected), `lone tint ${hex} inverted=${inverted} equals the one-channel composite`)
    combos++
  }
}
assert(combos === (CHANNEL_COLOR_SWATCHES.length + 1) * 2, 'every swatch and the Heatmap, both Invert states')
assert(loneTintTable({ colorHex: '#FF0000', inverted: false }) === loneTintTable({ colorHex: '#ff0000', inverted: false }), 'one cached table per colour and Invert')
const red = picture.slice()
applyLoneTint(red, { colorHex: '#ff0000', inverted: false })
assert(red[4 * 7] === picture[4 * 7] && red[4 * 7 + 1] === 0 && red[4 * 7 + 2] === 0 && red[4 * 7 + 3] === 255, 'red on black: the grey value becomes red, alpha kept')

// ---- which images are tinted
const row = (color: string | null, off: 0 | 1): { channel_color: string | null; channel_tint_off: number } => ({ channel_color: color, channel_tint_off: off })
assert(loneTintOf(row('#00ff00', 1), false) === null, 'Original (tint off): no pass - the picture stays byte-identical')
assert(loneTintOf(row(null, 0), false) === null, 'no colour stored: no pass')
assert(loneTintOf(null, false) === null, 'no row: no pass')
const t = loneTintOf(row('#00ff00', 0), true)
assert(t !== null && t.colorHex === '#00ff00' && t.inverted, 'a tinted image: its colour, following its Invert')
assert(loneTintOf(row(HEATMAP_TINT, 0), false)?.colorHex === HEATMAP_TINT, 'the Heatmap tint works on a lone image')
// feedback 2026-12-05: RGB pictures (PNGs) are tinted too, by their luminance - exact for a grey pixel stored as RGB
const rgb = Uint8ClampedArray.from([200, 100, 50, 255, 77, 77, 77, 255, 255, 255, 255, 255, 0, 0, 0, 255])
const rgbTinted = rgb.slice()
applyLoneTint(rgbTinted, { colorHex: '#ffffff', inverted: false })
assert(eq(rgbTinted.slice(4), [77, 77, 77, 255, 255, 255, 255, 255, 0, 0, 0, 255]), 'a grey pixel stored as RGB keeps its value (white tint = identity)')
assert(rgbTinted[0] === Math.floor((2126 * 200 + 7152 * 100 + 722 * 50 + 5000) / 10000), 'a coloured pixel is tinted by its Rec. 709 luminance')
for (let v = 0; v < 256; v++) assert(Math.floor((2126 * v + 7152 * v + 722 * v + 5000) / 10000) === v, 'the integer luminance of a grey pixel is exact')

// ---- the set clipping classification
const ch = (values: number[], min: number, max: number, sat: number | null = null, width = values.length, height = 1) => ({ src: Uint16Array.from(values), channels: 1 as const, width, height, min, max, saturationValue: sat })
// pixels: 0 both dark | 1 A dark, B signal | 2 A above Max | 3 B saturated | 4 inside both
const a = ch([5, 5, 200, 50, 50], 10, 100)
const b = ch([5, 50, 50, 1000, 50], 10, 100, 1000)
const cls = compositeClipClasses([a, b], 5, 1)
assert(cls[0] === CLIP_LOW, 'blue only where EVERY visible channel is at or below its Min')
assert(cls[1] === CLIP_NONE, 'dark in one channel but carrying signal in another: not clipped')
assert(cls[2] === CLIP_HIGH, 'red where ANY channel is at or above its Max')
assert(cls[3] === CLIP_SATURATED, 'hatched magenta where ANY channel is at its detector maximum (outranks red)')
assert(cls[4] === CLIP_NONE, 'inside every window: nothing')
assert(compositeClipClasses([ch([200], 10, 100), ch([1000], 10, 100, 1000)], 1, 1)[0] === CLIP_SATURATED, 'saturated outranks high from another channel')
assert(compositeClipClasses([], 3, 1).every((v) => v === CLIP_NONE), 'no visible channel: no overlay')
// own window per channel: the same value is high for one and inside for the other
assert(compositeClipClasses([ch([60], 0, 50)], 1, 1)[0] === CLIP_HIGH && compositeClipClasses([ch([60], 0, 100)], 1, 1)[0] === CLIP_NONE, 'each channel uses its OWN Min / Max')
// nearest-sample mapping onto a different grid (a 2x2 channel onto a 4x4 grid; and a 4x1 onto 2x1)
const small = ch([200, 5, 5, 5], 10, 100, null, 2, 2)
const big = compositeClipClasses([small], 4, 4)
assert(big[0] === CLIP_HIGH && big[1] === CLIP_HIGH && big[4] === CLIP_HIGH && big[5] === CLIP_HIGH && big[2] === CLIP_LOW && big[15] === CLIP_LOW, 'a smaller channel maps onto the grid by the nearest sample')
const shrunk = compositeClipClasses([ch([200, 200, 5, 5], 10, 100)], 2, 1)
assert(shrunk[0] === CLIP_HIGH && shrunk[1] === CLIP_LOW, 'a larger channel maps down by the nearest sample')
// painting uses the lone overlay's colours and hatching: one channel through the set path == the lone overlay
const w = 8
const values = Array.from({ length: 64 }, (_, i) => [0, 3000, 30000, 65535][i % 4])
const base = new Uint8ClampedArray(64 * 4).fill(128)
const lone = base.slice()
applyClippingOverlay(Uint16Array.from(values), 1, w, { min: 2000, max: 20000 }, 65535, lone)
const viaSet = base.slice()
paintClipClasses(compositeClipClasses([ch(values, 2000, 20000, 65535, w, 8)], w, 8), w, viaSet)
assert(eq(lone, viaSet), 'a one-channel set paints exactly the lone-image overlay (colours, hatching)')
assert(eq(OVERLAY_COLOURS.low, [0, 80, 255]), 'overlay colours unchanged')

// ---- wiring
const src = (p: string): string => readFileSync(p, 'utf8')
const comp = src('src/renderer/src/components/channels/useChannelComposite.ts')
const enc = comp.indexOf("canvas.toDataURL('image/png')")
const over = comp.indexOf('paintClipClasses(')
assert(enc > 0 && over > enc && /const overlay = composite\.slice\(\)/.test(comp), 'the composite is encoded CLEAN; the overlay is painted into a copy afterwards')
assert(/clipCanvasRef/.test(comp) && /canvas: shown/.test(comp), 'the overlay is shown through its own canvas (never the encoded one)')
assert(/useChannelComposite\(setId: string \| null, showClipping: boolean = false\)/.test(comp) && /gesturing, showClipping(, setMasks)?\]/.test(comp), 'the hook takes the session-only toggle') // Prompt 301: the effect also follows the channels' full-resolution detector masks
assert(/encodedRef/.test(comp), 'toggling the overlay alone does not re-encode the composite')
const app = src('src/renderer/src/App.tsx')
assert(/useChannelComposite\(imageSetId, showClipping\)/.test(app) && /<ChannelsPanel composite=\{composite\} showClipping=\{showClipping\} onShowClipping=\{setShowClipping\}/.test(app), 'App passes the one session toggle to the set')
assert(/canTint=\{openImage\.native !== null\}/.test(app), 'the tint row is offered for every picture, RGB included (feedback 2026-12-05)')
const panel = src('src/renderer/src/components/channels/ChannelsPanel.tsx')
assert(/showClipping=\{showClipping\}\s+onShowClipping=\{onShowClipping\}/.test(panel), 'the Channels strip offers the Clipping toggle')
const adj = src('src/renderer/src/components/adjustments/AdjustmentsPanel.tsx')
assert(/<TintPicker/.test(adj) && /updateChannelColor\(image\.id, hex\)/.test(adj) && /updateChannelTintOff\(image\.id, true\)/.test(adj), 'the lone panel uses the same tint control and the same writes (one undo step each)')
const canvas = src('src/renderer/src/components/canvas/ImageCanvas.tsx')
const tintAt = canvas.indexOf('applyLoneTint(kept.rgba')
const clipAt = canvas.indexOf('applyClippingOverlay(samples')
assert(tintAt > 0 && clipAt > tintAt, 'order: transfer -> tint -> clipping overlay')
assert(/s\.tint\?\.colorHex \?\? null, s\.tint\?\.inverted \?\? null/.test(canvas), 'the tint is part of the canvas content key')

// ---- feedback 2026-12-05 (second round)
// clipping colours on a tint
const same = (a: readonly number[], b: readonly number[]): boolean => a[0] === b[0] && a[1] === b[1] && a[2] === b[2]
const W = [255, 255, 255]
const K = [0, 0, 0]
const C = [0, 255, 255]
assert(clipColoursFor([]) === OVERLAY_COLOURS, 'no tint: the usual colours (an untinted picture is unchanged)')
const grey = clipColoursFor([GREY_RAMP])
assert(same(grey.high, OVERLAY_COLOURS.high) && same(grey.low, OVERLAY_COLOURS.low) && same(grey.saturated, OVERLAY_COLOURS.saturated), 'grey (Original) channels keep red / blue / magenta')
const redOnBlack = clipColoursFor([loneTintTable({ colorHex: '#ff0000', inverted: false })])
assert(same(redOnBlack.high, W) && same(redOnBlack.low, OVERLAY_COLOURS.low), 'Red on black: clipping above Max is WHITE, below Min stays blue')
const redOnWhite = clipColoursFor([loneTintTable({ colorHex: '#ff0000', inverted: true })])
assert(same(redOnWhite.high, K), 'Red on white: clipping above Max is BLACK (white would read as background)')
for (const inverted of [false, true]) {
  const heat = clipColoursFor([loneTintTable({ colorHex: HEATMAP_TINT, inverted })])
  assert(same(heat.high, W) && same(heat.low, C), `Heatmap${inverted ? ' reversed' : ''}: above Max white, below Min cyan (both off the scale)`)
}
const green = clipColoursFor([loneTintTable({ colorHex: '#00ff00', inverted: false })])
assert(same(green.high, OVERLAY_COLOURS.high) && same(green.low, OVERLAY_COLOURS.low), 'a tint that does not clash keeps the usual colours')
for (const hex of [...CHANNEL_COLOR_SWATCHES.map((sw) => sw.hex), HEATMAP_TINT])
  for (const inverted of [false, true]) {
    const c = clipColoursFor([loneTintTable({ colorHex: hex, inverted })])
    assert(!same(c.high, c.low) && !same(c.high, c.saturated) && !same(c.low, c.saturated), `${hex} ${inverted}: the three classes never share a colour`)
  }
// the set uses every visible channel's tint; painting takes the chosen colours
const painted = new Uint8ClampedArray(4).fill(0)
paintClipClasses(Uint8Array.from([CLIP_HIGH]), 1, painted, redOnBlack)
assert(eq(painted.slice(0, 3), W), 'the set overlay paints with the chosen colours')
const loneRed = new Uint8ClampedArray(4).fill(0)
applyClippingOverlay(Uint16Array.from([500]), 1, 1, { min: 0, max: 100 }, null, loneRed, redOnBlack)
assert(eq(loneRed.slice(0, 3), W), 'the lone overlay paints with the chosen colours')
assert(/clipColoursFor\(\[loneTintTable\(tint\)\]\)/.test(canvas) && /s\.clipColours(, s\.saturationMask)?\)/.test(canvas), 'the lone canvas picks colours for its tint') // Prompt 301: plus the full-resolution detector mask
assert(/clipColoursFor\(palettes\)/.test(comp) && /GREY_RAMP/.test(comp), 'the set picks colours from every visible channel\'s tint')
// hidden channels stay hidden after an edit
assert(/!seen\.has\(r\.id\)/.test(comp) && !/r\.channel_slot !== null && !next\.has\(r\.id\)\) next\.add/.test(comp), 'a refresh only shows channels seen for the FIRST time; a hidden channel stays hidden')
// the tint row sits under the rotation / flip row, above the display controls; the header file name looks like a channel card's
const orient = adj.indexOf('<OrientationControls')
assert(orient > 0 && adj.indexOf('<TintPicker') > orient && adj.indexOf('<TintPicker') < adj.indexOf('<DisplayControls'), 'single image: Tint is under the rotation / flip row, above the graph')
const css = src('src/renderer/src/components/adjustments/AdjustmentsPanel.css')
const head = css.slice(css.indexOf('.bs-display-controls-head {'), css.indexOf('}', css.indexOf('.bs-display-controls-head {')))
assert(/color: var\(--bs-(?:text|fg)-muted\)/.test(head) /* CS-2 (Prompt 314): the secondary-text token is fg-muted, text-muted its alias */ && /font-size: (?:11px|var\(--bs-font-11\))/.test(head) && !/font-weight: 600/.test(head), 'the file name above the graph uses the channel card file-name look')
console.log('verify-lone-tint-set-clipping: all checks passed')
