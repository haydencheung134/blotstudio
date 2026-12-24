// Prompt 129 - READ-ONLY survey of the LI-COR files in the dev-only corpus (test-corpus/) with the EXISTING code only: the safe zip reader, the zip analyser
// (analyseAcquisitionZip), buildLicorDescriptor and readTiffInfo. Nothing is changed or imported; a throw-away database and temp folders are used.
// The five Odyssey M sample zips in "licor raw file examples" are surveyed first as the BASELINE the other files are compared with.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/corpus-licor-survey.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { analyseAcquisitionZip } from '../src/main/import/zipImport'
import { buildLicorDescriptor, parseJavaProperties, type LicorFolderInput } from '../src/main/import/licorReader'
import { listZipEntries, readZipMembers, safeTempName, withZipTempDir } from '../src/main/import/zipReader'
import { readTiffInfo, type TiffInfo } from '../src/main/import/tiffReader'

const PROJECT = path.resolve(__dirname, '..', '..')
const CORPUS = path.join(PROJECT, 'test-corpus')
const BASELINE = path.join(PROJECT, 'licor raw file examples')
const out: string[] = []
const say = (line = ''): void => void out.push(line)

function tiffLine(info: TiffInfo): string {
  const res = info.xResolution !== null ? `${info.xResolution}x${info.yResolution} unit ${info.resolutionUnit}` : 'no resolution'
  const ok = info.decodeSupport.ok ? 'decodable' : `NOT decodable by our reader: ${info.decodeSupport.reason}`
  return `${info.littleEndian ? 'II' : 'MM'}${info.bigTiff ? ' BigTIFF' : ''} ${info.width}x${info.height} ${info.bitsPerSample}-bit sf${info.sampleFormat} spp${info.samplesPerPixel} comp${info.compression} photo${info.photometric ?? '-'} ${info.layout}${info.layout === 'strips' ? ` rps${info.rowsPerStrip}` : ` ${info.tileWidth}x${info.tileHeight}`} ${res}; pixelFormat ${info.pixelFormat ?? 'none'}; ${ok}; make=${info.text.make ?? '-'} model=${info.text.model ?? '-'} software=${info.text.software ?? '-'} artist=${info.text.artist ?? '-'} datetime=${info.text.dateTime ?? '-'}`
}

const dirOf = (name: string): string => (name.includes('/') ? name.slice(0, name.lastIndexOf('/')) : '')
const baseOf = (name: string): string => name.slice(name.lastIndexOf('/') + 1)

async function surveyZip(db: ReturnType<typeof openOrCreateProjectDatabase>, zipPath: string, acqKeysSeen: Map<string, number>): Promise<void> {
  say(`\n### ${path.relative(PROJECT, zipPath).replace(/\\/g, '/')}  (${fs.statSync(zipPath).size} bytes)`)
  let entries
  try {
    entries = await listZipEntries(zipPath)
  } catch (error) {
    say(`  safe zip reader REFUSED: ${error instanceof Error ? error.message : String(error)}`)
    return
  }
  const folders = [...new Set(entries.map((e) => dirOf(e.name)))]
  say(`  entries (${entries.length}); folders: ${folders.map((f) => JSON.stringify(f)).join(', ')}`)
  for (const e of entries) say(`    ${e.name}  ${e.size ?? '?'} bytes`)

  await withZipTempDir(async (dir) => {
    const members = await readZipMembers(
      zipPath,
      (entry) => (/_acq\.txt$/i.test(entry.name) ? 'memory' : /\.tiff?$/i.test(entry.name) ? 'file' : 'skip'),
      { destFor: (entry, index) => path.join(dir, safeTempName(index, entry.name)), memoryCapBytes: 5 * 1024 * 1024 }
    )
    const acqs = members.filter((m) => m.bytes)
    const tiffs = members.filter((m) => m.filePath)
    for (const a of acqs) {
      const props = parseJavaProperties(a.bytes!.toString('utf8'))
      for (const k of props.keys()) acqKeysSeen.set(k, (acqKeysSeen.get(k) ?? 0) + 1)
      say(`  _acq.txt ${a.name}: ${props.size} keys: ${[...props.keys()].join(', ')}`)
      for (const k of ['Instrument', 'InstrumentName', 'SerialNumber', 'AppName', 'AppVersion', 'ImageId', 'ChannelNames', 'Version', 'Software', 'User', 'Comment', 'DateTime', 'ScanDateTime']) {
        if (props.has(k)) say(`      ${k} = ${JSON.stringify(props.get(k))}`)
      }
    }
    if (acqs.length === 0) say('  NO _acq.txt anywhere in this zip')
    for (const t of tiffs) {
      try {
        say(`  TIFF ${t.name}: ${tiffLine(readTiffInfo(t.filePath!))}`)
      } catch (error) {
        say(`  TIFF ${t.name}: readTiffInfo THREW ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    // buildLicorDescriptor called directly, folder by folder, exactly as the analyser does
    const byFolder = new Map<string, LicorFolderInput>()
    for (const e of entries) {
      const folder = dirOf(e.name)
      if (!byFolder.has(folder)) byFolder.set(folder, { folder, acqText: null, tiffs: [] })
      const f = byFolder.get(folder)!
      if (/_acq\.txt$/i.test(e.name)) f.acqText = acqs.find((a) => a.name === e.name)?.bytes?.toString('utf8') ?? null
      else if (/\.tiff?$/i.test(e.name)) f.tiffs.push({ entryName: e.name, fileName: baseOf(e.name), memberPath: e.name })
    }
    const descriptor = buildLicorDescriptor({ source: { path: zipPath, name: path.basename(zipPath), sha256: null, sizeBytes: null }, folders: [...byFolder.values()] })
    say(`  buildLicorDescriptor: ${descriptor.scanAreas.length} scan area(s); instrument ${JSON.stringify(descriptor.instrument)}; warnings: ${descriptor.warnings.length === 0 ? 'none' : ''}`)
    for (const w of descriptor.warnings) say(`      warning: ${w}`)
    for (const a of descriptor.scanAreas) say(`      area ${JSON.stringify(a.name)} channels: ${a.channels.map((c) => `${c.label}(${c.rawLabel})`).join(', ')}`)
  })

  const analysis = await analyseAcquisitionZip(db, zipPath)
  if (analysis.kind === 'acquisition') {
    const p = analysis.preview
    say(`  analyseAcquisitionZip: acquisition, sourceKind ${p.sourceKind}, instrument ${JSON.stringify(p.instrument)}, ${p.areas.length} area(s), ${p.areas.reduce((n, a) => n + a.channels.length, 0)} channel(s)`)
    for (const w of p.warnings) say(`      warning: ${w}`)
    for (const a of p.areas) say(`      area ${JSON.stringify(a.name)}: ${a.channels.map((c) => `${c.label}`).join(', ')}`)
  } else say(`  analyseAcquisitionZip: ${analysis.kind} - ${analysis.message}`)
}

async function main(): Promise<void> {
  await app.whenReady()
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'corpus-survey-'))
  const db = openOrCreateProjectDatabase(work)
  const baselineKeys = new Map<string, number>()
  const corpusKeys = new Map<string, number>()
  say('# LI-COR corpus survey (existing code only, read-only)')
  say('\n## BASELINE: Odyssey M samples (licor raw file examples)')
  if (fs.existsSync(BASELINE)) for (const f of fs.readdirSync(BASELINE).filter((n) => /\.zip$/i.test(n)).sort()) await surveyZip(db, path.join(BASELINE, f), baselineKeys)
  else say('(absent)')
  for (const sub of ['mendeley-vwcy56z5jh', 'mendeley-nszt95sk4j']) {
    say(`\n## ${sub}`)
    for (const f of fs.readdirSync(path.join(CORPUS, sub)).filter((n) => /\.zip$/i.test(n)).sort()) await surveyZip(db, path.join(CORPUS, sub, f), corpusKeys)
  }
  say('\n## zenodo-6974577 loose TIFF files (read by readTiffInfo only)')
  for (const f of fs.readdirSync(path.join(CORPUS, 'zenodo-6974577')).filter((n) => /\.tiff?$/i.test(n)).sort()) {
    try {
      say(`  ${f}: ${tiffLine(readTiffInfo(path.join(CORPUS, 'zenodo-6974577', f)))}`)
    } catch (error) {
      say(`  ${f}: readTiffInfo THREW ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  say('\n## _acq.txt keys: baseline vs corpus')
  const base = new Set(baselineKeys.keys())
  const corp = new Set(corpusKeys.keys())
  say(`  baseline keys (${base.size}): ${[...base].sort().join(', ')}`)
  say(`  corpus keys (${corp.size}): ${[...corp].sort().join(', ')}`)
  say(`  in corpus but not baseline: ${[...corp].filter((k) => !base.has(k)).sort().join(', ') || '(none)'}`)
  say(`  in baseline but not corpus: ${[...base].filter((k) => !corp.has(k)).sort().join(', ') || '(none)'}`)
  db.close()
  fs.rmSync(work, { recursive: true, force: true })
  fs.writeFileSync(path.join(PROJECT, 'test-corpus', '_licor-survey-output.txt'), out.join('\n') + '\n')
  console.log(out.join('\n'))
}

main()
  .then(() => app.exit(0))
  .catch((error) => {
    console.error(error)
    app.exit(1)
  })
