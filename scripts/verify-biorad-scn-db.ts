// Prompt 138 (§8.2.6 rev 244 items 2 / 3 / 5) - a REAL Bio-Rad `.scn` (ChemiDoc MP, exposure series, 120 s and the 600 s saturated one) through the real import path against
// a temp library: the card (REAL-FILE: offered with the setting OFF, flagged Unconfirmed), the card line, ONE undo step, the original stored byte-for-byte with its own mime
// type, a float image whose default window is the data range and whose detector range is 65,535, the display polarity (inverted), the Inspector rows, the decoded cache equal
// to the file's raw counts, the saturation badge numbers, undo / redo, duplicates, a real `.mscn` refused with its message. Skips (loudly) when the corpus is absent.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-biorad-scn-db.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { redo, undo } from '../src/main/db/mutate'
import { getAcquisitionInfo } from '../src/main/db/acquisitionRepository'
import { importFiles } from '../src/main/import/importPipeline'
import { commitFormatFile } from '../src/main/import/formatAcquisition'
import { ensureDecoded, readDecodedAll } from '../src/main/import/decodedCache'
import { ensureImageStats } from '../src/main/import/imageStats'
import { autoDisplay } from '../src/shared/displayModel'
import { BIORAD_SCN } from '../src/main/import/formats/bioRadScn'
import { getDisplayImageDataUrl } from '../src/main/db/imageRepository'
import { acquisitionRows } from '../src/shared/acquisitionInfo'
import { saturationBadge } from '../src/shared/displayHistogram'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

async function run(): Promise<void> {
  const series = path.join(process.cwd(), 'Raw file examples', 'bio-rad', 'scn', 'zenodo-13882568-chemidoc-mp', 'exposure-series')
  if (!fs.existsSync(series)) {
    console.log('SKIP: "Raw file examples/bio-rad/scn/zenodo-13882568-chemidoc-mp" is not present on this machine')
    return
  }
  const pick = (needle: string): string => path.join(series, fs.readdirSync(series).find((f) => f.includes(needle))!)
  const f120 = pick('_120.000s')
  const f600 = pick('_600.000s')
  const mscn = path.join(process.cwd(), 'Raw file examples', 'bio-rad', 'mscn', 'zenodo-13882568-chemidoc-mp', fs.readdirSync(path.join(process.cwd(), 'Raw file examples', 'bio-rad', 'mscn', 'zenodo-13882568-chemidoc-mp'))[0])
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-scn-'))
  const db = openOrCreateProjectDatabase(root)
  const tip = (): number => (db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM history').get() as { n: number }).n
  const steps = (since: number): number => (db.prepare('SELECT COUNT(DISTINCT command_seq) AS n FROM history WHERE id > ?').get(since) as { n: number }).n
  const count = (table: string, where = '1=1'): number => (db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).get() as { n: number }).n
  type Acq = Extract<Awaited<ReturnType<typeof importFiles>>[number], { status: 'acquisition' }>

  for (const setting of [false, true]) {
    const results = await importFiles(db, [f120], { experimentalFormats: setting })
    assert(results.length === 1 && results[0].status === 'acquisition', `setting ${setting ? 'ON' : 'OFF'}: the .scn is offered on the card`)
    const preview = (results[0] as Acq).preview
    assert(preview.sourceKind === 'biorad-scn' && preview.unconfirmedFormat === true, 'REAL-FILE is offered with the setting OFF and carries the Unconfirmed format flag')
    assert(preview.summaryLine === 'Bio-Rad ChemiDoc MP - Chemiluminescence - 1375 x 1100 - 1 image', `the card line (${preview.summaryLine})`)
    assert(/ChemiDoc/.test(preview.instrument?.model ?? '') && preview.instrument?.vendor === 'Bio-Rad', 'the card names the ChemiDoc MP')
  }

  const before = tip()
  const committed = await commitFormatFile(db, root, f120, { scanAreas: [{ channels: [{ include: true, duplicate: 'use-existing' }] }] }, null, false)
  assert(committed.ok && committed.createdImageIds.length === 1 && committed.acquisitionIds.length === 1, `committed (${committed.error ?? 'ok'})`)
  assert(steps(before) === 1, `ONE undo step (${steps(before)})`)
  const imageId = committed.createdImageIds[0]
  const row = db.prepare('SELECT * FROM images WHERE id = ?').get(imageId) as Record<string, unknown>
  assert(row.pixel_format === 'float' && row.mime_type === 'application/x-biorad-scn' && row.pixel_width === 1375 && row.pixel_height === 1100, `a float image 1375 x 1100 with its own mime type (${String(row.mime_type)})`)
  assert(row.nominal_max === 65535 && row.saturation_value === 65535, `detector range 65,535 and saturation value 65,535 stored (${String(row.nominal_max)} / ${String(row.saturation_value)})`)
  assert(row.inverted === 0, 'display polarity at import (Prompt 144, reverses D1): shown AS STORED, inverted = 0, even for chemi')
  const stats = await ensureImageStats(db, root, imageId)
  // Prompt 223 (IM-5): a file with no instrument display values starts at the display panel's Auto result (0.1 % clipped, RAW counts), no longer the full data range
  const auto = autoDisplay(stats, 'standard', 65535)
  assert(row.display_min === auto.min && row.display_max === auto.max && stats.dataMin >= 500 && stats.dataMax <= 65535, `default display = Auto of the data in RAW counts (${auto.min}..${auto.max}; data ${stats.dataMin}..${stats.dataMax})`)
  assert(row.resolution_x !== null && Math.abs((row.resolution_x as number) - 1375 / 180) < 1e-6 && row.resolution_unit_name === 'mm', `resolution from size_mm (${String(row.resolution_x)} px/mm)`)
  const stored = fs.readdirSync(path.join(root, 'assets', 'originals')).filter((f) => f.includes(imageId))
  assert(stored.length === 1 && stored[0].endsWith('.scn') && fs.readFileSync(path.join(root, 'assets', 'originals', stored[0])).equals(fs.readFileSync(f120)), 'the original is stored byte-for-byte, still a .scn')
  const original = path.join(root, 'assets', 'originals', stored[0])
  const cached = await readDecodedAll(await ensureDecoded(root, imageId, row.content_hash as string, original))
  const direct = BIORAD_SCN.decode(f120)
  assert(cached.length === direct.data.length && cached.every((v, i) => v === direct.data[i]), 'the decoded cache equals the file\'s raw counts')
  const acq = db.prepare('SELECT * FROM acquisitions').get() as Record<string, unknown>
  assert(acq.source_kind === 'biorad-scn' && acq.instrument_vendor === 'Bio-Rad' && /ChemiDoc/.test(String(acq.instrument_model)) && /^2024-08-15T10:\d\d:\d\d$/.test(String(acq.acquired_at)) && /Exposure time \(s\): 120/.test(String(acq.raw_metadata_text)), `the acquisitions row (${String(acq.acquired_at)})`)
  const info = getAcquisitionInfo(db, imageId)
  assert(info !== null && acquisitionRows(info).some((r) => r.label === 'Instrument' && /ChemiDoc/.test(r.value)), 'the Inspector Acquisition section shows the instrument')
  assert((await getDisplayImageDataUrl(db, root, imageId)).startsWith('data:image/'), 'the viewer picture is produced')

  // the 600 s file saturates: the badge is exact
  const second = await commitFormatFile(db, root, f600, { scanAreas: [{ channels: [{ include: true, duplicate: 'use-existing' }] }] }, null, false)
  assert(second.ok, 'the saturated file imports')
  const sat = await ensureImageStats(db, root, second.createdImageIds[0])
  const badge = saturationBadge(sat.nAtSaturation)
  assert(sat.nAtSaturation !== null && sat.nAtSaturation > 0 && badge !== null && /saturated pixel/.test(badge.text), `the 600 s scan reports its saturated pixels (${badge?.text})`)
  assert((await ensureImageStats(db, root, imageId)).nAtSaturation === 0, 'the 120 s scan reports none')

  undo(db)
  undo(db)
  assert(count('acquisitions') === 0 && count('images', `id = '${imageId}'`) === 0, 'undo removes the images and the acquisitions')
  redo(db)
  redo(db)
  assert(count('images', `id = '${imageId}'`) === 1, 'redo brings them back')
  const again = await importFiles(db, [f120], {})
  assert(again[0].status === 'acquisition' && (again[0] as Acq).preview.areas[0].channels[0].status === 'existing', 'the same file again is flagged as already in the library')

  // a real .mscn is read as TWO channels (Prompt 139: verify-multichannel-db imports it)
  const analysed = await importFiles(db, [mscn], {})
  assert(analysed[0].status === 'acquisition' && (analysed[0] as Acq).preview.areas.length === 1 && (analysed[0] as Acq).preview.areas[0].channels.length === 2, 'a real .mscn gives ONE area with two channels')

  db.close()
  try {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  } catch {
    // temp cleanup only
  }
  console.log('verify-biorad-scn-db: all checks passed')
}

app
  .whenReady()
  .then(run)
  .then(() => app.exit(0))
  .catch((error) => {
    console.error(error)
    app.exit(1)
  })
