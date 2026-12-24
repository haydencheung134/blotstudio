// Prompt 137 (§8.2.6 rev 244 items 2-3) - the Typhoon `.img` + `.inf` reader and the real-file CONFIRMATION of the `.gel` reader. Plain node.
//  * pure tests: the .inf parser (CRLF / LF, missing keys, wrong sizes, absurd sizes, X != Y, L missing / <= 0, other encodings), big-endian decode of hand-built samples
//    (L = 5 and L = 3), the pair resolution (either file, lone halves, case-insensitive stems);
//  * corpus tests over "Raw file examples/typhoon" (skipped with a printed notice when absent): 9 `.gel` + `.img` pairs decoded through the registry and compared
//    (median relative difference < 0.1 %, 99th percentile < 2 % where the .gel's stored value > 300, no non-finite, same dimensions); the same-scan `.tif` ~ 0.65535 x the
//    `.img` linear value; all 11 `.img` sizes equal w x h x 2; all 10 `.gel` files describe / decode without refusal.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-typhoon-img.js
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { identifyInstrumentFormat, formatById } from '../src/main/import/formats/registry'
import { parseInf, resolvePair, TYPHOON_IMG, validateInf } from '../src/main/import/formats/typhoonImg'
import { FormatRefusal } from '../src/main/import/formats/types'
import { TYPHOON_GEL } from '../src/main/import/formats/typhoonGel'
import { decodeTiffBuffer } from '../src/main/import/tiffReader'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const log: string[] = []

function infText(over: Partial<Record<string, string>> = {}, eol = '\r\n'): string {
  const base = ['FLA_IMAGE_FILE', 'scan.img', '', '100', '100', '16', '4', '3', '1', '5', 'Mon Aug 28 13:43:57 2023', '1693223037', '', 'Amersham Typhoon', '', '*** more info ***', '42', 'S,RangeLow=14', 'S,LaserAndFilter=[Cy3]', 'S,LaserName=532 nm', 'S,SerialNumber=16350865', 'S,FirmwareVersion=303', 'S,Software=Amersham Typhoon Scanner Control Software 2.0.0.6', 'H,SignalProcess2=Log']
  const idx: Record<string, number> = { px: 3, py: 4, bits: 5, w: 6, h: 7, L: 9, epoch: 11 }
  for (const [k, v] of Object.entries(over)) if (v !== undefined && k in idx) base[idx[k]] = v
  if (over.encoding !== undefined) base[base.length - 1] = `H,SignalProcess2=${over.encoding}`
  if (over.first !== undefined) base[0] = over.first
  return base.join(eol) + eol
}
function refusal(fn: () => void): string | null {
  try {
    fn()
    return null
  } catch (error) {
    if (error instanceof FormatRefusal) return error.message
    throw error
  }
}

// ---- parser
const ok = parseInf(infText())!
assert(ok.width === 4 && ok.height === 3 && ok.bits === 16 && ok.latitude === 5 && ok.pixelSizeX === 100 && ok.epoch === 1693223037 && ok.instrumentName === 'Amersham Typhoon', 'fields by their 0-based lines')
assert(JSON.stringify(parseInf(infText({}, '\n')!) ) === JSON.stringify(ok), 'CRLF and LF parse identically')
assert(parseInf(infText({ first: 'SOMETHING_ELSE' })) === null && parseInf('') === null, 'an .inf whose first line is not FLA_IMAGE_FILE is not this format')
assert(ok.entries.some((e) => e.key === 'LaserAndFilter' && e.value === '[Cy3]'), 'S, / H, entries are read')
validateInf(ok, 4 * 3 * 2)
assert(refusal(() => validateInf(parseInf(infText({ bits: '8' }))!, 24))?.includes('only 16-bit') === true, 'bits != 16 is refused')
assert(refusal(() => validateInf(parseInf(infText({ w: '', h: '3' }))!, 24)) !== null && refusal(() => validateInf(parseInf(infText({ w: '4', h: '-1' }))!, 24)) !== null && refusal(() => validateInf(parseInf(infText({ w: '999999999', h: '3' }))!, 24)) !== null, 'missing / negative / absurd sizes are refused')
assert(refusal(() => validateInf(ok, 25))?.includes('does not match') === true, 'a .img of the wrong byte length is refused')
assert(refusal(() => validateInf(parseInf(infText({ L: '' }))!, 24)) !== null && refusal(() => validateInf(parseInf(infText({ L: '0' }))!, 24)) !== null && refusal(() => validateInf(parseInf(infText({ L: '-2' }))!, 24)) !== null, 'L missing or <= 0 is refused')
assert(refusal(() => validateInf(parseInf(infText({ px: '100', py: '50' }))!, 24))?.includes('different X and Y') === true, 'X and Y pixel sizes that disagree are refused')
assert(refusal(() => validateInf(parseInf(infText({ encoding: 'Off' }))!, 24))?.includes('SignalProcess2=Off') === true, 'an encoding other than Log is refused, never guessed')

// ---- decode of hand-built data (big-endian, L = 5 and L = 3), and the pair resolution
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-typhoon-'))
try {
  const write = (name: string, data: Buffer | string): string => {
    const p = path.join(dir, name)
    fs.writeFileSync(p, data)
    return p
  }
  const stored = [0, 1, 255, 256, 32768, 65535, 12345, 54321, 1000, 2000, 3000, 65534]
  const img = Buffer.alloc(24)
  stored.forEach((v, i) => img.writeUInt16BE(v, i * 2))
  const imgPath = write('Scan One-[Cy3].img', img)
  const infPath = write('SCAN ONE-[CY3].INF', infText()) // different case of the stem and extension
  assert(resolvePair(imgPath).inf === infPath && resolvePair(infPath).img === imgPath, 'the pair resolves from either file, case-insensitively')
  assert(identifyInstrumentFormat(imgPath)?.id === 'typhoon-img' && identifyInstrumentFormat(infPath)?.id === 'typhoon-img', 'the registry claims both halves')
  const decoded = TYPHOON_IMG.decode(imgPath)
  assert(decoded.width === 4 && decoded.height === 3 && decoded.nonFinite === 0, 'dimensions from the .inf')
  stored.forEach((v, i) => assert(decoded.data[i] === Math.fround(10 ** ((5 * v) / 65535)), `big-endian value ${v} -> 10^(5 x v / 65535)`))
  assert(decoded.data[0] === 1 && decoded.data[5] === Math.fround(1e5), 'stored 0 -> 1 and stored 65535 -> 1e5 for L = 5')
  assert(TYPHOON_IMG.decode(infPath).data[7] === decoded.data[7], 'decoding via the .inf gives the same image')
  const infL3 = write('Scan Three-[Cy5].inf', infText({ L: '3' }))
  write('Scan Three-[Cy5].img', img)
  assert(TYPHOON_IMG.decode(infL3).data[5] === Math.fround(1e3) && TYPHOON_IMG.decode(infL3).data[4] === Math.fround(10 ** ((3 * 32768) / 65535)), 'L other than 5 decodes with its own L')
  const desc = TYPHOON_IMG.describe(imgPath)
  assert(desc.width === 4 && desc.pixelFormat === 'float' && desc.resolution !== null && Math.abs(desc.resolution.x - 10) < 1e-12, 'resolution = 1000 / 100 um = 10 px per mm')
  assert(desc.acquiredAt === '2023-08-28T11:43:57Z', `acquiredAt from the unix epoch, true UTC with Z (${desc.acquiredAt})`)
  assert(desc.instrument?.model === 'Amersham Typhoon' && desc.instrument.name === '16350865' && desc.instrument.firmwareVersion === '303' && /2\.0\.0\.6/.test(desc.instrument.softwareVersion ?? '') && desc.instrument.vendor === null, 'instrument: model, serial, firmware, software; no vendor invented')
  assert(desc.channel?.label === 'Cy3' && desc.channel.kind === 'fluorescence' && desc.channel.wavelengthEx === 532 && desc.channel.colorHint === '#00ff00', 'channel: Cy3, fluorescence, 532 nm, green')
  assert(desc.summaryLine === 'Typhoon image - Cy3 - 4 x 3 @ 100 um - 1 image' && desc.memberPath === imgPath, 'the preview card line, and the member is the .img')
  assert(TYPHOON_IMG.describe(infPath).memberPath === imgPath, 'picking the .inf stores the .img')
  assert(desc.rawMetadataText.includes('S,LaserAndFilter=[Cy3]') && desc.rawMetadataText.includes('H,SignalProcess2=Log'), 'raw metadata = the S, / H, lines')
  // lone halves and foreign files
  const lone = write('Lonely.img', img)
  assert(refusal(() => TYPHOON_IMG.describe(lone)) === 'This .img needs its .inf file in the same folder.', 'a lone .img says exactly what is missing')
  const loneInf = write('Other.inf', infText())
  assert(refusal(() => TYPHOON_IMG.describe(loneInf))?.includes('needs its .img') === true, 'a lone .inf too')
  write('Foreign.inf', 'just some text file\r\n')
  const foreignImg = write('Foreign.img', img)
  assert(identifyInstrumentFormat(foreignImg) === null && identifyInstrumentFormat(path.join(dir, 'Foreign.inf')) === null, 'an .img whose sibling .inf is not FLA_IMAGE_FILE is not this format')
  assert(formatById('typhoon-img') === TYPHOON_IMG && TYPHOON_IMG.confidence === 'CONFIRMED', 'registered')
  assert(TYPHOON_IMG.companionFiles?.(imgPath)[0] === infPath, 'the .inf is the companion of the .img')
} finally {
  fs.rmSync(dir, { recursive: true, force: true })
}

// ---- corpus
function listFiles(root: string): string[] {
  const out: string[] = []
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const full = path.join(root, entry.name)
    if (entry.isDirectory()) out.push(...listFiles(full))
    else out.push(full)
  }
  return out
}
const corpus = path.join(process.cwd(), 'Raw file examples', 'typhoon')
if (!fs.existsSync(corpus)) {
  console.log('SKIP: "Raw file examples/typhoon" is absent, the corpus tests did not run')
} else {
  const all = listFiles(corpus)
  const byExt = (ext: string): string[] => all.filter((f) => f.toLowerCase().endsWith(`.${ext}`))
  const imgs = byExt('img')
  const gels = byExt('gel')
  assert(imgs.length === 11 && byExt('inf').length === 11, `11 .img + 11 .inf pairs (${imgs.length})`)
  assert(gels.length === 10, `10 .gel files (${gels.length})`)

  // all 11 .img sizes = w x h x 2 (validated by the reader's own refusal rule), and every pair decodes
  let largestDiscrepancy = 0
  let pairs = 0
  for (const img of imgs) {
    const description = TYPHOON_IMG.describe(img) // throws on any inconsistency
    assert(fs.statSync(img).size === description.width * description.height * 2, `${path.basename(img)}: size = w x h x 2`)
    const a = TYPHOON_IMG.decode(img)
    assert(a.nonFinite === 0 && a.data.every((v) => Number.isFinite(v)), `${path.basename(img)}: no non-finite values`)
    assert(description.acquiredAt !== null && description.channel?.label !== undefined && /^Amersham Typhoon$/i.test(description.instrument?.model ?? ''), `${path.basename(img)}: instrument, channel and time`)

    const stem = img.slice(0, -4)
    const gel = [stem + '.gel', stem + '.GEL'].find((p) => fs.existsSync(p))
    if (gel) {
      pairs++
      const g = TYPHOON_GEL.decode(gel)
      assert(g.width === a.width && g.height === a.height, `${path.basename(img)}: the .gel has identical dimensions`)
      assert(g.nonFinite === 0, `${path.basename(gel)}: no non-finite values`)
      // the .gel's stored value = sqrt(linear / scale): recover it from the file itself
      const gelInfo = TYPHOON_GEL.describe(gel)
      const scaleMatch = /Scale: \d+\/\d+ \(([^)]+)\)/.exec(gelInfo.rawMetadataText)
      assert(scaleMatch !== null, 'the .gel scale is in its metadata')
      const scale = Number(scaleMatch[1])
      const rel: number[] = []
      for (let i = 0; i < g.data.length; i++) {
        const storedGel = Math.sqrt(g.data[i] / scale)
        if (storedGel > 300) rel.push(Math.abs(a.data[i] - g.data[i]) / g.data[i])
      }
      rel.sort((x, y) => x - y)
      const median = rel[Math.floor(rel.length / 2)]
      const p99 = rel[Math.floor(rel.length * 0.99)]
      largestDiscrepancy = Math.max(largestDiscrepancy, rel[rel.length - 1] ?? 0)
      assert(rel.length > 1000, `${path.basename(img)}: enough pixels above 300 (${rel.length})`)
      assert(median < 0.001, `${path.basename(img)}: median relative .img-vs-.gel difference ${median} < 0.1 %`)
      assert(p99 < 0.02, `${path.basename(img)}: 99th percentile ${p99} < 2 %`)
    }
    // the same-scan .tif is plain linear, ~ 0.65535 x the .img linear value
    const tif = [stem + '.tif', stem + '.TIF'].find((p) => fs.existsSync(p))
    if (tif) {
      const t = decodeTiffBuffer(fs.readFileSync(tif))
      assert(t.width === a.width && t.height === a.height, `${path.basename(tif)}: same size`)
      const ratios: number[] = []
      for (let i = 0; i < t.data.length; i += 7) if (t.data[i] > 300) ratios.push(t.data[i] / a.data[i])
      ratios.sort((x, y) => x - y)
      const medianRatio = ratios[Math.floor(ratios.length / 2)]
      assert(ratios.length > 200 && Math.abs(medianRatio / 0.65535 - 1) < 0.005, `${path.basename(tif)}: .tif / .img median ratio ${medianRatio} = 0.65535 within 0.5 %`)
    }
  }
  assert(pairs === 9, `9 .gel + .img pairs compared (${pairs})`)

  // all 10 .gel files describe / decode without refusal (including FIG S3_TRIAL 2.gel)
  for (const gel of gels) {
    const d = TYPHOON_GEL.describe(gel)
    const dec = TYPHOON_GEL.decode(gel)
    assert(d.width === dec.width && dec.nonFinite === 0 && d.pixelFormat === 'float', `${path.basename(gel)}: describe / decode without refusal`)
  }
  log.push(`corpus: ${imgs.length} .img sizes OK, ${pairs} .img-vs-.gel pairs (median < 0.1 %, p99 < 2 % above 300; largest single-pixel relative difference ${largestDiscrepancy.toFixed(4)}), same-scan .tif ratio, ${gels.length} .gel decode`)
}
for (const line of log) console.log(line)
console.log('verify-typhoon-img: all checks passed')
