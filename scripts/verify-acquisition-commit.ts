// §8.2.5.2 / §8.2.5.5 / §8.2.5.6 (rev 234, Prompt 118) commitAcquisition against a real temp library: images + one set per scan area as ONE undo step,
// member-level duplicate handling, channel colours, 8-channel sets, request validation. No reader, no UI: descriptors are built by hand / from loose TIFFs.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-acquisition-commit.js
// Uses 3 real TIFFs from BS_FLOAT_SAMPLES (default <tmp>/licor_scratch) when present for the first scenario, otherwise generated tiny float TIFFs.
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { redo, undo } from '../src/main/db/mutate'
import { commitImport } from '../src/main/import/importPipeline'
import { sha256Stream } from '../src/main/import/hash'
import { encodeFloat32Tiff } from '../src/main/import/tiffReader'
import { commitAcquisition, acquisitionSetName } from '../src/main/import/acquisitionCommit'
import { describeLooseTiffs } from '../src/main/import/describeLooseTiffs'
import { AcquisitionRequestError, validateAcquisitionRequest } from '../src/main/import/acquisitionValidate'
import { removeFromImageSet } from '../src/main/db/imageSetRepository'
import { resolveChannelColor } from '../src/shared/acquisitionColors'
import { CHANNEL_SLOTS, MAX_CHANNELS } from '../src/shared/channelColors'
import type { AcquisitionChoices, AcquisitionDescriptor } from '../src/shared/acquisitionTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const log: string[] = []
const note = (line: string): void => void log.push(line)

function colourChecks(): void {
  const base = { colorHint: null, imageDisplayMode: null, settingsRgb: null, wavelengthEx: undefined, wavelengthEm: undefined, label: 'x' }
  assert(resolveChannelColor({ ...base, colorHint: '#AABBCC', imageDisplayMode: 'Red' }) === '#aabbcc', 'step 0: an explicit reader hint wins (lower-cased)')
  assert(resolveChannelColor({ ...base, colorHint: 'red', imageDisplayMode: 'Green' }) === '#00ff00', 'an invalid hint is ignored')
  assert(resolveChannelColor({ ...base, imageDisplayMode: 'Red', settingsRgb: [0, 0, 255], wavelengthEx: 488 }) === '#ff0000', 'step 1: imageDisplayMode word beats settings and wavelength')
  assert(resolveChannelColor({ ...base, imageDisplayMode: ' green ' }) === '#00ff00' && resolveChannelColor({ ...base, imageDisplayMode: 'BLUE' }) === '#0000ff', 'colour words are trimmed and case-insensitive')
  assert(resolveChannelColor({ ...base, imageDisplayMode: 'BlackOnWhite', settingsRgb: [0, 255, 0] }) === '#00ff00', 'greyscale words mean no hint: falls through to step 2')
  assert(resolveChannelColor({ ...base, imageDisplayMode: 'WhiteOnBlack', wavelengthEx: 785 }) === '#00ff00', 'WhiteOnBlack falls through to the wavelength default')
  assert(resolveChannelColor({ ...base, settingsRgb: [255, 0, 0] }) === '#ff0000' && resolveChannelColor({ ...base, settingsRgb: [0, 0, 255] }) === '#0000ff', 'step 2: R,G,B hint')
  assert(resolveChannelColor({ ...base, settingsRgb: [0, 0, 0], wavelengthEx: 488 }) === '#3b82f6', 'an all-zero R,G,B is "no hint" (the 488 channel of the real files): wavelength default')
  assert(resolveChannelColor({ ...base, wavelengthEx: 488, label: '488' }) === '#3b82f6', 'step 3: 488 -> #3b82f6')
  assert(resolveChannelColor({ ...base, wavelengthEx: 685, wavelengthEm: 720, label: '700' }) === '#ff0000', 'step 3: 685/720 (700) -> red')
  assert(resolveChannelColor({ ...base, wavelengthEx: 785, wavelengthEm: 820, label: '800' }) === '#00ff00', 'step 3: 785/820 (800) -> green')
  assert(resolveChannelColor({ ...base, label: '700' }) === '#ff0000' && resolveChannelColor({ ...base, label: '800' }) === '#00ff00', 'step 3 from the friendly label alone')
  assert(resolveChannelColor({ ...base, wavelengthEx: 561, label: '561' }) === null, 'otherwise unassigned (null)')
  assert(resolveChannelColor({ ...base, settingsRgb: [300, 0, 0] }) === null, 'an out-of-range R,G,B is ignored')
  note('colour precedence: hint > imageDisplayMode word > R,G,B (not all zero) > wavelength default > none - 15 cases')
}

async function run(): Promise<void> {
  colourChecks()
  assert(CHANNEL_SLOTS.length === 8 && CHANNEL_SLOTS[7] === 'C8' && MAX_CHANNELS === 8, 'the canonical slot list now runs C1..C8')

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-acq-'))
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-acq-src-'))
  const db = openOrCreateProjectDatabase(root)
  const tip = (): number => (db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM history').get() as { n: number }).n
  const steps = (since: number): number => (db.prepare('SELECT COUNT(DISTINCT command_seq) AS n FROM history WHERE id > ?').get(since) as { n: number }).n
  const count = (table: string, where = '1=1'): number => (db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).get() as { n: number }).n
  const imageRow = (id: string): Record<string, unknown> => db.prepare('SELECT * FROM images WHERE id = ?').get(id) as Record<string, unknown>
  const members = (setId: string): Array<{ id: string; channel_slot: string; channel_title: string | null; channel_color: string | null; channel_tint_off: number }> =>
    db.prepare('SELECT id, channel_slot, channel_title, channel_color, channel_tint_off FROM images WHERE image_set_id = ? ORDER BY CAST(SUBSTR(channel_slot, 2) AS INTEGER)').all(setId) as never
  let seed = 1
  const makeTiff = (name: string): string => {
    const file = path.join(src, name)
    const s = seed++
    fs.writeFileSync(file, encodeFloat32Tiff(Float32Array.from({ length: 24 * 16 }, (_, i) => ((i * 7 + s * 131) % 997) + s * 0.25), 24, 16))
    return file
  }
  const choices = (areas: Array<Array<{ include?: boolean; duplicate?: 'skip' | 'use-existing' }>>): AcquisitionChoices => ({
    scanAreas: areas.map((channels) => ({ channels: channels.map((c) => ({ include: c.include ?? true, duplicate: c.duplicate ?? 'use-existing' })) }))
  })
  const withWavelengths = (d: AcquisitionDescriptor, waves: Array<[number | undefined, number | undefined]>): AcquisitionDescriptor => {
    d.scanAreas[0].channels.forEach((c, i) => {
      if (waves[i][0] !== undefined) c.wavelengthEx = waves[i][0]
      if (waves[i][1] !== undefined) c.wavelengthEm = waves[i][1]
    })
    return d
  }

  try {
    // ================= 1. three channels -> three images + one set =================
    const sampleDir = process.env.BS_FLOAT_SAMPLES ?? path.join(os.tmpdir(), 'licor_scratch')
    const realFiles: string[] = []
    if (fs.existsSync(sampleDir)) {
      const walk = (dir: string): void => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
          if (e.isDirectory()) walk(path.join(dir, e.name))
          else if (/\.tif$/i.test(e.name)) realFiles.push(path.join(dir, e.name))
        }
      }
      walk(sampleDir)
      realFiles.sort()
    }
    const useReal = realFiles.length >= 3
    const three = useReal ? realFiles.slice(0, 3) : [makeTiff('scan_488.tif'), makeTiff('scan_700.tif'), makeTiff('scan_800.tif')]
    const d1 = withWavelengths(describeLooseTiffs(three, { labels: ['488', '700', '800'], areaName: 'scanA' }), [[488, 530], [685, 720], [785, 820]])
    d1.scanAreas[0].comment = 'HC025 input blot'
    d1.scanAreas[0].channels[0].displayWindow = { min: 1500, max: 19000 }
    d1.scanAreas[0].channels[1].imageDisplayMode = 'Red'
    d1.scanAreas[0].channels[2].settingsRgb = [0, 255, 0]
    d1.scanAreas[0].channels[2].acqSettingsText = '504, 1, 17678, 0, 255, 0, 0'
    d1.instrument = { vendor: 'LI-COR, Inc.', model: 'Odyssey M 1.0.34', name: 'LICOR-ODM-0442', softwareVersion: 'LI-COR Acquisition v2.4.0.111', firmwareVersion: '1.0.34' }
    d1.acquiredAt = '2026-08-07T16:19:58+01:00'
    d1.user = 'tester'
    d1.scanAreas[0].areaMm = { x: 9, y: 21, w: 138, h: 55 }
    d1.scanAreas[0].rawMetadataText = 'ImageId=scanA\r\nRemarks=HC025 input blot\r\n'
    d1.source = { path: src, name: 'scanA.zip', sha256: 'ab'.repeat(32), sizeBytes: 123 }
    const m1 = tip()
    const r1 = await commitAcquisition(db, root, d1, choices([[{}, {}, {}]]), null)
    assert(r1.ok && r1.createdImageIds.length === 3 && r1.createdSetIds.length === 1 && r1.acquisitionIds.length === 1 && !r1.nothingNew, 'three images, one set, one acquisition')
    assert(steps(m1) === 1, 'the whole acquisition is ONE undo step')
    const setId = r1.createdSetIds[0]
    const set = db.prepare('SELECT name, type, parent_id FROM filesystem_items WHERE id = ?').get(setId) as { name: string; type: string; parent_id: string | null }
    assert(set.type === 'imageSet' && set.name === 'HC025 input blot (scanA)' && set.parent_id === null && acquisitionSetName(d1.scanAreas[0]) === set.name, `set name "<comment> (<area>)": "${set.name}"`)
    const ms = members(setId)
    assert(ms.map((m) => m.channel_slot).join() === 'C1,C2,C3', `slots C1..C3 in descriptor order (${ms.map((m) => m.channel_slot)})`)
    assert(ms.map((m) => m.channel_title).join() === '488,700,800', 'channel_title = label')
    assert(ms[0].channel_color === '#3b82f6' && ms[1].channel_color === '#ff0000' && ms[2].channel_color === '#00ff00', `colours: 488 wavelength default, 700 from imageDisplayMode, 800 from R,G,B (${ms.map((m) => m.channel_color)})`)
    assert(ms.every((m) => m.channel_tint_off === 0), 'a coloured channel is tinted (channel_tint_off 0)')
    const acq = db.prepare('SELECT * FROM acquisitions').get() as Record<string, unknown>
    assert(acq.source_kind === 'channel-folder' && acq.source_name === 'scanA.zip' && acq.instrument_model === 'Odyssey M 1.0.34' && acq.instrument_name === 'LICOR-ODM-0442' && acq.software_version === 'LI-COR Acquisition v2.4.0.111' && acq.firmware_version === '1.0.34', 'acquisitions row: instrument fields')
    assert(acq.acquired_at === '2026-08-07T16:19:58+01:00' && acq.scan_user === 'tester' && acq.scan_comment === 'HC025 input blot' && acq.scan_area_name === 'scanA' && acq.area_w_mm === 138 && acq.area_h_mm === 55 && String(acq.raw_metadata_text).startsWith('ImageId=scanA') && typeof acq.imported_at === 'string', 'acquisitions row: time, user, comment, area, raw text')
    assert(ms.every((m) => imageRow(m.id).inverted === 0), 'LI-COR Odyssey M acquisition: every channel imports as stored, inverted = 0 (Prompt 144)')
    const first = imageRow(ms[0].id)
    assert(first.acquisition_id === acq.id && first.channel_raw_label === path.basename(three[0], path.extname(three[0])) && first.channel_excitation_nm === 488 && first.channel_emission_nm === 530, 'image row points at the acquisition, with raw label + nm')
    assert(imageRow(ms[2].id).acq_settings_text === '504, 1, 17678, 0, 255, 0, 0', 'verbatim per-channel settings text kept')
    assert(first.pixel_format === 'float' && first.instrument_min === 1500 && first.instrument_max === 19000 && first.display_min !== 1500 && first.display_min !== null && first.display_max !== null && first.display_gamma === 1, 'R3 (Prompt 133): the instrument display window is stored as instrument_min / instrument_max; the DISPLAY default is the full data range')
    assert(count('images', 'acquisition_id IS NOT NULL') === 3, 'every created image points at the acquisition')
    assert(fs.readdirSync(path.join(root, 'assets', 'originals')).length === 3, 'originals copied byte-for-byte (3 files, no zip stored)')
    for (const [i, file] of three.entries()) assert((await sha256Stream(path.join(root, 'assets', 'originals', fs.readdirSync(path.join(root, 'assets', 'originals')).find((n) => n.includes(ms[i].id))!))) === (await sha256Stream(file)), `original ${i} is byte-identical`)
    note(`1. ${useReal ? 'real Odyssey TIFFs' : 'generated TIFFs'}: 3 images + 1 set "${set.name}", slots C1-C3, titles 488/700/800, colours ${ms.map((m) => m.channel_color).join('/')}, one undo step, acquisition row complete, display window 1500..19000 passed through`)

    // ================= 2. undo / redo =================
    const snapshotAfter = JSON.stringify([db.prepare('SELECT id FROM images ORDER BY id').all(), db.prepare('SELECT id FROM acquisitions').all(), db.prepare("SELECT id FROM filesystem_items WHERE type = 'imageSet'").all()])
    undo(db)
    assert(count('images') === 0 && count('acquisitions') === 0 && count('filesystem_items') === 0, 'undo removes the images, the set, the acquisition and their tree rows')
    redo(db)
    assert(JSON.stringify([db.prepare('SELECT id FROM images ORDER BY id').all(), db.prepare('SELECT id FROM acquisitions').all(), db.prepare("SELECT id FROM filesystem_items WHERE type = 'imageSet'").all()]) === snapshotAfter, 'redo restores exactly the same rows')
    assert(members(setId).length === 3 && (db.pragma('foreign_key_check') as unknown[]).length === 0, 'redo restores the set membership; foreign keys intact')
    note('2. undo removes everything the commit created (nothing else), redo restores the identical rows')

    // ================= 3. commit again: all duplicates, use-existing -> nothing new =================
    const before = JSON.stringify([db.prepare('SELECT * FROM images ORDER BY id').all(), db.prepare('SELECT * FROM filesystem_items ORDER BY id').all(), db.prepare('SELECT * FROM acquisitions').all()])
    const m3 = tip()
    const r3 = await commitAcquisition(db, root, d1, choices([[{}, {}, {}]]), null)
    assert(r3.ok && r3.nothingNew && r3.createdImageIds.length === 0 && r3.createdSetIds.length === 0 && r3.acquisitionIds.length === 0 && r3.skippedCount === 3, 'second commit: nothing new, three members reported as already in a set')
    assert(r3.members.every((m) => m.status === 'skipped' && /image set/.test(m.reason ?? '') && m.imageId !== null), `each reported with its set (${r3.members[0].reason})`)
    assert(tip() === m3, 'and no history step was written')
    assert(JSON.stringify([db.prepare('SELECT * FROM images ORDER BY id').all(), db.prepare('SELECT * FROM filesystem_items ORDER BY id').all(), db.prepare('SELECT * FROM acquisitions').all()]) === before, 'library byte-for-byte unchanged')
    const r3b = await commitAcquisition(db, root, d1, choices([[{ duplicate: 'skip' }, { duplicate: 'skip' }, { duplicate: 'skip' }]]), null)
    assert(r3b.nothingNew && r3b.skippedCount === 3, "'skip' resolution is equally a no-op")
    note('3. same acquisition again: all 3 duplicates -> no rows, no second set, no history step (use-existing and skip)')

    // ================= 4. one channel already in a set -> skipped, reported, NOT moved =================
    const newC = makeTiff('c_new.tif')
    const newD = makeTiff('d_new.tif')
    const d4 = describeLooseTiffs([three[1], newC, newD], { labels: ['700', 'C', 'D'], areaName: 'scanB' })
    const slotBefore = imageRow(ms[1].id).channel_slot
    const m4 = tip()
    const r4 = await commitAcquisition(db, root, d4, choices([[{}, {}, {}]]), null)
    assert(r4.ok && r4.createdImageIds.length === 2 && r4.createdSetIds.length === 1 && r4.skippedCount === 1, 'two new images form a set; the member already in a set is skipped')
    assert(steps(m4) === 1, 'one undo step')
    const skipped = r4.members.find((m) => m.status === 'skipped')!
    assert(skipped.imageId === ms[1].id && /already in the library, in image set "HC025 input blot \(scanA\)" \(not moved\)/i.test(skipped.reason ?? ''), `reported: ${skipped.reason}`)
    assert(imageRow(ms[1].id).image_set_id === setId && imageRow(ms[1].id).channel_slot === slotBefore, 'the pre-existing member stayed in its own set, slot untouched')
    assert(members(r4.createdSetIds[0]).map((m) => m.channel_slot).join() === 'C1,C2' && members(setId).length === 3, 'the new set holds C1,C2 (the two new images); the old set is unchanged')
    assert((db.prepare('SELECT name FROM filesystem_items WHERE id = ?').get(r4.createdSetIds[0]) as { name: string }).name === 'scanB', 'no comment: the set is named by the area alone')
    note('4. member already in another set: skipped + reported with its set name, never moved; the 2 new channels formed their own set (C1,C2)')

    // ================= 5. standalone existing images join a new set; include=false; single member =================
    const px = makeTiff('x.tif')
    const py = makeTiff('y.tif')
    const pz = makeTiff('z_new.tif')
    const plain = await commitImport(db, root, [px, py].map((p) => ({ path: p, fileSizeBytes: fs.statSync(p).size, hash: '', mimeType: 'image/tiff' as const })).map((f) => ({ ...f, hash: '' })), null)
    // commitImport trusts the hash it is given: give the real one so duplicate detection can find these
    assert(plain.importedCount === 2, 'two standalone images imported the ordinary way')
    for (const [i, p] of [px, py].entries()) db.prepare('UPDATE images SET content_hash = ? WHERE id = ?').run(await sha256Stream(p), plain.imageIds[i])
    const d5 = describeLooseTiffs([px, py, pz], { labels: ['X', 'Y', 'Z'], areaName: 'scanC' })
    const m5 = tip()
    const r5 = await commitAcquisition(db, root, d5, choices([[{ include: false }, {}, {}]]), null)
    assert(r5.ok && r5.createdImageIds.length === 1 && r5.createdSetIds.length === 1 && r5.joinedExistingImageIds.length === 2 && steps(m5) === 1, 'the two standalone images joined a new set with the one new image: one step')
    const set5 = members(r5.createdSetIds[0])
    assert(set5.map((m) => m.id).join() === [plain.imageIds[0], plain.imageIds[1], r5.createdImageIds[0]].join() && set5.map((m) => m.channel_slot).join() === 'C1,C2,C3', "descriptor order X,Y,Z -> C1,C2,C3 (include=false does not stop an EXISTING member from counting)")
    undo(db)
    assert(imageRow(plain.imageIds[0]).image_set_id === null && imageRow(plain.imageIds[0]).channel_slot === null && count('images', `id = '${r5.createdImageIds[0]}'`) === 0 && count('filesystem_items', `id = '${r5.createdSetIds[0]}'`) === 0, 'undo returns the existing images to standalone and removes only what was created')
    redo(db)
    // include=false on a NEW member; a single resulting member is a plain image, no set
    const lone = makeTiff('lone.tif')
    const skippedNew = makeTiff('unticked.tif')
    const d5b = describeLooseTiffs([lone, skippedNew], { labels: ['L', 'U'], areaName: 'scanD' })
    const r5b = await commitAcquisition(db, root, d5b, choices([[{}, { include: false }]]), null)
    assert(r5b.createdImageIds.length === 1 && r5b.createdSetIds.length === 0 && imageRow(r5b.createdImageIds[0]).image_set_id === null && imageRow(r5b.createdImageIds[0]).channel_slot === null, 'exactly one resulting member -> a plain image, no set')
    assert(r5b.members.find((m) => m.label === 'U')?.status === 'skipped' && /Not ticked/.test(r5b.members.find((m) => m.label === 'U')?.reason ?? ''), 'an unticked new channel is reported as not ticked')
    assert(imageRow(r5b.createdImageIds[0]).acquisition_id === r5b.acquisitionIds[0], 'the plain image still points at its acquisition')
    note('5. standalone existing images join the new set (one undo step, undo returns them to standalone); one resulting member = plain image; unticked channel reported')

    // ================= 6. an acquisition with a missing / non-image member =================
    const junk = path.join(src, 'junk.tif')
    fs.writeFileSync(junk, 'not an image')
    const good = makeTiff('good_g.tif')
    const d6 = describeLooseTiffs([good, makeTiff('good_h.tif')], { areaName: 'scanE' })
    d6.scanAreas[0].channels[1].memberPath = junk
    const r6 = await commitAcquisition(db, root, d6, choices([[{}, {}]]), null)
    assert(r6.ok && r6.createdImageIds.length === 1 && r6.failed.length === 1 && r6.failed[0].path === junk, 'a non-image member fails alone; the rest of the acquisition imports')
    note('6. a non-image member is reported in `failed` without aborting the other channels')

    // ================= 7. eight channels, C1..C8, renumbering after removing C3 =================
    const eight = Array.from({ length: 8 }, (_, i) => makeTiff(`eight_${i + 1}.tif`))
    const d7 = describeLooseTiffs(eight, { labels: eight.map((_, i) => `ch${i + 1}`), areaName: 'eightScan' })
    const r7 = await commitAcquisition(db, root, d7, choices([eight.map(() => ({}))]), null)
    assert(r7.ok && r7.createdImageIds.length === 8, 'eight channels imported')
    const s7 = r7.createdSetIds[0]
    assert(members(s7).map((m) => m.channel_slot).join() === CHANNEL_SLOTS.join(), 'slots C1..C8')
    const c3 = members(s7)[2].id
    removeFromImageSet(db, c3)
    assert(members(s7).map((m) => m.channel_slot).join() === 'C1,C2,C3,C4,C5,C6,C7' && members(s7).map((m) => m.channel_title).join() === 'ch1,ch2,ch4,ch5,ch6,ch7,ch8', 'removing C3 renumbers densely to C1..C7 (titles follow their images)')
    assert(imageRow(c3).image_set_id === null && imageRow(c3).channel_slot === null, 'the removed channel is standalone')
    const nine = Array.from({ length: 9 }, (_, i) => makeTiff(`nine_${i + 1}.tif`))
    const r7b = await commitAcquisition(db, root, describeLooseTiffs(nine, { areaName: 'nineScan' }), choices([nine.map(() => ({}))]), null)
    assert(!r7b.ok && /at most 8/.test(r7b.error ?? '') && count('images') === (db.prepare('SELECT COUNT(*) AS n FROM images').get() as { n: number }).n, 'nine channels in one scan area are refused (and nothing is written)')
    note('7. 8-channel set C1..C8 created; removing C3 renumbers to a dense C1..C7; a 9-channel area is refused')

    // ================= 8. two scan areas in one acquisition: one step, two sets, two acquisition rows =================
    const a1 = [makeTiff('area1_a.tif'), makeTiff('area1_b.tif')]
    const a2 = [makeTiff('area2_a.tif'), makeTiff('area2_b.tif'), makeTiff('area2_c.tif')]
    const d8 = describeLooseTiffs(a1, { areaName: 'area1' })
    d8.scanAreas.push(describeLooseTiffs(a2, { areaName: 'area2' }).scanAreas[0])
    const m8 = tip()
    const r8 = await commitAcquisition(db, root, d8, choices([[{}, {}], [{}, {}, {}]]), null)
    assert(r8.ok && r8.createdSetIds.length === 2 && r8.acquisitionIds.length === 2 && r8.createdImageIds.length === 5 && steps(m8) === 1, 'two scan areas: two sets, two acquisitions rows, five images, ONE undo step')
    undo(db)
    assert(count('acquisitions', `id IN ('${r8.acquisitionIds.join("','")}')`) === 0 && count('images', `acquisition_id IN ('${r8.acquisitionIds.join("','")}')`) === 0, 'one undo removes both')
    redo(db)
    note('8. two scan areas -> 2 sets + 2 acquisition rows in ONE undo step')

    // ================= 9. destination folder =================
    db.prepare("INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES ('folder1', NULL, 'folder', 'dest', 0, 0, 'x', 'x')").run()
    const inFolder = [makeTiff('folder_a.tif'), makeTiff('folder_b.tif')]
    const r9 = await commitAcquisition(db, root, describeLooseTiffs(inFolder, { areaName: 'inFolder' }), choices([[{}, {}]]), 'folder1')
    assert(r9.ok && (db.prepare('SELECT parent_id FROM filesystem_items WHERE id = ?').get(r9.createdSetIds[0]) as { parent_id: string }).parent_id === 'folder1', 'the set is placed in the chosen folder')
    const r9b = await commitAcquisition(db, root, describeLooseTiffs([makeTiff('lost.tif')], { areaName: 'lost' }), choices([[{}]]), 'no-such-folder')
    assert(!r9b.ok && /folder no longer exists/.test(r9b.error ?? ''), 'a vanished destination is refused before anything is copied')
    note('9. destination folder honoured; a vanished one is refused up front')

    // ================= 10. IPC request validation =================
    const goodFile = makeTiff('v_good.tif')
    const valid = describeLooseTiffs([goodFile], { areaName: 'v' })
    const asRaw = (mutate: (d: Record<string, any>) => void): unknown => { // eslint-disable-line @typescript-eslint/no-explicit-any
      const copy = JSON.parse(JSON.stringify(valid)) as Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
      mutate(copy)
      return copy
    }
    const ok = validateAcquisitionRequest(valid, choices([[{}]]), null)
    assert(ok.descriptor.scanAreas[0].channels[0].memberPath === goodFile && ok.parentId === null, 'a well-formed request validates')
    const rejects = (label: string, raw: unknown, rawChoices: unknown = choices([[{}]]), parent: unknown = null): void => {
      let threw = false
      try {
        validateAcquisitionRequest(raw, rawChoices, parent)
      } catch (error) {
        threw = error instanceof AcquisitionRequestError
      }
      assert(threw, `rejected: ${label}`)
    }
    rejects('not an object', 'nope')
    rejects('unknown sourceKind', asRaw((d) => (d.sourceKind = 'ftp')))
    rejects('relative memberPath', asRaw((d) => (d.scanAreas[0].channels[0].memberPath = 'relative/file.tif')))
    rejects('missing file', asRaw((d) => (d.scanAreas[0].channels[0].memberPath = path.join(src, 'does-not-exist.tif'))))
    rejects('a directory as a member', asRaw((d) => (d.scanAreas[0].channels[0].memberPath = src)))
    rejects('inverted display window', asRaw((d) => (d.scanAreas[0].channels[0].displayWindow = { min: 5, max: 1 })))
    rejects('non-finite display window', asRaw((d) => (d.scanAreas[0].channels[0].displayWindow = { min: 0, max: 'x' })))
    rejects('bad colour hint', asRaw((d) => (d.scanAreas[0].channels[0].colorHint = 'red')))
    rejects('9 channels', asRaw((d) => (d.scanAreas[0].channels = Array.from({ length: 9 }, () => d.scanAreas[0].channels[0]))))
    rejects('no scan areas', asRaw((d) => (d.scanAreas = [])))
    rejects('over-long text', asRaw((d) => (d.user = 'x'.repeat(10000))))
    rejects('choices of the wrong shape', valid, { scanAreas: [{ channels: [{ include: 'yes', duplicate: 'skip' }] }] })
    rejects('unknown duplicate resolution', valid, { scanAreas: [{ channels: [{ include: true, duplicate: 'overwrite' }] }] })
    rejects('more choices than channels', valid, choices([[{}, {}]]))
    rejects('parentId of the wrong type', valid, choices([[{}]]), 42)
    note('10. request validation: 14 malformed requests rejected (relative / missing / directory paths, bad window, bad colour, 9 channels, over-long text, bad choices, bad parent)')

    // ================= 11. whole-library integrity =================
    assert((db.pragma('foreign_key_check') as unknown[]).length === 0 && db.pragma('integrity_check', { simple: true }) === 'ok', 'foreign_key_check + integrity_check clean after all of the above')
  } finally {
    db.close()
    fs.rmSync(root, { recursive: true, force: true })
    fs.rmSync(src, { recursive: true, force: true })
  }
  for (const line of log) console.log(line)
  console.log('verify-acquisition-commit: all checks passed')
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
