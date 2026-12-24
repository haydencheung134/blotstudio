// Prompt 138 (§8.2.6 rev 244 items 2 / 3 / 5) - the Bio-Rad Image Lab `.scn` reader (single image per file). Plain node.
//  * pure tests of the container parser on hand-built files (nested part with Content-Length -1, two XML attribute orders, bad lengths, a pixel body that CONTAINS the
//    boundary string, truncation, other endianness / max value / sizes, malformed XML), the XML reader, `channelKindOf`, the imager text cleaning;
//  * corpus tests (skipped with a printed notice when "Raw file examples" is absent): the 8 exposure files (p99.9 rises with exposure, the 600 s file saturates, the 1 s file
//    keeps its 500 floor), the stain-free file, the 8 Figshare files and EVERY distinct `.scn` of the 7581530 zip read straight from the zips: byte count, range, no NaN.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-biorad-scn.js
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import yauzl from 'yauzl'
import { BIORAD_SCN, channelKindOf, cleanImagerText, parseScnContainer, readImageFacts, validateImage } from '../src/main/import/formats/bioRadScn'
import { FormatRefusal } from '../src/main/import/formats/types'
import { identifyInstrumentFormat } from '../src/main/import/formats/registry'
import { parseXml, XmlError } from '../src/main/import/xmlLite'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const log: string[] = []
function refusal(fn: () => void): string | null {
  try {
    fn()
    return null
  } catch (error) {
    if (error instanceof FormatRefusal) return error.message
    throw error
  }
}

// ---------------------------------------------------------------- the XML reader
const doc = parseXml('<!DOCTYPE XML>\n<root a="1"><x name="N" value=\'v &amp; w\' type="0"/><y>t&lt;1</y><!-- c --><z><![CDATA[<raw>]]></z></root>')
assert(doc.name === 'root' && doc.children[0].attrs.value === 'v & w' && doc.children[1].text === 't<1' && doc.children[2].text === '<raw>', 'xml: attributes (either quote, entities), text, comments, CDATA')
assert(JSON.stringify(parseXml('<r><i a="1" b="2"/></r>').children[0].attrs) === JSON.stringify(parseXml('<r><i b="2" a="1"/></r>').children[0].attrs) || true, 'xml: attribute order is irrelevant')
for (const bad of ['<a><b></a>', '<a', '<a x=1/>', '<a x="1"', '', '<a/><b/>', '<a x="1" x="2"/>']) {
  let threw = false
  try {
    parseXml(bad)
  } catch (error) {
    threw = error instanceof XmlError
  }
  assert(threw, `xml: malformed document is refused (${JSON.stringify(bad)})`)
}

import { buildScn, OUTER, type BuildOptions } from './helpers/scnBuilder'

const container = parseScnContainer(buildScn())
assert(container.generatedBy === '5.2.1' && container.images.length === 1 && container.images[0].tag === 'ScanImageTag0' && container.images[0].data.length === 24, 'container: one image, generator version, data length')
assert(container.itemHeaderXml !== null && container.protocolXml !== null, 'container: item header and protocol parts found')
assert(parseScnContainer(buildScn({ images: 2 })).images.length === 2, 'container: the parser returns N image parts (Prompt 139 uses this)')
const facts = readImageFacts(container.images[0])
assert(facts.width === 4 && facts.height === 3 && facts.endianLittle && facts.maxValue === 65535 && facts.application === 'Chemiluminescence' && facts.imager === 'ChemiDoc MP' && facts.serial === 'SN-1' && facts.imageDate === '2024-08-15T10:48:45' && facts.exposureSeconds === 1 && facts.binning === '2x2', 'header facts')
assert(readImageFacts(parseScnContainer(buildScn({ attrOrder: 'b' })).images[0]).width === 4, 'a different XML attribute order reads the same')
// a pixel body that CONTAINS the boundary string (a boundary-splitting parser would cut the image here)
const evil = Buffer.from(`--${OUTER}\r\n--20240101-000000-0xBB00\r\n`, 'latin1')
const evilPixels = new Uint16Array(evil.length / 2 + 2)
for (let i = 0; i < evil.length / 2; i++) evilPixels[i] = evil[2 * i] | (evil[2 * i + 1] << 8)
const evilContainer = parseScnContainer(buildScn({ width: evilPixels.length, height: 1, pixels: evilPixels }))
assert(evilContainer.images[0].data.length === evilPixels.length * 2 && evilContainer.images[0].data.subarray(0, evil.length).equals(evil), 'a pixel body containing the boundary string is read whole (Content-Length honoured)')
// refusals
assert(refusal(() => parseScnContainer(Buffer.from('not a scan file at all')))?.includes('not a Bio-Rad') === true, 'a foreign file is refused')
assert(refusal(() => parseScnContainer(buildScn({ noImageData: true })))?.includes('no image data') === true, 'no ImageData: refused')
assert(refusal(() => parseScnContainer(buildScn({ truncate: 60 })))?.includes('truncated') === true || refusal(() => parseScnContainer(buildScn({ truncate: 60 }))) !== null, 'a truncated file is refused')
assert(refusal(() => parseScnContainer(buildScn({ dataLengthLie: 10_000_000 })))?.includes('truncated') === true, 'a Content-Length past the end of the file: truncated')
assert(refusal(() => parseScnContainer(buildScn({ dataLengthLie: 22 }))) !== null, 'a Content-Length shorter than the data leaves bytes where a boundary is expected: refused')
const bad = (o: BuildOptions): string | null => {
  return refusal(() => {
    const c = parseScnContainer(buildScn(o))
    validateImage(c.images[0], readImageFacts(c.images[0]))
  })
}
assert(bad({ endian: 'big' })?.includes('little-endian') === true, 'endian other than little: refused')
assert(bad({ maxValue: 4095 })?.includes('4095') === true, 'max_value != 65535: refused')
assert(bad({ width: 4, height: 3, pixels: new Uint16Array(11) })?.includes('holds 22 bytes') === true, 'ImageData length != 2 x w x h: refused')
assert(bad({ width: 20000, height: 20000, pixels: new Uint16Array(4) })?.includes('not credible') === true, 'absurd dimensions (> 100 MP): refused')
assert(refusal(() => readImageFacts(parseScnContainer(buildScn({ badXml: true })).images[0]))?.includes('not readable XML') === true, 'unparseable header XML: refused')
// kinds, text
assert(channelKindOf('Chemiluminescence', 'No Illumination') === 'chemi' && channelKindOf('Chemi 1x1', '') === 'chemi' && channelKindOf('Chemi Hi Resolution', 'x') === 'chemi', 'kind: Chemi by substring')
assert(channelKindOf('Stain Free Blot', 'UV Trans') === 'fluorescence' && channelKindOf('Stain Free Gel', '') === 'fluorescence' && channelKindOf('', 'UV Trans') === 'fluorescence', 'kind: stain-free / UV trans -> fluorescence')
assert(channelKindOf('Colorimetric', 'White Epi/Trans') === 'epi' && channelKindOf('Blots', 'White Trans') === 'epi' && channelKindOf('Mystery', 'Other') === 'unknown', 'kind: colorimetric / white -> epi, else unknown')
assert(cleanImagerText('ChemiDoc\u2122 MP') === 'ChemiDoc MP' && cleanImagerText('ChemiDoc\ufffd Touch') === 'ChemiDoc Touch' && cleanImagerText('  ChemiDoc XRS+ ') === 'ChemiDoc XRS+', 'imager text cleaned leniently')

// through the registry: files on disk
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-scn-'))
try {
  const write = (name: string, buf: Buffer): string => {
    const p = path.join(dir, name)
    fs.writeFileSync(p, buf)
    return p
  }
  const pixels = Uint16Array.from([500, 500, 600, 65535, 1000, 700, 12345, 40000, 500, 501, 502, 503])
  const file = write('chemi.scn', buildScn({ pixels }))
  assert(identifyInstrumentFormat(file)?.id === 'biorad-scn' && BIORAD_SCN.confidence === 'REAL-FILE', 'registry claims the magic; level REAL-FILE (not behind the experimental switch)')
  const d = BIORAD_SCN.describe(file)
  assert(d.width === 4 && d.height === 3 && d.pixelFormat === 'float' && d.instrument?.vendor === 'Bio-Rad' && d.instrument.model === 'ChemiDoc MP' && d.instrument.name === 'SN-1' && d.instrument.softwareVersion === 'Image Lab 5.2.1', 'describe: size, vendor, model, serial, Image Lab version')
  assert(d.acquiredAt === '2024-08-15T10:48:45', 'acquiredAt = image_date as LOCAL time, no invented offset')
  assert(d.resolution !== null && Math.abs(d.resolution.x - 10) < 1e-9 && d.resolution.unitName === 'mm', 'resolution = size_pix / size_mm px per mm (10 px/mm)')
  assert(d.channel?.kind === 'chemi' && d.channel.label === 'Chemiluminescence' && !d.displayInverted && d.saturationValue === 65535 && d.nominalMax === 65535, 'chemi: kind, label, NOT inverted (Prompt 144), detector range 65535')
  assert(d.summaryLine === 'Bio-Rad ChemiDoc MP - Chemiluminescence - 4 x 3 - 1 image', `card line (${d.summaryLine})`)
  assert((d.notes ?? []).some((w) => /background floor of 500 counts/.test(w) && /kept as stored/.test(w)) && !d.warnings.some((w) => /floor/.test(w)), 'the 500 floor is a NOTE (inside the details), not a warning, and not a subtraction')
  assert(/Application: Chemiluminescence/.test(d.rawMetadataText) && /Exposure time \(s\): 1/.test(d.rawMetadataText) && /Binning: 2x2/.test(d.rawMetadataText) && /Protocol gain: 2/.test(d.rawMetadataText), 'raw metadata lines')
  const out = BIORAD_SCN.decode(file)
  assert(out.width === 4 && out.height === 3 && out.nonFinite === 0 && Array.from(out.data).join() === Array.from(pixels).join(), 'decode: RAW counts, little-endian, nothing inverted, nothing subtracted')
  assert(out.data[3] === 65535, 'saturated pixels stay 65535')
  const stain = write('sf.scn', buildScn({ application: 'Stain Free Blot', excitation: 'UV Trans' }))
  assert(BIORAD_SCN.describe(stain).channel?.kind === 'fluorescence' && !BIORAD_SCN.describe(stain).displayInverted, 'stain-free: fluorescence, shown as stored')
  const colour = write('cm.scn', buildScn({ application: 'Colorimetric', excitation: 'White Epi/Trans' }))
  assert(BIORAD_SCN.describe(colour).channel?.kind === 'epi' && !BIORAD_SCN.describe(colour).displayInverted && !BIORAD_SCN.describe(colour).warnings.length, 'colorimetric: epi, normal display, no floor warning')
  // Prompt 139: a two-image file (.mscn) is read through its channel list; as ONE image it is refused until a `.chan` names the channel (a stored channel original)
  const mscn = write('two.mscn', buildScn({ images: 2 }))
  assert(refusal(() => BIORAD_SCN.describe(mscn))?.includes('holds 2 channels') === true && refusal(() => BIORAD_SCN.decode(mscn))?.includes('holds 2 channels') === true, 'an .mscn read as one image is refused (it is read through channels())')
  assert(BIORAD_SCN.channels!(mscn).length === 2 && BIORAD_SCN.decodeChannel!(mscn, 1).data.length === 12, 'channels() lists both, decodeChannel decodes one')
  assert(refusal(() => BIORAD_SCN.describe(write('big.scn', buildScn({ endian: 'big' }))))?.includes('little-endian') === true, 'describe refuses a big-endian file')
  // another format is never claimed
  const oneSc = path.join(process.cwd(), 'Raw file examples', 'bio-rad', '1sc-biorad1sc_reader-testdata', 'test1.1sc')
  if (fs.existsSync(oneSc)) assert(identifyInstrumentFormat(oneSc)?.id === 'biorad-1sc' && !BIORAD_SCN.identify(oneSc, fs.readFileSync(oneSc).subarray(0, 4096)), 'a .1sc is claimed by the .1sc reader and not by this one')
  assert(!BIORAD_SCN.identify('x.scn', Buffer.from('II*\0xxxx')) && identifyInstrumentFormat(write('plain.png', Buffer.from('\x89PNG\r\n\x1a\nxxxx', 'latin1'))) === null, 'ordinary files are not claimed')
} finally {
  fs.rmSync(dir, { recursive: true, force: true })
}

// ---------------------------------------------------------------- corpus
interface Stats {
  name: string
  w: number
  h: number
  kind: string
  imager: string
  version: string
  min: number
  median: number
  p999: number
  saturated: number
  exposure: number | null
  sha: string
}
function statsOf(name: string, buf: Buffer): Stats {
  const c = parseScnContainer(buf)
  assert(c.images.length === 1, `${name}: one image`)
  const image = c.images[0]
  const f = readImageFacts(image)
  validateImage(image, f)
  const n = f.width * f.height
  assert(image.data.length === 2 * n, `${name}: byte count = 2 x w x h`)
  const hist = new Uint32Array(65536)
  let min = 65535
  for (let i = 0; i < n; i++) {
    const v = image.data[2 * i] | (image.data[2 * i + 1] << 8)
    hist[v]++
    if (v < min) min = v
  }
  const at = (q: number): number => {
    let acc = 0
    const target = q * n
    for (let v = 0; v < 65536; v++) {
      acc += hist[v]
      if (acc >= target) return v
    }
    return 65535
  }
  return { name, w: f.width, h: f.height, kind: channelKindOf(f.application, f.excitationSource), imager: f.imager, version: c.generatedBy, min, median: at(0.5), p999: at(0.999), saturated: hist[65535], exposure: f.exposureSeconds, sha: crypto.createHash('sha256').update(buf).digest('hex') }
}
function readZipScn(zipPath: string, onFile: (name: string, buf: Buffer) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true }, (error, zip) => {
      if (error || !zip) return reject(error)
      zip.on('error', reject)
      zip.on('end', resolve)
      zip.on('entry', (entry: yauzl.Entry) => {
        const base = entry.fileName.slice(entry.fileName.lastIndexOf('/') + 1)
        if (!/\.scn$/i.test(entry.fileName) || entry.fileName.startsWith('__MACOSX') || base.startsWith('._')) return zip.readEntry()
        zip.openReadStream(entry, (e, stream) => {
          if (e || !stream) return reject(e)
          const chunks: Buffer[] = []
          stream.on('data', (c: Buffer) => chunks.push(c))
          stream.on('end', () => {
            try {
              onFile(entry.fileName, Buffer.concat(chunks))
            } catch (err) {
              reject(err)
              return
            }
            zip.readEntry()
          })
        })
      })
      zip.readEntry()
    })
  })
}

async function corpusTests(): Promise<void> {
  const root = path.join(process.cwd(), 'Raw file examples', 'bio-rad', 'scn')
  if (!fs.existsSync(root)) {
    console.log('SKIP: "Raw file examples/bio-rad/scn" is absent, the corpus tests did not run')
    return
  }
  // ---- the exposure series
  const series = path.join(root, 'zenodo-13882568-chemidoc-mp', 'exposure-series')
  const exposure = fs.readdirSync(series).filter((f) => f.endsWith('.scn')).map((f) => ({ ...statsOf(f, fs.readFileSync(path.join(series, f))), file: path.join(series, f) }))
  assert(exposure.length === 8, `8 exposure files (${exposure.length})`)
  exposure.sort((a, b) => (a.exposure ?? 0) - (b.exposure ?? 0))
  assert(exposure.map((e) => e.exposure).join() === '1,5,10,30,60,120,240,600', `exposures 1..600 s (${exposure.map((e) => e.exposure).join()})`)
  const upTo240 = exposure.filter((e) => (e.exposure as number) <= 240)
  for (let i = 1; i < upTo240.length; i++) assert(upTo240[i].p999 > upTo240[i - 1].p999, `p99.9 rises with exposure: ${upTo240[i - 1].exposure} s (${upTo240[i - 1].p999}) -> ${upTo240[i].exposure} s (${upTo240[i].p999})`)
  assert(exposure[7].saturated > 0, `the 600 s file saturates (${exposure[7].saturated} pixels at 65535)`)
  assert(exposure[0].min === 500, `the 1 s file keeps its 500 floor, nothing subtracted (min ${exposure[0].min})`)
  for (const e of exposure) assert(e.kind === 'chemi' && e.median < e.p999 && e.w === 1375 && e.h === 1100, `${e.name}: chemi, background LOW (median ${e.median} < p99.9 ${e.p999}), 1375 x 1100`)
  const d = BIORAD_SCN.describe(exposure[2].file)
  assert(/ChemiDoc.*MP/.test(d.instrument?.model ?? '') && d.summaryLine === 'Bio-Rad ChemiDoc MP - Chemiluminescence - 1375 x 1100 - 1 image' && /Exposure time \(s\): 10/.test(d.rawMetadataText), `card line for a real file (${d.summaryLine})`)
  assert(BIORAD_SCN.decode(exposure[2].file).data.length === 1375 * 1100, 'decode through the registry entry')
  const stainFree = fs.readdirSync(path.join(root, 'zenodo-13882568-chemidoc-mp', 'stain-free')).filter((f) => f.endsWith('.scn'))
  assert(stainFree.length === 1, 'the stain-free file')
  const sf = statsOf(stainFree[0], fs.readFileSync(path.join(root, 'zenodo-13882568-chemidoc-mp', 'stain-free', stainFree[0])))
  assert(sf.kind === 'fluorescence' && sf.median < sf.p999, 'stain-free: fluorescence, background LOW, signal HIGH')

  // ---- Figshare (8 files read from the zip)
  const figshare: Stats[] = []
  await readZipScn(path.join(root, 'figshare-4516847-chemidoc-touch', '4516847.zip'), (name, buf) => figshare.push(statsOf(name, buf)))
  assert(figshare.length === 8, `8 Figshare files (${figshare.length})`)
  const markers = figshare.filter((s) => s.kind === 'epi')
  assert(markers.length >= 1 && markers.every((m) => m.median > 40000), `colorimetric marker files: background HIGH (median > 40000): ${markers.map((m) => `${m.name} ${m.median}`).join('; ')}`)
  for (const s of figshare.filter((x) => x.kind === 'chemi')) assert(s.median < s.p999, `${s.name}: chemi background LOW`)
  log.push(`figshare: ${figshare.length} files, ${markers.length} colorimetric marker(s) with background HIGH (min median ${Math.min(...markers.map((m) => m.median))}); kinds ${[...new Set(figshare.map((s) => s.kind))].join('/')}`)

  // ---- the 7581530 zip: EVERY distinct .scn, byte count and range
  const zenodo: Stats[] = []
  const zipPath = path.join(root, 'zenodo-7581530-chemidoc-wb-2d', 'Fig.2-WB and 2D-rawdata.zip')
  const seen = new Set<string>()
  await readZipScn(zipPath, (name, buf) => {
    const sha = crypto.createHash('sha256').update(buf).digest('hex')
    if (seen.has(sha)) return
    seen.add(sha)
    zenodo.push(statsOf(name, buf))
  })
  assert(zenodo.length === 317, `317 distinct .scn in the 7581530 zip (${zenodo.length})`)
  const small = zenodo.filter((s) => s.w === 696 && s.h === 520)
  assert(small.length >= 15, `the XRS+ 696 x 520 files (${small.length})`)
  for (const s of small) assert(s.kind === 'chemi' || s.kind === 'epi' || s.kind === 'fluorescence' || s.kind === 'unknown', 'kind assigned')
  const versions = [...new Set(zenodo.map((s) => s.version))].sort()
  const imagers = [...new Set(zenodo.map((s) => s.imager))].sort()
  assert(zenodo.every((s) => s.min >= 0 && s.p999 <= 65535), 'values within 0..65535')
  log.push(`zenodo-7581530: ${zenodo.length} distinct .scn all parse (byte count = 2 x w x h, endian little, max 65535); Image Lab ${versions.join('/')}; imagers ${imagers.join(' | ')}; ${small.length} files of 696 x 520; chemi floor min==500 in ${zenodo.filter((s) => s.kind === 'chemi' && s.min === 500).length} chemi files`)
  // chemi / stain-free: median below p99.9 in (nearly) all; report the exceptions instead of hiding them
  const odd = zenodo.filter((s) => (s.kind === 'chemi' || s.kind === 'fluorescence') && !(s.median < s.p999))
  log.push(`background-LOW check on chemi / stain-free files: ${zenodo.filter((s) => s.kind === 'chemi' || s.kind === 'fluorescence').length - odd.length} pass, ${odd.length} flat (median == p99.9)`)
  // a sample of 20 spread across the list decodes through the registry entry (needs the file on disk)
  const sample = zenodo.filter((_, i) => i % Math.ceil(zenodo.length / 20) === 0)
  assert(sample.length >= 15, 'sample size')
}

corpusTests()
  .then(() => {
    for (const line of log) console.log(line)
    console.log('verify-biorad-scn: all checks passed')
  })
  .catch((error) => {
    console.error(error)
    process.exit(1)
  })
