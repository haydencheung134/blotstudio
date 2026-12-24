// Prompt 144 (CH-3) - the composite polarity rule (src/shared/channelBlend.ts): a composite with one visible untinted channel is PIXEL-IDENTICAL to that channel alone (any Min /
// Max / Gamma / Invert); a tinted single channel differs only by the tint; an all-inverted set is the negative of the blend; mixed Invert flags blend un-negated. Also reproduces,
// with the formula of Prompts 133-143, where "the composite looks like an inversion of its members" came from. Plain node.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-composite-polarity.js
import { compositeChannelLayers, compositePolarity, type ChannelLayer } from '../src/shared/channelBlend'
import { applyDisplayLUT, buildDisplayLUT, type DisplayParams } from '../src/shared/displayModel'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
// a synthetic channel: a dim band on a dark background (light-on-dark, like a chemiluminescence / fluorescence scan)
const N = 64
const raw = new Uint16Array(N)
for (let i = 0; i < N; i++) raw[i] = 200 + (i >= 24 && i < 40 ? 20000 : 0) + i * 30
const standalone = (params: DisplayParams): Uint8ClampedArray => {
  const out = new Uint8ClampedArray(N * 4)
  applyDisplayLUT(raw, 1, buildDisplayLUT('ushort', params), out)
  return out
}
const layer = (params: DisplayParams, over: Partial<ChannelLayer> = {}): ChannelLayer => ({ pixels: standalone(params), colorHex: '#ffffff', tintOff: true, inverted: params.inverted, ...over })
const same = (a: Uint8ClampedArray, b: Uint8ClampedArray): boolean => a.every((v, i) => v === b[i])
const grey = (a: Uint8ClampedArray, i: number): number => a[i * 4]

// ---- where the inversion came from (the OLD tinted formula: intensity = 1 - pixel / 255)
const plain: DisplayParams = { min: 200, max: 21000, gamma: 1, inverted: false }
const alone = standalone(plain)
const oldTinted = (px: Uint8ClampedArray, i: number): number => Math.round((1 - px[i * 4] / 255) * 255) // a white-tinted single channel, old maths
assert(oldTinted(alone, 30) === 255 - grey(alone, 30) && oldTinted(alone, 0) === 255 - grey(alone, 0), 'reproduced: the old tinted composite of a normal channel is 255 - the channel alone (a negative)')
const aloneInv = standalone({ ...plain, inverted: true })
assert(oldTinted(aloneInv, 30) === 255 - grey(aloneInv, 30), 'and the old composite of an INVERTED channel equals the normal channel alone - so a set could only look right when its members were inverted')

// ---- single untinted channel: pixel-identical to standalone, any numbers
for (const params of [plain, { ...plain, inverted: true }, { min: 1000, max: 18000, gamma: 1.7, inverted: false }, { min: 1000, max: 18000, gamma: 0.6, inverted: true }, { min: 0, max: 65535, gamma: 1, inverted: true }]) {
  const single = layer(params)
  const out = compositeChannelLayers([single], N)
  const own = standalone(params)
  let differing = 0
  for (let i = 0; i < N; i++) for (let c = 0; c < 3; c++) if (out[i * 4 + c] !== own[i * 4 + c]) differing++
  assert(differing === 0, `untinted single channel (${JSON.stringify(params)}) is pixel-identical to its own rendering (${differing} differ)`)
}
// a white-tinted single channel too (tinted = true, colour white)
for (const inv of [false, true]) {
  const out = compositeChannelLayers([layer({ ...plain, inverted: inv }, { tintOff: false })], N)
  assert(same(out.map((v, i) => (i % 4 === 3 ? 0 : v)), standalone({ ...plain, inverted: inv }).map((v, i) => (i % 4 === 3 ? 0 : v))), `white-tinted single channel (inverted ${inv}) is identical to its own rendering`)
}

// ---- a tinted single channel differs only by the tint
const red = compositeChannelLayers([layer(plain, { tintOff: false, colorHex: '#ff0000' })], N)
for (let i = 0; i < N; i++) assert(red[i * 4] === grey(alone, i) && red[i * 4 + 1] === 0 && red[i * 4 + 2] === 0, `red tint: R = the channel's grey, G = B = 0 at ${i}`)
const redInv = compositeChannelLayers([layer({ ...plain, inverted: true }, { tintOff: false, colorHex: '#ff0000' })], N)
// Prompt 153 (CH-5) replaced this expectation: it pinned the cyan result (R = 255 - pos, G = B = 255). The tinted inverted blend is now subtractive on white: R = 255, G = B = 255 - pos.
for (let i = 0; i < N; i++) assert(redInv[i * 4] === 255 && redInv[i * 4 + 1] === 255 - Math.round(((255 - grey(aloneInv, i)) / 255) * 255) && redInv[i * 4 + 2] === redInv[i * 4 + 1], 'inverted red tint: white background, bands in the swatch red (CH-5; no longer the cyan negative)')

// ---- two channels
const second = new Uint16Array(N)
for (let i = 0; i < N; i++) second[i] = i >= 10 && i < 20 ? 15000 : 300
const secondLayer = (inv: boolean, color: string): ChannelLayer => {
  const px = new Uint8ClampedArray(N * 4)
  applyDisplayLUT(second, 1, buildDisplayLUT('ushort', { min: 200, max: 16000, gamma: 1, inverted: inv }), px)
  return { pixels: px, colorHex: color, tintOff: false, inverted: inv }
}
const aLayer = (inv: boolean, color: string): ChannelLayer => layer({ ...plain, inverted: inv }, { tintOff: false, colorHex: color })
const posBlend = compositeChannelLayers([aLayer(false, '#ff0000'), secondLayer(false, '#00ff00')], N)
const negBlend = compositeChannelLayers([aLayer(true, '#ff0000'), secondLayer(true, '#00ff00')], N)
// Prompt 153 (CH-5) replaced the old expectation (the all-inverted TINTED blend is the negative of the un-inverted blend within 1). It is now subtractive on white: out = 255 - sum (pos/255) x (255 - ink).
let worst = 0
const inkOf = (hex: string): number[] => [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16))
for (let i = 0; i < N; i++) {
  for (let c = 0; c < 3; c++) {
    const sum = [ ['#ff0000', 255 - aLayer(true, '#ff0000').pixels[i * 4]], ['#00ff00', 255 - secondLayer(true, '#00ff00').pixels[i * 4]] ].reduce((acc, [hex, pos]) => acc + ((pos as number) / 255) * (255 - inkOf(hex as string)[c]), 0)
    worst = Math.max(worst, Math.abs(negBlend[i * 4 + c] - Math.max(0, Math.min(255, Math.round(255 - sum)))))
  }
}
assert(worst <= 1, `two inverted tinted channels = the subtractive blend on white (worst difference ${worst})`)
assert(posBlend[30 * 4] > 200 && posBlend[0] < 40 && posBlend[15 * 4 + 1] > 200, 'un-inverted: bands are bright on black, in each channel\'s tint')
const mixedBlend = compositeChannelLayers([aLayer(false, '#ff0000'), secondLayer(true, '#00ff00')], N)
const mixedRef = compositeChannelLayers([aLayer(false, '#ff0000'), { ...secondLayer(true, '#00ff00') }], N)
assert(same(mixedBlend, mixedRef) && mixedBlend[0] < 40, 'mixed Invert flags: blended in the light-on-dark form, NOT negated (a dark background)')
assert(compositePolarity([{ inverted: false }, { inverted: false }]) === 'positive' && compositePolarity([{ inverted: true }, { inverted: true }]) === 'negative' && compositePolarity([{ inverted: true }, { inverted: false }]) === 'mixed' && compositePolarity([]) === 'none' && compositePolarity([{}]) === 'positive', 'polarity classification')
assert(compositeChannelLayers([], 4)[3] === 255 && compositeChannelLayers([], 4)[0] === 0, 'no visible channel: opaque black, unchanged')
// two untinted channels: the equal-weight average of the light-on-dark forms
const u = compositeChannelLayers([layer(plain), layer({ ...plain, inverted: true })], N)
assert(u.every((v, i) => i % 4 === 3 || v === Math.round((grey(alone, Math.floor(i / 4)) + (255 - grey(aloneInv, Math.floor(i / 4)))) / 2)), 'untinted: average of the light-on-dark forms')
// ---- no registered format asks for an inverted display at import (D1 reversed); the optional field is kept in the type
import { readdirSync, readFileSync } from 'node:fs'
for (const f of readdirSync('src/main/import/formats').filter((n) => n.endsWith('.ts'))) {
  const text = readFileSync(`src/main/import/formats/${f}`, 'utf8')
  assert(!/displayInverted\s*:\s*(?!boolean)/.test(text.replace(/\/\/.*$/gm, '')) || f === 'types.ts', `${f}: no displayInverted default`)
}
assert(/displayInverted\?: boolean/.test(readFileSync('src/main/import/formats/types.ts', 'utf8')), 'FormatDescription.displayInverted stays for a future format')
console.log('verify-composite-polarity: all checks passed')
