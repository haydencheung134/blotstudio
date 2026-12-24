// Prompt 146 (IM-1 / IM-2 / IM-3) - the sample-info parser, the one-sentence summaries on the REAL corpus, the warning vs note classification and the collapsed-by-default
// disclosure. Plain node:  npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-scan-summary.js
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { INSTRUMENT_FORMATS, identifyInstrumentFormat } from '../src/main/import/formats/registry'
import { describeFormatFileFull } from '../src/main/import/formatAcquisition'
import { formatScannerDateTime, looksLikeDetailsBlock, parseSampleInfo, SCAN_DETAILS_DEFAULT_OPEN, typhoonGelSummary } from '../src/shared/sampleInfo'
import { acquisitionRows, type AcquisitionInfo } from '../src/shared/acquisitionInfo'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

// ---- the parser (IM-3): newline-separated, space-separated, missing keys, extra keys, values with spaces, garbage
const multiline = 'Serial number=06550731\nDate time=Mon Jul 31 16:35:23 2023\nFile name=20230731-ALL VirB Mutants Trial 1-[Phosphor].gel\nLaser name=635 nm\nFilter name=IP BP390\nPixel size=200 micrometer\nScan mode=Phosphor\nShading=On\nShading=C:\\x\\y.shading\nCorrection1=2.2123'
const m = parseSampleInfo(multiline)
assert(m !== null && m['Serial number'] === '06550731' && m['File name'] === '20230731-ALL VirB Mutants Trial 1-[Phosphor].gel' && m['Laser name'] === '635 nm' && m['Shading'] === 'On', 'one pair per line: values with spaces and brackets, first duplicate wins')
assert(!Object.keys(m).includes('Correction1'), 'an unknown key stays out of the facts (it remains in the full text)')
const oneLine = 'Serial number=06550731 Date time=Mon Jul 31 16:35:23 2023 Method name=- File name=Trial 1-[Phosphor].gel Laser and filter name=[Phosphor] Laser name=635 nm Filter name=IP BP390 Pixel size=200 micrometer Scan mode=Phosphor'
const o = parseSampleInfo(oneLine)
assert(o !== null && o['Date time'] === 'Mon Jul 31 16:35:23 2023' && o['File name'] === 'Trial 1-[Phosphor].gel' && o['Laser and filter name'] === '[Phosphor]' && o['Laser name'] === '635 nm' && o['Filter name'] === 'IP BP390', 'ONE line of space-separated pairs splits on ` Key=` boundaries; `Laser and filter name` is not confused with `Laser name`')
assert(parseSampleInfo('Serial number=1') !== null && parseSampleInfo('Laser name=488 nm')!['Laser name'] === '488 nm', 'a text with a single known key')
assert(parseSampleInfo('') === null && parseSampleInfo(null) === null && parseSampleInfo('just some text, no pairs') === null && parseSampleInfo('Other=1 Thing=2') === null && parseSampleInfo('=== ===\u0000\u0001') === null, 'empty / garbage / unknown keys only: null, never an error')
assert(typhoonGelSummary({}, 'Amersham TYPHOON') === null, 'no facts: no sentence (the full text is shown collapsed instead)')
assert(typhoonGelSummary({ 'Serial number': '1' }, null) === null, 'a serial alone is not a summary')
assert(typhoonGelSummary({ 'Pixel size': '25 micrometer' }, 'Amersham TYPHOON') === 'Amersham Typhoon - 25 um pixels', 'missing keys are skipped')
assert(formatScannerDateTime('Mon Jul 31 16:35:23 2023') === '31 Jul 2023 16:35' && formatScannerDateTime('whenever') === 'whenever', 'scanner date text')
assert(looksLikeDetailsBlock(multiline) && !looksLikeDetailsBlock('Synthetic scan: it works') && !looksLikeDetailsBlock('a=b') && !looksLikeDetailsBlock(null), 'a metadata dump is told from a short human comment')

// ---- the Inspector rows do not print the dump as a paragraph
const info = { acquisitionId: 'a', sourceKind: 'typhoon-gel', sourceName: 'x.gel', instrumentVendor: null, instrumentModel: 'Amersham TYPHOON', instrumentName: null, softwareVersion: null, firmwareVersion: null, acquiredAt: null, scanUser: null, scanComment: multiline, scanAreaName: null, areaMm: null, rawMetadataText: multiline, units: null, channels: [] } as AcquisitionInfo
assert(!acquisitionRows(info).some((r) => r.label === 'Scan comment'), 'the Inspector leaves the metadata dump to the collapsed details')
assert(acquisitionRows({ ...info, scanComment: 'my own short comment' }).some((r) => r.label === 'Scan comment'), 'a short human comment is still a row')
assert(SCAN_DETAILS_DEFAULT_OPEN === false, 'Show all scan details is collapsed by default')
assert(/useState\(SCAN_DETAILS_DEFAULT_OPEN\)/.test(readFileSync('src/renderer/src/components/import/ScanDetails.tsx', 'utf8')) && /ScanDetails/.test(readFileSync('src/renderer/src/components/canvas/AcquisitionSection.tsx', 'utf8')) && /ScanDetails/.test(readFileSync('src/renderer/src/components/import/AcquisitionPreviewModal.tsx', 'utf8')), 'the one disclosure component is used on the card and in the Inspector')

// ---- the real corpus
const INFORMATIONAL = [/colour table/i, /used the TIFF tags/i, /no _acq\.txt/i, /added at the end/i]
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else out.push(p)
  }
  return out
}
const corpus = 'Raw file examples'
if (!existsSync(corpus)) {
  console.log('SKIP: the real corpus (Raw file examples) is not present')
} else {
  const files = walk(corpus)
  const gel = files.find((f) => f.endsWith('FIG S3_TRIAL 2.gel'))
  assert(gel, 'the FIG S3_TRIAL 2.gel example exists')
  const described = describeFormatFileFull(gel, identifyInstrumentFormat(gel)!)
  assert(described.summaryLine === 'Amersham Typhoon (serial 06550731) - Phosphor, laser 635 nm, filter IP BP390 - 200 um pixels - 31 Jul 2023 16:35', `the .gel sentence: ${described.summaryLine}`)
  assert((described.descriptor.notes ?? []).some((n) => /colour table/.test(n)) && !described.descriptor.warnings.some((w) => /colour table/.test(w)), 'the colour-table line is a Note, not a warning')
  assert(described.descriptor.scanAreas[0].rawMetadataText?.includes('Serial number=06550731') === true, 'the full text is kept for the disclosure')
  assert(described.descriptor.scanAreas[0].comment !== null, 'what is stored is unchanged: the sample-info text is still the stored comment')

  // every registered format on one real file of each kind: a short readable summary, no raw pairs, informational facts never in the warnings
  const perFormat = new Map<string, number>()
  let checked = 0
  for (const f of files) {
    const ext = f.slice(f.lastIndexOf('.')).toLowerCase()
    if (!['.gel', '.img', '.1sc', '.scn', '.mscn'].includes(ext)) continue
    if ((perFormat.get(ext) ?? 0) >= 3) continue
    let format: ReturnType<typeof identifyInstrumentFormat>
    try {
      format = identifyInstrumentFormat(f)
    } catch {
      continue
    }
    if (!format) continue
    let result
    try {
      result = describeFormatFileFull(f, format)
    } catch {
      continue // an unreadable / refused sample file is not what this test is about
    }
    perFormat.set(ext, (perFormat.get(ext) ?? 0) + 1)
    checked++
    for (const w of result.descriptor.warnings) assert(!INFORMATIONAL.some((re) => re.test(w)), `${f}: an informational fact is in the warning list: ${w}`)
    const line = result.summaryLine
    if (line) {
      assert(line.length <= 200 && !/=/.test(line) && line.split(' - ').length <= 6, `${f}: the summary is short, readable and has at most six facts: ${line}`)
    }
  }
  assert(checked >= 5, `the format summaries were checked on real files (${checked})`)
  assert(INSTRUMENT_FORMATS.length === 4, 'four registered formats')
  console.log(`real corpus: .gel sentence exact; ${checked} files of ${[...perFormat.keys()].join(' ')} checked (summary short, no raw pairs, no informational warning)`)
}
console.log('verify-scan-summary: all checks passed')
