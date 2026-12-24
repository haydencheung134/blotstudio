// Prompt 137 (§8.2.6 rev 244 items 2 / 4) - a REAL Typhoon `.img` + `.inf` pair through the real import path against a temp library: picked as the .img, as the .inf, or as
// BOTH (one image); offered with the setting OFF and NOT flagged Unconfirmed; the preview card line; ONE undo step; the .img stored byte-for-byte as <id>.img and the .inf
// beside it as <id>.inf (identical copy, and the legacy original lookup never mistakes it for the image); a float image with the full-data-range window; resolution, time and
// instrument in the Inspector rows; display, a crop and a quantification region on it; undo / redo; duplicates; lone halves. Skips (loudly) when the corpus is absent.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-typhoon-img-db.js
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
import { TYPHOON_IMG } from '../src/main/import/formats/typhoonImg'
import { resolveOriginalPath } from '../src/main/storage/originalFiles'
import { getDisplayImageDataUrl, getImage } from '../src/main/db/imageRepository'
import { createAnnotation, rasterizeAnnotationForClipboard } from '../src/main/db/annotationRepository'
import { measureRegion } from '../src/main/quantification/measure'
import { ensureImageStats } from '../src/main/import/imageStats'
import { autoDisplay } from '../src/shared/displayModel'
import { acquisitionRows } from '../src/shared/acquisitionInfo'
import type { QuantRegionRow } from '../src/shared/quantificationTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

async function run(): Promise<void> {
  const dir = path.join(process.cwd(), 'Raw file examples', 'typhoon', 'img-inf-zenodo-19248269', '1-8')
  const img = path.join(dir, '1-8K 5 proba blue 2-[Cy2].img')
  const inf = path.join(dir, '1-8K 5 proba blue 2-[Cy2].inf')
  if (!fs.existsSync(img) || !fs.existsSync(inf)) {
    console.log('SKIP: "Raw file examples/typhoon/img-inf-zenodo-19248269/1-8" is not present on this machine')
    return
  }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-typhoonimg-'))
  const db = openOrCreateProjectDatabase(root)
  const tip = (): number => (db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM history').get() as { n: number }).n
  const steps = (since: number): number => (db.prepare('SELECT COUNT(DISTINCT command_seq) AS n FROM history WHERE id > ?').get(since) as { n: number }).n
  const count = (table: string, where = '1=1'): number => (db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).get() as { n: number }).n
  type Acq = Extract<Awaited<ReturnType<typeof importFiles>>[number], { status: 'acquisition' }>

  // ---- analysis: either file, or BOTH (one image), setting OFF
  for (const picked of [[img], [inf], [img, inf], [inf, img]]) {
    const results = await importFiles(db, picked, { experimentalFormats: false })
    assert(results.length === 1 && results[0].status === 'acquisition', `picking ${picked.map((p) => path.extname(p)).join(' + ')} gives ONE card (${results.length} results, ${results[0].status})`)
    const preview = (results[0] as Acq).preview
    assert(preview.sourceKind === 'typhoon-img' && preview.unconfirmedFormat === false, 'offered with the setting OFF and not flagged Unconfirmed')
    assert(preview.summaryLine === 'Typhoon image - Cy2 - 1250 x 1000 @ 100 um - 1 image', `the card line (${preview.summaryLine})`)
    assert(preview.sourceName === path.basename(img) && preview.areas.length === 1 && preview.areas[0].channels.length === 1 && preview.areas[0].channels[0].fileName === path.basename(img) && preview.areas[0].channels[0].status === 'new', 'one area, one new channel: the .img')
    assert(/Typhoon/i.test(preview.instrument?.model ?? '') && preview.acquiredAt === '2023-08-28T11:43:57Z', `instrument model and UTC time on the card (${preview.acquiredAt})`)
  }

  // ---- commit, picking the .inf
  const before = tip()
  const committed = await commitFormatFile(db, root, inf, { scanAreas: [{ channels: [{ include: true, duplicate: 'use-existing' }] }] }, null, false)
  assert(committed.ok && committed.createdImageIds.length === 1 && committed.acquisitionIds.length === 1, `committed (${committed.error ?? 'ok'})`)
  assert(steps(before) === 1, `ONE undo step (${steps(before)})`)
  const imageId = committed.createdImageIds[0]
  const row = db.prepare('SELECT * FROM images WHERE id = ?').get(imageId) as Record<string, unknown>
  assert(row.pixel_format === 'float' && row.mime_type === 'application/x-typhoon-img' && row.pixel_width === 1250 && row.pixel_height === 1000, `a float image of 1250 x 1000 with its own mime type (${String(row.mime_type)})`)
  assert(typeof row.resolution_x === 'number' && Math.abs((row.resolution_x as number) - 10) < 1e-9 && row.resolution_unit_name === 'mm', `resolution 10 px/mm (100 um) (${String(row.resolution_x)})`)
  const stats = await ensureImageStats(db, root, imageId)
  // Prompt 223 (IM-5): no instrument display values -> the starting range is the display panel's Auto result, no longer the full data range
  const auto = autoDisplay(stats, 'standard', row.nominal_max as number | null)
  assert(row.display_min === auto.min && row.display_max === auto.max && stats.dataMin >= 0.99 && stats.dataMax <= 1e5 * 1.0001, `default display = Auto (${auto.min}..${auto.max}; data ${stats.dataMin}..${stats.dataMax})`)

  // ---- storage: the .img byte-for-byte as <id>.img, the .inf as <id>.inf, identical
  const originals = path.join(root, 'assets', 'originals')
  const stored = fs.readdirSync(originals).filter((f) => f.includes(imageId)).sort()
  // Prompt 272 (RN-1): `<readable> -- <id>.r<hash12>.img` and its `.inf` under the same stem
  const stem = `${path.basename(img, path.extname(img))} -- ${imageId}.r${(row.content_hash as string).slice(0, 12)}`
  assert(stored.length === 2 && stored[0] === `${stem}.img` && stored[1] === `${stem}.inf`, `stored beside each other (${stored.join(', ')})`)
  assert(fs.readFileSync(path.join(originals, stored[0])).equals(fs.readFileSync(img)) && fs.readFileSync(path.join(originals, stored[1])).equals(fs.readFileSync(inf)), 'both stored byte-for-byte')
  const resolved = await resolveOriginalPath(root, imageId, row.content_hash as string)
  assert(path.basename(resolved) === `${stem}.img`, 'the original is the .img, never the companion .inf')
  assert(count('acquisitions', "source_kind = 'typhoon-img'") === 1, 'acquisition source_kind typhoon-img')

  // ---- the decoded cache is the reader's decode of the pair (and survives the source folder being gone: the stored pair is enough)
  const entry = await ensureDecoded(root, imageId, row.content_hash as string, resolved)
  const cached = await readDecodedAll(entry)
  const direct = TYPHOON_IMG.decode(img)
  assert(cached.length === direct.data.length && cached.every((v, i) => v === direct.data[i]), 'the decoded cache equals the reader\'s decode')
  const fromStored = TYPHOON_IMG.decode(resolved)
  assert(fromStored.data.every((v, i) => v === direct.data[i]), 'decoding the STORED pair needs no source folder')

  // ---- the Inspector
  const acq = db.prepare('SELECT * FROM acquisitions').get() as Record<string, unknown>
  assert(/Typhoon/i.test(String(acq.instrument_model)) && acq.instrument_name === '16350865' && acq.acquired_at === '2023-08-28T11:43:57Z' && /LaserAndFilter=\[Cy2\]/.test(String(acq.raw_metadata_text)), 'the acquisitions row: model, serial, UTC time, the S, / H, lines')
  const info = getAcquisitionInfo(db, imageId)
  assert(info !== null && acquisitionRows(info).some((r) => r.label === 'Instrument' && /Typhoon/i.test(r.value)), `the Inspector Acquisition section shows the instrument (${JSON.stringify(info && acquisitionRows(info))})`)
  assert(info !== null && info.channels.length === 1 && /Cy2/.test(JSON.stringify(info.channels[0])), `and the Cy2 channel (${JSON.stringify(info?.channels)})`)
  const channelRow = db.prepare('SELECT channel_color, channel_slot FROM images WHERE id = ?').get(imageId) as { channel_color: string | null }
  assert(channelRow.channel_color === null || /^#/.test(channelRow.channel_color), 'channel colour handled by the existing rule')

  // ---- the picture: a display rendition, a crop, a quantification region (these read the stored pair through the float cache)
  const url = await getDisplayImageDataUrl(db, root, imageId)
  assert(url.startsWith('data:image/'), 'the display rendition is produced')
  assert(getImage(db, imageId)!.inverted === 0, 'Typhoon .img imports as stored, inverted = 0 (Prompt 144)')
  const crop = createAnnotation(db, { imageId, tool: 'rectangle', geometry: { x: 100, y: 100, width: 120, height: 80, rotationDeg: 0 } })
  const png = await rasterizeAnnotationForClipboard(db, root, crop.id)
  assert(png !== undefined && png.length > 500, 'Copy as Image of a crop works on the stored pair')
  const region = { id: 'r', image_id: imageId, role: 'signal', tool: 'rectangle', geometry_json: JSON.stringify({ x: 100, y: 100, width: 120, height: 80, rotationDeg: 0 }), entry_number: 1, created_at: '', last_edited_at: '', raw_integrated_density: null, pixel_count: null, mean_per_pixel: null, results_stale: 1 } as QuantRegionRow
  const measured = await measureRegion(root, getImage(db, imageId)!, region, { quantInverted: false, collapseRgb: true })
  let expectedSum = 0
  for (let y = 100; y < 180; y++) for (let x = 100; x < 220; x++) expectedSum += direct.data[y * 1250 + x]
  assert(measured !== null && measured.pixelCount === 9600 && Math.abs(measured.rawIntegratedDensity - expectedSum) / expectedSum < 1e-9, `quantification reads the linear values (${measured?.rawIntegratedDensity} vs ${expectedSum})`)

  // ---- undo / redo, duplicates
  undo(db) // the crop made above
  undo(db) // the import
  assert(count('acquisitions') === 0 && count('images', `id = '${imageId}'`) === 0, 'undo removes the image and the acquisition')
  redo(db)
  redo(db)
  assert(count('images', `id = '${imageId}'`) === 1, 'redo brings it back')
  const again = await importFiles(db, [inf], {})
  assert(again[0].status === 'acquisition' && (again[0] as Acq).preview.areas[0].channels[0].status === 'existing', 'the same pair again (picked by its .inf) is flagged as already in the library')

  // ---- lone halves and a foreign pair
  const lone = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-typhoonimg-lone-'))
  try {
    fs.copyFileSync(img, path.join(lone, 'a.img'))
    fs.copyFileSync(inf, path.join(lone, 'b.inf'))
    const loneImg = await importFiles(db, [path.join(lone, 'a.img')], {})
    assert(loneImg[0].status === 'rejected' && (loneImg[0] as { reason: string }).reason.includes('This .img needs its .inf file in the same folder.'), 'a lone .img is rejected with the exact message')
    const loneInf = await importFiles(db, [path.join(lone, 'b.inf')], {})
    assert(loneInf[0].status === 'rejected' && (loneInf[0] as { reason: string }).reason.includes('needs its .img'), 'a lone .inf is rejected too')
  } finally {
    fs.rmSync(lone, { recursive: true, force: true })
  }

  db.close()
  try {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  } catch {
    // temp cleanup only
  }
  console.log('verify-typhoon-img-db: all checks passed')
}

app
  .whenReady()
  .then(run)
  .then(() => app.exit(0))
  .catch((error) => {
    console.error(error)
    app.exit(1)
  })
