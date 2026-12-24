// Prompt 140 (§8.2.5.9) - LI-COR Odyssey CLx / Image Studio zips (`<ImageId>_700.TIF`, `_800.TIF`) become importable. Electron (the zip analysis needs a library).
//  * pure: bare-wavelength names (CLx) next to the Odyssey M names, recognition ONLY beside `<ImageId>_acq.txt`, the TimeStamp -> ISO conversion in the named IANA zone (either side of a
//    US daylight-saving change, the samples' America/Chicago, other zones, unknown / missing zone), colours, no wavelengths, no window, a mixed-name folder, a missing channel TIFF,
//    the card line, the Empiria sidecar note, the zip-of-zips message (hand-built zips);
//  * corpus ("Raw file examples/licor", skipped with a printed notice when absent): all 20 real CLx folders (6 Empiria zips + the 10 zips inside the Mendeley zip-of-zips, extracted
//    to a temp folder for the test - the app never recurses): descriptor, ISO time with offset, instrument Odyssey CLx, IFD 0 of every channel decodes to finite values of the stated size;
//  * end to end: `HKP Validation.zip` through the real import into a temp library.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-clx.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { redo, undo } from '../src/main/db/mutate'
import { importFiles } from '../src/main/import/importPipeline'
import { analyseAcquisitionZip, commitAcquisitionZip } from '../src/main/import/zipImport'
import { buildLicorDescriptor, clxAcquiredAt, clxSummaryLine, localTimeToIso, parseAnyChannelName, parseClxChannelFileName, parseClxChannelName, parseLicorChannelFileName, parseLicorChannelName } from '../src/main/import/licorReader'
import { decodeTiffBuffer, encodeFloat32Tiff, readTiffInfo } from '../src/main/import/tiffReader'
import { listZipEntries, readZipMembers } from '../src/main/import/zipReader'
import { resolveChannelColor } from '../src/shared/acquisitionColors'
import { describeZipListing } from '../src/shared/zipHint'
import { buildZip } from './helpers/zipBuilder'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const log: string[] = []

const CLX_ACQ = (over: Record<string, string> = {}): string =>
  Object.entries({
    '#Properties Updated': '',
    ImageId: '0000466_02',
    InstrumentModel: 'Odyssey CLx',
    InstrumentName: 'CLX-1202',
    InstrumentVersion: '1.0.11',
    TimeStamp: '2016, 8, 23, 12, 27, 17, 321',
    AcquireTimeZoneId: 'America/Chicago',
    ChannelNames: '700, 800',
    '700_ChannelSettings': '504, 18705, 22807, 7818, 255, 0, 0',
    '800_ChannelSettings': '504, 15960, 21162, 4761, 0, 255, 0',
    X: '1.5',
    Y: '2.5',
    Width: '90.0',
    Height: '70.0',
    Remarks: 'Revert\\: a test',
    ...over
  })
    .map(([k, v]) => (k.startsWith('#') ? k : `${k}=${v}`))
    .join('\n')
const folderOf = (names: string[], acqText: string | null, analysis: string[] = []): { folder: string; acqText: string | null; tiffs: Array<{ entryName: string; fileName: string; memberPath: string }>; analysisFiles: string[] } => ({
  folder: '0000466_02',
  acqText,
  tiffs: names.map((n) => ({ entryName: `0000466_02/${n}`, fileName: n, memberPath: `0000466_02/${n}` })),
  analysisFiles: analysis
})
const src = { path: 'x.zip', name: 'x.zip', sha256: null, sizeBytes: null }

function pureChecks(): void {
  // ---- names
  assert(parseClxChannelName('700')?.label === '700' && parseClxChannelName('700')?.rawLabel === '700' && parseClxChannelName('700')?.excitation === null && parseClxChannelName('800')?.family === 'clx', 'a bare wavelength is a CLx name: rawLabel = label = the digits, no excitation / emission')
  assert(parseClxChannelName('70') === null && parseClxChannelName('685Ex-720Em') === null && parseClxChannelName('Epi') === null && parseLicorChannelName('700') === null, 'the two families do not overlap')
  assert(parseAnyChannelName('685Ex-720Em')?.family === 'odyssey-m' && parseAnyChannelName('800')?.family === 'clx', 'either family is read')
  assert(parseClxChannelFileName('0000466_02_700.TIF')?.imageId === '0000466_02' && parseClxChannelFileName('0000466_02_800.tif')?.rawLabel === '800', 'CLx file name: ImageId + wavelength')
  assert(parseClxChannelFileName('0000466_02_TH.jpg') === null && parseClxChannelFileName('0000466_02_acq.txt') === null && parseClxChannelFileName('0000466_02_lane.txt') === null && parseLicorChannelFileName('0000466_02_700.TIF') === null, 'thumbnails, the acq and sidecars are not channel files; an Odyssey M parser leaves CLx names alone')

  // ---- time conversion (month ZERO-based, seconds precision, the last field ignored, the offset in force on that date)
  assert(localTimeToIso(2016, 8, 23, 12, 27, 17, 'America/Chicago') === '2016-09-23T12:27:17-05:00', 'the samples: 2016, 8, 23 12:27:17 America/Chicago = 23 September, CDT -05:00')
  assert(localTimeToIso(2017, 0, 16, 14, 8, 3, 'America/Chicago') === '2017-01-16T14:08:03-06:00', 'January: CST -06:00')
  // US daylight saving 2017: starts Sunday 12 March 02:00, ends Sunday 5 November 02:00
  assert(localTimeToIso(2017, 2, 11, 12, 0, 0, 'America/Chicago') === '2017-03-11T12:00:00-06:00' && localTimeToIso(2017, 2, 12, 12, 0, 0, 'America/Chicago') === '2017-03-12T12:00:00-05:00', 'either side of the spring change (11 / 12 March 2017)')
  assert(localTimeToIso(2017, 10, 4, 12, 0, 0, 'America/Chicago') === '2017-11-04T12:00:00-05:00' && localTimeToIso(2017, 10, 5, 12, 0, 0, 'America/Chicago') === '2017-11-05T12:00:00-06:00', 'either side of the autumn change (4 / 5 November 2017)')
  assert(localTimeToIso(2017, 2, 12, 3, 30, 0, 'America/Chicago') === '2017-03-12T03:30:00-05:00' && localTimeToIso(2017, 2, 12, 1, 30, 0, 'America/Chicago') === '2017-03-12T01:30:00-06:00', 'the hours around the change itself')
  assert(localTimeToIso(2016, 6, 1, 9, 5, 0, 'Europe/London') === '2016-07-01T09:05:00+01:00' && localTimeToIso(2016, 0, 1, 9, 5, 0, 'Europe/London') === '2016-01-01T09:05:00+00:00' && localTimeToIso(2016, 6, 1, 9, 5, 0, 'Asia/Kolkata') === '2016-07-01T09:05:00+05:30', 'other zones, including a half-hour offset')
  assert(localTimeToIso(2016, 6, 1, 9, 5, 0, 'Not/AZone') === null && localTimeToIso(2016, 12, 1, 0, 0, 0, 'America/Chicago') === null && localTimeToIso(2016, 1, 32, 0, 0, 0, 'America/Chicago') === null, 'unknown zone / impossible fields: null, never guessed')
  const t = clxAcquiredAt('2016, 8, 23, 12, 27, 17, 321', 'America/Chicago')
  assert(t.iso === '2016-09-23T12:27:17-05:00' && t.warning === null, 'the last (millisecond-like) field is ignored')
  assert(clxAcquiredAt('2016, 8, 23, 12, 27, 17, 321', undefined).iso === null && /AcquireTimeZoneId/.test(clxAcquiredAt('2016, 8, 23, 12, 27, 17, 321', undefined).warning ?? ''), 'a missing zone: null + a warning')
  assert(clxAcquiredAt('2016, 8, 23, 12, 27, 17, 321', 'Nowhere/Land').iso === null && /not known/.test(clxAcquiredAt('2016, 8, 23, 12, 27, 17, 321', 'Nowhere/Land').warning ?? ''), 'an unknown zone: null + a warning')
  assert(clxAcquiredAt(undefined, 'America/Chicago').iso === null && clxAcquiredAt('garbage', 'America/Chicago').iso === null, 'a missing / unreadable TimeStamp: null')

  // ---- the descriptor of a CLx folder
  const tiffFallback = (): { vendor: string | null; model: string | null; name: string | null; software: string | null } => ({ vendor: null, model: null, name: null, software: 'Image Studio 5.2.5' })
  const d = buildLicorDescriptor({ source: src, folders: [folderOf(['0000466_02_700.TIF', '0000466_02_800.TIF', '0000466_02_TH.jpg'], CLX_ACQ(), ['lane', 'shape', 'west'])], tiffFallback })
  const area = d.scanAreas[0]
  assert(d.scanAreas.length === 1 && area.name === '0000466_02' && area.channels.map((c) => c.label).join() === '700,800' && area.channels.map((c) => c.rawLabel).join() === '700,800', 'one area, channels 700, 800 in ChannelNames order')
  assert(area.channels.every((c) => c.wavelengthEx === undefined && c.wavelengthEm === undefined && c.kind === 'fluorescence' && c.displayWindow === null), 'no wavelength is invented and no display window is taken (lut numbers are ignored)')
  assert(area.channels.map((c) => resolveChannelColor(c)).join() === '#ff0000,#00ff00', 'colours from the _ChannelSettings R,G,B: 700 red, 800 green')
  assert(d.acquiredAt === '2016-09-23T12:27:17-05:00' && area.acquiredAt === '2016-09-23T12:27:17-05:00', 'acquisition time from TimeStamp in America/Chicago')
  assert(d.instrument?.vendor === 'LI-COR' && d.instrument.model === 'Odyssey CLx' && d.instrument.name === 'CLX-1202' && d.instrument.firmwareVersion === '1.0.11' && d.instrument.softwareVersion === 'Image Studio 5.2.5', 'instrument: vendor, model, name, firmware, software from TIFF tag 305')
  assert(area.comment === 'Revert: a test' && area.areaMm?.w === 90 && d.sourceKind === 'licor-zip', 'remarks, area in mm, sourceKind licor-zip')
  assert(d.analysisNames?.join() === 'lane,shape,west', 'the Empiria sidecars are named, not imported')
  assert(clxSummaryLine(d) === 'LI-COR Odyssey CLx - 0000466_02 - 2 channels (700, 800) - will create 1 image set', `the card line (${clxSummaryLine(d)})`)
  // no colour hint (0,0,0) falls through to the wavelength default
  const z = buildLicorDescriptor({ source: src, folders: [folderOf(['0000466_02_700.TIF', '0000466_02_800.TIF'], CLX_ACQ({ '700_ChannelSettings': '550, 1, 2, 0, 0, 0, 0', '800_ChannelSettings': '550, 1, 2, 0, 0, 0, 0' }))] })
  assert(z.scanAreas[0].channels.map((c) => resolveChannelColor(c)).join() === '#ff0000,#00ff00', 'R,G,B = 0,0,0 is no hint: the wavelength default (700 red, 800 green)')
  // a missing channel TIFF: warning + a single image
  const one = buildLicorDescriptor({ source: src, folders: [folderOf(['0000466_02_700.TIF'], CLX_ACQ())] })
  assert(one.scanAreas[0].channels.length === 1 && one.warnings.some((w) => /list channel 800, but its TIFF is not in the zip/.test(w)), 'a 700-only folder: warning, ONE channel')
  assert(clxSummaryLine(one) === 'LI-COR Odyssey CLx - 0000466_02 - 1 channel (700) - will create 1 image', `700-only card line (${clxSummaryLine(one)})`)
  // a missing / unknown zone
  const nz = buildLicorDescriptor({ source: src, folders: [folderOf(['0000466_02_700.TIF'], CLX_ACQ({ AcquireTimeZoneId: 'Nowhere/Land' }))] })
  assert(nz.acquiredAt === null && nz.warnings.some((w) => /not known/.test(w)), 'unknown zone: acquiredAt null + a warning')
  // a folder mixing both name families is read as Odyssey M; the CLx names are reported as skipped
  const mixed = buildLicorDescriptor({
    source: src,
    folders: [folderOf(['0000466_02_685Ex-720Em.TIF', '0000466_02_700.TIF'], CLX_ACQ({ ChannelNames: '685Ex-720Em, 700' }))]
  })
  assert(mixed.scanAreas[0].channels.length === 1 && mixed.scanAreas[0].channels[0].rawLabel === '685Ex-720Em' && mixed.warnings.some((w) => /0000466_02_700\.TIF was skipped/.test(w)), 'a mixed folder: read as Odyssey M, the CLx name reported as skipped')
  assert(clxSummaryLine(mixed) === null, 'an Odyssey M area has no CLx card line')

  // ---- the listing hint
  assert(describeZipListing(['a_01/', 'a_01/a_01_700.TIF', 'a_01/a_01_800.TIF', 'a_01/a_01_acq.txt', 'a_01/a_01_TH.jpg'])?.text === 'Odyssey CLx scan, 1 area' && describeZipListing(['a_01/a_01_700.TIF', 'b_02/b_02_700.TIF', 'a_01/a_01_acq.txt', 'b_02/b_02_acq.txt'])?.text === 'Odyssey CLx scan, 2 areas', 'the listing hint for a CLx zip')
  assert(describeZipListing(['x_700.TIF', 'x_800.TIF'])?.text === '2 images', 'bare-wavelength TIFFs without an _acq.txt are just images')
}

async function corpusAndEndToEnd(): Promise<void> {
  const base = path.join(process.cwd(), 'Raw file examples', 'licor')
  if (!fs.existsSync(base)) {
    console.log('SKIP: "Raw file examples/licor" is absent, the corpus and end-to-end tests did not run')
    return
  }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-clx-'))
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-clx-work-'))
  const db = openOrCreateProjectDatabase(root)
  try {
    const empiria = path.join(base, 'empiria-sample-zips')
    const zips: string[] = fs.readdirSync(empiria).filter((f) => f.endsWith('.zip')).map((f) => path.join(empiria, f))
    const outer = path.join(base, 'mendeley-vwcy56z5jh', fs.readdirSync(path.join(base, 'mendeley-vwcy56z5jh')).find((f) => f.endsWith('.zip'))!)
    const innerDir = path.join(work, 'mendeley')
    fs.mkdirSync(innerDir)
    await readZipMembers(outer, (e) => (e.name.endsWith('.zip') ? 'file' : 'skip'), { destFor: (_e, i) => path.join(innerDir, `${i}.zip`), limits: { maxEntries: 2000, maxTotalUncompressedBytes: 8 * 1024 ** 3 } })
    const inner = fs.readdirSync(innerDir).map((f) => path.join(innerDir, f))
    assert(zips.length === 6 && inner.length === 10, `6 Empiria + 10 Mendeley zips (${zips.length} + ${inner.length})`)

    // ---- the zip of zips: nothing imported, the plain message
    const outerAnalysis = await analyseAcquisitionZip(db, outer)
    assert(outerAnalysis.kind === 'none' && outerAnalysis.message.endsWith('.zip contains 10 zip files - import them one at a time.'), `the Mendeley outer zip: ${outerAnalysis.kind === 'none' ? outerAnalysis.message : outerAnalysis.kind}`)
    const viaImport = await importFiles(db, [outer], {})
    assert(viaImport[0].status === 'rejected' && (viaImport[0] as { reason: string }).reason.includes('contains 10 zip files - import them one at a time.'), 'through the real import path it is rejected with that message')

    // ---- every real CLx folder
    let folders = 0
    let singles = 0
    let withNote = 0
    let nanCorners = 0
    const offsets = new Set<string>()
    for (const zip of [...zips, ...inner]) {
      const a = await analyseAcquisitionZip(db, zip)
      assert(a.kind === 'acquisition', `${path.basename(zip)}: acquisition (${a.kind === 'none' || a.kind === 'refused' ? a.message : ''})`)
      const p = a.preview
      assert(p.sourceKind === 'licor-zip' && p.instrument?.vendor === 'LI-COR' && p.instrument.model === 'Odyssey CLx' && /^CLX-\d+$/.test(p.instrument.name ?? ''), `${path.basename(zip)}: instrument LI-COR Odyssey CLx ${p.instrument?.name}`)
      for (const area of p.areas) {
        folders++
        assert(area.acquiredAt !== null && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/.test(area.acquiredAt), `${path.basename(zip)} / ${area.name}: ISO time with offset (${area.acquiredAt})`)
        offsets.add(area.acquiredAt.slice(-6))
        assert(area.channels.length >= 1 && area.channels.length <= 2 && area.channels.every((c) => /^(700|800)$/.test(c.label) && c.label === c.rawLabel), `${area.name}: channels ${area.channels.map((c) => c.label).join(', ')}`)
        if (area.channels.length === 1) singles++
        assert(area.channels.every((c) => c.status === 'new' || c.status === 'existing'), 'statuses')
      }
      if (p.analysisNote) {
        withNote++
        assert(/^Analysis files not imported: (lane|shape|west)(, (lane|shape|west))*$/.test(p.analysisNote), `${path.basename(zip)}: ${p.analysisNote}`)
      }
      assert(p.summaryLine !== undefined && (p.areas.length > 1 ? /^LI-COR Odyssey CLx - \d+ scan areas$/.test(p.summaryLine) : /^LI-COR Odyssey CLx - \S+ - \d channels? \((700|800)(, 800)?\) - will create 1 image( set)?$/.test(p.summaryLine)), `${path.basename(zip)}: card line (${p.summaryLine})`)
      // IFD 0 of every channel decodes to finite values of the stated size
      const entries = await listZipEntries(zip)
      const tiffEntries = entries.filter((e) => /_(700|800)\.tif$/i.test(e.name))
      const extracted = await readZipMembers(zip, (e) => (tiffEntries.some((t) => t.name === e.name) ? 'file' : 'skip'), { destFor: (_e, i) => path.join(work, `t-${path.basename(zip)}-${i}.tif`) })
      assert(extracted.length === tiffEntries.length && extracted.length > 0, `${path.basename(zip)}: channel TIFFs extracted`)
      for (const member of extracted) {
        const info = readTiffInfo(member.filePath as string)
        const decoded = decodeTiffBuffer(fs.readFileSync(member.filePath as string))
        // IFD 0 decodes at the stated size. Some CLx scans carry NaN-filled corners (the scan was rotated in Image Studio: `ImageModifications=Free Rotate ...`): those are real,
        // counted by the decoder and handled by the app (shown black, excluded from the statistics and from quantification, Prompt 133); everything else must be finite
        assert(decoded.width === info.width && decoded.height === info.height && decoded.data.length === info.width * info.height, `${member.name}: IFD 0 decodes to ${info.width} x ${info.height} values`)
        let nonFinite = 0
        let min = Infinity
        for (let i = 0; i < decoded.data.length; i++) {
          const v = decoded.data[i]
          if (!Number.isFinite(v)) nonFinite++
          else if (v < min) min = v
        }
        assert(nonFinite === decoded.nonFinite && nonFinite < decoded.data.length * 0.25 && Number.isFinite(min) && min >= 0, `${member.name}: ${nonFinite} non-finite of ${decoded.data.length} (rotation corners), every other value finite and >= 0 (min ${min})`)
        nanCorners += nonFinite > 0 ? 1 : 0
      }
      fs.rmSync(path.join(work, 'x'), { force: true })
    }
    assert(folders === 20, `20 real CLx folders (${folders})`)
    assert(singles === 2, `the two 700-only folders give ONE channel (${singles})`)
    assert(withNote >= 5, `the zips with Empiria analysis sidecars carry the muted note (${withNote})`)
    assert([...offsets].every((o) => o === '-05:00' || o === '-06:00'), `Chicago offsets only (${[...offsets].join(', ')})`)
    log.push(`corpus: ${withNote} zips carry analysis sidecars (noted, never imported); ${nanCorners} channel TIFFs have NaN-filled corners (rotated scans), all handled; ${folders} CLx folders (${folders - singles} two-channel, ${singles} 700-only), offsets ${[...offsets].join(' / ')}; the outer zip says "contains 10 zip files"`)

    // ---- end to end: HKP Validation.zip
    const hkp = path.join(empiria, 'HKP Validation.zip')
    const results = await importFiles(db, [hkp], {})
    assert(results[0].status === 'acquisition', 'HKP Validation.zip is offered on the card')
    const preview = (results[0] as Extract<(typeof results)[number], { status: 'acquisition' }>).preview
    assert(preview.summaryLine === 'LI-COR Odyssey CLx - 0000466_02 - 2 channels (700, 800) - will create 1 image set', `the card line (${preview.summaryLine})`)
    assert(preview.analysisNote === 'Analysis files not imported: lane, shape, west', 'the muted analysis-files line')
    assert(preview.instrument?.model === 'Odyssey CLx' && preview.instrument.name === 'CLX-1202' && preview.acquiredAt === '2016-09-23T12:27:17-05:00', 'the card instrument and the Chicago time')
    const tip = (): number => (db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM history').get() as { n: number }).n
    const steps = (since: number): number => (db.prepare('SELECT COUNT(DISTINCT command_seq) AS n FROM history WHERE id > ?').get(since) as { n: number }).n
    const before = tip()
    const committed = await commitAcquisitionZip(db, root, hkp, { scanAreas: [{ channels: [{ include: true, duplicate: 'use-existing' }, { include: true, duplicate: 'use-existing' }] }] }, null)
    assert(committed.ok && committed.createdImageIds.length === 2 && committed.createdSetIds.length === 1, `committed: 2 images, 1 set (${committed.error ?? 'ok'})`)
    assert(steps(before) === 1, `ONE undo step (${steps(before)})`)
    const rows = committed.createdImageIds.map((id) => db.prepare('SELECT * FROM images WHERE id = ?').get(id) as Record<string, unknown>)
    assert(rows.map((r) => r.channel_title).join() === '700,800' && rows.map((r) => r.channel_slot).join() === 'C1,C2', 'channel titles 700 / 800')
    assert(rows.every((r) => r.inverted === 0), 'LI-COR CLx: every channel imports as stored, inverted = 0 (Prompt 144)')
    assert(rows.map((r) => r.channel_color).join() === '#ff0000,#00ff00' && rows.every((r) => r.channel_tint_off === 0), 'the set opens with 700 red and 800 green')
    assert(rows.every((r) => r.channel_excitation_nm === null && r.channel_emission_nm === null && r.pixel_format === 'float' && r.instrument_min === null), 'no wavelength pair, no instrument window, float images')
    const acq = db.prepare('SELECT * FROM acquisitions').get() as Record<string, unknown>
    const firstTiff = (await readZipMembers(hkp, (e) => (e.name.endsWith('_700.TIF') ? 'file' : 'skip'), { destFor: () => path.join(work, 'first.tif') }))[0]
    const software = readTiffInfo(firstTiff.filePath as string).text.software
    assert(acq.source_kind === 'licor-zip' && acq.instrument_vendor === 'LI-COR' && acq.instrument_model === 'Odyssey CLx' && acq.instrument_name === 'CLX-1202' && acq.firmware_version === '1.0.11' && acq.acquired_at === '2016-09-23T12:27:17-05:00', 'the acquisitions row: vendor, model, name, firmware, Chicago time with offset')
    assert((acq.software_version ?? null) === (software ?? null), `software = TIFF tag 305 of the first channel (${String(software)})`)
    undo(db)
    assert((db.prepare('SELECT COUNT(*) AS n FROM images').get() as { n: number }).n === 0, 'undo removes the whole zip')
    redo(db)
    const again = await importFiles(db, [hkp], {})
    assert((again[0] as { preview: { areas: Array<{ channels: Array<{ status: string }> }> } }).preview.areas[0].channels.every((c) => c.status === 'existing'), 'importing it again: both members are recognised')
    // a 700-only folder from the Mendeley set: ONE image, no set
    let singleZip: string | null = null
    let singleAreaIndex = -1
    let singlePreview: Extract<Awaited<ReturnType<typeof analyseAcquisitionZip>>, { kind: 'acquisition' }>['preview'] | null = null
    for (const zip of inner) {
      const a = await analyseAcquisitionZip(db, zip)
      if (a.kind !== 'acquisition') continue
      const idx = a.preview.areas.findIndex((x) => x.channels.length === 1)
      if (idx >= 0) {
        singleZip = zip
        singleAreaIndex = idx
        singlePreview = a.preview
        break
      }
    }
    assert(singleZip !== null && singlePreview !== null, 'a 700-only zip exists')
    // tick ONLY the 700-only area (a Mendeley zip can hold several folders)
    const onlySingle = { scanAreas: singlePreview.areas.map((area, i) => ({ channels: area.channels.map(() => ({ include: i === singleAreaIndex, duplicate: 'use-existing' as const })) })) }
    const s = await commitAcquisitionZip(db, root, singleZip, onlySingle, null)
    assert(s.ok && s.createdImageIds.length === 1 && s.createdSetIds.length === 0, `a 700-only folder imports as ONE image, not a set (${s.createdImageIds.length} images, ${s.createdSetIds.length} sets)`)
    assert((db.prepare('SELECT image_set_id AS s FROM images WHERE id = ?').get(s.createdImageIds[0]) as { s: string | null }).s === null, 'and it belongs to no set')

    // ---- hand-built zips: recognition needs the _acq.txt; a zip of zips; thumbnails never imported
    const tiff = Buffer.from(encodeFloat32Tiff(new Float32Array(16).fill(1), 4, 4, { x: 59.2, y: 59.2, unit: 3 }))
    const bare = buildZip([{ name: 'q_01/q_01_700.TIF', data: tiff }, { name: 'q_01/q_01_800.TIF', data: tiff }])
    const bareZip = path.join(work, 'bare.zip')
    fs.writeFileSync(bareZip, bare)
    const bareAnalysis = await analyseAcquisitionZip(db, bareZip)
    assert(bareAnalysis.kind === 'none' || (bareAnalysis.kind === 'acquisition' && bareAnalysis.preview.sourceKind !== 'licor-zip'), 'bare-wavelength TIFFs without an _acq.txt are NOT claimed as LI-COR')
    const withAcq = buildZip([
      { name: 'q_01/q_01_700.TIF', data: tiff },
      { name: 'q_01/q_01_800.TIF', data: Buffer.concat([tiff, Buffer.alloc(8)]) },
      { name: 'q_01/q_01_TH.jpg', data: Buffer.from('jpg') },
      { name: 'q_01/q_01_acq.txt', data: Buffer.from(CLX_ACQ({ ImageId: 'q_01', Width: '4', Height: '4' })) },
      { name: 'q_01/q_01_west.txt', data: Buffer.from('x') }
    ])
    const acqZip = path.join(work, 'acq.zip')
    fs.writeFileSync(acqZip, withAcq)
    const acqAnalysis = await analyseAcquisitionZip(db, acqZip)
    assert(acqAnalysis.kind === 'acquisition' && acqAnalysis.preview.areas[0].channels.length === 2 && acqAnalysis.preview.analysisNote === 'Analysis files not imported: west', 'a hand-built CLx zip: two channels, the thumbnail never listed, the west sidecar named')
    assert(!acqAnalysis.preview.areas[0].channels.some((c) => /TH\.jpg/i.test(c.fileName)), 'the _TH.jpg is never a channel')
    const zz = path.join(work, 'zz.zip')
    fs.writeFileSync(zz, buildZip([{ name: 'a.zip', data: bare }, { name: 'b.zip', data: bare }]))
    const zzAnalysis = await analyseAcquisitionZip(db, zz)
    assert(zzAnalysis.kind === 'none' && zzAnalysis.message === 'zz.zip contains 2 zip files - import them one at a time.', 'a hand-built zip of zips: the message, nothing imported')
    const unrelated = path.join(work, 'plain.zip')
    fs.writeFileSync(unrelated, buildZip([{ name: 'notes.txt', data: Buffer.from('hi') }]))
    const plain = await analyseAcquisitionZip(db, unrelated)
    assert(plain.kind === 'none' && plain.message === 'This zip has no scanner images: plain.zip', 'a zip with no scan data keeps its message')
    log.push('end to end: HKP Validation.zip -> 1 set (700 red, 800 green), ONE undo step, Chicago time, CLX-1202; 700-only folder -> one image')
  } finally {
    db.close()
    try {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
      fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
    } catch {
      // temp cleanup only
    }
  }
}

app
  .whenReady()
  .then(async () => {
    pureChecks()
    await corpusAndEndToEnd()
    for (const line of log) console.log(line)
    console.log('verify-clx: all checks passed')
  })
  .then(() => app.exit(0))
  .catch((error) => {
    console.error(error)
    app.exit(1)
  })
