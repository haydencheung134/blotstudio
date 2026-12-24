// Prompt 297 (wave 296, spec Rev 337 OB-4 / OB-5 / OB-D3) - the pure parts of the Open Blot package, plain Node: the reference rebuild (rebuildPanel.ts), the
// measurement recompute (recomputeQuant.ts) and the deposit files (depositFiles.ts), against hand-made numbers. No library, no Electron.
//   npm run verify -- --lane 297 --only openblot-pure
import { comparePanels, decodeRegion, displayValue, rebuildPanel } from '../src/shared/openblot/rebuildPanel'
import { measurementVerdict, pointInPolygon, recomputeQuantRegion } from '../src/shared/openblot/recomputeQuant'
import { licenceText, mediaTypeOf, roCrateMetadata, zenodoMetadata } from '../src/shared/openblot/depositFiles'
import { displayTransfer } from '../src/shared/displayModel'
import { pointInPolygon as appPointInPolygon } from '../src/shared/cropGeometry'
import type { OpenBlotDeposit, OpenBlotRecipe } from '../src/shared/openblot/openBlotTypes'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

const display = { op: 'display' as const, min: 1000, max: 50000, gamma: 1.7, inverted: true, formula: '', nonFinite: '' }
const recipeOf = (corners: [[number, number], [number, number], [number, number], [number, number]], w: number, h: number): OpenBlotRecipe => ({
  space: 'region',
  steps: [display, { op: 'crop', corners, angleDeg: 0, outputWidth: w, outputHeight: h, sampling: 'bilinear', pixelCentres: '', edges: '' }],
  renderedAs: 'greyscale',
  note: ''
})

log.push('1. the display transfer = the app\'s')
let same = true
for (let v = 0; v < 65536; v += 7) if (displayValue(v, display) !== displayTransfer(v, display.min, display.max, display.gamma, display.inverted)) same = false
check(same, 'displayValue equals shared/displayModel.displayTransfer on every 7th 16-bit value (gamma 1.7, inverted)')
check(displayValue(Number.NaN, display) === 0 && displayValue(Number.POSITIVE_INFINITY, { ...display, inverted: false }) === 0, 'NaN and infinity are black')

log.push('2. rebuild')
const w = 8
const h = 6
const samples = new Uint16Array(w * h)
for (let i = 0; i < samples.length; i++) samples[i] = 1000 + i * 997
const bytes = new Uint8Array(samples.length * 2)
for (let i = 0; i < samples.length; i++) {
  bytes[i * 2] = samples[i] & 0xff
  bytes[i * 2 + 1] = samples[i] >> 8
}
const region = decodeRegion(bytes, w, h, 1, 'uint16')
check(region.samples instanceof Uint16Array && region.samples.every((v, i) => v === samples[i]), 'decodeRegion reads uint16 little-endian')
const identity = rebuildPanel(region, recipeOf([[0, 0], [w, 0], [w, h], [0, h]], w, h))
check(identity.pixels.every((v, i) => v === displayValue(samples[i], display)), 'an identity crop (corners on the region edges, same size) reproduces the display of every sample exactly')
const half = rebuildPanel(region, recipeOf([[2, 1], [4, 1], [4, 3], [2, 3]], 4, 4)) // 2x upsampling of the 2x2 block at (2..3, 1..2)
// output (0, 0) samples the point (2.25, 1.25): between sample centres (1.5 .. 2.5, 0.5 .. 1.5), weights 0.25 / 0.75
const dv = (x: number, y: number): number => displayValue(samples[y * w + x], display)
const expect00 = Math.round(dv(1, 0) * 0.25 * 0.25 + dv(2, 0) * 0.75 * 0.25 + dv(1, 1) * 0.25 * 0.75 + dv(2, 1) * 0.75 * 0.75)
check(half.width === 4 && half.height === 4 && half.pixels[0] === expect00, `bilinear on the displayed 8-bit values at a 2x upsampling, pixel centres at +0.5 (${half.pixels[0]} = ${expect00})`)
const rotated = rebuildPanel(region, recipeOf([[w, 0], [w, h], [0, h], [0, 0]], h, w)) // 90 degrees: output x runs down the region
check(rotated.width === h && rotated.height === w && rotated.pixels[0] === displayValue(samples[0 * w + (w - 1)], display), 'a 90-degree frame reads the region turned')
const cmpSame = comparePanels(identity, { width: w, height: h, channels: 1, pixels: identity.pixels })
const shifted = new Uint8Array(identity.pixels.length * 4)
for (let i = 0; i < identity.pixels.length; i++) for (let c = 0; c < 3; c++) shifted[i * 4 + c] = Math.min(255, identity.pixels[i] + (i === 20 ? 10 : 1))
for (let i = 0; i < identity.pixels.length; i++) shifted[i * 4 + 3] = 255
const cmpShift = comparePanels(identity, { width: w, height: h, channels: 4, pixels: shifted })
check(cmpSame.matches && cmpSame.meanAbsDiff === 0 && cmpSame.shareWithin4 === 1, 'the same picture: mean 0, 100 % within 4')
check(!cmpShift.matches && cmpShift.maxAbsDiff >= 9 && cmpShift.shareWithin4 < 0.99, `one pixel off by 10 in a 48-pixel panel fails the 99 % rule (${(cmpShift.shareWithin4 * 100).toFixed(1)} %), grey compared with RGBA`)

log.push('3. recompute')
const corners: Array<[number, number]> = [[1.2, 0.7], [6.6, 1.1], [6.1, 5.3], [0.9, 4.8]]
// the hand count: centres inside the polygon by the app's own test, in source coordinates (origin 10, 20)
let sum = 0
let n = 0
for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
  if (appPointInPolygon({ x: 10 + x + 0.5, y: 20 + y + 0.5 }, corners.map(([cx, cy]) => ({ x: cx + 10, y: cy + 20 })))) {
    sum += samples[y * w + x]
    n++
  }
}
const rules = { quantInverted: false, white: null, collapseColour: true, minimumPixels: 1 }
const m = recomputeQuantRegion(region, { x: 10, y: 20 }, { width: 100, height: 100 }, { geometry: { corners } }, rules)
check(m.rawIntegratedDensity === sum && m.pixelCount === n && n > 10, `raw integrated density ${m.rawIntegratedDensity} = hand sum ${sum} over ${n} pixels`)
const inv = recomputeQuantRegion(region, { x: 10, y: 20 }, { width: 100, height: 100 }, { geometry: { corners } }, { ...rules, quantInverted: true, white: 65535 })
check(inv.rawIntegratedDensity === 65535 * n - sum, 'measured inverted: white - value')
check(recomputeQuantRegion(region, { x: 10, y: 20 }, { width: 100, height: 100 }, { geometry: { corners } }, { ...rules, minimumPixels: 1000 }).rawIntegratedDensity === null, 'below the minimum pixel count: no value')
let agree = true
for (let i = 0; i < 2000; i++) {
  const px = Math.random() * 8
  const py = Math.random() * 6
  if (pointInPolygon(px, py, corners) !== appPointInPolygon({ x: px, y: py }, corners.map(([x, y]) => ({ x, y })))) agree = false
}
check(agree, 'the copied crossing test agrees with shared/cropGeometry.pointInPolygon on 2,000 random points')
check(measurementVerdict(10, 10).matches && !measurementVerdict(100, 101).matches && Math.abs((measurementVerdict(100, 101).differsByPct ?? 0) - 1) < 1e-9, 'verdict: Matches / Differs by 1 %')

log.push('4. deposit files')
const d: OpenBlotDeposit = { title: 'T', creators: [{ name: 'X Y', orcid: '0000-0002-1825-0097' }], description: 'D', licence: 'CC0 1.0', keywords: ['a', 'b'] }
const crate = roCrateMetadata(d, '2026-12-24', [{ path: 'a.png', sizeBytes: 3 }, { path: 'openblot.json', sizeBytes: null }, { path: 'ro-crate-metadata.json', sizeBytes: 5 }]) as { '@graph': Array<Record<string, unknown>> }
const rootDs = crate['@graph'].find((e) => e['@id'] === './')!
check((rootDs['hasPart'] as Array<{ '@id': string }>).map((p) => p['@id']).join() === 'a.png,openblot.json', 'hasPart leaves out the metadata file itself')
check(crate['@graph'].find((e) => e['@id'] === 'a.png')?.['contentSize'] === '3' && crate['@graph'].find((e) => e['@id'] === 'openblot.json')?.['contentSize'] === undefined, 'contentSize where known')
check((rootDs['license'] as { '@id': string })['@id'] === 'https://creativecommons.org/publicdomain/zero/1.0/' && (zenodoMetadata(d)['license'] as string) === 'cc0-1.0', 'CC0: the licence URL and the Zenodo id')
check(licenceText(d, 2026).includes('https://creativecommons.org/publicdomain/zero/1.0/') && licenceText({ ...d, licence: 'All rights reserved' }, 2026).includes('Copyright 2026 X Y. All rights reserved.'), 'LICENSE.txt words for CC0 and All rights reserved')
check(mediaTypeOf('sources/x/region.bin') === 'application/octet-stream' && mediaTypeOf('figure/figure.svg') === 'image/svg+xml' && mediaTypeOf('a/original.TIF') === 'image/tiff', 'media types')

console.log(log.join('\n'))
console.log(failures === 0 ? 'verify-openblot-pure: all checks passed' : `verify-openblot-pure: ${failures} check(s) FAILED`)
process.exit(failures === 0 ? 0 : 1)
