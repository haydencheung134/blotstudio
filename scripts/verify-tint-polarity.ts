// Prompt 173 (UI-27, amends CH-5 / CH-7) - tint polarity = Bands: Dark XOR Invert, for lone images and set channels. The shared helper; the Bands: Bright outputs are BYTE-IDENTICAL
// to the code before Prompt 173 (sha-256 goldens captured from the unchanged blend, lone-tint tables and clash colours); a Bands: Dark picture with Invert off is tinted like an inverted
// one (white background, coloured band: HC043), and flips back with Invert on; CH-5's lone White / Red guarantees and CH-7's lone = one-channel composite hold with Bands: Dark; every
// renderer site that feeds the blend, the tint, the clash colours, the DP-29 ink or a swatch goes through the helper. Plain node.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-tint-polarity.js        (BS_CAPTURE=1 prints the goldens instead of checking them)
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { applyLoneTint, compositeChannelLayers, loneTintTable, tintPair, tintPolarity, type ChannelLayer } from '../src/shared/channelBlend'
import { CHANNEL_COLOR_SWATCHES, HEATMAP_TINT } from '../src/shared/channelColors'
import { clipColoursFor, GREY_RAMP } from '../src/shared/displayHistogram'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const root = join(__dirname, '..', '..')
const sha = (parts: ArrayLike<number>[]): string => {
  const h = createHash('sha256')
  for (const p of parts) h.update(Uint8Array.from(p as ArrayLike<number>))
  return h.digest('hex')
}

// ---- the helper
assert(tintPolarity(false, false) === false && tintPolarity(true, false) === true, 'Bands: Bright: the tint polarity is the Invert flag itself')
assert(tintPolarity(false, true) === true && tintPolarity(true, true) === false, 'Bands: Dark: the tint polarity is the opposite of Invert (XOR)')

// ---- fixtures: a 256-value ramp picture, and a two-level picture (background then signal)
const N = 256
const grey = (fn: (i: number) => number): Uint8ClampedArray => {
  const px = new Uint8ClampedArray(N * 4)
  for (let i = 0; i < N; i++) px.set([fn(i), fn(i), fn(i), 255], i * 4)
  return px
}
const colours = [...CHANNEL_COLOR_SWATCHES.map((s) => s.hex), HEATMAP_TINT]
const layer = (pixels: Uint8ClampedArray, colorHex: string, flag: boolean, tintOff = false): ChannelLayer => ({ pixels, colorHex: colorHex === HEATMAP_TINT ? '#ffffff' : colorHex, tintOff, inverted: flag, heatmap: colorHex === HEATMAP_TINT })
const rampPx = grey((i) => i)
const revPx = grey((i) => 255 - i)
const stepPx = grey((i) => (i < 128 ? 30 : 220))

// Every output that depends on the polarity flag, for ONE value of the flag (the Bands: Bright call sites pass the Invert flag through the helper unchanged).
function outputs(flag: boolean): Record<string, string> {
  const out: Record<string, string> = {}
  out.loneTables = sha(colours.map((c) => loneTintTable({ colorHex: c, inverted: flag })))
  out.loneApplied = sha(colours.map((c) => {
    const px = Uint8ClampedArray.from(stepPx)
    applyLoneTint(px, { colorHex: c, inverted: flag })
    return px
  }))
  out.pairs = sha(colours.map((c) => Array.from(Buffer.from(JSON.stringify(tintPair(c, flag))))))
  const sets: ChannelLayer[][] = [
    [layer(rampPx, '#ff0000', flag), layer(revPx, '#00ff00', flag)],
    [layer(rampPx, '#ff0000', flag), layer(stepPx, '#ffffff', flag, true)],
    [layer(rampPx, HEATMAP_TINT, flag), layer(stepPx, '#0000ff', flag)],
    [layer(rampPx, '#ff0000', flag), layer(revPx, '#00ff00', !flag)], // mixed polarity
    [layer(stepPx, '#ffffff', flag, true)]
  ]
  out.composites = sha(sets.map((s) => compositeChannelLayers(s, N)))
  out.clash = sha(colours.map((c) => {
    const k = clipColoursFor([loneTintTable({ colorHex: c, inverted: flag }), GREY_RAMP])
    return [...k.low, ...k.high, ...k.saturated]
  }))
  return out
}

// Captured from the code BEFORE Prompt 173 (BS_CAPTURE=1 on the unchanged channelBlend / displayHistogram), 2026-12-07.
const GOLDEN: Record<'false' | 'true', Record<string, string>> = {
  false: {
    loneTables: '14d26c571794134f5fa52697f09bbb95483be6eda219b84cad37da8a962fb3c3',
    loneApplied: '50e0a16f0a11b901489fc0d6b2f8e3d6920a90764f60bb6e4e40ff05da862c39',
    pairs: '65c3337d5c8a90a99cf552fa5f0adb9cd330358f1702f446575d12f6b6b58bb3',
    composites: 'e4c9e953fe8b357c560aa3ee524975b9660519187d709413086c04dee9e24c48',
    clash: '4576082ddc83a1d9cae6fba65601cae7c3cc0b9edaae5338dddd0337bf576ca8'
  },
  true: {
    loneTables: 'f467d78188d7102460c95b0354931f855888ac924d1aa54c0b165230617fe49d',
    loneApplied: '5957a9b4c67800f6c0300244139548d603a07da553aa017ebe67348aa525aa2b',
    pairs: '1815541e4cda99826dabe95f0d5d24a2798196a1cf965800147e6d056f45ca30',
    composites: '45830799fe1b074ed93c65871df7ea3406a4631cb231bfb8a3fbc0a8083692cc',
    clash: '4576082ddc83a1d9cae6fba65601cae7c3cc0b9edaae5338dddd0337bf576ca8'
  }
}

if (process.env.BS_CAPTURE === '1') {
  console.log(JSON.stringify({ false: outputs(false), true: outputs(true) }, null, 2))
  process.exit(0)
}

// ---- Bands: Bright is byte-identical (both Invert values), through the helper
for (const invert of [false, true]) {
  const now = outputs(tintPolarity(invert, false))
  const want = GOLDEN[String(invert) as 'false' | 'true']
  for (const k of Object.keys(want)) assert(now[k] === want[k], `Bands: Bright, Invert ${invert ? 'on' : 'off'}: ${k} is byte-identical to before Prompt 173`)
}

// ---- Bands: Dark (HC043: white background, dark bands), Invert off: tinted like an inverted picture -> white background, red band
{
  const flag = tintPolarity(false, true)
  const picture = grey((i) => (i < 128 ? 255 : 0)) // as it looks alone: white background, black band
  const red = compositeChannelLayers([layer(picture, '#ff0000', flag)], N)
  assert(red[0] === 255 && red[1] === 255 && red[2] === 255, 'Bands: Dark, Invert off, Red: the background is white')
  assert(red[200 * 4] === 255 && red[200 * 4 + 1] === 0 && red[200 * 4 + 2] === 0, 'Bands: Dark, Invert off, Red: the band is the swatch red')
  // Invert on: the picture on screen is light-on-dark (black background, white band) and is tinted as today (black background, red band)
  const flagOn = tintPolarity(true, true)
  const shown = grey((i) => (i < 128 ? 0 : 255))
  const redOn = compositeChannelLayers([layer(shown, '#ff0000', flagOn)], N)
  assert(redOn[0] === 0 && redOn[1] === 0 && redOn[2] === 0 && redOn[200 * 4] === 255 && redOn[200 * 4 + 1] === 0, 'Bands: Dark, Invert on: black background, red band (as today) - it flips')
  // CH-5: a lone Bands: Dark White channel (Invert off) equals the channel alone; CH-7: the lone tint equals the one-channel composite, byte for byte
  const white = compositeChannelLayers([layer(rampPx, '#ffffff', flag)], N)
  for (let p = 0; p < N * 4; p += 4) assert(white[p] === rampPx[p] && white[p + 1] === rampPx[p + 1] && white[p + 2] === rampPx[p + 2], 'Bands: Dark White channel equals the channel alone')
  for (const c of colours) {
    const lone = Uint8ClampedArray.from(rampPx)
    applyLoneTint(lone, { colorHex: c, inverted: flag })
    const comp = compositeChannelLayers([layer(rampPx, c, flag)], N)
    for (let p = 0; p < N * 4; p += 4) assert(lone[p] === comp[p] && lone[p + 1] === comp[p + 1] && lone[p + 2] === comp[p + 2], `${c}: Bands: Dark lone tint equals the one-channel composite`)
  }
  // CH-9: the clash colours follow - red on white picks black for above-Max (as an inverted red does)
  const k = clipColoursFor([loneTintTable({ colorHex: '#ff0000', inverted: flag })])
  assert(k.high.join() === '0,0,0', 'Bands: Dark red: above-Max shows black (the red-on-white clash colour)')
  // a set: two Bands: Dark channels, Invert off -> subtractive on white (the CH-5 all-inverted rule)
  const set = compositeChannelLayers([layer(picture, '#ff0000', flag), layer(picture, '#00ff00', tintPolarity(false, true))], N)
  assert(set[0] === 255 && set[1] === 255 && set[2] === 255, 'a set of two Bands: Dark channels keeps a white background')
}

// ---- every renderer site goes through the helper (no raw Invert flag reaches the blend, a tint, a clash palette, the DP-29 ink or a swatch)
{
  const read = (p: string): string => readFileSync(join(root, 'src', 'renderer', 'src', p), 'utf8')
  const canvas = read('components/canvas/ImageCanvas.tsx')
  const composite = read('components/channels/useChannelComposite.ts')
  const panel = read('components/channels/ChannelsPanel.tsx')
  const adjust = read('components/adjustments/AdjustmentsPanel.tsx')
  const app = read('App.tsx')
  assert(/tintInvertedOf\(image, /.test(canvas) && !/loneTintOf\(image, display\?\.inverted/.test(canvas), 'ImageCanvas: the lone tint and its clash colours read the polarity')
  assert(/inverted: tintInvertedOf\(member, member\.inverted === 1\), heatmap/.test(composite), 'useChannelComposite: the layer polarity')
  assert(/loneTintTable\(\{ colorHex: m\.channel_color, inverted: tintInvertedOf\(m, m\.inverted === 1\) \}\)/.test(composite), 'useChannelComposite: the set clash palettes')
  assert(!/inverted: member\.inverted === 1, heatmap/.test(composite), 'useChannelComposite: no raw Invert flag in the layer')
  assert(/inverted: tintInvertedOf\(member, member\.inverted === 1\) \}\)\)\) === 'mixed'/.test(panel), 'ChannelsPanel: the mixed-polarity notice')
  assert(/tintPair\(member\.channel_color, tintInvertedOf\(member, member\.inverted === 1\)\)\.ink/.test(panel), 'ChannelsPanel: the DP-29 overlay ink')
  assert(/<TintPicker[^>]*inverted=\{tintInvertedOf\(member, member\.inverted === 1\)\}/.test(panel), 'ChannelsPanel: the channel card swatches')
  assert(/inverted=\{tintInvertedOf\(image, display\.inverted\)\}/.test(adjust), 'AdjustmentsPanel: the lone image Tint row swatches')
  assert(/inverted: tintInvertedOf\(member, member\.inverted === 1\) \}/.test(app), 'App: the Quantify pager chips')
}
console.log('verify-tint-polarity: all checks passed')
