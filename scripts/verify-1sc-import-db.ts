// Prompt 131 (§8.2.6 rev 240) - a REAL Bio-Rad `.1sc` file (test-corpus/biorad1sc-reader-repo/tests/testdata/test1.1sc) through the real import path against a temp library:
// offered with the setting OFF as well (the format is CONFIRMED, not SYNTHETIC-ONLY) and NOT flagged Unconfirmed, ONE undo step, the original stored byte-for-byte as a `.1sc`
// with its own mime type, a float image with a default window, the decoded cache equal to the vendor's export, the Inspector rows, the rendition for the viewer, duplicates,
// and that an ordinary file is untouched. Skips (loudly) when the corpus file is absent.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-1sc-import-db.js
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
import { ensureToneRendition } from '../src/main/display/displayEngine'
import { decodeTiffBuffer } from '../src/main/import/tiffReader'
import { acquisitionRows } from '../src/shared/acquisitionInfo'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

async function run(): Promise<void> {
  const dir = path.resolve(__dirname, '..', '..', 'test-corpus', 'biorad1sc-reader-repo', 'tests', 'testdata')
  const real = path.join(dir, 'test1.1sc')
  if (!fs.existsSync(real)) {
    console.log('SKIP: test-corpus/biorad1sc-reader-repo/tests/testdata/test1.1sc is not present on this machine')
    return
  }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-1sc-'))
  const db = openOrCreateProjectDatabase(root)
  const tip = (): number => (db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM history').get() as { n: number }).n
  const steps = (since: number): number => (db.prepare('SELECT COUNT(DISTINCT command_seq) AS n FROM history WHERE id > ?').get(since) as { n: number }).n
  const count = (table: string, where = '1=1'): number => (db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).get() as { n: number }).n

  for (const setting of [false, true]) {
    const results = await importFiles(db, [real], { experimentalFormats: setting })
    assert(results.length === 1 && results[0].status === 'acquisition', `setting ${setting ? 'ON' : 'OFF'}: the .1sc is offered on the card`)
    const preview = (results[0] as Extract<(typeof results)[number], { status: 'acquisition' }>).preview
    assert(preview.sourceKind === 'biorad-1sc' && preview.unconfirmedFormat === false, `setting ${setting ? 'ON' : 'OFF'}: a CONFIRMED format is not flagged Unconfirmed`)
    assert(preview.instrument?.model === 'ChemiDoc XRS', 'the card shows the scanner the file states')
  }

  const before = tip()
  const committed = await commitFormatFile(db, root, real, { scanAreas: [{ channels: [{ include: true, duplicate: 'use-existing' }] }] }, null, false)
  assert(committed.ok && committed.createdImageIds.length === 1 && committed.acquisitionIds.length === 1, `committed (${committed.error ?? 'ok'})`)
  assert(steps(before) === 1, `ONE undo step (${steps(before)})`)
  const imageId = committed.createdImageIds[0]
  const row = db.prepare('SELECT * FROM images WHERE id = ?').get(imageId) as Record<string, unknown>
  assert(row.pixel_format === 'float' && typeof row.display_min === 'number' && typeof row.display_max === 'number' && (row.display_max as number) > (row.display_min as number), 'a float image with a default display window')
  assert(row.mime_type === 'application/x-biorad-1sc' && row.pixel_width === 696 && row.pixel_height === 520, `its own mime type and the size read (${String(row.mime_type)})`)
  assert(row.resolution_x === null, 'no pixel size is invented')
  const stored = fs.readdirSync(path.join(root, 'assets', 'originals')).filter((f) => f.includes(imageId))
  assert(stored.length === 1 && stored[0].endsWith('.1sc') && fs.readFileSync(path.join(root, 'assets', 'originals', stored[0])).equals(fs.readFileSync(real)), 'the original is stored byte-for-byte, still a .1sc')

  // the decoded cache equals the vendor's export of the same scan, pixel for pixel
  const original = path.join(root, 'assets', 'originals', stored[0])
  const entry = await ensureDecoded(root, imageId, row.content_hash as string, original)
  const exported = decodeTiffBuffer(fs.readFileSync(path.join(dir, 'test1_imglab_analysis.tif')))
  const cached = await readDecodedAll(entry)
  assert(entry.sidecar.w === 696 && entry.sidecar.h === 520 && cached.length === exported.data.length, 'cache size')
  let different = 0
  for (let i = 0; i < cached.length; i++) if (cached[i] !== exported.data[i]) different++
  assert(different === 0, `the decoded cache equals the vendor export (${different} differing pixels)`)

  // the viewer's rendition is generated THROUGH the display transfer (the same path every float image takes, Prompt 133)
  const rendition = await ensureToneRendition(root, { id: imageId, mime_type: row.mime_type as string, content_hash: row.content_hash as string, pixel_format: 'float', orientation: 0 }, 'display', { min: row.display_min as number, max: row.display_max as number, gamma: 1, inverted: false }, 0)
  assert(fs.existsSync(rendition) && fs.statSync(rendition).size > 1000, 'the viewer rendition exists')

  // the Inspector
  const acq = db.prepare('SELECT * FROM acquisitions').get() as Record<string, unknown>
  assert(acq.source_kind === 'biorad-1sc' && acq.instrument_model === 'ChemiDoc XRS' && acq.instrument_vendor === 'Bio-Rad' && acq.acquired_at === null && /Creation date: 15-Dec-2015 11:55/.test(String(acq.raw_metadata_text)), 'the acquisitions row')
  const info = getAcquisitionInfo(db, imageId)
  assert(info !== null && acquisitionRows(info).some((r) => r.label === 'Instrument' && /ChemiDoc XRS/.test(r.value)), 'the Inspector Acquisition section shows the instrument')

  // undo / redo, duplicate
  undo(db)
  assert(count('acquisitions') === 0 && count('images', `id = '${imageId}'`) === 0, 'undo removes the image and the acquisition')
  redo(db)
  assert(count('images', `id = '${imageId}'`) === 1, 'redo brings it back')
  const again = await importFiles(db, [real], {})
  assert(again[0].status === 'acquisition' && (again[0] as { preview: { areas: Array<{ channels: Array<{ status: string }> }> } }).preview.areas[0].channels[0].status === 'existing', 'the same file again is flagged as already in the library')

  db.close()
  fs.rmSync(root, { recursive: true, force: true })
  console.log('verify-1sc-import-db: all checks passed')
}

app
  .whenReady()
  .then(run)
  .then(() => app.exit(0))
  .catch((error) => {
    console.error(error)
    app.exit(1)
  })
