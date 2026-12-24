// Prompt 134 (§6B R4 / R8 / R10, §8.9.1) - the consumers of the display numbers, against a real temp library:
//  * a FLOAT image's Dark bands (Quant Invert) are relative to image_stats.data_max (finite samples), so NO display control changes a measurement and nothing goes stale;
//  * Save as New Image: `Keep raw values` (identical pixel values, the same four numbers) and `Bake display (8-bit)` (8-bit file, full data range, gamma 1, not inverted);
//  * Copy / Paste all edits: Min / Max copied onto the same pixel format, Auto (0.1% clipped) onto a different one; Gamma and Invert always; one undo step each;
//  * the v28 stale step also marks Dark-band float images in a set.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-display-consumers.js
import { app } from 'electron'
import sharp from 'sharp'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { redo, undo } from '../src/main/db/mutate'
import { commitImport } from '../src/main/import/importPipeline'
import { sha256Stream } from '../src/main/import/hash'
import { encodeFloat32Tiff } from '../src/main/import/tiffReader'
import { getImage, resetImageDisplay, updateDisplay } from '../src/main/db/imageRepository'
import { ensureImageStats, statsReadCounter, toStatsDto } from '../src/main/import/imageStats'
import { clippedReadout, dragHandle, histogramColumns } from '../src/shared/displayHistogram'
import { fieldScale } from '../src/shared/displayPanel'
import { createQuantRegion, getQuantResults, setImageQuantInverted } from '../src/main/db/quantificationRepository'
import { createAnnotation, saveAnnotationAsNewImage } from '../src/main/db/annotationRepository'
import { captureEditSnapshot, pasteEditSnapshotAuto } from '../src/main/db/editTransferRepository'
import { autoDisplay } from '../src/shared/displayModel'
import { measureRegion } from '../src/main/quantification/measure'
import { png16 } from './helpers/syntheticImages'
import type { CommitImportFile } from '../src/shared/importTypes'
import type { PasteEditsItems } from '../src/shared/editTransferTypes'
import type { QuantRegionRow } from '../src/shared/quantificationTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const W = 200
const H = 100
const REGION = { x: 50, y: 20, width: 60, height: 40, rotationDeg: 0 }
const ITEMS: PasteEditsItems = { crops: false, marks: false, regions: false, adjustments: true, orientation: false, channelAppearance: false, imageTags: false, imageResolution: false }

async function run(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-dispcons-'))
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-dispcons-src-'))
  const db = openOrCreateProjectDatabase(root)
  const log: string[] = []
  const steps = (since: number): number => (db.prepare('SELECT COUNT(DISTINCT command_seq) AS n FROM history WHERE id > ?').get(since) as { n: number }).n
  const tip = (): number => (db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM history').get() as { n: number }).n
  try {
    const fileFor = async (name: string, buffer: Buffer, mimeType: CommitImportFile['mimeType']): Promise<CommitImportFile> => {
      const file = path.join(src, name)
      fs.writeFileSync(file, buffer)
      return { path: file, fileSizeBytes: buffer.length, hash: await sha256Stream(file), mimeType }
    }
    const g16a = new Uint16Array(W * H)
    const g16b = new Uint16Array(W * H)
    const flt = new Float32Array(W * H)
    const rgb = Buffer.alloc(W * H * 3)
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        g16a[y * W + x] = x * 300
        g16b[y * W + x] = x * 200
        flt[y * W + x] = x * 0.5 + 0.25
        rgb[(y * W + x) * 3] = x
        rgb[(y * W + x) * 3 + 1] = x
        rgb[(y * W + x) * 3 + 2] = x
      }
    flt[5 * W + 5] = Number.NaN // non-finite: not part of data_max
    flt[6 * W + 6] = 400 // the brightest FINITE pixel, far outside the default range of the region
    const imported = await commitImport(
      db,
      root,
      [
        await fileFor('a16.png', png16(W, H, g16a), 'image/png'),
        await fileFor('b16.png', png16(W, H, g16b), 'image/png'),
        await fileFor('c8.png', await sharp(rgb, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer(), 'image/png'),
        await fileFor('f_700.tif', encodeFloat32Tiff(flt, W, H, { x: 99.206, y: 100, unit: 3 }), 'image/tiff')
      ],
      null
    )
    assert(imported.importedCount === 4 && imported.failed.length === 0, `imported (${JSON.stringify(imported.failed)})`)
    const [aId, bId, cId, fId] = imported.imageIds

    // ---------- Prompt 135 / AN-72: a histogram drag never re-reads the pixels ----------
    {
      const stored = toStatsDto(await ensureImageStats(db, root, aId))
      const reads = statsReadCounter.computations
      let params = { min: stored.dataMin, max: stored.dataMax, gamma: 1, inverted: false }
      const scale = fieldScale('ushort', stored, 65535)
      for (let frame = 0; frame < 300; frame++) {
        // one drag frame: the handle mapping, the re-binned histogram (zoomed and not), the clipped readout - all from the STORED statistics
        params = { ...params, ...dragHandle(frame % 3 === 0 ? 'min' : frame % 3 === 1 ? 'max' : 'gamma', stored.dataMin + (frame * 37) % (stored.dataMax - stored.dataMin), params, scale) }
        histogramColumns(stored, params, { zoomToWindow: frame % 2 === 0, logY: true })
        clippedReadout(stored, params)
        await ensureImageStats(db, root, aId) // the panel's own statistics fetch is a cached read
      }
      assert(statsReadCounter.computations === reads, 'AN-72: 300 simulated drag frames (handles, re-binning, readout, stats fetch) read the original 0 times')
      updateDisplay(db, aId, { min: params.min, max: params.max, gamma: params.gamma })
      assert(statsReadCounter.computations === reads, 'and the single debounced write does not recompute the statistics either')
      updateDisplay(db, aId, { min: stored.dataMin, max: stored.dataMax, gamma: 1 })
      log.push('AN-72: a 300-frame simulated handle drag read the pixels 0 times')
    }

    // ---------- R4: the float Dark reference is data_max ----------
    const stats = await ensureImageStats(db, root, fId)
    assert(stats.dataMax === 400 && stats.nonFinite === 1, `data_max is the brightest FINITE pixel (${stats.dataMax}); the NaN is not counted`)
    createQuantRegion(db, { imageId: fId, role: 'signal', tool: 'rectangle', geometry: REGION })
    setImageQuantInverted(db, fId, true)
    const read = async (): Promise<{ mean: number; stale: number }> => {
      const rows = await getQuantResults(db, root, fId)
      return { mean: rows[0].meanPerPixel as number, stale: (db.prepare('SELECT results_stale AS s FROM quantification_regions WHERE image_id = ?').get(fId) as { s: number }).s }
    }
    const first = await read()
    const trueMean = 400 - (0.25 + 0.5 * 79.5)
    assert(Math.abs(first.mean - trueMean) < 1e-9, `Dark bands: mean = data_max - v = ${first.mean} (expected ${trueMean})`)
    const beforeEdits = tip()
    const edits: Array<[number, number, number]> = [[0, 100, 1], [10, 60, 2.2], [-5, 9000, 0.4], [1, 2, 5]]
    for (const [min, max, gamma] of edits) {
      updateDisplay(db, fId, { min, max, gamma, inverted: gamma > 2 })
      const now = await read()
      assert(now.mean === first.mean && now.stale === 0, `moving Min / Max / Gamma / Invert (${min}..${max}, ${gamma}) does not change the measurement and stales nothing`)
    }
    await resetImageDisplay(db, root, fId)
    assert((await read()).mean === first.mean && steps(beforeEdits) === edits.length + 1, 'Reset too; each display edit is still one undo step')
    undo(db)
    assert((await read()).mean === first.mean, 'undo of a display edit does not touch the measurement')
    redo(db)
    // the SAME read with the old (display-window) reference would differ: prove the test can tell
    const oldRef = await measureRegion(root, getImage(db, fId)!, { id: 'r', image_id: fId, role: 'signal', tool: 'rectangle', geometry_json: JSON.stringify(REGION), entry_number: 1, created_at: '', last_edited_at: '', raw_integrated_density: null, pixel_count: null, mean_per_pixel: null, results_stale: 0 } as QuantRegionRow, { quantInverted: true, collapseRgb: false, invertWhite: 100 })
    assert(oldRef !== null && Math.abs(oldRef.meanPerPixel - first.mean) > 1, 'a different white point does change the number (so the reference test is meaningful)')
    let threw = false
    try {
      await measureRegion(root, getImage(db, fId)!, { id: 'r', image_id: fId, role: 'signal', tool: 'rectangle', geometry_json: JSON.stringify(REGION), entry_number: 1, created_at: '', last_edited_at: '', raw_integrated_density: null, pixel_count: null, mean_per_pixel: null, results_stale: 0 } as QuantRegionRow, { quantInverted: true, collapseRgb: false })
    } catch {
      threw = true
    }
    assert(threw, 'a float image measured with Dark bands and no data maximum is refused (it can never silently fall back to the display window)')
    log.push(`R4: float Dark reference = data_max ${stats.dataMax} (finite); mean ${first.mean} unchanged by ${edits.length} display edits, Reset and undo; nothing stale`)

    // ---------- R8: Save as New Image, both modes ----------
    updateDisplay(db, aId, { min: 2000, max: 40000, gamma: 1.6, inverted: false })
    const crop = createAnnotation(db, { imageId: aId, tool: 'rectangle', geometry: { x: 40, y: 10, width: 80, height: 50, rotationDeg: 0 } })
    const mark = tip()
    const raw = await saveAnnotationAsNewImage(db, root, crop.id, 'raw')
    assert(raw !== undefined && steps(mark) === 1, 'Keep raw values: one undo step')
    const rawRow = getImage(db, raw.id)!
    assert(rawRow.pixel_format === 'ushort' && rawRow.display_min === 2000 && rawRow.display_max === 40000 && rawRow.display_gamma === 1.6, 'raw: still 16-bit and the new image carries the same four numbers')
    const rawA = await measureRegion(root, getImage(db, aId)!, { id: 'a', image_id: aId, role: 'signal', tool: 'rectangle', geometry_json: JSON.stringify({ x: 50, y: 20, width: 30, height: 20, rotationDeg: 0 }), entry_number: 1, created_at: '', last_edited_at: '', raw_integrated_density: null, pixel_count: null, mean_per_pixel: null, results_stale: 0 } as QuantRegionRow, { quantInverted: false, collapseRgb: true })
    const rawB = await measureRegion(root, rawRow, { id: 'b', image_id: raw.id, role: 'signal', tool: 'rectangle', geometry_json: JSON.stringify({ x: 10, y: 10, width: 30, height: 20, rotationDeg: 0 }), entry_number: 1, created_at: '', last_edited_at: '', raw_integrated_density: null, pixel_count: null, mean_per_pixel: null, results_stale: 0 } as QuantRegionRow, { quantInverted: false, collapseRgb: true })
    assert(rawA !== null && rawB !== null && rawA.meanPerPixel === rawB.meanPerPixel && rawA.meanPerPixel === 300 * 64.5, `raw: identical pixel values (mean ${rawA?.meanPerPixel} = ${rawB?.meanPerPixel})`)

    const mark2 = tip()
    const baked = await saveAnnotationAsNewImage(db, root, crop.id, 'bake')
    assert(baked !== undefined && steps(mark2) === 1, 'Bake display: one undo step')
    const bakedRow = getImage(db, baked.id)!
    assert(bakedRow.pixel_format === 'uchar' && bakedRow.mime_type === 'image/png' && bakedRow.display_gamma === 1 && bakedRow.inverted === 0, 'bake: an 8-bit PNG, gamma 1, not inverted')
    const bakedStats = await ensureImageStats(db, root, baked.id)
    assert(bakedRow.display_min === bakedStats.dataMin && bakedRow.display_max === bakedStats.dataMax, 'bake: the new image starts at its own full data range')
    const bakedFile = fs.readdirSync(path.join(root, 'assets', 'originals')).find((n) => n.includes(baked.id))!
    const meta = await sharp(path.join(root, 'assets', 'originals', bakedFile)).metadata()
    assert(meta.depth === 'uchar', 'bake: the file is 8-bit')
    // the baked picture equals the shown picture: a pixel at the crop's left column (value 40 * 300 = 12000) -> window 2000..40000, gamma 1.6
    const t = (12000 - 2000) / 38000
    const expected = Math.round(Math.pow(t, 1 / 1.6) * 255)
    const px = await sharp(path.join(root, 'assets', 'originals', bakedFile)).extract({ left: 0, top: 0, width: 1, height: 1 }).raw().toBuffer()
    assert(px[0] === expected, `bake: pixel (0,0) is ${px[0]}, the display transfer gives ${expected}`)
    undo(db)
    assert(getImage(db, baked.id) === undefined, 'undo removes the baked image row')
    redo(db)
    log.push('R8: Keep raw (16-bit, same numbers, identical values) and Bake display (8-bit, full range, gamma 1, pixel = transfer) - one undo step each')

    // ---------- R10: Copy / Paste all edits ----------
    updateDisplay(db, aId, { min: 1000, max: 30000, gamma: 1.5, inverted: true })
    const snapshot = captureEditSnapshot(db, 'image', aId)!
    const stamp = tip()
    const same = await pasteEditSnapshotAuto(db, root, { snapshot, targetId: bId, items: ITEMS, mode: 'keep' })
    const bRow = getImage(db, bId)!
    assert(same.ok && steps(stamp) === 1 && bRow.display_min === 1000 && bRow.display_max === 30000 && bRow.display_gamma === 1.5 && bRow.inverted === 1, 'same pixel format (16-bit -> 16-bit): Min / Max / Gamma / Invert copied, one undo step')
    undo(db)
    assert(getImage(db, bId)!.display_max !== 30000 && getImage(db, bId)!.display_gamma === 1, 'undo restores the target')
    redo(db)
    for (const [label, id] of [['8-bit', cId], ['float', fId]] as Array<[string, string]>) {
      const before = tip()
      const pasted = await pasteEditSnapshotAuto(db, root, { snapshot, targetId: id, items: ITEMS, mode: 'keep' })
      const targetStats = await ensureImageStats(db, root, id)
      const targetRow = getImage(db, id)!
      const auto = autoDisplay(targetStats, 'standard', targetRow.nominal_max)
      assert(pasted.ok && steps(before) === 1, `16-bit -> ${label}: pasted in one undo step`)
      assert(targetRow.display_min === auto.min && targetRow.display_max === auto.max && targetRow.display_gamma === 1.5 && targetRow.inverted === 1, `16-bit -> ${label}: Min / Max are Auto (0.1% clipped: ${auto.min}..${auto.max}), Gamma and Invert are copied`)
      assert(targetRow.display_max !== 30000, `16-bit -> ${label}: the raw 16-bit numbers were NOT copied`)
      undo(db)
      redo(db)
      assert(getImage(db, id)!.display_max === auto.max, `16-bit -> ${label}: redo reapplies it`)
    }
    log.push('R10: paste 16-bit -> 16-bit copies the numbers; 16-bit -> 8-bit and -> float applies Auto (Gamma / Invert still copied); one undo step each, undo / redo exact')

    // ---------- v28 also marks Dark-band float images that are SET members ----------
    db.pragma('foreign_keys = OFF')
    db.prepare("UPDATE images SET image_set_id = 'fake-set', channel_slot = 'C1' WHERE id = ?").run(fId)
    db.prepare("UPDATE quantification_regions SET results_stale = 0 WHERE image_id = ?").run(fId)
    db.pragma('user_version = 27')
    db.close()
    const reopened = openOrCreateProjectDatabase(root)
    const flag = (reopened.prepare('SELECT results_stale AS s FROM quantification_regions WHERE image_id = ?').get(fId) as { s: number }).s
    assert(flag === 1, 'v28: a float image with Dark bands that is a set member is marked stale (its reference moved); a standalone one is covered by the Prompt 141 rule')
    reopened.pragma('foreign_keys = OFF')
    reopened.prepare('UPDATE images SET quant_inverted = 0 WHERE id = ?').run(fId)
    reopened.prepare('UPDATE quantification_regions SET results_stale = 0 WHERE image_id = ?').run(fId)
    reopened.pragma('user_version = 27')
    reopened.close()
    const again = openOrCreateProjectDatabase(root)
    assert((again.prepare('SELECT results_stale AS s FROM quantification_regions WHERE image_id = ?').get(fId) as { s: number }).s === 0, 'v28: a float set member with Bright bands is NOT marked (unchanged read)')
    again.close()
    log.push('v28 (same step as Prompt 141): Dark-band float set members marked stale once; Bright-band ones untouched')
  } finally {
    try {
      db.close()
    } catch {
      // already closed by the migration check
    }
    try {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
      fs.rmSync(src, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
    } catch {
      // temp cleanup only
    }
  }
  for (const line of log) console.log(line)
  console.log('verify-display-consumers: all checks passed')
}

void app.whenReady().then(async () => {
  try {
    await run()
    app.exit(0)
  } catch (error) {
    console.error(error)
    app.exit(1)
  }
})
