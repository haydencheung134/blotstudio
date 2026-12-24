// Prompt 131 (§8.2.6 rev 240) - the Bio-Rad `.1sc` reader. (A) SYNTHETIC files from the documented layout: identify / describe / decode exactly, the bottom-row-first
// flip, every refusal (wrong magic, not Intel Format, truncated, 1 byte per pixel, endian code, image block length that disagrees with the stated size), and that
// nothing else (a .gel, a TIFF, text) is ever claimed. (B) the REAL files of the Prompt 129 corpus (biorad1sc_reader tests/testdata, test1..5.1sc): dimensions equal
// the file's own nxpix / nypix, finite values, max equals the file's own max_pix (its min_pix is not exact, see below), and - the vendor-export comparison - EVERY pixel equal to Image Lab
// 5.2.1's own "Export for Analysis" TIFF of the same scan (tolerance 0). Only that last check supports the level CONFIRMED. Plain node.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-1sc-reader.js
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { identifyInstrumentFormat, INSTRUMENT_FORMATS } from '../src/main/import/formats/registry'
import { BIORAD_1SC, readOneScFacts } from '../src/main/import/formats/bioRad1sc'
import { FormatRefusal } from '../src/main/import/formats/types'
import { decodeTiffBuffer } from '../src/main/import/tiffReader'
import { buildGel } from './helpers/gelBuilder'
import { buildOneSc } from './helpers/oneScBuilder'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const work = fs.mkdtempSync(path.join(os.tmpdir(), '1sc-reader-'))
const write = (name: string, bytes: Buffer): string => {
  const file = path.join(work, name)
  fs.writeFileSync(file, bytes)
  return file
}
const refuses = (fn: () => unknown, pattern: RegExp, label: string): void => {
  try {
    fn()
  } catch (error) {
    assert(error instanceof FormatRefusal, `${label}: threw ${error instanceof Error ? error.constructor.name + ': ' + error.message : typeof error}, not a FormatRefusal`)
    assert(pattern.test(error.message), `${label}: reason was "${error.message}"`)
    return
  }
  throw new Error(`FAIL: ${label}: did not refuse`)
}

assert(INSTRUMENT_FORMATS.includes(BIORAD_1SC), 'registered')

// ---- A. synthetic
const W = 5
const H = 3
const top = Uint16Array.from([1, 2, 3, 4, 5, 10, 20, 30, 40, 50, 65535, 0, 7, 8, 65534]) // row 0 = top of the picture
const good = write('good.1sc', buildOneSc({ width: W, height: H, pixels: top, appName: 'Chemi Hi Sensitivity' }))
{
  const head = fs.readFileSync(good).subarray(0, 4096)
  assert(BIORAD_1SC.identify(good, head) && identifyInstrumentFormat(good)?.id === 'biorad-1sc', 'identify by the magic bytes + header text')
  const d = BIORAD_1SC.describe(good)
  assert(d.width === W && d.height === H && d.pixelFormat === 'float', 'describe: size from nxpix / nypix')
  assert(d.instrument?.vendor === 'Bio-Rad' && d.instrument?.model === 'ChemiDoc XRS' && d.instrument?.softwareVersion === 'oned', 'instrument fields only from what the file states')
  assert(d.acquiredAt === null && d.resolution === null, 'no acquisition time and no pixel size are invented')
  assert(/Scanner: ChemiDoc XRS/.test(d.rawMetadataText) && /Creation date: 15-Dec-2015 11:55/.test(d.rawMetadataText) && /app_name: Chemi Hi Sensitivity/.test(d.rawMetadataText), 'metadata text is verbatim')
  assert(d.settingsText === 'Application Chemi Hi Sensitivity', `settings text: ${d.settingsText}`)
  const out = BIORAD_1SC.decode(good)
  assert(out.width === W && out.height === H && out.nonFinite === 0, 'decode: size')
  assert(Array.from(out.data).join(',') === Array.from(top).join(','), `decode: the bottom-row-first storage is flipped back to the picture (${Array.from(out.data).join(',')})`)
}
{
  const bare = BIORAD_1SC.describe(write('bare.1sc', buildOneSc({ width: 2, height: 2, pixels: new Uint16Array(4), scanner: null, program: null, user: null, creationDate: null })))
  assert(bare.instrument === null && bare.settingsText === null, 'a file that states no scanner / program gives no instrument')
}

// ---- refusals
refuses(() => BIORAD_1SC.describe(write('magic.1sc', buildOneSc({ width: 2, height: 2, pixels: new Uint16Array(4), magic: 0x1234 }))), /wrong magic/, 'wrong magic')
refuses(() => BIORAD_1SC.describe(write('big.1sc', buildOneSc({ width: 2, height: 2, pixels: new Uint16Array(4), intelText: 'Motorola Fmt' }))), /Intel Format/, 'not Intel Format')
refuses(() => BIORAD_1SC.describe(write('cut.1sc', buildOneSc({ width: 8, height: 8, pixels: new Uint16Array(64), truncateBytes: 40 }))), /truncated/, 'truncated image block')
refuses(() => BIORAD_1SC.describe(write('tiny.1sc', Buffer.concat([Buffer.from([0xaf, 0xaf]), Buffer.alloc(200)]))), /truncated|header/, 'shorter than the header')
refuses(() => BIORAD_1SC.describe(write('bpp1.1sc', buildOneSc({ width: 2, height: 2, pixels: new Uint16Array(4), bytesPerPix: 1 }))), /bytes per pixel/, '1 byte per pixel')
refuses(() => BIORAD_1SC.decode(write('endian.1sc', buildOneSc({ width: 2, height: 2, pixels: new Uint16Array(4), endian: 1 }))), /endian code of 1/, 'endian code 1')
refuses(() => BIORAD_1SC.describe(write('mismatch.1sc', buildOneSc({ width: 4, height: 4, pixels: new Uint16Array(16), nxpix: 5 }))), /need/, 'stated size disagrees with the image block')
refuses(() => BIORAD_1SC.describe(write('delta.1sc', buildOneSc({ width: 4, height: 4, pixels: new Uint16Array(16), imageLengthDelta: 2 }))), /truncated|need/, 'image block length disagrees')

// ---- negatives: nothing else is claimed
{
  assert(identifyInstrumentFormat(write('x.gel', buildGel({ width: 4, height: 4, pixels: new Uint16Array(16) })))?.id === 'typhoon-gel', 'a .gel is still the Typhoon format, not 1sc')
  assert(identifyInstrumentFormat(write('plain.tif', buildGel({ width: 4, height: 4, pixels: new Uint16Array(16), fileTag: null, scale: null }))) === null, 'a plain 16-bit TIFF is not claimed')
  assert(identifyInstrumentFormat(write('text.1sc', Buffer.from('this is not a Bio-Rad file, just text with a .1sc name'))) === null, 'text named .1sc is not claimed')
  assert(identifyInstrumentFormat(write('magic-only.1sc', Buffer.from([0xaf, 0xaf, 0, 0, 0, 0, 0, 0]))) === null, 'the two magic bytes alone are not enough')
  assert(identifyInstrumentFormat(write('empty.1sc', Buffer.alloc(0))) === null, 'an empty file is not claimed')
}

// ---- B. the real corpus files
const dir = path.resolve(__dirname, '..', '..', 'test-corpus', 'biorad1sc-reader-repo', 'tests', 'testdata')
const reals = [1, 2, 3, 4, 5].map((n) => path.join(dir, `test${n}.1sc`)).filter((f) => fs.existsSync(f))
let pairs = 0
let pixelsCompared = 0
if (reals.length === 0) {
  console.log('\n*********************************************************************************************')
  console.log('UNCONFIRMED: no real .1sc files in the corpus (test-corpus/biorad1sc-reader-repo/tests/testdata). The reader is SYNTHETIC-ONLY on this machine.')
  console.log('*********************************************************************************************\n')
} else {
  for (const real of reals) {
    const name = path.basename(real)
    const buf = fs.readFileSync(real)
    assert(identifyInstrumentFormat(real)?.id === 'biorad-1sc', `${name}: claimed by the registry`)
    const facts = readOneScFacts(buf)
    const d = BIORAD_1SC.describe(real)
    const out = BIORAD_1SC.decode(real)
    assert(d.width === facts.scn.get('nxpix') && d.height === facts.scn.get('nypix') && out.width === d.width && out.height === d.height, `${name}: dimensions equal the file's own nxpix / nypix (${d.width} x ${d.height})`)
    assert(out.data.length === d.width * d.height && out.nonFinite === 0, `${name}: pixel count`)
    let min = Infinity
    let max = -Infinity
    for (let i = 0; i < out.data.length; i++) {
      const v = out.data[i]
      assert(Number.isFinite(v) && v >= 0 && v <= 65535 && Number.isInteger(v), `${name}: pixel ${i} = ${v}`)
      if (v < min) min = v
      if (v > max) max = v
    }
    // the file's min_pix is 1 although the data contains 0 (test1: 0 vs 1), so it is not an exact minimum; max_pix is exact. Pixel-level truth is the export comparison below.
    assert(max === facts.scn.get('max_pix') && min <= (facts.scn.get('min_pix') as number), `${name}: decoded max ${max} equals the file's max_pix ${String(facts.scn.get('max_pix'))} and min ${min} <= its min_pix ${String(facts.scn.get('min_pix'))}`)
    assert(d.instrument?.model === 'ChemiDoc XRS' && /Scanner: ChemiDoc XRS/.test(d.rawMetadataText), `${name}: scanner text`)

    // the vendor export of the SAME scan (Image Lab 5.2.1, File > Export > Export for Analysis, per tests/notes.rst of the corpus repository)
    const exportFile = path.join(dir, name.replace(/\.1sc$/, '_imglab_analysis.tif'))
    if (fs.existsSync(exportFile)) {
      const exported = decodeTiffBuffer(fs.readFileSync(exportFile))
      assert(exported.width === out.width && exported.height === out.height, `${name}: the vendor export has the same size`)
      let different = 0
      for (let i = 0; i < out.data.length; i++) if (out.data[i] !== exported.data[i]) different++
      assert(different === 0, `${name}: ${different} of ${out.data.length} pixels differ from the vendor's own export (tolerance 0)`)
      pairs++
      pixelsCompared += out.data.length
    }
  }
  console.log(`REAL .1sc files decoded: ${reals.length}; vendor-export pairs compared: ${pairs} (${pixelsCompared} pixels, 0 differing, tolerance 0)`)
  assert(BIORAD_1SC.confidence === (pairs >= 1 ? 'CONFIRMED' : 'REAL-FILE'), `the registered level (${BIORAD_1SC.confidence}) matches the evidence found here (${pairs} exact vendor-export pairs)`)
}

fs.rmSync(work, { recursive: true, force: true })
console.log(`verify-1sc-reader: all checks passed (confidence level: ${BIORAD_1SC.confidence}${pairs > 0 ? `, ${pairs} exact pairs` : ''})`)
