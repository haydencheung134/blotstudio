// Prompt 153 (CH-5) - two-tone channel tints that follow Invert. The pure pair; the blend rules (not inverted unchanged; ALL inverted = subtractive on white; mixed unchanged; tinted +
// untinted all inverted = multiplicative); the three guarantees (a lone inverted White channel equals the channel alone, a lone inverted Red channel has a pure white background and
// bands exactly the swatch red, Red + Green overlap toward dark); clamp; empty sets; the old formula reproduced for the record; swatch source checks. Plain node.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-tint-pair.js
import { readFileSync } from 'node:fs'
import { compositeChannelLayers, tintPair, tintPairLabel, type ChannelLayer } from '../src/shared/channelBlend'
import { CHANNEL_COLOR_SWATCHES } from '../src/shared/channelColors'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
// ---- the pair
for (const s of CHANNEL_COLOR_SWATCHES) {
  assert(tintPair(s.hex, false).background === '#000000' && tintPair(s.hex, false).ink === s.hex, `${s.name}: not inverted = black / colour`)
  const inv = tintPair(s.hex, true)
  assert(inv.background === '#ffffff' && inv.ink === (s.hex === '#ffffff' ? '#000000' : s.hex), `${s.name}: inverted = white / colour (white's ink is black)`)
}
assert(tintPairLabel('red', '#ff0000', false) === 'Red on black' && tintPairLabel('red', '#ff0000', true) === 'Red on white' && tintPairLabel('white', '#ffffff', false) === 'White on black' && tintPairLabel('white', '#ffffff', true) === 'Black on white', 'tooltips: Red on black / Red on white / White on black / Black on white')

// ---- layers: a grey ramp 0..255 as the member's picture (what its own transfer gives); an inverted member's picture is the same numbers with Invert applied
const N = 256
const grey = (fn: (i: number) => number): Uint8ClampedArray => {
  const px = new Uint8ClampedArray(N * 4)
  for (let i = 0; i < N; i++) px.set([fn(i), fn(i), fn(i), 255], i * 4)
  return px
}
// `pos` is the light-on-dark intensity (0 = background, 255 = full signal); a normal member shows pos, an inverted member shows 255 - pos
const layerOf = (pos: (i: number) => number, color: string, inverted: boolean, tintOff = false): ChannelLayer => ({ pixels: grey((i) => (inverted ? 255 - pos(i) : pos(i))), colorHex: color, tintOff, inverted })
const ramp = (i: number): number => i
const sig = (i: number): number => (i < 128 ? 0 : 255) // background then full signal
const at = (out: Uint8ClampedArray, i: number): number[] => [out[i * 4], out[i * 4 + 1], out[i * 4 + 2]]

// ---- not inverted: unchanged (pos x colour, summed, clamped)
{
  const out = compositeChannelLayers([layerOf(ramp, '#ff0000', false)], N)
  for (let i = 0; i < N; i++) assert(at(out, i).join() === [i, 0, 0].join(), `not inverted red: black background, R = pos at ${i}`)
  const two = compositeChannelLayers([layerOf(ramp, '#ff0000', false), layerOf(ramp, '#00ff00', false)], N)
  assert(at(two, 200).join() === [200, 200, 0].join(), 'not inverted red + green add toward yellow on black')
}
// ---- ALL inverted: subtractive on white
{
  const white = compositeChannelLayers([layerOf(ramp, '#ffffff', true)], N)
  const alone = grey((i) => 255 - ramp(i))
  for (let i = 0; i < N; i++) assert(at(white, i).join() === [alone[i * 4], alone[i * 4], alone[i * 4]].join(), `a lone inverted White channel is identical to the channel alone at ${i}`)
  const red = compositeChannelLayers([layerOf(sig, '#ff0000', true)], N)
  assert(at(red, 0).join() === '255,255,255' && at(red, 200).join() === '255,0,0', 'a lone inverted Red channel: pure white background, full-signal bands exactly the swatch red')
  const half = compositeChannelLayers([layerOf(() => 128, '#ff0000', true)], N)
  assert(at(half, 0).join() === [255, 255 - 128, 255 - 128].join(), 'half signal: R stays 255, G = B = 255 - pos')
  const redGreen = compositeChannelLayers([layerOf(sig, '#ff0000', true), layerOf(sig, '#00ff00', true)], N)
  assert(at(redGreen, 200).join() === '0,0,0' && at(compositeChannelLayers([layerOf(sig, '#ff0000', true), layerOf((i) => (i < 128 ? 0 : 100), '#00ff00', true)], N), 200).join() === '155,0,0', 'Red + Green overlap toward dark (subtractive), not toward white: full + full = black (clamped); full red + 100-signal green = (155, 0, 0)')
  const onlyRed = compositeChannelLayers([layerOf((i) => (i < 128 ? 0 : 255), '#ff0000', true), layerOf(() => 0, '#00ff00', true)], N)
  assert(at(onlyRed, 200).join() === '255,0,0' && at(onlyRed, 0).join() === '255,255,255', 'a second channel with no signal changes nothing')
  // clamp: three channels whose inks sum below 0
  const three = compositeChannelLayers([layerOf(sig, '#ff0000', true), layerOf(sig, '#00ff00', true), layerOf(sig, '#0000ff', true)], N)
  assert(at(three, 200).join() === '0,0,0', 'three full-signal channels clamp to 0 (black), never negative')
  // the OLD formula, for the record (sum then negate): a lone inverted red channel gave R = 255 - pos, G = B = 255 (cyan bands) - the defect this prompt removes
  const oldRed = (pos: number): number[] => [255 - pos, 255, 255]
  assert(oldRed(255).join() === '0,255,255', 'reproduced: the old inverted-red result at full signal was CYAN (0, 255, 255); the new one is (255, 0, 0)')
}
// ---- mixed: unchanged (light-on-dark, no negation)
{
  const mixed = compositeChannelLayers([layerOf(sig, '#ff0000', false), layerOf(sig, '#00ff00', true)], N)
  assert(at(mixed, 200).join() === '255,255,0' && at(mixed, 0).join() === '0,0,0', 'mixed Invert flags: the light-on-dark blend, no negation and no subtraction')
}
// ---- untinted layers keep the Prompt 144 rule
{
  const original = compositeChannelLayers([layerOf(ramp, '#ffffff', true, true)], N)
  const alone = grey((i) => 255 - ramp(i))
  for (let i = 0; i < N; i++) assert(original[i * 4] === alone[i * 4], 'an inverted Original (untinted) channel alone is identical to the channel alone (Prompt 144 rule unchanged)')
  const normal = compositeChannelLayers([layerOf(ramp, '#ffffff', false, true)], N)
  for (let i = 0; i < N; i++) assert(normal[i * 4] === i, 'a normal Original channel is unchanged')
  // tinted + untinted, all inverted: T x U / 255. T = red on white at half signal = (255, 127, 127); U = a mid-grey Original (pos 127 -> negated 128)
  const both = compositeChannelLayers([layerOf(() => 128, '#ff0000', true), layerOf(() => 127, '#ffffff', true, true)], N)
  const t = [255, 255 - 128, 255 - 128]
  const u = 255 - 127
  assert(at(both, 0).join() === t.map((v) => Math.round((v * u) / 255)).join(), `tinted + untinted, all inverted: multiplicative (${at(both, 0).join()})`)
  // the documented example: T = (255, 100, 100), U = (128, 128, 128) -> (128, 50, 50)
  assert([255, 100, 100].map((v) => Math.round((v * 128) / 255)).join() === '128,50,50', 'documented example')
}
// ---- empty set and zero layers
assert(Array.from(compositeChannelLayers([], 4)).join() === '0,0,0,255,0,0,0,255,0,0,0,255,0,0,0,255', 'an empty set is opaque black')

// ---- swatches: every chip is drawn through the pair and follows that channel's own Invert
{
  const swatch = readFileSync('src/renderer/src/components/channels/tintSwatch.ts', 'utf8')
  const panel = readFileSync('src/renderer/src/components/channels/ChannelsPanel.tsx', 'utf8')
  const pager = readFileSync('src/renderer/src/components/quantification/QuantChannelPager.tsx', 'utf8')
  const acq = readFileSync('src/renderer/src/components/import/AcquisitionPreviewModal.tsx', 'utf8')
  assert(/linear-gradient\(135deg/.test(swatch) && /tintPair\(colorHex, inverted\)/.test(swatch), 'the chip is a 135 degree diagonal split of the pair (background top-left, ink bottom-right)')
  // 2026-12-05: the swatch row moved into the shared TintPicker (also used by a lone image); the card passes the member's own Invert
  const picker = readFileSync('src/renderer/src/components/channels/TintPicker.tsx', 'utf8')
  assert(/tintSwatchStyle\(swatch\.hex, inverted\)/.test(picker) && /tintPairLabel\(swatch\.name, swatch\.hex, inverted\)/.test(picker) && /<TintPicker[^>]*inverted=\{tintInvertedOf\(member, member\.inverted === 1\)\}/.test(panel), 'the channel card swatches follow that member\'s own Invert and carry the `Red on black` tooltip')
  assert(/tintSwatchStyle\(channel\.color \?\? '#ffffff', channel\.inverted === true\)/.test(pager) && /tintSwatchStyle\(channel\.color, false\)/.test(acq), 'the Quantify pager and the Assign Channels (import) chips use the pair too')
  assert(/bs-channel-tint--active[^}]*outline: 2px solid/.test(readFileSync('src/renderer/src/components/channels/ChannelsPanel.css', 'utf8')) && /border: 1px solid var\(--bs-border-strong/.test(readFileSync('src/renderer/src/components/channels/ChannelsPanel.css', 'utf8')), 'the active ring is unchanged and the border is a theme token')
}
console.log('verify-tint-pair: all checks passed')
