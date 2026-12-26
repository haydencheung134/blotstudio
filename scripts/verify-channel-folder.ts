// §8.2.5.7 / §8.2.5.2 (rev 234, Prompt 120): (A) the Inspector's `Acquisition` rows for an acquisition image vs a plain image, (B) a folder of same-stem channel
// TIFFs becomes ONE acquisition and ONE image set, a folder that fails the rule is imported as separate images with the reason, a single TIFF stays a plain
// image, and a zip folder without `_acq.txt` takes the same path.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-channel-folder.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { redo, undo } from '../src/main/db/mutate'
import { getAcquisitionInfo } from '../src/main/db/acquisitionRepository'
import { commitAcquisition } from '../src/main/import/acquisitionCommit'
import { describeLooseTiffs } from '../src/main/import/describeLooseTiffs'
import { analyseChannelFolder, commitChannelFolder } from '../src/main/import/folderAcquisition'
import { commitImport } from '../src/main/import/importPipeline'
import { sha256Stream } from '../src/main/import/hash'
import { readTiffInfo, encodeFloat32Tiff } from '../src/main/import/tiffReader'
import { analyseAcquisitionZip, commitAcquisitionZip } from '../src/main/import/zipImport'
import { planChannelFolder } from '../src/shared/channelFolder'
import { acquisitionRows, channelLine, formatAcquiredLocal } from '../src/shared/acquisitionInfo'
import type { AcquisitionChoices } from '../src/shared/acquisitionTypes'
import { buildZip } from './helpers/zipBuilder'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const log: string[] = []
const note = (line: string): void => void log.push(line)

function tiff(seed: number, width = 24, height = 16, text?: Parameters<typeof encodeFloat32Tiff>[4]): Buffer {
  return encodeFloat32Tiff(Float32Array.from({ length: width * height }, (_, i) => ((i * 7 + seed * 131) % 997) + seed * 0.25), width, height, undefined, text)
}

function ruleChecks(): void {
  const f = (name: string, w = 10, h = 10): { name: string; width: number | null; height: number | null } => ({ name, width: w, height: h })
  const ok = planChannelFolder([f('scanA_700.tif'), f('scanA_800.tif'), f('scanA_488.tif')])
  assert(ok.ok && ok.stem === 'scanA' && ok.channels.map((c) => c.label).join() === '488,700,800' && ok.channels.map((c) => c.name).join() === 'scanA_488.tif,scanA_700.tif,scanA_800.tif', 'scanA_700 / 800 / 488 -> stem scanA, channels 488, 700, 800 in numeric order')
  const dash = planChannelFolder([f('a-1.TIFF'), f('a-2.TIFF')])
  assert(dash.ok && dash.stem === 'a' && dash.channels.map((c) => c.label).join() === '1,2', 'a dash is a separator; the extension is stripped (.TIFF)')
  const spaced = planChannelFolder([f('my scan 1.tif'), f('my scan 2.tif')])
  assert(spaced.ok && spaced.stem === 'my scan', 'a space is a separator; the stem keeps its inner spaces')
  const multi = planChannelFolder([f('HC_025_700.tif'), f('HC_025_800.tif')])
  assert(multi.ok && multi.stem === 'HC_025' && multi.channels.map((c) => c.label).join() === '700,800', 'the LONGEST common prefix up to the LAST separator is the stem')
  const words = planChannelFolder([f('exp1_DAPI.tif'), f('exp1_GFP.tif'), f('exp1_Cy5.tif')])
  assert(words.ok && words.channels.map((c) => c.label).join() === 'Cy5,DAPI,GFP', 'word labels sort alphabetically')
  const refuse = (label: string, files: Array<{ name: string; width: number | null; height: number | null }>, pattern: RegExp): void => {
    const plan = planChannelFolder(files)
    assert(!plan.ok && pattern.test(plan.reason), `${label}: ${plan.ok ? 'was grouped' : plan.reason}`)
  }
  refuse('a single file', [f('only_700.tif')], /at least 2/)
  refuse('different sizes', [f('s_700.tif', 10, 10), f('s_800.tif', 10, 12)], /differ in pixel size/)
  refuse('an unreadable TIFF', [f('s_700.tif'), { name: 's_800.tif', width: null, height: null }], /not a readable TIFF/)
  refuse('no shared stem', [f('alpha.tif'), f('beta.tif')], /share a stem/)
  refuse('a prefix that does not end at a separator', [f('scanA_700.tif'), f('scanB_700.tif')], /share a stem/)
  refuse('a name that is only the stem', [f('scan_.tif'), f('scan_700.tif')], /only the stem|channel name/)
  refuse('two files with the same label', [f('a_X.tif'), f('a_x.tif')], /same channel name/)
  note('stem rule: 5 groupings (numeric / dash / space / long stem / word labels) and 7 refusals (1 file, sizes differ, unreadable, no stem, prefix not at a separator, stem-only name, duplicate label)')
}

async function run(): Promise<void> {
  ruleChecks()
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-chanfolder-'))
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-chanfolder-lib-'))
  const db = openOrCreateProjectDatabase(root)
  const tip = (): number => (db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM history').get() as { n: number }).n
  const steps = (since: number): number => (db.prepare('SELECT COUNT(DISTINCT command_seq) AS n FROM history WHERE id > ?').get(since) as { n: number }).n
  const count = (sql: string): number => (db.prepare(sql).get() as { n: number }).n
  const choicesFor = (areas: number[]): AcquisitionChoices => ({ scanAreas: areas.map((n) => ({ channels: Array.from({ length: n }, () => ({ include: true, duplicate: 'use-existing' as const })) })) })
  const write = (dir: string, name: string, data: Buffer): string => {
    fs.mkdirSync(dir, { recursive: true })
    const file = path.join(dir, name)
    fs.writeFileSync(file, data)
    return file
  }
  try {
    // ================= (B1) the folder of three channels =================
    const folderA = path.join(work, 'blot scan')
    write(folderA, 'scanA_700.tif', tiff(1, 24, 16, { make: 'Acme', model: 'Imager 3', software: 'AcmeScan 1.2', artist: 'imager-07' }))
    write(folderA, 'scanA_800.tif', tiff(2, 24, 16, { make: 'Acme', model: 'Imager 3', software: 'AcmeScan 1.2', artist: 'imager-07' }))
    write(folderA, 'scanA_488.tif', tiff(3, 24, 16, { make: 'Acme', model: 'Imager 3', software: 'AcmeScan 1.2', artist: 'imager-07' }))
    write(folderA, 'notes.txt', Buffer.from('ignored'))
    const info0 = readTiffInfo(path.join(folderA, 'scanA_700.tif'))
    assert(info0.text.make === 'Acme' && info0.text.model === 'Imager 3' && info0.text.software === 'AcmeScan 1.2' && info0.text.artist === 'imager-07', 'the test TIFFs carry tags 271 / 272 / 305 / 315')
    const analysis = await analyseChannelFolder(db, folderA)
    assert(analysis.kind === 'acquisition', `three same-stem TIFFs are one acquisition (${analysis.kind})`)
    const p = analysis.preview
    assert(p.sourceKind === 'channel-folder' && p.sourceName === 'blot scan' && p.areas.length === 1 && p.areas[0].name === 'scanA', 'one scan area named by the stem')
    assert(p.areas[0].channels.map((c) => c.label).join() === '488,700,800' && p.areas[0].channels.every((c) => c.status === 'new' && c.sha256.length === 64), 'channels 488, 700, 800, all new, hashed')
    assert(p.instrument?.vendor === 'Acme' && p.instrument?.model === 'Imager 3' && p.instrument?.name === 'imager-07' && p.instrument?.softwareVersion === 'AcmeScan 1.2' && p.acquiredAt === null, 'instrument fields from TIFF tags 271 / 272 / 305 / 315; no invented acquisition time')
    const mark = tip()
    const committed = await commitChannelFolder(db, root, folderA, choicesFor([3]), null)
    assert(committed.ok && committed.createdImageIds.length === 3 && committed.createdSetIds.length === 1 && committed.acquisitionIds.length === 1 && steps(mark) === 1, 'one acquisition, one set, three images, ONE undo step')
    const members = db.prepare('SELECT id, channel_slot, channel_title, image_set_id, original_filename FROM images WHERE image_set_id = ? ORDER BY CAST(SUBSTR(channel_slot, 2) AS INTEGER)').all(committed.createdSetIds[0]) as Array<{ id: string; channel_slot: string; channel_title: string; original_filename: string }>
    assert(members.map((m) => m.channel_slot).join() === 'C1,C2,C3' && members.map((m) => m.channel_title).join() === '488,700,800' && members[0].original_filename === 'scanA_488.tif', 'slots C1-C3, titles 488 / 700 / 800')
    assert((db.prepare('SELECT name FROM filesystem_items WHERE id = ?').get(committed.createdSetIds[0]) as { name: string }).name === 'scanA', 'set named by the stem')
    const acq = db.prepare('SELECT * FROM acquisitions').get() as Record<string, unknown>
    assert(acq.source_kind === 'channel-folder' && acq.source_name === 'blot scan' && acq.instrument_model === 'Imager 3' && acq.instrument_name === 'imager-07' && acq.software_version === 'AcmeScan 1.2' && acq.acquired_at === null, 'acquisitions row from tags')
    undo(db)
    assert(count('SELECT COUNT(*) AS n FROM images') === 0 && count('SELECT COUNT(*) AS n FROM acquisitions') === 0, 'undo removes the folder import')
    redo(db)
    const again = await analyseChannelFolder(db, folderA)
    assert(again.kind === 'acquisition' && again.preview.areas[0].channels.every((c) => c.status === 'existing' && c.existingSetName === 'scanA'), 'dropping the folder again: every channel is already in the library, in its set')
    const re = await commitChannelFolder(db, root, folderA, choicesFor([3]), null)
    assert(re.nothingNew, 'and importing it again is "Nothing new"')
    note('folder of 3 channels (scanA_700/800/488): one acquisition, one set "scanA", slots C1-C3 = 488/700/800, instrument from TIFF tags, one undo step; again = already in library / nothing new')

    // ================= (A) the Inspector rows =================
    const info = getAcquisitionInfo(db, members[1].id)
    assert(info !== null && info.channels.length === 3 && info.instrumentModel === 'Imager 3', 'a set member resolves to the set: the lead member acquisition once + a per-channel list')
    const rows = acquisitionRows(info)
    assert(rows.some((r) => r.label === 'Instrument' && r.value === 'Acme Imager 3 · imager-07') && rows.some((r) => r.label === 'Software' && r.value === 'AcmeScan 1.2') && rows.some((r) => r.label === 'Source' && r.value === 'blot scan'), `rows: ${rows.map((r) => `${r.label}=${r.value}`).join(' | ')}`)
    assert(!rows.some((r) => r.label === 'Acquired' || r.label === 'User' || r.label === 'Scan comment' || r.label === 'Scan area'), 'rows with no value are left out (no empty lines)')
    assert(info.channels.map((c) => channelLine(c)).join('|') === 'C1 · 488 · scanA_488|C2 · 700 · scanA_700|C3 · 800 · scanA_800', `channel lines (${info.channels.map((c) => channelLine(c)).join(' | ')})`)

    // a fully populated (LI-COR style) acquisition
    const full = write(path.join(work, 'full'), 'lic_488.tif', tiff(10))
    const full2 = write(path.join(work, 'full'), 'lic_700.tif', tiff(11))
    const d = describeLooseTiffs([full, full2], { labels: ['488', '700'], areaName: 'lic' })
    d.sourceKind = 'licor-zip'
    d.source = { path: path.join(work, 'x.zip'), name: 'x.zip', sha256: 'cd'.repeat(32), sizeBytes: 5 }
    d.instrument = { vendor: 'LI-COR', model: 'Odyssey M', name: 'LICOR-ODM-0442', softwareVersion: 'LI-COR Acquisition v2.4.0.111', firmwareVersion: '1.0.34' }
    d.acquiredAt = '2026-08-07T16:19:58.018+01:00'
    d.user = 'Lab User'
    d.scanAreas[0].comment = 'HC025-6 input'
    d.scanAreas[0].areaMm = { x: 9, y: 21, w: 138, h: 55 }
    d.scanAreas[0].rawMetadataText = 'ImageId=lic\r\n'
    d.scanAreas[0].channels[1].wavelengthEx = 685
    d.scanAreas[0].channels[1].wavelengthEm = 720
    d.scanAreas[0].channels[1].acqSettingsText = '685Ex-720Em_ChannelSettings=504, 1, 17678, 0, 255, 0, 0'
    d.scanAreas[0].channels[1].rawLabel = '685Ex-720Em'
    const fr = await commitAcquisition(db, root, d, choicesFor([2]), null)
    const lic = getAcquisitionInfo(db, fr.createdImageIds[1])
    assert(lic !== null, 'the LI-COR style image has acquisition info')
    const licRows = acquisitionRows(lic)
    const get = (label: string): string | undefined => licRows.find((r) => r.label === label)?.value
    assert(get('Instrument') === 'LI-COR Odyssey M · LICOR-ODM-0442', `instrument model + name (${get('Instrument')})`)
    assert(get('Software') === 'LI-COR Acquisition v2.4.0.111' && get('Firmware') === '1.0.34' && get('User') === 'Lab User' && get('Scan comment') === 'HC025-6 input' && get('Source') === 'x.zip', 'software, firmware, user, comment, source')
    assert(get('Acquired') === formatAcquiredLocal('2026-08-07T16:19:58.018+01:00') && /^2026-08-0[67] \d\d:\d\d$/.test(get('Acquired') ?? ''), `acquired time in local time, app date format (${get('Acquired')})`)
    assert(get('Scan area') === 'X 9, Y 21, 138 × 55 mm', `scan area in mm (${get('Scan area')})`)
    assert(lic.rawMetadataText === 'ImageId=lic\r\n', 'the raw metadata text is available for the Copy button')
    assert(channelLine(lic.channels[1]) === 'C2 · 700 · 685Ex-720Em · Ex 685 nm / Em 720 nm' && lic.channels[1].settingsText === '685Ex-720Em_ChannelSettings=504, 1, 17678, 0, 255, 0, 0', 'per-channel line: slot, label, raw label, excitation / emission, verbatim settings')

    // a plain image: nothing at all
    const plainFile = write(path.join(work, 'plain'), 'plain.tif', tiff(20))
    const plain = await commitImport(db, root, [{ path: plainFile, fileSizeBytes: fs.statSync(plainFile).size, hash: await sha256Stream(plainFile), mimeType: 'image/tiff' }], null)
    assert(getAcquisitionInfo(db, plain.imageIds[0]) === null, 'a plain image has no acquisition info: the section renders nothing')
    assert(getAcquisitionInfo(db, 'no-such-image') === null, 'an unknown id has none either')
    // an acquisition image removed from its set keeps its own acquisition; an image set with NO acquisition image shows nothing
    note('Inspector rows: set member -> lead acquisition once + 3 channel lines; LI-COR style image -> instrument, software, firmware, local time, user, comment, area, source, channels with nm + settings, raw text; plain image -> nothing')

    // ================= (B2) failing folders import as separate images, with the reason =================
    const folderB = path.join(work, 'mismatched')
    write(folderB, 'run_700.tif', tiff(30, 24, 16))
    write(folderB, 'run_800.tif', tiff(31, 30, 20))
    const sep = await analyseChannelFolder(db, folderB)
    assert(sep.kind === 'separate' && /differ in pixel size/.test(sep.preview.separateReason ?? '') && sep.preview.areas[0].channels.length === 2, `mismatched sizes -> separate images with the reason (${sep.kind === 'separate' ? sep.preview.separateReason : sep.kind})`)
    const folderC = path.join(work, 'nostem')
    write(folderC, 'alpha.tif', tiff(40))
    write(folderC, 'beta.tif', tiff(41))
    const sep2 = await analyseChannelFolder(db, folderC)
    assert(sep2.kind === 'separate' && /share a stem/.test(sep2.preview.separateReason ?? ''), 'no shared stem -> separate images with the reason')
    const refused = await commitChannelFolder(db, root, folderB, choicesFor([2]), null)
    assert(!refused.ok && /not channels of one scan/.test(refused.error ?? '') && count('SELECT COUNT(*) AS n FROM images') === 6, 'committing a folder that fails the rule creates nothing')
    const folderD = path.join(work, 'single')
    write(folderD, 'one_700.tif', tiff(50))
    write(folderD, 'readme.txt', Buffer.from('x'))
    assert((await analyseChannelFolder(db, folderD)).kind === 'none', 'a single TIFF: not an acquisition (the ordinary import applies, a plain image)')
    assert((await analyseChannelFolder(db, path.join(work, 'does-not-exist'))).kind === 'none', 'a folder that cannot be read: none')
    // non-recursive: TIFFs inside a sub-folder do not count
    const folderE = path.join(work, 'nested')
    write(path.join(folderE, 'inner'), 'deep_700.tif', tiff(60))
    write(path.join(folderE, 'inner'), 'deep_800.tif', tiff(61))
    assert((await analyseChannelFolder(db, folderE)).kind === 'none', 'the scan is NON-recursive: TIFFs in a sub-folder are not grouped')
    note('folders that fail the rule: sizes differ / no stem -> kind "separate" with the reason; commit refuses to group them; one TIFF -> none; unreadable folder -> none; sub-folders not scanned')

    // ================= (B3) a zip folder without _acq.txt takes the same path =================
    const zipPath = path.join(work, 'plates.zip')
    fs.writeFileSync(
      zipPath,
      buildZip([
        { name: 'plates/', data: Buffer.alloc(0) },
        { name: 'plates/zoneZ_488.tif', data: tiff(70) },
        { name: 'plates/zoneZ_700.tif', data: tiff(71) },
        { name: 'bad/', data: Buffer.alloc(0) },
        { name: 'bad/q_700.tif', data: tiff(72, 24, 16) },
        { name: 'bad/q_800.tif', data: tiff(73, 30, 20) },
        { name: 'single/only_800.tif', data: tiff(74) }
      ])
    )
    const za = await analyseAcquisitionZip(db, zipPath)
    assert(za.kind === 'acquisition', `zip of channel folders is an acquisition (${za.kind})`)
    assert(za.preview.areas.length === 1 && za.preview.areas[0].name === 'zoneZ' && za.preview.areas[0].channels.map((c) => c.label).join() === '488,700' && za.preview.sourceKind === 'channel-folder', 'the folder with a shared stem is a channel group (areas: ' + za.preview.areas.map((a) => a.name).join() + ')')
    assert(za.preview.warnings.some((w) => /"bad".*differ in pixel size/.test(w)), `the folder that fails the rule is reported (${za.preview.warnings.join(' | ')})`)
    const zm = tip()
    const zc = await commitAcquisitionZip(db, root, zipPath, choicesFor([2]), null)
    assert(zc.ok && zc.createdImageIds.length === 2 && zc.createdSetIds.length === 1 && steps(zm) === 1, 'zip channel folder: 2 images, 1 set, one undo step')
    assert((db.prepare('SELECT name FROM filesystem_items WHERE id = ?').get(zc.createdSetIds[0]) as { name: string }).name === 'zoneZ', 'set named by the stem')
    note('zip folder without _acq.txt: the SAME stem rule - "plates/" grouped as set "zoneZ" (488, 700); "bad/" (sizes differ) and a lone TIFF reported/ignored; one undo step')

    assert((db.pragma('foreign_key_check') as unknown[]).length === 0 && db.pragma('integrity_check', { simple: true }) === 'ok', 'foreign_key_check + integrity_check clean')
  } finally {
    db.close()
    try {
      fs.rmSync(work, { recursive: true, force: true })
      fs.rmSync(root, { recursive: true, force: true })
    } catch {
      // Windows may still hold a handle; the real failure matters more
    }
  }
  for (const line of log) console.log(line)
  console.log('verify-channel-folder: all checks passed')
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
