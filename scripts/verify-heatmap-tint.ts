// User request 2026-12-05 (after Prompt 157): the Heatmap channel tint - dark blue at zero signal through blue, green, yellow and orange to red at the strongest, reversed with Invert
// (user decisions: zero = dark blue; Invert reverses the scale). The scale, the blend (a lone heatmap channel; heatmap + a tinted channel, additive; all inverted, multiplicative; no
// heatmap = unchanged), the swatch gradient, the one-colour stand-in and the source wiring. Plain node.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-heatmap-tint.js
import { readFileSync } from 'node:fs'
import { HEATMAP_SOLID, HEATMAP_STOPS, HEATMAP_TINT, heatmapGradientCss, heatmapLut, isHeatmapTint, solidChannelColor } from '../src/shared/channelColors'
import { compositeChannelLayers, tintPair, tintPairLabel, type ChannelLayer } from '../src/shared/channelBlend'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const lut = heatmapLut()
const at = (v: number): number[] => [lut[v * 3], lut[v * 3 + 1], lut[v * 3 + 2]]
const eq = (a: ArrayLike<number>, b: ArrayLike<number>): boolean => a.length === b.length && Array.from(a).every((x, i) => x === b[i])

// ---- the scale
assert(eq(at(0), [0, 0, 128]), 'zero signal is dark blue')
assert(eq(at(255), [255, 0, 0]), 'full signal is red')
for (const s of HEATMAP_STOPS) assert(eq(at(Math.round(s.at * 255)), s.rgb) || Math.abs(at(Math.round(s.at * 255))[0] - s.rgb[0]) + Math.abs(at(Math.round(s.at * 255))[1] - s.rgb[1]) + Math.abs(at(Math.round(s.at * 255))[2] - s.rgb[2]) <= 12, `the scale passes its stop at ${s.at}`)
const names = HEATMAP_STOPS.map((s) => s.rgb.join(','))
assert(names.join(' ') === '0,0,128 0,0,255 0,220,0 255,255,0 255,140,0 255,0,0', 'order: dark blue, blue, green, yellow, orange, red')
assert(at(115)[1] > at(115)[0] && at(115)[1] > at(115)[2], 'around 45% the colour is green')
assert(lut.length === 768 && heatmapLut() === lut, 'one cached 256-entry table')

// ---- the blend
const N = 4
const layer = (values: number[], extra: Partial<ChannelLayer>): ChannelLayer => {
  const pixels = new Uint8ClampedArray(N * 4)
  values.forEach((v, i) => pixels.set([v, v, v, 255], i * 4))
  return { pixels, colorHex: '#ffffff', ...extra }
}
const values = [0, 100, 200, 255]
{
  const out = compositeChannelLayers([layer(values, { heatmap: true })], N)
  values.forEach((v, i) => assert(eq(out.slice(i * 4, i * 4 + 3), at(v)) && out[i * 4 + 3] === 255, `a lone heatmap channel is the scale of its own pixel (${v})`))
  // Invert: the rendered pixel already includes it (a white background = 255) -> red background, the strongest dark band (0) -> dark blue: the scale reversed
  const inv = compositeChannelLayers([layer([255, 0], { heatmap: true, inverted: true })], 2)
  assert(eq(inv.slice(0, 3), [255, 0, 0]) && eq(inv.slice(4, 7), [0, 0, 128]), 'inverted: the background is red, the strongest band dark blue (reversed scale)')
}
{
  const red = layer(values, { colorHex: '#ff0000' })
  const plain = compositeChannelLayers([red], N)
  const tinted = compositeChannelLayers([red, layer(values, { heatmap: true, tintOff: true, colorHex: '#ffffff' })], N)
  const reference = compositeChannelLayers([red, layer(values, { tintOff: true })], N)
  assert(eq(tinted, reference), 'a heatmap choice is ignored while the channel is Original (tintOff): unchanged blend')
  const both = compositeChannelLayers([red, layer(values, { heatmap: true })], N)
  values.forEach((v, i) => {
    for (let c = 0; c < 3; c++) assert(both[i * 4 + c] === Math.min(255, plain[i * 4 + c] + at(v)[c]), `heatmap + red: additive and clamped (${v}, ${c})`)
  })
  const redInv = layer(values.map((v) => 255 - v), { colorHex: '#ff0000', inverted: true })
  const heatInv = layer(values.map((v) => 255 - v), { heatmap: true, inverted: true })
  const restInv = compositeChannelLayers([redInv], N)
  const allInv = compositeChannelLayers([redInv, heatInv], N)
  values.forEach((v, i) => {
    for (let c = 0; c < 3; c++) assert(allInv[i * 4 + c] === Math.round((restInv[i * 4 + c] * at(255 - v)[c]) / 255), `every channel inverted: multiplicative (${v}, ${c})`)
  })
  const twoHeat = compositeChannelLayers([layer([0], { heatmap: true }), layer([255], { heatmap: true })], 1)
  assert(eq(twoHeat.slice(0, 3), [128, 0, 64]), 'two heatmap channels average their colours')
}

// ---- swatch, labels, stand-in colour
assert(isHeatmapTint(HEATMAP_TINT) && !isHeatmapTint('#ff0000') && !isHeatmapTint(null), 'the sentinel')
assert(heatmapGradientCss(false).indexOf('#000080 0%') > 0 && heatmapGradientCss(false).indexOf('#ff0000 100%') > 0, 'the swatch shows the scale, dark blue first')
assert(heatmapGradientCss(true).indexOf('#ff0000 0%') > 0 && heatmapGradientCss(true).indexOf('#000080 100%') > 0, 'inverted: the swatch is reversed, like the picture')
assert(eq([...tintPair(HEATMAP_TINT, false).background].map((c) => c.charCodeAt(0)), [...'#000080'].map((c) => c.charCodeAt(0))) && tintPair(HEATMAP_TINT, true).background === '#ff0000', 'the two-tone pair is the scale ends')
assert(/Heatmap/.test(tintPairLabel('heatmap', HEATMAP_TINT, false)) && /reversed/.test(tintPairLabel('heatmap', HEATMAP_TINT, true)), 'tooltips')
assert(solidChannelColor(HEATMAP_TINT) === HEATMAP_SOLID && solidChannelColor('#00ff00') === '#00ff00' && solidChannelColor(null) === null, 'one-colour stand-in for badges and the display graph')

// ---- wiring
const panel = readFileSync('src/renderer/src/components/channels/ChannelsPanel.tsx', 'utf8')
const comp = readFileSync('src/renderer/src/components/channels/useChannelComposite.ts', 'utf8')
const canvas = readFileSync('src/renderer/src/components/canvas/ImageCanvas.tsx', 'utf8')
// the tint row moved into the shared TintPicker (2026-12-05: the lone image's Adjustments panel uses the same control)
const picker = readFileSync('src/renderer/src/components/channels/TintPicker.tsx', 'utf8')
assert(/aria-label="Heatmap"/.test(picker) && /onColor\(HEATMAP_TINT\)/.test(picker) && picker.indexOf('aria-label="Heatmap"') > picker.indexOf('CHANNEL_COLOR_SWATCHES.map'), 'the tint row offers the Heatmap tint after the colours')
assert(/<TintPicker[^>]*onColor=\{\(hex\) => updateColor\(member\.id, hex\)\}/.test(panel), 'the Channels panel uses the tint row')
assert(/heatmap = isHeatmapTint\(member\.channel_color\)/.test(comp), 'the composite marks heatmap layers')
assert(/layerColor: solidChannelColor\(layer\.color\)/.test(canvas), 'quantification badges get a real colour')
console.log('verify-heatmap-tint: all checks passed')
