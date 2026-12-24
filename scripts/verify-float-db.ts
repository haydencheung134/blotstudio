// §8.2.5.3 (rev 234, Prompt 117) float images against a real temp library: import, the row's pixel_format / window / resolution, window-keyed
// renditions, one-undo-step window edits (undo / redo select the earlier rendition set), Reset, channel adjustments, legacy NULL rows, Replace
// image, Save as New Image, quantification through the repository, and that a normal PNG imports exactly as before.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-float-db.js
import { app } from 'electron'
import sharp from 'sharp'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { redo, undo } from '../src/main/db/mutate'
import { commitImport } from '../src/main/import/importPipeline'
import { sha256Stream } from '../src/main/import/hash'
import { encodeFloat32Tiff, readTiffInfo } from '../src/main/import/tiffReader'
import { getDisplayImageDataUrl, getImage, getOriginalImageDataUrl, resetImageDisplay, updateDisplay } from '../src/main/db/imageRepository'
import { renditionDirFor, resolveOriginalPathSync } from '../src/main/storage/originalFiles'
import { ensureImageStats } from '../src/main/import/imageStats'
import { autoDisplay, resetWindow } from '../src/shared/displayModel'
import { updateChannelAdjustments } from '../src/main/db/imageSetRepository'
import { createAnnotation, saveAnnotationAsNewImage } from '../src/main/db/annotationRepository'
import { analyseReplacement, replaceImage } from '../src/main/db/replaceImageRepository'
import { measureRegion } from '../src/main/quantification/measure'
import type { CommitImportFile } from '../src/shared/importTypes'
import type { QuantRegionRow } from '../src/shared/quantificationTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const log: string[] = []
const note = (line: string): void => void log.push(line)

function floatImage(width: number, height: number, scale: number): Buffer {
  const data = new Float32Array(width * height)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data[y * width + x] = (x / width) * scale + ((x + y) % 7 === 0 ? scale * 0.5 : 0)
  return encodeFloat32Tiff(data, width, height, { x: 99.206, y: 100, unit: 3 })
}

async function meanOf(dataUrl: string): Promise<{ mean: number; sd: number; bytes: Buffer }> {
  const bytes = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64')
  const grey = await sharp(bytes).toColourspace('b-w').raw().toBuffer()
  let sum = 0
  let sq = 0
  for (const v of grey) {
    sum += v
    sq += v * v
  }
  const mean = sum / grey.length
  return { mean, sd: Math.sqrt(sq / grey.length - mean * mean), bytes }
}

async function run(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-floatdb-'))
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-floatdb-src-'))
  const db = openOrCreateProjectDatabase(root)
  const steps = (since: number): number => (db.prepare('SELECT COUNT(DISTINCT command_seq) AS n FROM history WHERE id > ?').get(since) as { n: number }).n
  const tip = (): number => (db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM history').get() as { n: number }).n
  try {
    const fileFor = async (name: string, buffer: Buffer, mimeType: CommitImportFile['mimeType']): Promise<CommitImportFile> => {
      const file = path.join(src, name)
      fs.writeFileSync(file, buffer)
      return { path: file, fileSizeBytes: buffer.length, hash: await sha256Stream(file), mimeType }
    }

    // ---------- import ----------
    const floatFile = await fileFor('scan_700.tif', floatImage(200, 120, 3000), 'image/tiff')
    const pngFile = await fileFor('plain.png', await sharp({ create: { width: 40, height: 30, channels: 3, background: { r: 90, g: 120, b: 200 } } }).png().toBuffer(), 'image/png')
    const mark = tip()
    const result = await commitImport(db, root, [floatFile, pngFile], null)
    assert(result.importedCount === 2 && result.failed.length === 0, `both imported (${JSON.stringify(result.failed)})`)
    assert(steps(mark) === 1, 'the import is one undo step')
    const [floatId, pngId] = result.imageIds
    const row = getImage(db, floatId)!
    assert(row.pixel_format === 'float' && row.mime_type === 'image/tiff', 'pixel_format = float')
    assert(row.display_min !== null && row.display_max !== null && row.display_min < row.display_max, `window set at import (${row.display_min}..${row.display_max})`)
    assert(row.pixel_width === 200 && row.pixel_height === 120, 'size')
    assert(row.resolution_units === 'px_per_unit' && row.resolution_unit_name === 'mm' && Math.abs(row.resolution_x! - 9.9206) < 1e-3 && Math.abs(row.resolution_y! - 10) < 1e-3, `resolution from tags: ${row.resolution_x} x ${row.resolution_y} px/mm`)
    const plain = getImage(db, pngId)!
    assert(plain.pixel_format === 'uchar' && plain.nominal_max === 255 && plain.display_min === 90 && plain.display_max === 200 && plain.resolution_x === null, 'a PNG imports as before (no resolution) with its v26 format uchar / nominal 255 and, since Prompt 133, the full data range 90..200 as its display numbers')
    // Prompt 272 (RN-1): a new import is stored versioned (readable), so its renditions live in the hash-keyed folder renditionDirFor names
    const rdir = (id: string): string => renditionDirFor(root, id, resolveOriginalPathSync(root, id, getImage(db, id)!.content_hash)!)
    assert(fs.existsSync(path.join(rdir(pngId), 'display.jpg')) && fs.existsSync(path.join(rdir(pngId), 'greyscale.png')), 'a PNG keeps its renditions in its usual folder')
    assert(fs.existsSync(path.join(root, 'assets', 'decoded', `${floatId}.f32`)) && !fs.existsSync(path.join(root, 'assets', 'decoded', `${pngId}.f32`)), 'only the float image has a decoded cache')
    note(`import: float TIFF -> pixel_format float, window ${row.display_min!.toFixed(1)}..${row.display_max!.toFixed(1)}, resolution ${row.resolution_x!.toFixed(4)} x ${row.resolution_y!.toFixed(4)} px/mm; PNG unchanged; one undo step`)

    // ---------- the picture is shown through the window ----------
    const shown = await meanOf(await getDisplayImageDataUrl(db, root, floatId))
    assert(shown.mean > 3 && shown.mean < 252 && shown.sd > 5, `display rendition is a real picture (mean ${shown.mean.toFixed(0)}, sd ${shown.sd.toFixed(0)})`)
    const stats0 = await ensureImageStats(db, root, floatId)
    const auto0 = autoDisplay(stats0, 'standard', row.nominal_max)
    assert(row.display_min === auto0.min && row.display_max === auto0.max && stats0.dataMax > 2000, 'Prompt 223 (IM-5): the import default is the Auto range of the statistics (raw units)')
    const original = await getOriginalImageDataUrl(db, root, floatId)
    assert(original.startsWith('data:image/png;base64,'), 'the export path gets a PNG')
    note(`display: tone-mapped rendition mean ${shown.mean.toFixed(0)} sd ${shown.sd.toFixed(0)}; export path = windowed 8-bit PNG`)

    // ---------- display edits: one undo step, renditions keyed on the four numbers ----------
    const dirOf = (): string[] => fs.readdirSync(rdir(floatId)).filter((n) => /^t_/.test(n))
    assert(dirOf().length === 1, 'one numbers-keyed folder after the first view')
    const before = tip()
    updateDisplay(db, floatId, { min: 0, max: 400, gamma: 1 })
    assert(steps(before) === 1, 'a display edit is one undo step')
    const bright = await meanOf(await getDisplayImageDataUrl(db, root, floatId))
    assert(dirOf().length === 2 && Buffer.compare(bright.bytes, shown.bytes) !== 0, 'the new numbers generated their own renditions')
    assert(bright.mean > shown.mean, `a lower Max is brighter (${shown.mean.toFixed(0)} -> ${bright.mean.toFixed(0)})`)
    undo(db)
    const undone = getImage(db, floatId)!
    assert(undone.display_min === row.display_min && undone.display_max === row.display_max, 'undo restores the import numbers')
    assert(Buffer.compare((await meanOf(await getDisplayImageDataUrl(db, root, floatId))).bytes, shown.bytes) === 0 && dirOf().length === 2, 'undo selects the earlier rendition set (nothing regenerated)')
    redo(db)
    assert(getImage(db, floatId)!.display_max === 400, 'redo restores the edit')
    let rejected = 0
    for (const bad of [[5, 5], [10, 2], [Number.NaN, 4]] as Array<[number, number]>) {
      try {
        updateDisplay(db, floatId, { min: bad[0], max: bad[1], gamma: 1 })
      } catch {
        rejected++
      }
    }
    try {
      updateDisplay(db, floatId, { min: 1, max: 9, gamma: 9 })
    } catch {
      rejected++
    }
    assert(rejected === 4 && getImage(db, floatId)!.display_max === 400, 'invalid numbers (min >= max, NaN, gamma outside 0.20-5.00) are rejected and change nothing')
    note('display: edit = 1 undo step; own rendition folder per set of numbers; undo/redo select the earlier set; invalid numbers rejected')

    // ---------- Prompt 134 (R4): Quant Invert is relative to data_max, so moving the window stales NOTHING (inverted or not) ----------
    db.prepare("INSERT INTO quantification_regions (id, image_id, role, tool, geometry_json, entry_number, created_at, last_edited_at, raw_integrated_density, pixel_count, mean_per_pixel, results_stale) VALUES ('qr1', ?, 'signal', 'rectangle', '{}', 1, 'x', 'x', 10, 5, 2, 0)").run(floatId)
    updateDisplay(db, floatId, { min: 0, max: 500, gamma: 1 })
    assert((db.prepare("SELECT results_stale AS s FROM quantification_regions WHERE id = 'qr1'").get() as { s: number }).s === 0, 'an UN-inverted image keeps its cached results when the window moves')
    db.prepare('UPDATE images SET quant_inverted = 1 WHERE id = ?').run(floatId)
    const beforeStale = tip()
    updateDisplay(db, floatId, { min: 0, max: 600, gamma: 1 })
    assert(steps(beforeStale) === 1 && (db.prepare("SELECT results_stale AS s FROM quantification_regions WHERE id = 'qr1'").get() as { s: number }).s === 0, 'an INVERTED float image keeps its cached results too (the reference is data_max, not the window); still one undo step')
    undo(db)
    assert(getImage(db, floatId)!.display_max === 500, 'undo restores the window')
    redo(db)
    db.prepare("DELETE FROM quantification_regions WHERE id = 'qr1'").run()
    db.prepare('UPDATE images SET quant_inverted = 0 WHERE id = ?').run(floatId)
    updateDisplay(db, floatId, { min: 0, max: 400, gamma: 1 })
    note('quant invert: a window move stales nothing (Prompt 134)')

    // ---------- Reset: the full data range, gamma 1, not inverted - one step ----------
    db.prepare('UPDATE images SET display_gamma = 2.5, inverted = 1 WHERE id = ?').run(floatId)
    const beforeReset = tip()
    await resetImageDisplay(db, root, floatId)
    const reset = getImage(db, floatId)!
    // Prompt 248 (A-1): a float image without instrument values resets to the Auto window (it was the full data range)
    const w0 = resetWindow(stats0, reset.pixel_format, reset.nominal_max, { min: reset.instrument_min, max: reset.instrument_max })
    assert(steps(beforeReset) === 1 && reset.display_gamma === 1 && reset.inverted === 0 && reset.display_min === w0.min && reset.display_max === w0.max && w0.min === auto0.min && w0.max === auto0.max, 'Reset = the Auto window, gamma 1, not inverted in ONE step')
    undo(db)
    assert(getImage(db, floatId)!.display_max === 400 && getImage(db, floatId)!.display_gamma === 2.5, 'undo of Reset restores the numbers')
    redo(db)

    // ---------- channel adjustments (sets): window travels with the patch, float rows only ----------
    const beforeCh = tip()
    updateChannelAdjustments(db, [floatId, pngId], { display_gamma: 1.5, display_min: 10, display_max: 900 })
    assert(steps(beforeCh) === 1, 'one step for the channel edit')
    assert(getImage(db, floatId)!.display_min === 10 && getImage(db, floatId)!.display_max === 900 && getImage(db, floatId)!.display_gamma === 1.5, 'the float channel took the four numbers')
    assert(getImage(db, pngId)!.display_min === 10 && getImage(db, pngId)!.display_gamma === 1.5, 'and so did the other channel (every image has the same four numbers now)')
    let channelRejected = false
    try {
      updateChannelAdjustments(db, [floatId], { display_min: 5, display_max: 5 })
    } catch {
      channelRejected = true
    }
    assert(channelRejected, 'channel path validates min < max too')
    note('Reset and channel patches: one undo step each')

    // ---------- legacy row: NULL pixel_format on a float TIFF (imported before v24) ----------
    db.prepare('UPDATE images SET pixel_format = NULL, display_min = NULL, display_max = NULL WHERE id = ?').run(floatId)
    db.prepare('DELETE FROM image_stats WHERE image_id = ?').run(floatId)
    const legacy = await ensureImageStats(db, root, floatId)
    assert(legacy.dataMax > 2000, 'a float TIFF with NULL pixel_format is recognised from its header (statistics built lazily)')
    const legacyShown = await meanOf(await getDisplayImageDataUrl(db, root, floatId))
    assert(legacyShown.mean > 3 && legacyShown.mean < 252, 'and displayed correctly (renditions generated lazily on first view)')
    note('legacy NULL row: sniffed as float from the header, correct picture generated lazily')

    // ---------- Save as New Image from a float crop ----------
    db.prepare("UPDATE images SET pixel_format = 'float', display_min = 0, display_max = 1500 WHERE id = ?").run(floatId)
    const crop = createAnnotation(db, { imageId: floatId, tool: 'rectangle', geometry: { x: 20, y: 10, width: 60, height: 40, rotationDeg: 0 } })
    const saved = await saveAnnotationAsNewImage(db, root, crop.id)
    assert(saved !== undefined, 'saved')
    const savedRow = getImage(db, saved.id)!
    assert(savedRow.pixel_format === 'float' && savedRow.mime_type === 'image/tiff' && savedRow.display_max === 1500 && savedRow.display_min === 0 && savedRow.pixel_width === 60 && savedRow.pixel_height === 40, 'the new image is a float TIFF with the same window')
    const savedFile = fs.readdirSync(path.join(root, 'assets', 'originals')).find((n) => n.includes(saved.id))!
    const savedInfo = readTiffInfo(path.join(root, 'assets', 'originals', savedFile))
    assert(savedInfo.bitsPerSample === 32 && savedInfo.sampleFormat === 3 && savedInfo.compression === 1, 'a 32-bit float uncompressed TIFF on disk')
    const savedShown = await meanOf(await getDisplayImageDataUrl(db, root, saved.id))
    assert(savedShown.sd > 2, 'and it displays')
    // a quantification region on the saved crop equals the same region on the source (raw units survive the round trip)
    const region = (id: string, imageId: string, x: number, y: number): QuantRegionRow => ({ id, image_id: imageId, role: 'signal', tool: 'rectangle', geometry_json: JSON.stringify({ x, y, width: 30, height: 20, rotationDeg: 0 }), entry_number: 1, created_at: '', last_edited_at: '', raw_integrated_density: null, pixel_count: null, mean_per_pixel: null, results_stale: 0 })
    const onSource = await measureRegion(root, getImage(db, floatId)!, region('a', floatId, 30, 20), { quantInverted: false, collapseRgb: false })
    const onCopy = await measureRegion(root, savedRow, region('b', saved.id, 10, 10), { quantInverted: false, collapseRgb: false })
    assert(onSource !== null && onCopy !== null && Math.abs(onSource.rawIntegratedDensity - onCopy.rawIntegratedDensity) < 1e-3 && onSource.pixelCount === 600, `measuring the saved crop gives the source number (${onSource?.rawIntegratedDensity} vs ${onCopy?.rawIntegratedDensity})`)
    note(`Save as New Image: float crop -> 32-bit float TIFF row (pixel_format float, same window); region measured on source = on copy = ${onSource.rawIntegratedDensity.toFixed(3)} raw units`)

    // ---------- Replace image: PNG entry replaced by a float TIFF becomes float; undo restores ----------
    const floatFile2 = await fileFor('replacement.tif', floatImage(200, 120, 5000), 'image/tiff')
    const analysis = await analyseReplacement(db, root, pngId, floatFile2.path)
    assert(analysis.ok, 'replacement analysed')
    const replaced = await replaceImage(db, root, { imageId: pngId, filePath: floatFile2.path, mode: 'keep' })
    assert(replaced.ok, `replaced (${replaced.ok ? '' : replaced.reason})`)
    // Prompt 179 (RN-1): the replacement is a new image; the PNG entry is archived
    const newId = replaced.ok ? replaced.newImageId : pngId
    const rep = getImage(db, newId)!
    assert(newId !== pngId && rep.pixel_format === 'float' && rep.display_min !== null && rep.pixel_width === 200, 'the new image is a float image with numbers')
    assert((await meanOf(await getDisplayImageDataUrl(db, root, newId))).sd > 5, 'and shows the new picture')
    undo(db)
    assert(getImage(db, newId) === undefined, 'undo removes the new image')
    const unrep = getImage(db, pngId)!
    assert(unrep.pixel_format === 'uchar' && unrep.display_min === 10 && unrep.display_gamma === 1.5 && unrep.mime_type === 'image/png', 'undo restores the PNG entry (with the numbers the channel edit gave it)')
    assert((await meanOf(await getDisplayImageDataUrl(db, root, pngId))).mean > 0, 'and its picture')
    note('Replace image: PNG -> float TIFF sets pixel_format + window; undo restores the PNG row')

    // ---------- an unreadable float layout is refused, never imported wrongly ----------
    const compressed = Buffer.from(floatImage(32, 32, 100))
    compressed.writeUInt16LE(5, compressed.indexOf(Buffer.from([0x03, 0x01, 0x03, 0x00, 0x01, 0x00, 0x00, 0x00])) + 8) // tag 259 (0x0103) value -> LZW
    const bad = await fileFor('compressed.tif', compressed, 'image/tiff')
    const badResult = await commitImport(db, root, [bad], null)
    assert(badResult.importedCount === 0 && badResult.failed.length === 1 && /unsupported-float-layout/.test(badResult.failed[0].reason), `compressed float TIFF is rejected with a clear reason (${badResult.failed[0]?.reason})`)
    assert((db.prepare("SELECT COUNT(*) AS n FROM images WHERE original_filename = 'compressed.tif'").get() as { n: number }).n === 0, 'and no row was created')
    note('compressed float TIFF: import fails with unsupported-float-layout, nothing stored')
  } finally {
    db.close()
    fs.rmSync(root, { recursive: true, force: true })
    fs.rmSync(src, { recursive: true, force: true })
  }
  for (const line of log) console.log(line)
  console.log('verify-float-db: all checks passed')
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
