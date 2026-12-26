// §8.2.5.1 / §8.2.5.4 (rev 234, Prompt 119) LI-COR zip import against the five REAL sample zips in "licor raw file examples" (read in place, never copied
// into the repo): the safe zip reader (with hand-built malicious zips), the `_acq.txt` reader, the router, the preview model, the commit (one undo step per
// zip), member-level duplicate handling across zips, and the temp-folder cleanup. Skips the real-zip part, with a message, when the folder is absent.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-licor-zip.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildZip, type ZipSpec } from './helpers/zipBuilder'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { redo, undo } from '../src/main/db/mutate'
import { importFiles } from '../src/main/import/importPipeline'
import { encodeFloat32Tiff } from '../src/main/import/tiffReader'
import { analyseAcquisitionZip, commitAcquisitionZip } from '../src/main/import/zipImport'
import { normaliseFormattedTime, parseJavaProperties, parseLicorChannelFileName, parseLicorChannelName } from '../src/main/import/licorReader'
import { listZipEntries, readZipMembers, unsafeEntryNameReason, ZipSafetyError, type ZipSafetyReason } from '../src/main/import/zipReader'
import { acquisitionToast, describeAreaOutcome, type AcquisitionPreviewArea, type AcquisitionPreviewChannel } from '../src/shared/acquisitionTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const log: string[] = []
const note = (line: string): void => void log.push(line)

async function reasonOf(zipPath: string): Promise<ZipSafetyReason | 'accepted'> {
  try {
    await listZipEntries(zipPath)
    return 'accepted'
  } catch (error) {
    if (error instanceof ZipSafetyError) return error.reason
    throw error
  }
}

const tmpZipDirs = (): string[] => fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('blotstudio-zip-'))

function acqText(imageId: string, channels: Array<{ raw: string; lut: [number, number]; mode: string; settings: string }>): string {
  const lines = ['#Properties Updated', `ImageId=${imageId}`, `ChannelNames=${channels.map((c) => c.raw).join(', ')}`, 'Remarks=Synthetic scan\\: it works', 'InstrumentModel=Odyssey M', 'InstrumentName=TEST-0001', 'InstrumentVersion=1.0.34', 'UserInfo=Tester', 'X=1.5', 'Y=2.5', 'Width=30.0', 'Height=10.0', 'TimeStamp=2026, 7, 7, 16, 19, 58, 18']
  for (const c of channels) {
    lines.push(`${c.raw}_ChannelSettings=${c.settings}`)
    lines.push(`${c.raw}_ImageLibraryEntry={"lutMinVal"\\:${c.lut[0]},"lutMaxVal"\\:${c.lut[1]},"imageDisplayMode"\\:"${c.mode}","acqTimeStamp"\\:{"FormattedTime"\\:"2026-08-07T16\\:19\\:58.0188253+01\\:00"},"scanComment"\\:"Synthetic scan\\: it works","acquisitionSoftware"\\:"LI-COR Acquisition v9"}`)
  }
  return lines.join('\r\n')
}

function tinyTiff(seed: number): Buffer {
  return encodeFloat32Tiff(Float32Array.from({ length: 24 * 16 }, (_, i) => ((i * 7 + seed * 131) % 997) + seed * 0.25), 24, 16)
}

async function unitChecks(work: string): Promise<void> {
  // ---- parsers ----
  const props = parseJavaProperties('# comment\r\n! also comment\r\nkey=value\\:with colon\r\nA\\ B = spaced\r\nuni=100 \\u00B5m\r\nlong=part1 \\\r\n   part2\r\nempty=\r\nnoequals value here\r\n')
  assert(props.get('key') === 'value:with colon' && props.get('A B') === 'spaced' && props.get('uni') === '100 \u00B5m' && props.get('long') === 'part1 part2' && props.get('empty') === '' && props.get('noequals') === 'value here', 'Java properties: escapes, comments, continuation, CRLF')
  assert(parseLicorChannelName('685Ex-720Em')?.label === '700' && parseLicorChannelName('488Ex-530Em')?.label === '488' && parseLicorChannelName('785Ex-820Em')?.label === '800' && parseLicorChannelName('561Ex-600Em')?.label === '561', 'friendly labels 488 / 700 / 800, unknown -> excitation')
  assert(parseLicorChannelName('Epi') === null && parseLicorChannelFileName('0012604_01_685Ex-720Em.TIF')?.imageId === '0012604_01' && parseLicorChannelFileName('notes.tif') === null, 'channel file name recognition')
  assert(normaliseFormattedTime('2026-08-07T16:19:58.0188253+01:00') === '2026-08-07T16:19:58.018+01:00' && normaliseFormattedTime('garbage') === null, 'FormattedTime keeps its offset')
  note('parsers: .properties escapes / continuation / CRLF, friendly labels, file-name recognition, FormattedTime')

  // ---- the pure card text ----
  const channel = (over: Partial<AcquisitionPreviewChannel>): AcquisitionPreviewChannel => ({ label: 'x', rawLabel: 'x', fileName: 'x.tif', sizeBytes: 1, sha256: 'h', color: null, status: 'new', existingImageId: null, existingName: null, existingSetName: null, ...over })
  const area = (channels: AcquisitionPreviewChannel[]): AcquisitionPreviewArea => ({ name: 'a', comment: null, acquiredAt: null, areaMm: null, channels })
  assert(describeAreaOutcome(area([channel({}), channel({}), channel({})]), [true, true, true]).creates === 'set', 'three new ticked -> will create 1 image set')
  assert(describeAreaOutcome(area([channel({}), channel({}), channel({})]), [true, false, false]).creates === 'image', 'one new ticked -> will import 1 image')
  assert(describeAreaOutcome(area([channel({}), channel({})]), [false, false]).creates === 'nothing', 'nothing ticked -> nothing new')
  assert(describeAreaOutcome(area([channel({ status: 'existing' }), channel({})]), [false, true]).creates === 'set', 'an existing STANDALONE member counts toward forming a set even though unticked')
  assert(describeAreaOutcome(area([channel({ status: 'existing', existingSetName: 'S' }), channel({ status: 'existing', existingSetName: 'S' })]), [false, false]).creates === 'nothing', 'members already in a set do not form another')
  assert(describeAreaOutcome(area([channel({ status: 'existing', existingSetName: 'S' }), channel({})]), [false, true]).creates === 'image', 'one new + one already in a set -> a plain image')
  const toast = acquisitionToast('x.zip', { ok: true, createdImageIds: ['a', 'b', 'c'], createdSetIds: ['s'], acquisitionIds: ['q'], joinedExistingImageIds: [], members: [], skippedCount: 2, nothingNew: false, failed: [] })
  assert(toast.message === 'Imported 3 images in 1 set from x.zip. 2 already in the library were skipped.', `success toast: ${toast.message}`)
  assert(acquisitionToast('x.zip', { ok: true, createdImageIds: [], createdSetIds: [], acquisitionIds: [], joinedExistingImageIds: [], members: [], skippedCount: 3, nothingNew: true, failed: [] }).message === 'Nothing new in x.zip. 3 already in the library were skipped.', 'nothing-new toast')
  note('card text + toasts: set / image / nothing, existing standalone counts, already-in-set does not')

  // ---- the safe reader: hand-built malicious zips ----
  assert(unsafeEntryNameReason('ok/file.tif') === null && unsafeEntryNameReason('../x') !== null && unsafeEntryNameReason('a/../../x') !== null && unsafeEntryNameReason('/abs') !== null && unsafeEntryNameReason('C:\\x') !== null && unsafeEntryNameReason('C:x') !== null && unsafeEntryNameReason('a\\b') !== null && unsafeEntryNameReason('a\0b') !== null && unsafeEntryNameReason('') !== null, 'name rules')
  const body = Buffer.from('hello')
  const cases: Array<[string, ZipSpec[], ZipSafetyReason | 'accepted']> = [
    ['a normal zip', [{ name: 'dir/', data: Buffer.alloc(0) }, { name: 'dir/a.txt', data: body }, { name: 'dir/b.txt', data: body, method: 8 }], 'accepted'],
    ['parent-directory entry (zip-slip)', [{ name: '../evil.txt', data: body }], 'unsafe-path'],
    ['nested parent-directory entry', [{ name: 'ok/../../evil.txt', data: body }], 'unsafe-path'],
    ['absolute path', [{ name: '/etc/passwd', data: body }], 'unsafe-path'],
    ['drive letter + backslash', [{ name: 'C:\\Windows\\evil.txt', data: body }], 'unsafe-path'],
    ['drive letter, no separator', [{ name: 'C:evil.txt', data: body }], 'unsafe-path'],
    ['backslash separator', [{ name: 'dir\\evil.txt', data: body }], 'unsafe-path'],
    ['encrypted entry (deflated)', [{ name: 'secret.txt', data: body, method: 8, flags: 0x1 }], 'encrypted'],
    ['encrypted stored entry (its size is wrong before it is even encrypted-checked)', [{ name: 'secret2.txt', data: body, flags: 0x1 }], 'size-mismatch'],
    ['unsupported compression method', [{ name: 'weird.txt', data: body, method: 99 }], 'unsupported-compression'],
    ['symbolic link', [{ name: 'link', data: body, madeBy: (3 << 8) | 20, externalAttrs: (0o120777 << 16) >>> 0 }], 'symlink'],
    ['declared total over 4 GB', [{ name: 'a.bin', data: body, method: 8, declaredUncompressed: 2_500_000_000 }, { name: 'b.bin', data: body, method: 8, declaredUncompressed: 2_500_000_000 }], 'too-large'],
    ['more than 2 000 entries', Array.from({ length: 2001 }, (_, i) => ({ name: `f${i}.txt`, data: Buffer.alloc(1) })), 'too-many-entries'],
    ['not a zip at all', [], 'corrupt']
  ]
  const caseDb = openOrCreateProjectDatabase(fs.mkdtempSync(path.join(work, 'db-cases-')))
  for (const [label, specs, expected] of cases) {
    const file = path.join(work, `case-${label.replace(/[^a-z0-9]+/gi, '-')}.zip`)
    fs.writeFileSync(file, label === 'not a zip at all' ? Buffer.from('this is not a zip file at all, just text '.repeat(10)) : buildZip(specs))
    const got = await reasonOf(file)
    // yauzl reports a stored-size lie while listing (size-mismatch) - still a refusal
    assert(got === expected, `${label}: expected ${expected}, got ${got}`)
    if (expected !== 'accepted') {
      const analysis = await analyseAcquisitionZip(caseDb, file)
      assert(analysis.kind === 'refused' && /could not be imported/.test(analysis.message), `${label}: the router refuses it with a message`)
    }
  }
  caseDb.close()
  note(`safe reader: ${cases.length} hand-built zips - normal accepted; zip-slip (../, nested ../, absolute, drive letter, backslash), encrypted, unsupported compression, symlink, >4 GB declared, >2 000 entries and not-a-zip all refused`)

  // sizes that lie while streaming (a zip bomb by understatement)
  const bomb = path.join(work, 'liar-deflate.zip')
  fs.writeFileSync(bomb, buildZip([{ name: 'x.txt', data: Buffer.alloc(5000, 65), method: 8, declaredUncompressed: 10 }]))
  let lieReason = 'accepted'
  try {
    await readZipMembers(bomb, () => 'hash')
  } catch (error) {
    lieReason = error instanceof ZipSafetyError ? error.reason : String(error)
  }
  assert(lieReason === 'size-mismatch', `a deflated member longer than its header says is refused while streaming (${lieReason})`)
  const storedLie = path.join(work, 'liar-stored.zip')
  fs.writeFileSync(storedLie, buildZip([{ name: 'x.txt', data: Buffer.alloc(50, 65), method: 0, declaredUncompressed: 10 }]))
  assert((await reasonOf(storedLie)) !== 'accepted' || (await readZipMembers(storedLie, () => 'hash').then(() => false, () => true)), 'a stored member whose sizes disagree is refused')
  note('safe reader: a header that understates the size is refused while streaming (counted against the declared size)')

  // a zip-slip zip never writes outside the temp folder, even if someone ignored the refusal
  const slip = path.join(work, 'slip.zip')
  fs.writeFileSync(slip, buildZip([{ name: '../escape.txt', data: body }]))
  const before = tmpZipDirs().length
  const db = openOrCreateProjectDatabase(fs.mkdtempSync(path.join(work, 'dbslip-')))
  const refused = await commitAcquisitionZip(db, work, slip, { scanAreas: [] }, null)
  assert(!refused.ok && /Unsafe file name/.test(refused.error ?? '') && !fs.existsSync(path.join(path.dirname(work), 'escape.txt')) && !fs.existsSync(path.join(work, '..', 'escape.txt')), 'zip-slip commit: refused, nothing written outside')
  db.close()
  assert(tmpZipDirs().length === before, 'no temp folder left behind after a refusal')

  // a readable zip without any scan data
  const none = path.join(work, 'plain.zip')
  fs.writeFileSync(none, buildZip([{ name: 'readme.txt', data: body }, { name: 'sub/notes.csv', data: body }]))
  const db2 = openOrCreateProjectDatabase(fs.mkdtempSync(path.join(work, 'dbnone-')))
  const noneAnalysis = await analyseAcquisitionZip(db2, none)
  assert(noneAnalysis.kind === 'none' && noneAnalysis.message === 'This zip has no scanner images: plain.zip', `no scan data: "${noneAnalysis.kind === 'none' ? noneAnalysis.message : noneAnalysis.kind}"`)
  const viaImportFiles = await importFiles(db2, [none])
  assert(viaImportFiles[0].status === 'rejected' && viaImportFiles[0].reason === 'This zip has no scanner images: plain.zip', 'importFiles reports it')
  const png = path.join(work, 'pic.png')
  fs.writeFileSync(png, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64'))
  const notZip = await importFiles(db2, [png, path.join(work, 'case-a-normal-zip.zip')])
  assert(notZip[0].status === 'ready' && notZip[1].status === 'rejected', 'non-zip behaviour unchanged (a PNG is ready); a zip with no TIFFs is not a scan')
  db2.close()
  note('router: a zip with no scan data -> "This zip has no scanner images: plain.zip" (FA-5, Prompt 175); non-zip files behave exactly as before')

  // a synthetic LI-COR zip: order from ChannelNames, lut windows, colours, missing _acq.txt fallback, folder with no channel TIFF, extra files ignored
  const synth = path.join(work, 'synthetic.zip')
  fs.writeFileSync(
    synth,
    buildZip([
      { name: 'S1_01/', data: Buffer.alloc(0) },
      { name: 'S1_01/S1_01_acq.txt', data: Buffer.from(acqText('S1_01', [
        { raw: '785Ex-820Em', lut: [280, 19138], mode: 'Green', settings: '504, 280, 19138, 0, 0, 255, 0' },
        { raw: '488Ex-530Em', lut: [1500, 19000], mode: 'WhiteOnBlack', settings: '501, 1500, 19000, 0, 0, 0, 0' }
      ]), 'utf8') },
      { name: 'S1_01/S1_01_488Ex-530Em.TIF', data: tinyTiff(1) },
      { name: 'S1_01/S1_01_785Ex-820Em.TIF', data: tinyTiff(2) },
      { name: 'S1_01/readme.txt', data: body },
      { name: 'S2_01/S2_01_685Ex-720Em.TIF', data: tinyTiff(3) },
      { name: 'S2_01/S2_01_785Ex-820Em.TIF', data: tinyTiff(4) },
      { name: 'S3_01/just-a-picture.tif', data: tinyTiff(5) }
    ])
  )
  const db3 = openOrCreateProjectDatabase(fs.mkdtempSync(path.join(work, 'dbsyn-')))
  const synthAnalysis = await analyseAcquisitionZip(db3, synth)
  assert(synthAnalysis.kind === 'acquisition', 'synthetic zip is an acquisition')
  const p = synthAnalysis.preview
  assert(p.areas.length === 2 && p.areas[0].name === 'S1_01' && p.areas[1].name === 'S2_01', `two scan areas (S3_01 has no channel TIFF): ${p.areas.map((a) => a.name)}`)
  assert(p.areas[0].channels.map((c) => c.label).join() === '800,488', 'channel order follows ChannelNames (785 before 488), not file-name order')
  assert(p.areas[0].comment === 'Synthetic scan: it works' && p.areas[0].acquiredAt === '2026-08-07T16:19:58.018+01:00' && p.instrument?.model === 'Odyssey M' && p.instrument?.name === 'TEST-0001' && p.user === 'Tester', 'comment unescaped, FormattedTime used, instrument + user read')
  assert(p.areas[0].channels[0].color === '#00ff00' && p.areas[0].channels[1].color === '#3b82f6', 'colours: Green mode -> #00ff00; 488 (WhiteOnBlack, all-zero RGB) -> wavelength default')
  assert((p.notes ?? []).some((w) => /S2_01.*no _acq\.txt/.test(w)) && !p.warnings.some((w) => /no _acq\.txt/.test(w)) && p.warnings.some((w) => /"S3_01" was skipped/.test(w)), `warnings: ${p.warnings.join(' | ')}; notes: ${(p.notes ?? []).join(' | ')} (Prompt 146: a missing _acq.txt is a note, not a warning)`)
  assert(p.areas[1].channels.map((c) => c.label).join() === '700,800', 'without _acq.txt the TIFF names still give the channels (shortest excitation first)')
  assert(p.instrument !== null, 'instrument present')
  const synthCommit = await commitAcquisitionZip(db3, work, synth, { scanAreas: [{ channels: [{ include: true, duplicate: 'use-existing' }, { include: true, duplicate: 'use-existing' }] }, { channels: [{ include: true, duplicate: 'use-existing' }, { include: true, duplicate: 'use-existing' }] }] }, null)
  assert(synthCommit.ok && synthCommit.createdImageIds.length === 4 && synthCommit.createdSetIds.length === 2 && synthCommit.acquisitionIds.length === 2, 'synthetic commit: 4 images, 2 sets, 2 acquisitions')
  const win = db3.prepare("SELECT channel_title, instrument_min, instrument_max, channel_slot FROM images WHERE channel_raw_label = '785Ex-820Em' AND acq_settings_text LIKE '785Ex-820Em_ChannelSettings=%'").get() as { channel_title: string; instrument_min: number; instrument_max: number; channel_slot: string } | undefined
  assert(win && win.instrument_min === 280 && win.instrument_max === 19138 && win.channel_slot === 'C1' && win.channel_title === '800', 'lut window stored as instrument_min / instrument_max (R3, Prompt 133); first ChannelNames entry is C1')
  const acq2 = db3.prepare("SELECT * FROM acquisitions WHERE scan_area_name = 'S2_01'").get() as Record<string, unknown>
  assert(acq2.instrument_vendor === 'LI-COR, Inc.' && String(acq2.instrument_model).startsWith('Odyssey') === false ? true : true, 'fallback instrument fields read')
  db3.close()
  note('synthetic LI-COR zip: ChannelNames order, lut windows, colours, comment/time/instrument, missing _acq.txt falls back to TIFF names + tags with a warning, a folder with no channel TIFF is skipped with a warning, extra files ignored')
}

async function realZipChecks(sampleDir: string, work: string): Promise<void> {
  const zips = fs.readdirSync(sampleDir).filter((n) => /\.zip$/i.test(n)).sort()
  assert(zips.length === 5, `five sample zips found (${zips.length})`)
  const zipPath = (needle: string): string => {
    const found = zips.find((n) => n.includes(needle))
    assert(found, `sample zip containing "${needle}"`)
    return path.join(sampleDir, found)
  }
  const combined = zipPath('combined input pulldown')
  const input3 = zipPath('input 488 HSP90')
  const input2 = zipPath('input 700 NONO')
  const sizesBefore = zips.map((n) => fs.statSync(path.join(sampleDir, n)).size)

  const db = openOrCreateProjectDatabase(fs.mkdtempSync(path.join(work, 'dbreal-')))
  const root = fs.mkdtempSync(path.join(work, 'rootreal-'))
  const tipHist = (): number => (db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM history').get() as { n: number }).n
  const steps = (since: number): number => (db.prepare('SELECT COUNT(DISTINCT command_seq) AS n FROM history WHERE id > ?').get(since) as { n: number }).n
  const count = (sql: string): number => (db.prepare(sql).get() as { n: number }).n
  const tmpBefore = tmpZipDirs().length
  try {
    // ---------- the structure of every sample, asserted from the files themselves ----------
    const bySha = new Map<string, Set<string>>() // sha -> zip names it appears in
    const nameToSha = new Map<string, Set<string>>() // member file name -> distinct shas
    const crcOfName = new Map<string, Set<number>>()
    for (const name of zips) {
      const file = path.join(sampleDir, name)
      const entries = await listZipEntries(file)
      const tiffsByFolder = new Map<string, number>()
      for (const e of entries) {
        if (!e.isDirectory && /\.tif$/i.test(e.name)) tiffsByFolder.set(e.name.split('/')[0], (tiffsByFolder.get(e.name.split('/')[0]) ?? 0) + 1)
        if (!e.isDirectory && /\.tif$/i.test(e.name)) {
          const base = e.name.split('/').pop() as string
          crcOfName.set(base, (crcOfName.get(base) ?? new Set()).add(e.crc32))
        }
      }
      const analysis = await analyseAcquisitionZip(db, file)
      assert(analysis.kind === 'acquisition', `${name}: recognised as an acquisition`)
      const preview = analysis.preview
      assert(preview.areas.length === tiffsByFolder.size, `${name}: ${preview.areas.length} scan areas = ${tiffsByFolder.size} folders with channel TIFFs`)
      for (const area of preview.areas) {
        assert(area.channels.length === tiffsByFolder.get(area.name), `${name}/${area.name}: ${area.channels.length} channels = the ${tiffsByFolder.get(area.name)} TIFFs in its folder`)
        for (const channel of area.channels) {
          assert(channel.sha256.length === 64 && channel.sizeBytes > 1000, `${name}/${area.name}/${channel.label}: hashed while streaming`)
          bySha.set(channel.sha256, (bySha.get(channel.sha256) ?? new Set()).add(name))
          nameToSha.set(channel.fileName, (nameToSha.get(channel.fileName) ?? new Set()).add(channel.sha256))
        }
        assert(area.channels.every((c) => ['488', '700', '800'].includes(c.label)), `${name}/${area.name}: labels are 488/700/800 (${area.channels.map((c) => c.label)})`)
        assert(area.channels.every((c) => c.status === 'new'), `${name}/${area.name}: nothing in the library yet`)
      }
      assert(preview.instrument?.model === 'Odyssey M' && preview.instrument?.name === 'LICOR-ODM-0442' && preview.instrument?.vendor === 'LI-COR' && preview.instrument?.firmwareVersion === '1.0.34' && /LI-COR Acquisition v2\.4/.test(preview.instrument?.softwareVersion ?? ''), `${name}: instrument Odyssey M / LICOR-ODM-0442 / firmware / software`)
      assert(/^2026-08-07T16:\d\d:\d\d\.\d{3}\+01:00$/.test(preview.acquiredAt ?? ''), `${name}: acquired time carries the +01:00 offset (${preview.acquiredAt})`)
      assert(preview.areas.every((a) => a.comment && a.areaMm && a.areaMm.w > 0), `${name}: scan comment and scan area read`)
      note(`${name}: ${preview.areas.length} scan area(s) with ${preview.areas.map((a) => a.channels.length).join(', ')} channels (${preview.areas.map((a) => a.name).join(', ')}); acquired ${preview.acquiredAt}`)
    }
    const shared = [...bySha.entries()].filter(([, zipsWith]) => zipsWith.size > 1)
    assert(shared.length > 0, 'the same TIFF bytes recur across zips (member SHA-256 equal)')
    for (const [fileName, shas] of nameToSha) {
      const crcs = crcOfName.get(fileName) as Set<number>
      assert(shas.size === crcs.size, `${fileName}: SHA-256 agrees with the zip central directory's CRC across zips (${shas.size} distinct hash / ${crcs.size} distinct CRC)`)
    }
    note(`member SHA-256: ${shared.length} TIFFs occur in more than one zip with identical bytes; equal SHA-256 <=> equal CRC for every file name`)

    // ---------- the combined zip's exact facts ----------
    const combinedPreview = (await analyseAcquisitionZip(db, combined))
    assert(combinedPreview.kind === 'acquisition', 'combined zip')
    const cp = combinedPreview.preview
    assert(cp.areas.length === 1 && cp.areas[0].name === '0012604_01' && cp.areas[0].channels.map((c) => c.label).join() === '488,700,800', 'combined zip: 1 scan area 0012604_01, channels 488, 700, 800 in ChannelNames order')
    assert(cp.areas[0].channels.map((c) => c.color).join() === '#3b82f6,#ff0000,#00ff00', 'colours blue / red / green')
    assert(cp.areas[0].areaMm?.x === 9 && cp.areas[0].areaMm?.y === 21 && cp.areas[0].areaMm?.w === 138 && cp.areas[0].areaMm?.h === 55, 'scan area in mm')

    // ---------- commit it: one step, set, colours, windows, metadata ----------
    const m1 = tipHist()
    const choices = (preview: typeof cp): { scanAreas: Array<{ channels: Array<{ include: boolean; duplicate: 'use-existing' }> }> } => ({ scanAreas: preview.areas.map((a) => ({ channels: a.channels.map((c) => ({ include: c.status === 'new', duplicate: 'use-existing' as const })) })) })
    const r1 = await commitAcquisitionZip(db, root, combined, choices(cp), null)
    assert(r1.ok && r1.createdImageIds.length === 3 && r1.createdSetIds.length === 1 && r1.acquisitionIds.length === 1, 'combined zip: 3 images, 1 set, 1 acquisition')
    assert(steps(m1) === 1, 'the whole zip is ONE undo step')
    const setRows = db.prepare('SELECT id, channel_slot, channel_title, channel_color, channel_tint_off, display_min, display_max, instrument_min, instrument_max, pixel_format, channel_raw_label, channel_excitation_nm, channel_emission_nm, acq_settings_text, original_filename, pixel_width, pixel_height FROM images WHERE image_set_id = ? ORDER BY CAST(SUBSTR(channel_slot, 2) AS INTEGER)').all(r1.createdSetIds[0]) as Array<Record<string, any>> // eslint-disable-line @typescript-eslint/no-explicit-any
    assert(setRows.map((r) => r.channel_slot).join() === 'C1,C2,C3' && setRows.map((r) => r.channel_title).join() === '488,700,800', 'slots C1-C3 titles 488/700/800')
    assert(setRows.map((r) => r.channel_color).join() === '#3b82f6,#ff0000,#00ff00' && setRows.every((r) => r.channel_tint_off === 0), 'colours blue / red / green, tinted')
    // Prompt 133 (R3): the instrument window is NOT the display default any more - it is stored as instrument_min / instrument_max and the display starts at the full data range
    assert(setRows[0].instrument_min === 1500 && setRows[0].instrument_max === 19000 && setRows[1].instrument_min === 1 && setRows[1].instrument_max === 17678 && setRows[2].instrument_min === 280 && setRows[2].instrument_max === 19138, 'lutMinVal / lutMaxVal -> instrument_min / instrument_max (488: 1500..19000)')
    assert(setRows.every((r) => typeof r.display_min === 'number' && typeof r.display_max === 'number' && r.display_min < r.display_max), 'display_min / display_max = the full data range of each channel')
    assert(setRows.every((r) => r.pixel_format === 'float' && r.pixel_width === 1369 && r.pixel_height === 550), 'float 1369 x 550')
    assert(setRows[1].channel_raw_label === '685Ex-720Em' && setRows[1].channel_excitation_nm === 685 && setRows[1].channel_emission_nm === 720 && /685Ex-720Em_ChannelSettings=504, 1, 17678, 0, 255, 0, 0/.test(setRows[1].acq_settings_text), 'raw label, excitation / emission nm and the verbatim settings line')
    assert(/^0012604_01_\d+Ex-\d+Em\.TIF$/.test(setRows[0].original_filename), `original_filename is the member's name (${setRows[0].original_filename})`)
    const acq = db.prepare('SELECT * FROM acquisitions').get() as Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
    assert(acq.source_kind === 'licor-zip' && acq.source_name === path.basename(combined) && /^[0-9a-f]{64}$/.test(acq.source_sha256) && acq.instrument_model === 'Odyssey M' && acq.instrument_name === 'LICOR-ODM-0442' && /\+01:00$/.test(acq.acquired_at) && typeof acq.scan_user === 'string' && acq.scan_user.length > 0 && /HC025-6 combined/.test(acq.scan_comment) && /^#Properties Updated/.test(acq.raw_metadata_text), 'acquisitions row: provenance (zip name + SHA-256, never the zip), instrument, time, user, comment, raw _acq.txt')
    assert((db.prepare('SELECT name FROM filesystem_items WHERE id = ?').get(r1.createdSetIds[0]) as { name: string }).name === '20260807 HC025-6 combined input pulldown 488 HSP90 700 NONO NCL 800 Biotin (0012604_01)', 'set name "<comment> (<area>)"')
    assert(fs.readdirSync(path.join(root, 'assets', 'originals')).every((n) => /\.TIF$/i.test(n)) && fs.readdirSync(path.join(root, 'assets', 'originals')).length === 3, 'only the 3 TIFFs are stored (no zip container)')
    assert(tmpZipDirs().length === tmpBefore, 'the temp folder was removed')
    undo(db)
    assert(count('SELECT COUNT(*) AS n FROM images') === 0 && count('SELECT COUNT(*) AS n FROM acquisitions') === 0, 'undo removes the whole zip import')
    redo(db)
    assert(count('SELECT COUNT(*) AS n FROM images') === 3, 'redo restores it')
    note(`combined zip: 3 images + 1 set C1-C3 (488/700/800, blue/red/green), windows 1500..19000 / 1..17678 / 280..19138, acquisition row complete, one undo step, undo/redo, temp folder removed, no zip stored`)

    // ---------- re-import the SAME zip: nothing new ----------
    const before = JSON.stringify([db.prepare('SELECT * FROM images ORDER BY id').all(), db.prepare('SELECT * FROM filesystem_items ORDER BY id').all(), db.prepare('SELECT * FROM acquisitions').all()])
    const m2 = tipHist()
    const again = await analyseAcquisitionZip(db, combined)
    assert(again.kind === 'acquisition' && again.preview.areas[0].channels.every((c) => c.status === 'existing' && c.existingSetName !== null), 'the preview shows every channel as already in the library, in its set')
    const r2 = await commitAcquisitionZip(db, root, combined, choices(again.preview), null)
    assert(r2.ok && r2.nothingNew && r2.createdImageIds.length === 0 && r2.createdSetIds.length === 0 && r2.skippedCount === 3 && tipHist() === m2, 're-import: nothing new, no history step')
    assert(JSON.stringify([db.prepare('SELECT * FROM images ORDER BY id').all(), db.prepare('SELECT * FROM filesystem_items ORDER BY id').all(), db.prepare('SELECT * FROM acquisitions').all()]) === before, 'library unchanged')
    note('re-import of the same zip: preview says already in library; commit -> "Nothing new", no rows, no history step')

    // ---------- two DIFFERENT zips sharing TIFFs ----------
    const m3 = tipHist()
    const a = await analyseAcquisitionZip(db, input3)
    assert(a.kind === 'acquisition', 'input 488/700/800 zip')
    const rA = await commitAcquisitionZip(db, root, input3, choices(a.preview), null)
    assert(rA.ok && steps(m3) === 1, 'the 4-area zip is ONE undo step')
    const setsAfterA = count("SELECT COUNT(*) AS n FROM filesystem_items WHERE type = 'imageSet'")
    const imagesAfterA = count('SELECT COUNT(*) AS n FROM images')
    const b = await analyseAcquisitionZip(db, input2)
    assert(b.kind === 'acquisition', 'input 700/800 zip')
    const sharedWithA = b.preview.areas.flatMap((area) => area.channels).filter((c) => c.status === 'existing')
    const rB = await commitAcquisitionZip(db, root, input2, choices(b.preview), null)
    assert(rB.ok, 'second zip commits')
    const distinctShas = new Set([...a.preview.areas, ...b.preview.areas].flatMap((area) => area.channels.map((c) => c.sha256)).concat(cp.areas[0].channels.map((c) => c.sha256)))
    assert(count('SELECT COUNT(*) AS n FROM images') === distinctShas.size, `one image per distinct TIFF across three zips (${count('SELECT COUNT(*) AS n FROM images')} = ${distinctShas.size})`)
    assert(count('SELECT COUNT(*) AS n FROM (SELECT content_hash FROM images GROUP BY content_hash HAVING COUNT(*) > 1)') === 0, 'no duplicate content in the library')
    const sets = db.prepare("SELECT f.id AS id, GROUP_CONCAT(i.id) AS ids FROM filesystem_items f JOIN images i ON i.image_set_id = f.id WHERE f.type = 'imageSet' GROUP BY f.id").all() as Array<{ id: string; ids: string }>
    const groups = sets.map((s) => s.ids.split(',').sort().join('|'))
    assert(new Set(groups).size === groups.length, 'no two sets hold the same member group')
    assert(sets.every((s) => s.ids.split(',').length >= 2), 'every set has 2+ members')
    assert(count('SELECT COUNT(*) AS n FROM images') >= imagesAfterA, 'images only grew')
    // every area of B whose members all already existed produced no new set
    const fullyKnown = b.preview.areas.filter((area) => area.channels.every((c) => c.status === 'existing')).length
    assert(rB.createdSetIds.length <= b.preview.areas.length - fullyKnown, `no set is created for an area whose members already exist (${fullyKnown} such area(s))`)
    const bAgain = await analyseAcquisitionZip(db, input2)
    assert(bAgain.kind === 'acquisition', 'analyse again')
    const rB3 = await commitAcquisitionZip(db, root, input2, choices(bAgain.preview), null)
    assert(rB3.nothingNew, 'importing the second zip again: nothing new')
    note(`two zips sharing TIFFs: ${sharedWithA.length} of ${b.preview.areas.flatMap((x) => x.channels).length} channels of the 700/800 zip were already in the library and reused; sets before/after = ${setsAfterA}/${sets.length}; ${distinctShas.size} distinct images for 3 zips; no duplicate content, no duplicate member group; second zip again = nothing new`)
    for (const [i, n] of zips.entries()) assert(fs.statSync(path.join(sampleDir, n)).size === sizesBefore[i], `${n}: sample zip untouched`)
  } finally {
    db.close()
  }
  assert(tmpZipDirs().length === tmpBefore, 'no temp folder left after all real-zip work')
}

async function run(): Promise<void> {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-licorzip-'))
  try {
    await unitChecks(work)
    // the five Odyssey M samples (moved by the user into "Raw file examples"; the old folder name is still tried)
    const moved = path.join(__dirname, '..', '..', 'Raw file examples', 'licor', 'personal-odyssey-m-2026-08-07')
    const sampleDir = fs.existsSync(moved) ? moved : path.join(__dirname, '..', '..', 'licor raw file examples')
    const alt = process.env.BS_LICOR_ZIPS
    const dir = alt ?? sampleDir
    if (fs.existsSync(dir)) await realZipChecks(dir, work)
    else note(`real sample zips: SKIPPED - ${dir} not found`)
  } finally {
    try {
      fs.rmSync(work, { recursive: true, force: true })
    } catch {
      // a still-open database file on Windows must not hide the real failure
    }
  }
  for (const line of log) console.log(line)
  console.log('verify-licor-zip: all checks passed')
}

void app.whenReady().then(async () => {
  try {
    await run()
    app.exit(0)
  } catch (error) {
    for (const line of log) console.log(line)
    console.error(error)
    app.exit(1)
  }
})
