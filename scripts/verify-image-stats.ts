// Prompt 132 (spec §6B.1, AN-72) - the per-image statistics service against a real temp library: synthetic uchar / RGB / ushort / float images with exact
// percentiles checked against an independent sort, NaN / Inf counting, saturation, stale detection, Replace image rebuilding the statistics, the lazy build for an
// existing row (and for a row that has no stored pixel_format), concurrent callers sharing ONE computation, no re-read when current, the images:getStats DTO, and the
// header sniffing of new imports (pixel_format / nominal_max / saturation_value set through prepareOriginal).
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-image-stats.js
import { app } from 'electron'
import sharp from 'sharp'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { commitImport } from '../src/main/import/importPipeline'
import { sha256Stream } from '../src/main/import/hash'
import { encodeFloat32Tiff } from '../src/main/import/tiffReader'
import { ensureDecoded } from '../src/main/import/decodedCache'
import { ensureImageStats, isStatsCurrent, statsReadCounter, toStatsDto } from '../src/main/import/imageStats'
import { replaceImage } from '../src/main/db/replaceImageRepository'
import { png16, tiff16 } from './helpers/syntheticImages'
import type { CommitImportFile } from '../src/shared/importTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const log: string[] = []
const note = (line: string): void => void log.push(line)

function referencePercentile(sorted: ArrayLike<number>, percent: number): number {
  const target = Math.max(1, Math.ceil((percent / 100) * sorted.length))
  return sorted[target - 1]
}

async function run(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-stats-'))
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-stats-src-'))
  const db = openOrCreateProjectDatabase(root)
  try {
    const fileFor = async (name: string, buffer: Buffer, mimeType: CommitImportFile['mimeType']): Promise<CommitImportFile> => {
      const file = path.join(src, name)
      fs.writeFileSync(file, buffer)
      return { path: file, fileSizeBytes: buffer.length, hash: await sha256Stream(file), mimeType }
    }
    const importOne = async (file: CommitImportFile): Promise<string> => {
      const result = await commitImport(db, root, [file], null)
      assert(result.importedCount === 1, `imported ${file.path} (${JSON.stringify(result.failed)})`)
      return result.imageIds[0]
    }
    const row = (id: string): Record<string, unknown> => db.prepare('SELECT * FROM images WHERE id = ?').get(id) as Record<string, unknown>
    const statsRows = (): number => (db.prepare('SELECT COUNT(*) AS n FROM image_stats').get() as { n: number }).n

    // ---------- new imports: pixel_format / nominal_max / saturation_value through prepareOriginal ----------
    const W = 64
    const H = 48
    const grey = Buffer.alloc(W * H)
    for (let i = 0; i < grey.length; i++) grey[i] = (i * 7) % 200 + (i % 97 === 0 ? 55 : 0) // 0..255 mix
    const ucharId = await importOne(await fileFor('grey.png', await sharp(grey, { raw: { width: W, height: H, channels: 1 } }).toColourspace('b-w').png().toBuffer(), 'image/png'))
    const ur = row(ucharId)
    assert(ur.pixel_format === 'uchar' && ur.nominal_max === 255 && ur.saturation_value === null, `PNG import: uchar / nominal 255 / no saturation (${ur.pixel_format}, ${ur.nominal_max}, ${ur.saturation_value})`)
    assert(ur.display_gamma === 1 && ur.instrument_min === null && ur.instrument_max === null, 'new columns at their defaults')
    const jpgId = await importOne(await fileFor('plain.jpg', await sharp({ create: { width: 30, height: 20, channels: 3, background: { r: 10, g: 20, b: 30 } } }).jpeg().toBuffer(), 'image/jpeg'))
    assert(row(jpgId).pixel_format === 'uchar' && row(jpgId).nominal_max === 255, 'JPEG is always uchar')

    const u16 = new Uint16Array(W * H)
    let seed = 12345
    const rnd = (): number => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296)
    for (let i = 0; i < u16.length; i++) u16[i] = Math.min(65535, Math.floor(300 + rnd() * rnd() * 4000))
    u16[0] = 65535
    u16[1] = 65535
    u16[2] = 65535
    const pngU16Id = await importOne(await fileFor('deep.png', png16(W, H, u16), 'image/png'))
    assert(row(pngU16Id).pixel_format === 'ushort' && row(pngU16Id).nominal_max === 65535, `16-bit PNG: ushort / nominal 65535 (${row(pngU16Id).pixel_format})`)
    const tifU16Id = await importOne(await fileFor('deep.tif', tiff16(W, H, u16, 65535), 'image/tiff'))
    assert(row(tifU16Id).pixel_format === 'ushort' && row(tifU16Id).saturation_value === 65535 && row(tifU16Id).nominal_max === 65535, `16-bit TIFF stating SMaxSampleValue: saturation_value 65535 (${row(tifU16Id).saturation_value})`)
    const tifNoMaxId = await importOne(await fileFor('deep2.tif', tiff16(W, H, u16, null), 'image/tiff'))
    assert(row(tifNoMaxId).saturation_value === null, 'a TIFF that does not state a maximum gets NO saturation_value (never guessed)')

    // ---------- a freshly imported image has no statistics yet; building is lazy and exact ----------
    assert(statsRows() === 5, `Prompt 133: an import persists the statistics it computed for the default window (${statsRows()} rows for 5 imports)`)
    db.prepare('DELETE FROM image_stats').run() // ... and the lazy path below is exercised on rows that have none (an existing library)
    const before = statsReadCounter.computations
    const s8 = await ensureImageStats(db, root, ucharId)
    const sorted8 = Array.from(grey).sort((a, b) => a - b)
    assert(s8.dataMin === sorted8[0] && s8.dataMax === sorted8[sorted8.length - 1], `uchar min / max exact (${s8.dataMin}, ${s8.dataMax})`)
    for (const key of ['0.1', '0.35', '1', '99', '99.65', '99.9']) assert(s8.pct[key] === referencePercentile(sorted8, Number(key)), `uchar percentile ${key} exact (${s8.pct[key]} vs ${referencePercentile(sorted8, Number(key))})`)
    assert(s8.nPixels === W * H && s8.nAtSaturation === null && s8.histBins.length === 1024, `uchar: n_pixels, no saturation count, 1 024 bins (${s8.nPixels}, ${s8.nAtSaturation}, ${s8.histBins.length})`)
    assert(Array.from(s8.histBins).reduce((a, b) => a + b, 0) === W * H, 'the histogram holds every pixel')
    assert(s8.sourceHash === (row(ucharId).content_hash as string), 'source_hash = content_hash for a non-float image')
    assert(statsReadCounter.computations === before + 1, 'one computation')
    await ensureImageStats(db, root, ucharId)
    assert(statsReadCounter.computations === before + 1 && isStatsCurrent(db, ucharId), 'a current row is NOT recomputed (AN-72: nothing re-reads the original)')

    // RGB: all channels together
    const rgb = Buffer.alloc(40 * 30 * 3)
    for (let p = 0; p < 40 * 30; p++) {
      rgb[p * 3] = 10 + (p % 11)
      rgb[p * 3 + 1] = 100 + (p % 11)
      rgb[p * 3 + 2] = 200 + (p % 51)
    }
    const rgbId = await importOne(await fileFor('rgb.png', await sharp(rgb, { raw: { width: 40, height: 30, channels: 3 } }).png().toBuffer(), 'image/png'))
    const sRgb = await ensureImageStats(db, root, rgbId)
    assert(sRgb.dataMin === 10 && sRgb.dataMax === 250 && sRgb.nPixels === 40 * 30 * 3, `RGB: min / max / count over ALL channels (${sRgb.dataMin}, ${sRgb.dataMax}, ${sRgb.nPixels})`)
    const sortedRgb = Array.from(rgb).sort((a, b) => a - b)
    assert(sRgb.pct['0.1'] === referencePercentile(sortedRgb, 0.1) && sRgb.pct['99.9'] === referencePercentile(sortedRgb, 99.9), 'RGB percentiles exact over all channels')

    // ushort: exact percentiles, saturation
    const sortedU = Array.from(u16).sort((a, b) => a - b)
    const sU = await ensureImageStats(db, root, pngU16Id)
    assert(sU.dataMin === sortedU[0] && sU.dataMax === 65535, `ushort min / max exact (${sU.dataMin}, ${sU.dataMax})`)
    for (const key of ['0.1', '0.35', '1', '99', '99.65', '99.9']) assert(sU.pct[key] === referencePercentile(sortedU, Number(key)), `ushort percentile ${key} exact (${sU.pct[key]} vs ${referencePercentile(sortedU, Number(key))})`)
    assert(sU.nAtSaturation === null, 'PNG without a stated saturation value: no saturation count')
    const sT = await ensureImageStats(db, root, tifU16Id)
    assert(sT.nAtSaturation === 3 && sT.nPixels === W * H, `TIFF stating SMaxSampleValue 65535: ${sT.nAtSaturation} saturated pixels (3 planted)`)
    assert(Array.from(sU.histBins).reduce((a, b) => a + b, 0) === W * H, 'ushort histogram holds every pixel')
    note(`uchar / RGB / ushort: min, max and all six percentiles equal an independent sort; histogram totals exact; saturation counted only where the file states a value (${sT.nAtSaturation} of 3 planted)`)

    // ---------- float: the decoded .f32 cache, NaN / Inf counted ----------
    const fdata = new Float32Array(100 * 60)
    for (let i = 0; i < fdata.length; i++) fdata[i] = 5 + (i % 997) * 1.5
    fdata[10] = NaN
    fdata[11] = Infinity
    fdata[12] = -Infinity
    const floatId = await importOne(await fileFor('float.tif', encodeFloat32Tiff(fdata, 100, 60, { x: 1, y: 1, unit: 3 }), 'image/tiff'))
    const fr = row(floatId)
    assert(fr.pixel_format === 'float' && fr.nominal_max === null && fr.saturation_value === null, 'float: nominal_max NULL, no saturation')
    const fOriginal = path.join(root, 'assets', 'originals', fs.readdirSync(path.join(root, 'assets', 'originals')).find((f) => f.includes(floatId))!)
    const entry = await ensureDecoded(root, floatId, fr.content_hash as string, fOriginal)
    assert(entry.sidecar.nonFinite === 3, `the decoder counted 3 non-finite samples (${entry.sidecar.nonFinite})`)
    const sF = await ensureImageStats(db, root, floatId)
    assert(sF.sourceHash === entry.sidecar.contentHash && sF.nPixels === fdata.length - 3, `float: source_hash = the decoded sidecar contentHash; the 3 non-finite samples are not counted (${sF.nPixels})`)
    // Prompt 133 (user decision): NaN / Inf are KEPT in the cache, ignored by the statistics and counted in the sidecar.
    assert(sF.dataMin === 5 && Math.abs(sF.dataMax - (5 + 996 * 1.5)) < 1e-3, `float min / max read from the cache, non-finite samples ignored (${sF.dataMin}, ${sF.dataMax})`)
    assert(sF.nonFinite === 3 && (db.prepare('SELECT n_nonfinite AS n FROM image_stats WHERE image_id = ?').get(floatId) as { n: number }).n === 3, 'the count of non-finite samples is recorded (image_stats.n_nonfinite)')
    const dto = toStatsDto(sF)
    assert(dto.nNonFinite === 3, 'and reaches the DTO')
    assert(Array.isArray(dto.histBins) && dto.histBins.length === 1024 && dto.histBins.reduce((a, b) => a + b, 0) === fdata.length - 3, 'images:getStats DTO: histogram as a number array')
    const reread = (await ensureImageStats(db, root, floatId)).histBins
    assert(Array.from(reread).join() === Array.from(sF.histBins).join(), 'the stored histogram round-trips through the BLOB')

    // ---------- stale detection, Replace image ----------
    db.prepare("UPDATE image_stats SET source_hash = 'something-else' WHERE image_id = ?").run(ucharId)
    assert(!isStatsCurrent(db, ucharId), 'a different source_hash is stale')
    const c0 = statsReadCounter.computations
    await ensureImageStats(db, root, ucharId)
    assert(statsReadCounter.computations === c0 + 1 && isStatsCurrent(db, ucharId), 'a stale row is recomputed')
    const replacement = await fileFor('replacement.png', await sharp(Buffer.alloc(W * H, 17), { raw: { width: W, height: H, channels: 1 } }).png().toBuffer(), 'image/png')
    const replaced = await replaceImage(db, root, { imageId: ucharId, filePath: replacement.path, mode: 'keep' })
    assert(replaced.ok, 'replaced')
    // Prompt 179 (RN-1): the replacement is a new image; its statistics are keyed on the new id
    const newId = replaced.ok ? replaced.newImageId : ucharId
    // Prompt 133: the replacement's statistics are computed at once (prepareOriginal) and persisted with the row; the OLD hash's statistics are gone
    assert(isStatsCurrent(db, newId), 'Replace image rebuilds the statistics for the new source hash immediately')
    const cReplace = statsReadCounter.computations
    const sNew = await ensureImageStats(db, root, newId)
    assert(statsReadCounter.computations === cReplace, 'and nothing is recomputed afterwards')
    db.prepare("UPDATE image_stats SET source_hash = 'old-hash' WHERE image_id = ?").run(newId)
    assert(!isStatsCurrent(db, newId), 'a row for another source hash is stale')
    await ensureImageStats(db, root, newId)
    assert(sNew.dataMin === 17 && sNew.dataMax === 17 && sNew.sourceHash === (row(newId).content_hash as string) && sNew.pct['99.9'] === 17, 'the rebuilt statistics describe the new image (a flat 17)')
    assert(row(newId).nominal_max === 255 && row(newId).pixel_format === 'uchar', 'Replace image refreshes pixel_format / nominal_max')

    // ---------- a legacy row without pixel_format, and an existing row without statistics ----------
    db.prepare('UPDATE images SET pixel_format = NULL, nominal_max = NULL WHERE id = ?').run(pngU16Id)
    db.prepare('DELETE FROM image_stats WHERE image_id = ?').run(pngU16Id)
    const legacy = await ensureImageStats(db, root, pngU16Id)
    assert(legacy.dataMax === 65535 && legacy.dataMin === sortedU[0], 'a row with NULL pixel_format derives its depth from the file and builds lazily')

    // ---------- concurrent callers share ONE computation ----------
    db.prepare('DELETE FROM image_stats WHERE image_id = ?').run(tifU16Id)
    const c1 = statsReadCounter.computations
    const all = await Promise.all([1, 2, 3, 4, 5].map(() => ensureImageStats(db, root, tifU16Id)))
    assert(statsReadCounter.computations === c1 + 1 && all.every((s) => s.dataMax === all[0].dataMax), 'five concurrent callers -> one computation (de-duplicated)')

    // ---------- statistics are derived data: not part of undo, and removed with the image ----------
    assert((db.prepare("SELECT COUNT(*) AS n FROM history WHERE table_name = 'image_stats'").get() as { n: number }).n === 0, 'no history entries for image_stats')
    db.prepare('DELETE FROM images WHERE id = ?').run(jpgId)
    assert((db.pragma('foreign_key_check') as unknown[]).length === 0, 'foreign keys clean')
    note('float: read from the .f32 cache, 3 non-finite kept in the cache, counted in the sidecar, ignored by the statistics; stale -> recomputed; Replace image rebuilds; NULL pixel_format row derived lazily; 5 concurrent callers -> 1 computation; no history rows')
  } finally {
    db.close()
    for (const dir of [root, src]) {
      try {
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
      } catch {
        // Windows may still hold a sharp file handle; the temp folder is harmless
      }
    }
  }
  for (const line of log) console.log(line)
  console.log('verify-image-stats: all checks passed')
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
