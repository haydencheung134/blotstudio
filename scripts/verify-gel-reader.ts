// Prompt 130 (§8.2.6 rev 240) - the instrument-format registry and the Typhoon `.gel` reader: identify / describe / decode against SYNTHETIC files built from
// the documented layout, the refusals (other encoding, wrong scale type, no scale, truncated, not 16-bit), resolution only when present and consistent, and the
// negative cases (a plain 16-bit TIFF, a float TIFF, an Odyssey TIFF and every corpus file are never claimed). Then the REAL-file section: it runs only when the
// corpus holds a real `.gel`, and otherwise prints UNCONFIRMED loudly - the confidence level stays SYNTHETIC-ONLY. Plain node (no Electron).
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-gel-reader.js
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { encodeFloat32Tiff } from '../src/main/import/tiffReader'
import { formatById, identifyInstrumentFormat, INSTRUMENT_FORMATS } from '../src/main/import/formats/registry'
import { FormatRefusal } from '../src/main/import/formats/types'
import { TYPHOON_GEL } from '../src/main/import/formats/typhoonGel'
import { isOfferedFormat } from '../src/main/import/formatAcquisition'
import { unitsFromRawMetadata } from '../src/shared/acquisitionInfo'
import { DEFAULT_SETTINGS } from '../src/shared/appSettingsTypes'
import { buildGel } from './helpers/gelBuilder'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'gel-reader-'))
const write = (name: string, bytes: Buffer): string => {
  const file = path.join(work, name)
  fs.writeFileSync(file, bytes)
  return file
}
const refuses = (fn: () => unknown, pattern: RegExp, label: string): void => {
  try {
    fn()
  } catch (error) {
    assert(error instanceof FormatRefusal, `${label}: threw ${error instanceof Error ? error.constructor.name : typeof error}, not a FormatRefusal`)
    assert(pattern.test(error.message), `${label}: reason was "${error.message}"`)
    return
  }
  throw new Error(`FAIL: ${label}: did not refuse`)
}

// ---- the registry itself
assert(INSTRUMENT_FORMATS.length === 4 && INSTRUMENT_FORMATS[0] === TYPHOON_GEL && INSTRUMENT_FORMATS[1].id === 'typhoon-img' && INSTRUMENT_FORMATS[2].id === 'biorad-1sc' && INSTRUMENT_FORMATS[3].id === 'biorad-scn', 'four registered formats (Typhoon .gel, Typhoon .img + .inf, Bio-Rad .1sc, Bio-Rad .scn)')
assert(formatById('typhoon-gel') === TYPHOON_GEL && formatById('nope') === null, 'lookup by id')
assert(TYPHOON_GEL.confidence === 'CONFIRMED' && TYPHOON_GEL.sourceKind === 'typhoon-gel', 'level is CONFIRMED since Prompt 137 (real .gel files match the vendor .img / .tif of the same scans: scripts/verify-typhoon-img.ts)')
// rule 2 (a SYNTHETIC-ONLY format is offered only with the setting on) is still the registry's rule: exercised on a stand-in format
assert(!isOfferedFormat({ ...TYPHOON_GEL, confidence: 'SYNTHETIC-ONLY' }, false) && isOfferedFormat({ ...TYPHOON_GEL, confidence: 'SYNTHETIC-ONLY' }, true) && isOfferedFormat(TYPHOON_GEL, false), 'rule 2: SYNTHETIC-ONLY only with the experimental setting; a CONFIRMED format always')

// ---- a synthetic .gel: values chosen so stored^2 x scale exceeds 65 535
const W = 4
const H = 3
const stored = Uint16Array.from([0, 1, 2, 100, 255, 1000, 20000, 40000, 65535, 65534, 7, 65535])
const gel = write(
  'good.gel',
  buildGel({
    width: W,
    height: H,
    pixels: stored,
    units: 'PSL',
    labName: 'Lab A',
    sampleInfo: 'Blot 12',
    prepDate: '2024-03-05',
    prepTime: '14:30',
    resolution: { x: 600, y: 600, unit: 2 },
    colorTable: true,
    make: 'Molecular Dynamics',
    model: 'Typhoon 9410'
  })
)
{
  const head = fs.readFileSync(gel).subarray(0, 4096)
  assert(TYPHOON_GEL.identify(gel, head), 'identify: a TIFF carrying tag 33445')
  assert(identifyInstrumentFormat(gel)?.id === 'typhoon-gel', 'the registry claims it')
  const d = TYPHOON_GEL.describe(gel)
  assert(d.width === W && d.height === H && d.pixelFormat === 'float', 'describe: size and float')
  assert(d.resolution !== null && Math.abs(d.resolution.x - 600 / 25.4) < 1e-9 && d.resolution.unitName === 'mm', 'describe: 600 px/inch -> px per mm')
  assert(d.instrument?.vendor === 'Molecular Dynamics' && d.instrument?.model === 'Typhoon 9410', 'describe: instrument text only from the TIFF tags 271 / 272')
  assert(d.acquiredAt === null, 'the prep date is never presented as an acquisition time')
  assert(d.comment === 'Blot 12', 'sample info becomes the comment')
  assert(/Units: PSL/.test(d.rawMetadataText) && /Lab name: Lab A/.test(d.rawMetadataText) && /Prep date: 2024-03-05/.test(d.rawMetadataText) && /Prep time: 14:30/.test(d.rawMetadataText) && /Scale: 1\/21025/.test(d.rawMetadataText), 'describe: every text tag, verbatim, in the metadata text')
  assert(unitsFromRawMetadata(d.rawMetadataText) === 'PSL', 'the units line is found for the Inspector')
  assert(d.settingsText === 'Units PSL; Lab Lab A; Sample Blot 12; Prepared 2024-03-05 14:30', `settings text: ${d.settingsText}`)
  assert((d.notes ?? []).some((w) => /colour table/.test(w)) && !d.warnings.some((w) => /colour table/.test(w)), 'the unused colour table is a note, not a warning (Prompt 146)')

  const out = TYPHOON_GEL.decode(gel)
  assert(out.width === W && out.height === H && out.data.length === W * H && out.nonFinite === 0, 'decode: size')
  const scale = 1 / 21025
  for (let i = 0; i < stored.length; i++) {
    const expected = Math.fround(stored[i] * stored[i] * scale)
    assert(out.data[i] === expected, `decode: pixel ${i} (stored ${stored[i]}) = ${out.data[i]}, expected ${expected}`)
  }
  assert(out.data[8] === Math.fround(65535 * 65535 * scale) && out.data[8] > 204000 && out.data[8] < 204300, `the maximum stored value linearises to ${out.data[8]} (> 65 535)`)
  assert(out.data[0] === 0, 'zero stays zero')
  assert(Array.from(out.data).every(Number.isFinite), 'all finite')
}

// ---- a different scale (rational, not 1/21025) is honoured exactly
{
  const f = write('scale.gel', buildGel({ width: 2, height: 1, pixels: Uint16Array.from([30000, 65535]), scale: { num: 7, den: 100000 } }))
  const out = TYPHOON_GEL.decode(f)
  assert(out.data[0] === Math.fround(30000 * 30000 * (7 / 100000)) && out.data[1] === Math.fround(65535 * 65535 * (7 / 100000)), 'scale 7/100000')
}

// ---- resolution: stored only when present AND consistent
{
  const mk = (name: string, resolution: Parameters<typeof buildGel>[0]['resolution']): ReturnType<typeof TYPHOON_GEL.describe> =>
    TYPHOON_GEL.describe(write(name, buildGel({ width: 2, height: 2, pixels: new Uint16Array(4), resolution })))
  assert(mk('res-none.gel', null).resolution === null, 'no resolution tags -> unset')
  assert(mk('res-xy.gel', { x: 600, y: 300, unit: 2 }).resolution === null, 'X and Y disagree -> unset (never guessed)')
  assert(mk('res-unit.gel', { x: 600, y: 600, unit: 1 }).resolution === null, 'unit "none" -> unset')
  const cm = mk('res-cm.gel', { x: 100, y: 100, unit: 3 }).resolution
  assert(cm !== null && Math.abs(cm.x - 10) < 1e-9 && Math.abs(cm.y - 10) < 1e-9, 'per centimetre -> per millimetre')
  assert(mk('res-none.gel', null).warnings.some((w) => /does not state a usable pixel size/.test(w)), 'the card is told when there is no pixel size')
}

// ---- refusals: a clear reason, never a guess
{
  refuses(() => TYPHOON_GEL.describe(write('tag128.gel', buildGel({ width: 2, height: 2, pixels: new Uint16Array(4), fileTag: 128 }))), /encoding 128.*only the square-root/, 'other file tag')
  refuses(() => TYPHOON_GEL.decode(write('tag1.gel', buildGel({ width: 2, height: 2, pixels: new Uint16Array(4), fileTag: 1 }))), /encoding 1/, 'other file tag (decode)')
  refuses(() => TYPHOON_GEL.describe(write('tag-ascii.gel', buildGel({ width: 2, height: 2, pixels: new Uint16Array(4), fileTagType: 'ascii' }))), /not a single whole number/, 'file tag of the wrong type')
  refuses(() => TYPHOON_GEL.describe(write('noscale.gel', buildGel({ width: 2, height: 2, pixels: new Uint16Array(4), scale: null }))), /no readable scale/, 'no scale')
  refuses(() => TYPHOON_GEL.describe(write('shortscale.gel', buildGel({ width: 2, height: 2, pixels: new Uint16Array(4), scaleType: 'short' }))), /no readable scale/, 'scale of the wrong type')
  refuses(() => TYPHOON_GEL.describe(write('zeroden.gel', buildGel({ width: 2, height: 2, pixels: new Uint16Array(4), scale: { num: 1, den: 0 } }))), /zero, negative or not a number/, 'scale with denominator 0')
  refuses(() => TYPHOON_GEL.describe(write('zeronum.gel', buildGel({ width: 2, height: 2, pixels: new Uint16Array(4), scale: { num: 0, den: 5 } }))), /zero, negative or not a number/, 'scale of 0')
  const cut = write('cut.gel', buildGel({ width: 4, height: 4, pixels: new Uint16Array(16), stripByteCountExtra: 1000000 }))
  refuses(() => TYPHOON_GEL.describe(cut), /truncated/, 'truncated image data (describe)')
  refuses(() => TYPHOON_GEL.decode(cut), /truncated/, 'truncated image data (decode)')
  // a text value cut off at the end of the file is treated as ABSENT (never read past the end); the intact image data still decodes
  const clipped = write('clipped.gel', buildGel({ width: 4, height: 4, pixels: new Uint16Array(16), truncateBytes: 30, labName: 'x'.repeat(40) }))
  assert(identifyInstrumentFormat(clipped)?.id === 'typhoon-gel' && !/Lab name/.test(TYPHOON_GEL.describe(clipped).rawMetadataText), 'a text tag cut off by the end of the file is absent, not garbage')
}

// ---- negatives: nothing else is ever claimed
{
  const plain16 = write('plain16.tif', buildGel({ width: 4, height: 4, pixels: new Uint16Array(16), fileTag: null, scale: null }))
  assert(identifyInstrumentFormat(plain16) === null, 'a normal 16-bit TIFF is NOT claimed')
  const float = write('float.tif', encodeFloat32Tiff(new Float32Array(16), 4, 4, undefined, { make: 'LI-COR, Inc.', model: 'Odyssey M 1.0.34', software: 'LI-COR Acquisition Software 2.4.0.111', artist: 'LICOR-ODM-0442' }))
  assert(identifyInstrumentFormat(float) === null, 'an Odyssey-style float TIFF is NOT claimed')
  assert(identifyInstrumentFormat(write('notatiff.bin', Buffer.from('hello world, this is not an image'))) === null, 'arbitrary bytes are not claimed')
  assert(identifyInstrumentFormat(write('empty.bin', Buffer.alloc(0))) === null && identifyInstrumentFormat(path.join(work, 'missing.gel')) === null, 'an empty or missing file is not claimed')
  assert(identifyInstrumentFormat(write('png.png', Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'))) === null, 'a PNG is not claimed')
}

// ---- every file of the corpus: the registry claims ONLY a real .gel (the Odyssey TIFFs inside the zips are covered by verify-licor-zip's own files below)
const corpus = path.resolve(__dirname, '..', '..', 'test-corpus')
const realGels: string[] = []
let corpusFiles = 0
if (fs.existsSync(corpus)) {
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (!entry.name.startsWith('_') && /\.(tiff?|gel|scn|1sc|json|zip)$/i.test(entry.name)) {
        corpusFiles++
        const claimed = identifyInstrumentFormat(full)
        if (claimed && claimed.id === 'typhoon-gel') realGels.push(full)
        else if (claimed && !/\.(1sc|scn|mscn)$/i.test(full)) throw new Error(`FAIL: ${full} was claimed by ${claimed.id}`)
      }
    }
  }
  walk(corpus)
  const notGel = realGels.filter((f) => !/\.gel$/i.test(f))
  assert(notGel.length === 0, `the registry claimed non-.gel corpus files: ${notGel.join(', ')}`)
}

// ---- the setting's default (pure; the normalising of stored values is exercised by verify-gel-import-db)
assert(DEFAULT_SETTINGS.experimentalInstrumentFormats === false, 'Experimental instrument formats defaults to OFF')

// ---- REAL file section
if (realGels.length === 0) {
  console.log('\n*************************************************************************************')
  console.log('UNCONFIRMED: no real .gel in the corpus (' + corpusFiles + ' corpus files checked). Typhoon .gel stays SYNTHETIC-ONLY:')
  console.log('it is offered only behind "Experimental instrument formats" and its card says "Unconfirmed format".')
  console.log('*************************************************************************************\n')
} else {
  for (const real of realGels) {
    const d = TYPHOON_GEL.describe(real)
    const out = TYPHOON_GEL.decode(real)
    assert(out.width === d.width && out.height === d.height && out.data.length === d.width * d.height, `${real}: dimensions`)
    assert(out.nonFinite === 0 && Array.from(out.data.subarray(0, Math.min(out.data.length, 100000))).every(Number.isFinite), `${real}: finite values`)
    console.log(`REAL .gel ${path.basename(real)}: ${d.width} x ${d.height}, max ${Math.max(...out.data.subarray(0, 100000))}; REAL-FILE at best until a vendor export of the same scan is compared`)
  }
}

fs.rmSync(work, { recursive: true, force: true })
console.log('verify-gel-reader: all synthetic checks passed (confidence level: ' + TYPHOON_GEL.confidence + ')')
