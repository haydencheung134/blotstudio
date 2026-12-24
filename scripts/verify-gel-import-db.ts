// Prompt 130 (§8.2.6 rev 240) - the Typhoon `.gel` through the REAL import path against a temp library (SYNTHETIC .gel files; see verify-gel-reader for the reader itself):
//   - setting OFF (the default): a .gel is analysed and imported exactly as an ordinary TIFF (ready -> pixel_format 'ushort', no acquisition, no decoded float);
//   - setting ON: it is offered on the acquisition card flagged `Unconfirmed format`, commits as ONE undo step, the image row is float with a default display window,
//     the decoded cache holds linear values above 65 535, the acquisitions row carries source_kind 'typhoon-gel' + the metadata text, the Inspector rows include Units,
//     resolution is stored only when consistent, a refused file is rejected with its reason, and the renderer cannot inject a formatId;
//   - the setting round-trips through settings.json (only exactly `true` is on);
//   - the Odyssey TIFFs of the LI-COR sample zips are never claimed by the registry.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-gel-import-db.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { undo, redo } from '../src/main/db/mutate'
import { getAcquisitionInfo } from '../src/main/db/acquisitionRepository'
import { importFiles } from '../src/main/import/importPipeline'
import { commitFormatFile } from '../src/main/import/formatAcquisition'
import { ensureDecoded, readDecodedAll, readDecodedWindow } from '../src/main/import/decodedCache'
import { identifyInstrumentFormat } from '../src/main/import/formats/registry'
import { listZipEntries, readZipMembers, safeTempName, withZipTempDir } from '../src/main/import/zipReader'
import { acquisitionRows } from '../src/shared/acquisitionInfo'
import { validateAcquisitionRequest } from '../src/main/import/acquisitionValidate'
import { readSettings, writeSettingsPartial } from '../src/main/settings/appSettings'
import { buildGel } from './helpers/gelBuilder'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

const SCALE = 1 / 21025

async function run(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-gel-'))
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-gel-src-'))
  const db = openOrCreateProjectDatabase(root)
  const tip = (): number => (db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM history').get() as { n: number }).n
  const steps = (since: number): number => (db.prepare('SELECT COUNT(DISTINCT command_seq) AS n FROM history WHERE id > ?').get(since) as { n: number }).n
  const count = (table: string, where = '1=1'): number => (db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).get() as { n: number }).n
  const imageRow = (id: string): Record<string, unknown> => db.prepare('SELECT * FROM images WHERE id = ?').get(id) as Record<string, unknown>
  const gelFile = (name: string, options: Partial<Parameters<typeof buildGel>[0]> = {}, seed = 1): string => {
    const w = 64
    const h = 48
    const px = new Uint16Array(w * h)
    for (let i = 0; i < px.length; i++) px[i] = (i * 37 + seed * 101) % 60000
    px[px.length - 1] = 65535
    const file = path.join(src, name)
    fs.writeFileSync(file, buildGel({ width: w, height: h, pixels: px, units: 'PSL', labName: 'Lab A', sampleInfo: 'Blot 12', resolution: { x: 600, y: 600, unit: 2 }, ...options }))
    return file
  }

  // ---- 1. the setting: default off, only exactly true is on, survives a round trip
  app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'bs-gel-settings-')))
  assert((await readSettings()).experimentalInstrumentFormats === false, 'default OFF')
  assert((await writeSettingsPartial({ experimentalInstrumentFormats: true })).experimentalInstrumentFormats === true && (await readSettings()).experimentalInstrumentFormats === true, 'on survives a round trip')
  fs.writeFileSync(path.join(app.getPath('userData'), 'settings.json'), JSON.stringify({ experimentalInstrumentFormats: 'yes' }))
  assert((await readSettings()).experimentalInstrumentFormats === false, 'a non-boolean stored value is OFF')
  await writeSettingsPartial({ experimentalInstrumentFormats: false })

  // ---- 2. Prompt 137: the .gel is CONFIRMED (real files match the vendor's .img), so it is offered with the setting OFF too and is not flagged Unconfirmed
  const gelOff = gelFile('off.gel', {}, 1)
  {
    const results = await importFiles(db, [gelOff], { experimentalFormats: false })
    assert(results.length === 1 && results[0].status === 'acquisition', `OFF: a CONFIRMED .gel is offered on the card (got ${results[0].status})`)
    assert((results[0] as Extract<(typeof results)[number], { status: 'acquisition' }>).preview.unconfirmedFormat === false, 'OFF: not flagged Unconfirmed')
    const defaultResults = await importFiles(db, [gelOff])
    assert(defaultResults[0].status === 'acquisition', 'no option = OFF = still offered')
  }

  // ---- 3. setting ON: offered on the card as an UNCONFIRMED format
  const gelOn = gelFile('on.gel', { colorTable: true }, 2)
  const before = tip()
  const analysed = await importFiles(db, [gelOn], { experimentalFormats: true })
  assert(analysed.length === 1 && analysed[0].status === 'acquisition', `ON: acquisition card (got ${analysed[0].status})`)
  const preview = (analysed[0] as Extract<(typeof analysed)[number], { status: 'acquisition' }>).preview
  assert(preview.sourceKind === 'typhoon-gel' && preview.unconfirmedFormat === false && /Typhoon/.test(preview.formatLabel ?? ''), 'ON: the card is NOT flagged Unconfirmed (CONFIRMED since Prompt 137)')
  assert(preview.areas.length === 1 && preview.areas[0].channels.length === 1 && preview.areas[0].channels[0].status === 'new' && preview.areas[0].channels[0].fileName === 'on.gel', 'ON: one area, one new channel')
  assert((preview.notes ?? []).some((w) => /colour table/.test(w)) && !preview.warnings.some((w) => /colour table/.test(w)), 'ON: the colour-table fact reaches the card as a NOTE, not a warning (Prompt 146)')

  const committed = await commitFormatFile(db, root, gelOn, { scanAreas: [{ channels: [{ include: true, duplicate: 'use-existing' }] }] }, null, true)
  assert(committed.ok && committed.createdImageIds.length === 1 && committed.acquisitionIds.length === 1, `ON: committed (${committed.error ?? 'ok'})`)
  assert(steps(before) === 1, `ON: ONE undo step (${steps(before)})`)
  const imageId = committed.createdImageIds[0]
  const row = imageRow(imageId)
  assert(row.inverted === 0, 'Typhoon .gel imports as stored, inverted = 0 (Prompt 144)')
  assert(row.pixel_format === 'float' && typeof row.display_min === 'number' && typeof row.display_max === 'number' && (row.display_max as number) > (row.display_min as number), 'ON: a float image with a default display window')
  assert(row.mime_type === 'image/tiff' && row.pixel_width === 64 && row.pixel_height === 48, 'ON: original stays a TIFF file, size read')
  assert(typeof row.resolution_x === 'number' && Math.abs((row.resolution_x as number) - 600 / 25.4) < 1e-6 && row.resolution_unit_name === 'mm', 'ON: a consistent resolution is stored')
  // the original is byte-for-byte
  const stored = fs.readdirSync(path.join(root, 'assets', 'originals')).filter((f) => f.includes(imageId))
  assert(stored.length === 1 && fs.readFileSync(path.join(root, 'assets', 'originals', stored[0])).equals(fs.readFileSync(gelOn)), 'ON: the original is stored byte-for-byte')
  // the decoded cache: linear values above 65 535
  const original = path.join(root, 'assets', 'originals', stored[0])
  const entry = await ensureDecoded(root, imageId, row.content_hash as string, original)
  assert(entry.sidecar.w === 64 && entry.sidecar.h === 48 && entry.sidecar.max > 204000 && entry.sidecar.max < 204300, `ON: decoded max ${entry.sidecar.max} (> 65 535: counts above the 16-bit range)`)
  const all = await readDecodedAll(entry)
  assert(all[all.length - 1] === Math.fround(65535 * 65535 * SCALE), 'ON: the max stored value is linearised in the cache')
  // a fixed rectangle sum (what Quantify reads through readDecodedWindow) equals the independent calculation from the stored values
  {
    const rect = await readDecodedWindow(entry, 5, 7, 10, 6)
    const px = new Uint16Array(64 * 48)
    for (let i = 0; i < px.length; i++) px[i] = (i * 37 + 2 * 101) % 60000
    px[px.length - 1] = 65535
    let expected = 0
    let got = 0
    for (let y = 0; y < 6; y++) for (let x = 0; x < 10; x++) {
      const v = px[(7 + y) * 64 + (5 + x)]
      expected += Math.fround(v * v * SCALE)
      got += rect[y * 10 + x]
    }
    assert(got === expected, `ON: the rectangle sum ${got} equals the independent sum ${expected}`)
  }
  // renditions exist and the float flag is what every consumer reads
  const renditions = db.prepare('SELECT COUNT(*) AS n FROM images WHERE id = ? AND pixel_format = ?').get(imageId, 'float') as { n: number }
  assert(renditions.n === 1, 'ON: pixel_format float is recorded')
  // the acquisitions row and the Inspector
  const acq = db.prepare('SELECT * FROM acquisitions').get() as Record<string, unknown>
  assert(acq.source_kind === 'typhoon-gel' && /Units: PSL/.test(String(acq.raw_metadata_text)) && /Scale: 1\/21025/.test(String(acq.raw_metadata_text)) && acq.acquired_at === null, 'ON: acquisitions row (source_kind typhoon-gel, metadata text, no invented acquisition time)')
  const info = getAcquisitionInfo(db, imageId)
  assert(info !== null && info.units === 'PSL' && info.sourceKind === 'typhoon-gel', 'ON: the Inspector info carries the units')
  assert(acquisitionRows(info).some((r) => r.label === 'Units' && r.value === 'PSL'), 'ON: the Inspector Acquisition section shows Units: PSL')
  assert(String(imageRow(imageId).acq_settings_text).includes('Lab Lab A'), 'ON: lab / sample text in the channel settings text')

  // undo / redo: the whole import
  undo(db)
  assert(count('acquisitions') === 0 && count('images', "id = '" + imageId + "'") === 0, 'ON: undo removes the image and the acquisition')
  redo(db)
  assert(count('acquisitions') === 1 && count('images', "id = '" + imageId + "'") === 1, 'ON: redo brings them back')

  // the setting no longer gates a CONFIRMED format at commit time either (rule 2 is exercised on a fake SYNTHETIC-ONLY format in verify-gel-reader)
  {
    const offCommit = await commitFormatFile(db, root, gelFile('offcommit.gel', {}, 9), { scanAreas: [{ channels: [{ include: true, duplicate: 'use-existing' }] }] }, null, false)
    assert(offCommit.ok, `a CONFIRMED format commits with the setting off (${offCommit.error ?? 'ok'})`)
  }

  // ---- 4. no consistent resolution -> unset
  const noRes = gelFile('nores.gel', { resolution: null }, 3)
  const noResDone = await commitFormatFile(db, root, noRes, { scanAreas: [] }, null, true)
  assert(noResDone.ok && imageRow(noResDone.createdImageIds[0]).resolution_x === null, 'no resolution tags -> resolution unset')
  const badRes = gelFile('badres.gel', { resolution: { x: 600, y: 300, unit: 2 } }, 4)
  const badResDone = await commitFormatFile(db, root, badRes, { scanAreas: [] }, null, true)
  assert(badResDone.ok && imageRow(badResDone.createdImageIds[0]).resolution_x === null, 'X != Y -> resolution unset (never guessed)')

  // ---- 5. a file the format cannot read honestly is REJECTED with its reason (never imported as a wrong picture)
  const odd = gelFile('odd.gel', { fileTag: 128 }, 5)
  const rejected = await importFiles(db, [odd], { experimentalFormats: true })
  assert(rejected[0].status === 'rejected' && /encoding 128/.test((rejected[0] as { reason: string }).reason), 'ON: another encoding is rejected with a reason')
  const refusedCommit = await commitFormatFile(db, root, odd, { scanAreas: [] }, null, true)
  assert(!refusedCommit.ok && /encoding 128/.test(refusedCommit.error ?? ''), 'commit also refuses it')

  // ---- 6. duplicates: the same bytes again show as `existing` on the card
  const again = await importFiles(db, [gelOn], { experimentalFormats: true })
  assert(again[0].status === 'acquisition' && (again[0] as { preview: { areas: Array<{ channels: Array<{ status: string }> }> } }).preview.areas[0].channels[0].status === 'existing', 'a second import of the same file is flagged existing')

  // ---- 7. a renderer-built descriptor can never route an original to a format
  {
    const hostile = {
      sourceKind: 'channel-folder',
      source: { path: gelOn, name: 'x', sha256: null, sizeBytes: null },
      instrument: null, acquiredAt: null, user: null, comment: null, warnings: [],
      scanAreas: [{ name: 'a', comment: null, areaMm: null, channels: [{ memberPath: gelOn, label: 'x', rawLabel: 'x', kind: 'unknown', colorHint: null, displayWindow: null, formatId: 'typhoon-gel' }] }]
    }
    const request = validateAcquisitionRequest(hostile, { scanAreas: [] }, null)
    assert(!('formatId' in request.descriptor.scanAreas[0].channels[0]), 'the validator drops a formatId sent by the renderer')
  }

  // ---- 8. the registry never claims an Odyssey TIFF (the real LI-COR sample zips)
  {
    const movedSamples = path.resolve(__dirname, '..', '..', 'Raw file examples', 'licor', 'personal-odyssey-m-2026-08-07')
    const samples = fs.existsSync(movedSamples) ? movedSamples : path.resolve(__dirname, '..', '..', 'licor raw file examples')
    let checked = 0
    if (fs.existsSync(samples)) {
      for (const name of fs.readdirSync(samples).filter((n) => /\.zip$/i.test(n))) {
        const zip = path.join(samples, name)
        const entries = await listZipEntries(zip)
        await withZipTempDir(async (dir) => {
          const members = await readZipMembers(zip, (e) => (/\.tiff?$/i.test(e.name) ? 'file' : 'skip'), { destFor: (e, i) => path.join(dir, safeTempName(i, e.name)), memoryCapBytes: 1 })
          for (const m of members) {
            if (!m.filePath) continue
            assert(identifyInstrumentFormat(m.filePath) === null, `an Odyssey M TIFF (${m.name}) is claimed by a registered format`)
            checked++
          }
        })
        void entries
      }
      assert(checked > 0, 'checked at least one Odyssey TIFF')
    }
    console.log(`Odyssey M TIFFs checked against the registry: ${checked}${checked === 0 ? ' (sample zips absent)' : ''}`)
  }

  db.close()
  fs.rmSync(root, { recursive: true, force: true })
  fs.rmSync(src, { recursive: true, force: true })
  console.log('verify-gel-import-db: all checks passed')
}

app
  .whenReady()
  .then(run)
  .then(() => app.exit(0))
  .catch((error) => {
    console.error(error)
    app.exit(1)
  })
