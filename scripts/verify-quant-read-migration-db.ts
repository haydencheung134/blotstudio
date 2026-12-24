// Prompt 141 (AN-77, schema v28) - the one-time stale step against a real temp library: the cached quantification results of 16-bit images and STANDALONE float images are marked
// stale once (and only those), recompute on demand to the TRUE numbers, the step is idempotent, adds no undo step, and leaves a one-time notice in plain words.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-quant-read-migration-db.js
import { app } from 'electron'
import Database from 'better-sqlite3'
import sharp from 'sharp'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { lastCropGeometryUpgrade, lastQuantReadMigration, openOrCreateProjectDatabase } from '../src/main/db/connection'
import { SCHEMA_VERSION } from '../src/main/db/schema'
import type { QuantReadMigrationResult } from '../src/main/db/quantReadMigration'
import { redo, undo } from '../src/main/db/mutate'
import { commitImport } from '../src/main/import/importPipeline'
import { sha256Stream } from '../src/main/import/hash'
import { ensureImageStats } from '../src/main/import/imageStats'
import { encodeFloat32Tiff } from '../src/main/import/tiffReader'
import { getImage, resetImageDisplay, updateDisplay } from '../src/main/db/imageRepository'
import { resetWindow } from '../src/shared/displayModel'
import { createQuantRegion, getQuantResults } from '../src/main/db/quantificationRepository'
import { addQuantCorrectionNotice, takeUpgradeNotice, UPGRADE_NOTICE_FILENAME, writeUpgradeNotice } from '../src/main/library/upgradeNotice'
import { png16 } from './helpers/syntheticImages'
import type { CommitImportFile } from '../src/shared/importTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const W = 200
const H = 100
const REGION = { x: 50, y: 20, width: 60, height: 40, rotationDeg: 0 }

// COPIES of the real libraries (BS_REAL_LIBS): the step is plain SQL over the stored formats, so the check is an independent re-count - every cached result on a 16-bit
// image or a standalone float image is stale afterwards, every other row keeps the staleness it had (except float rows the v27 step of the same open already marked).
async function checkRealLibraries(report: string[]): Promise<void> {
  const libs = (process.env.BS_REAL_LIBS ?? '').split(';').filter(Boolean)
  for (const lib of libs) {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-qread-lib-'))
    try {
      for (const name of ['project.sqlite', 'project.sqlite-wal', 'project.sqlite-shm']) if (fs.existsSync(path.join(lib, name))) fs.copyFileSync(path.join(lib, name), path.join(copy, name))
      const srcOriginals = path.join(lib, 'assets', 'originals')
      if (fs.existsSync(srcOriginals)) {
        fs.mkdirSync(path.join(copy, 'assets', 'originals'), { recursive: true })
        for (const name of fs.readdirSync(srcOriginals)) if (fs.statSync(path.join(srcOriginals, name)).size < 200e6) fs.copyFileSync(path.join(srcOriginals, name), path.join(copy, 'assets', 'originals', name))
      }
      const before = new Database(path.join(copy, 'project.sqlite'), { readonly: true })
      const versionBefore = before.pragma('user_version', { simple: true }) as number
      // a library older than the quantification feature has no such table (the open creates it, empty)
      const hasRegions = before.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'quantification_regions'").get() !== undefined
      const regionsBefore = hasRegions ? (before.prepare('SELECT id, image_id, results_stale FROM quantification_regions').all() as Array<{ id: string; image_id: string; results_stale: number }>) : []
      before.close()
      const db = openOrCreateProjectDatabase(copy)
      try {
        const images = new Map((db.prepare('SELECT id, pixel_format, image_set_id FROM images').all() as Array<{ id: string; pixel_format: string | null; image_set_id: string | null }>).map((r) => [r.id, r]))
        const after = new Map((db.prepare('SELECT id, results_stale FROM quantification_regions').all() as Array<{ id: string; results_stale: number }>).map((r) => [r.id, r.results_stale]))
        const qualifies = (imageId: string): boolean => {
          const image = images.get(imageId)
          return image !== undefined && (image.pixel_format === 'ushort' || (image.pixel_format === 'float' && image.image_set_id === null))
        }
        let qualifying = 0
        let alreadyStale = 0
        for (const region of regionsBefore) {
          if (qualifies(region.image_id)) {
            qualifying++
            if (region.results_stale === 1) alreadyStale++
            assert(after.get(region.id) === 1, `${lib}: region ${region.id} on a 16-bit / standalone float image is stale`)
          } else if (images.get(region.image_id)?.pixel_format !== 'float') {
            assert(after.get(region.id) === region.results_stale, `${lib}: region ${region.id} of an 8-bit image keeps results_stale = ${region.results_stale}`)
          }
        }
        const step: QuantReadMigrationResult = lastQuantReadMigration
        assert(step.ran === (versionBefore < 28) && (db.pragma('user_version', { simple: true }) as number) === SCHEMA_VERSION, `${lib}: the step ran for v${versionBefore} and the library is now at the current version (v${SCHEMA_VERSION}; v29 added an index after this step)`)
        assert(step.staleRegions <= qualifying - alreadyStale, `${lib}: the step's own count (${step.staleRegions}) never exceeds the independent count (${qualifying - alreadyStale})`)
        assert((db.pragma('foreign_key_check') as unknown[]).length === 0 && db.pragma('integrity_check', { simple: true }) === 'ok', `${lib}: foreign_key_check / integrity_check clean`)
        report.push(`${path.basename(lib)}: v${versionBefore} -> v28, ${regionsBefore.length} quantification regions, ${qualifying} on 16-bit / standalone float images (${alreadyStale} already stale), ${step.staleRegions} newly marked stale by the v28 step in the same open (the v27 float step runs first and may already have marked float rows)`)
      } finally {
        db.close()
      }
    } finally {
      try {
        fs.rmSync(copy, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
      } catch {
        // Windows may hold the sqlite file a moment longer; temp cleanup only
      }
    }
  }
}

async function run(): Promise<void> {
  const report: string[] = []
  await checkRealLibraries(report)
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-qread-'))
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-qread-src-'))
  let db = openOrCreateProjectDatabase(root)
  const log: string[] = []
  try {
    const fileFor = async (name: string, buffer: Buffer, mimeType: CommitImportFile['mimeType']): Promise<CommitImportFile> => {
      const file = path.join(src, name)
      fs.writeFileSync(file, buffer)
      return { path: file, fileSizeBytes: buffer.length, hash: await sha256Stream(file), mimeType }
    }
    const grey16 = new Uint16Array(W * H)
    const flt = new Float32Array(W * H)
    const rgb = Buffer.alloc(W * H * 3)
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        grey16[y * W + x] = x * 300
        flt[y * W + x] = x * 0.5 + 0.25
        rgb[(y * W + x) * 3] = x
        rgb[(y * W + x) * 3 + 1] = x + 30
        rgb[(y * W + x) * 3 + 2] = x + 60
      }
    const files = [
      await fileFor('g16.png', png16(W, H, grey16), 'image/png'),
      await fileFor('flt_700.tif', encodeFloat32Tiff(flt, W, H, { x: 99.206, y: 100, unit: 3 }), 'image/tiff'),
      await fileFor('rgb8.png', await sharp(rgb, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer(), 'image/png')
    ]
    const imported = await commitImport(db, root, files, null)
    assert(imported.importedCount === 3 && imported.failed.length === 0, `imported (${JSON.stringify(imported.failed)})`)
    const [g16Id, fltId, rgbId] = imported.imageIds
    assert(getImage(db, g16Id)!.pixel_format === 'ushort' && getImage(db, fltId)!.pixel_format === 'float' && getImage(db, rgbId)!.pixel_format === 'uchar', 'formats: ushort / float / uchar')

    for (const id of [g16Id, fltId, rgbId]) createQuantRegion(db, { imageId: id, role: 'signal', tool: 'rectangle', geometry: REGION })
    const mean = async (id: string): Promise<{ mean: number; count: number }> => {
      const rows = await getQuantResults(db, root, id)
      return { mean: rows[0].meanPerPixel as number, count: rows[0].pixelCount as number }
    }
    const trueG16 = await mean(g16Id)
    const trueFlt = await mean(fltId)
    const trueRgb = await mean(rgbId)
    assert(trueG16.mean === 23850 && trueFlt.mean === 40 && trueFlt.count === 2400 && trueRgb.mean === 109.5, `the fixed read gives the true numbers (16-bit ${trueG16.mean}, float ${trueFlt.mean} over ${trueFlt.count}, RGB-8 ${trueRgb.mean})`)

    // simulate the caches written by the PRE-fix code: 8-bit-scaled 16-bit numbers and a float result over neighbours; the 8-bit RGB cache is the (unchanged, correct) one
    db.prepare("UPDATE quantification_regions SET raw_integrated_density = 222400, pixel_count = 2400, mean_per_pixel = 92.667, results_stale = 0 WHERE image_id = ?").run(g16Id)
    db.prepare("UPDATE quantification_regions SET raw_integrated_density = 95920, pixel_count = 2398, mean_per_pixel = 40, results_stale = 0 WHERE image_id = ?").run(fltId)
    const historyBefore = (db.prepare('SELECT COUNT(*) AS n FROM history').get() as { n: number }).n
    const staleOf = (id: string): number => (db.prepare('SELECT results_stale AS s FROM quantification_regions WHERE image_id = ?').get(id) as { s: number }).s
    assert(staleOf(g16Id) === 0 && staleOf(fltId) === 0 && staleOf(rgbId) === 0, 'all three caches are fresh before the step')

    // ---- the step: a v27 library opens as v28
    db.pragma('user_version = 27')
    db.close()
    fs.rmSync(path.join(root, UPGRADE_NOTICE_FILENAME), { force: true })
    db = openOrCreateProjectDatabase(root)
    assert(lastQuantReadMigration.ran && lastQuantReadMigration.staleRegions === 2, `the step ran and marked 2 regions stale (${JSON.stringify(lastQuantReadMigration)})`)
    assert(staleOf(g16Id) === 1 && staleOf(fltId) === 1 && staleOf(rgbId) === 0, 'stale: the 16-bit and the standalone float image, NOT the 8-bit RGB image')
    assert((db.pragma('user_version', { simple: true }) as number) === SCHEMA_VERSION, 'user_version is the current version')
    // Prompt 177: the same open also runs v31, which clears the undo history behind its backup (user decision 2026-12-07) - so the history is either untouched
    // (nothing to clear) or emptied by v31 with every step counted; the quantification step itself still adds none
    const historyNow = (db.prepare('SELECT COUNT(*) AS n FROM history').get() as { n: number }).n
    assert(lastCropGeometryUpgrade.ran ? historyNow === 0 && lastCropGeometryUpgrade.counts?.historyCleared === historyBefore : historyNow === historyBefore, 'the step adds no undo step and removes none (plain SQL, not mutate()); only v31 clears it')
    const notice = takeUpgradeNotice(root)
    assert(notice !== null && notice.kind === 'quant-corrected' && notice.quantCorrected?.staleRegions === 2 && notice.clearedRows === 0, 'a one-time notice names the correction and the number of results')
    assert(takeUpgradeNotice(root) === null, 'and is shown once')

    // ---- recompute on demand through the existing stale handling
    const g16After = await mean(g16Id)
    const fltAfter = await mean(fltId)
    const rgbAfter = await mean(rgbId)
    assert(g16After.mean === 23850 && fltAfter.mean === 40 && fltAfter.count === 2400, `stale results recompute to the true values (16-bit ${g16After.mean}, float ${fltAfter.mean} over ${fltAfter.count})`)
    assert(rgbAfter.mean === trueRgb.mean && staleOf(g16Id) === 0 && staleOf(fltId) === 0, '8-bit RGB is exactly what it was; the recomputed rows are fresh again')

    // ---- idempotent: reopening at v28 changes nothing and leaves no notice
    db.close()
    db = openOrCreateProjectDatabase(root)
    const second: QuantReadMigrationResult = lastQuantReadMigration
    assert(!second.ran && second.staleRegions === 0 && staleOf(g16Id) === 0 && staleOf(fltId) === 0, 'a second open does nothing (idempotent)')
    assert(takeUpgradeNotice(root) === null, 'no second notice')

    // ---- a notice that is already waiting (an older library gets both) is merged, not replaced
    writeUpgradeNotice(root, { kind: 'undo-reset', clearedRows: 12, backupFile: 'project.sqlite.pre-v27.bak' })
    addQuantCorrectionNotice(root, 3)
    const merged = takeUpgradeNotice(root)
    assert(merged !== null && merged.kind === 'undo-reset' && merged.clearedRows === 12 && merged.quantCorrected?.staleRegions === 3, 'the correction joins an existing undo-reset notice')

    // ---- undo / redo and Reset are unaffected
    const before = getImage(db, fltId)!
    updateDisplay(db, fltId, { min: 1, max: 60, gamma: 1 })
    undo(db)
    assert(getImage(db, fltId)!.display_max === before.display_max, 'undo still restores a display edit')
    redo(db)
    assert(getImage(db, fltId)!.display_max === 60, 'redo still re-applies it')
    await resetImageDisplay(db, root, fltId)
    // Prompt 248 (A-1): Reset now goes to the same Auto window the import started at (16-bit / float, no instrument values)
    const fltStats = await ensureImageStats(db, root, fltId)
    const fltRow = getImage(db, fltId)!
    const fltWant = resetWindow(fltStats, fltRow.pixel_format, fltRow.nominal_max, { min: fltRow.instrument_min, max: fltRow.instrument_max })
    assert(fltRow.display_min === fltWant.min && fltRow.display_max === fltWant.max, 'Reset restores the defaults (the Auto window of the import; Prompt 223 / 248)')
    log.push('stale step: 16-bit + standalone float marked (2 of 3 images), 8-bit RGB untouched; recompute gives the true numbers; idempotent; no history change; notice merged; undo / redo / Reset unaffected')
  } finally {
    db.close()
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    fs.rmSync(src, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
  for (const line of [...report, ...log]) console.log(line)
  console.log('verify-quant-read-migration-db: all checks passed')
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
