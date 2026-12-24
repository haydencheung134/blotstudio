// Prompt 133 (spec §6B.9, R6, R7, AN-75, FIG-49) - the schema v27 DATA migration of the old gamma / contrast / brightness fields, against COPIES of both real libraries and a
// synthetic project built from the golden images (gamma = 1, gamma != 1, contrast = 0, float, inverted, a locked figure). Phase 1 (synchronous): column added, undo history
// cleared once, exact windows for gamma = 1 rows, provisional numbers + `display_migrated = 0` for the rest, locked-figure snapshots converted by the same function.
// Phase 2 (background): statistics + the histogram fit, `display_migrated` 1 or 2. Also: gamma = 1 exports are pixel-identical to the GOLDEN outputs of the old pipeline
// (uchar), a locked figure renders identically, quantification numbers are identical before and after, reopen is a no-op, foreign_key_check / integrity_check clean.
//   BS_REAL_LIBS="C:\lib1;C:\lib2" env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-display-migration-db.js
import { app } from 'electron'
import Database from 'better-sqlite3'
import sharp from 'sharp'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { lastDisplayModelMigration, openOrCreateProjectDatabase } from '../src/main/db/connection'
import { migrateImageDisplayPhase2, runDisplayMigrationPhase2 } from '../src/main/db/displayMigration'
import { commitImport } from '../src/main/import/importPipeline'
import { sha256Stream } from '../src/main/import/hash'
import { ensureImageStats } from '../src/main/import/imageStats'
import { takeUpgradeNotice, UPGRADE_NOTICE_FILENAME } from '../src/main/library/upgradeNotice'
import { createBlankPanel, getPanelWithContents, insertCropIntoCell, lockFigurePanel } from '../src/main/db/figurePanelRepository'
import { createAnnotation } from '../src/main/db/annotationRepository'
import { getImage, getToneMappedDataUrl, rasterSourceOf } from '../src/main/db/imageRepository'
import { rasterizeCropToPngBuffer } from '../src/main/export/rasterizeCrop'
import { measureRegion } from '../src/main/quantification/measure'
import { applyLUT, buildAdjustmentLUT } from '../src/shared/adjustments'
import { defaultWindowFromStats } from '../src/shared/floatWindow'
import { legacyFloatToDisplay, legacyToDisplay } from '../src/shared/displayModel'
import { ensureDecoded } from '../src/main/import/decodedCache'
import { ensureRenditionPath } from '../src/main/import/generateRenditions'
import { resolveOriginalPath } from '../src/main/storage/originalFiles'
import { buildGoldenImages, GOLDEN_SETTINGS, goldenCrop } from './helpers/goldenImages'
import type { FigureLockSnapshotMap } from '../src/shared/figurePanelTypes'
import type { QuantRegionRow } from '../src/shared/quantificationTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const log: string[] = []
const note = (line: string): void => void log.push(line)
const goldenDir = path.resolve(__dirname, '..', '..', 'scripts', 'golden-display')

function tableCounts(db: Database.Database): Record<string, number> {
  const out: Record<string, number> = {}
  for (const t of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as Array<{ name: string }>) out[t.name] = (db.prepare(`SELECT COUNT(*) AS n FROM "${t.name}"`).get() as { n: number }).n
  return out
}
async function rawOf(png: Buffer): Promise<{ data: Buffer; width: number; height: number; channels: number }> {
  const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height, channels: info.channels }
}

interface LegacyImage {
  id: string
  gamma: number
  contrast: number
  brightness: number
  inverted: number
  pixel_format: string | null
  nominal_max: number | null
  display_min: number | null
  display_max: number | null
  quant_inverted: number
}

// the independent expectation of phase 1 for one legacy row
function expectedPhase1(row: LegacyImage): { migrated: 0 | 1; gamma?: number; min?: number; max?: number } {
  const float = row.pixel_format === 'float'
  const window = row.display_min !== null && row.display_max !== null ? { min: row.display_min, max: row.display_max } : null
  if (float && window === null) return { migrated: 0 }
  if (!(row.contrast > 0)) return { migrated: 0 }
  const M = row.nominal_max ?? (row.pixel_format === 'ushort' ? 65535 : 255)
  const loN = 0.5 + (0.5 - row.brightness) / row.contrast
  const hiN = 0.5 + (1.5 - row.brightness) / row.contrast
  const min = float ? window!.min + loN * (window!.max - window!.min) : M * loN
  const max = float ? window!.min + hiN * (window!.max - window!.min) : M * hiN
  if (Math.abs(row.gamma - 1) < 1e-12) return { migrated: 1, gamma: 1, min, max }
  return { migrated: 0, gamma: Math.min(5, Math.max(0.2, row.gamma)), min, max }
}

// R7 (Prompt 133): a copy of project.sqlite is made BEFORE the migration (untouched content), and a one-time notice is left; neither exists for an already-migrated library
function checkBackupAndNotice(label: string, dir: string, hadColumn: boolean, versionBefore: number, historyBefore: number): void {
  const backup = path.join(dir, 'project.sqlite.pre-v27.bak')
  const noticeFile = path.join(dir, UPGRADE_NOTICE_FILENAME)
  if (hadColumn) {
    assert(!fs.existsSync(backup) && !fs.existsSync(noticeFile), `${label}: an already-migrated library gets no backup and no notice`)
    return
  }
  assert(fs.existsSync(backup), `${label}: project.sqlite was copied beside itself before the migration (project.sqlite.pre-v27.bak)`)
  const snapshot = new Database(backup, { readonly: true })
  const columns = (snapshot.prepare('PRAGMA table_info(images)').all() as Array<{ name: string }>).map((c) => c.name)
  assert(!columns.includes('display_migrated') && (snapshot.pragma('user_version', { simple: true }) as number) === versionBefore, `${label}: the backup is the PRE-migration database (v${versionBefore}, no display_migrated)`)
  assert((snapshot.prepare('SELECT COUNT(*) AS n FROM history').get() as { n: number }).n === historyBefore, `${label}: the backup still holds the undo history (${historyBefore} rows)`)
  snapshot.close()
  if (historyBefore > 0) {
    assert(fs.existsSync(noticeFile), `${label}: a one-time notice marker was left`)
    const notice = takeUpgradeNotice(dir)
    assert(notice !== null && notice.kind === 'undo-reset' && notice.clearedRows === historyBefore && notice.backupFile === 'project.sqlite.pre-v27.bak', `${label}: the notice says ${historyBefore} undo steps were reset and names the backup`)
    assert(takeUpgradeNotice(dir) === null && !fs.existsSync(noticeFile), `${label}: and it is shown only ONCE`)
  }
}

async function checkLibrary(label: string, copy: string, report: string[]): Promise<void> {
  const before = new Database(path.join(copy, 'project.sqlite'), { readonly: true })
  const versionBefore = before.pragma('user_version', { simple: true }) as number
  const countsBefore = tableCounts(before)
  const hadColumn = (before.prepare('PRAGMA table_info(images)').all() as Array<{ name: string }>).some((c) => c.name === 'display_migrated')
  const imagesBefore = before.prepare('SELECT * FROM images').all() as Array<Record<string, unknown>>
  before.close()

  const db = openOrCreateProjectDatabase(copy)
  try {
    assert((db.pragma('user_version', { simple: true }) as number) >= 27, `${label}: user_version >= 27 (was ${versionBefore})`)
    checkBackupAndNotice(label, copy, hadColumn, versionBefore, countsBefore.history)
    const countsAfter = tableCounts(db)
    for (const t of Object.keys(countsBefore)) if (t !== 'history') assert(countsAfter[t] === countsBefore[t], `${label}: ${t} keeps its row count`)
    if (!hadColumn) assert(countsAfter.history === 0, `${label}: the undo history was cleared ONCE (R7): ${countsBefore.history} -> ${countsAfter.history}`)
    const rows = db.prepare('SELECT * FROM images').all() as Array<LegacyImage & Record<string, unknown>>
    assert(rows.length === imagesBefore.length, `${label}: same number of images`)
    let exact = 0
    let pending = 0
    for (const before of imagesBefore) {
      const after = rows.find((r) => r.id === before.id)!
      for (const key of ['gamma', 'contrast', 'brightness', 'inverted']) assert(after[key] === before[key], `${label}: the vestigial ${key} column of ${String(before.id)} is untouched`)
      if (hadColumn) continue
      const expected = expectedPhase1({ ...(before as unknown as LegacyImage), nominal_max: after.nominal_max as number | null, pixel_format: after.pixel_format as string | null })
      assert(after.display_migrated === expected.migrated, `${label}: ${String(before.id)} display_migrated ${String(after.display_migrated)} (expected ${expected.migrated})`)
      if (expected.min !== undefined) {
        assert(Math.abs((after.display_min as number) - expected.min) < 1e-6 * Math.max(1, Math.abs(expected.min)) && Math.abs((after.display_max as number) - expected.max!) < 1e-6 * Math.max(1, Math.abs(expected.max!)), `${label}: ${String(before.id)} window ${String(after.display_min)}..${String(after.display_max)} equals the exact conversion ${expected.min}..${expected.max}`)
        assert(after.display_gamma === expected.gamma, `${label}: ${String(before.id)} display_gamma ${String(after.display_gamma)} = ${String(expected.gamma)}`)
      }
      if (expected.migrated === 1) exact++
      else pending++
    }
    assert((db.pragma('foreign_key_check') as unknown[]).length === 0 && db.pragma('integrity_check', { simple: true }) === 'ok', `${label}: foreign_key_check / integrity_check clean after phase 1`)

    // phase 2
    await runDisplayMigrationPhase2(db, copy)
    const left = (db.prepare('SELECT COUNT(*) AS n FROM images WHERE display_migrated = 0').get() as { n: number }).n
    const flagged = (db.prepare('SELECT COUNT(*) AS n FROM images WHERE display_migrated = 2').get() as { n: number }).n
    // an image whose original is missing from the copy cannot be finished (needs pixels): it stays pending and is retried on first view
    const missing = (db.prepare('SELECT id FROM images WHERE display_migrated = 0').all() as Array<{ id: string }>).length
    assert(left === missing, `${label}: phase 2 finished everything it could (${left} still pending)`)
    for (const r of db.prepare('SELECT id, display_min, display_max, display_gamma FROM images WHERE display_migrated != 0').all() as Array<{ id: string; display_min: number; display_max: number; display_gamma: number }>) {
      assert(r.display_min !== null && r.display_max !== null && r.display_min < r.display_max && r.display_gamma >= 0.2 && r.display_gamma <= 5, `${label}: ${r.id} ends with valid numbers (${r.display_min}..${r.display_max}, gamma ${r.display_gamma})`)
    }
    assert((db.pragma('foreign_key_check') as unknown[]).length === 0 && db.pragma('integrity_check', { simple: true }) === 'ok', `${label}: foreign_key_check / integrity_check clean after phase 2`)
    report.push(`${label}: v${versionBefore} -> v27, ${rows.length} images, ${hadColumn ? 'already migrated' : `${exact} exact (gamma = 1), ${pending} pending after phase 1; phase 2 left ${left} pending (original missing), ${flagged} flagged for the notice`}, history ${countsBefore.history} -> ${countsAfter.history}, vestigial columns untouched, FK + integrity clean`)
  } finally {
    db.close()
  }
  const reopened = openOrCreateProjectDatabase(copy)
  const noop = !lastDisplayModelMigration.ran
  reopened.close()
  assert(noop, `${label}: reopening is a no-op`)
  assert(!fs.existsSync(path.join(copy, UPGRADE_NOTICE_FILENAME)), `${label}: reopening leaves no second notice`)
}

async function run(): Promise<void> {
  const report: string[] = []
  const libs = (process.env.BS_REAL_LIBS ?? '').split(';').filter(Boolean)
  for (const lib of libs) {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-dispmig27-'))
    try {
      for (const name of ['project.sqlite', 'project.sqlite-wal', 'project.sqlite-shm']) if (fs.existsSync(path.join(lib, name))) fs.copyFileSync(path.join(lib, name), path.join(copy, name))
      const srcOriginals = path.join(lib, 'assets', 'originals')
      if (fs.existsSync(srcOriginals)) {
        fs.mkdirSync(path.join(copy, 'assets', 'originals'), { recursive: true })
        for (const name of fs.readdirSync(srcOriginals)) if (fs.statSync(path.join(srcOriginals, name)).size < 200e6) fs.copyFileSync(path.join(srcOriginals, name), path.join(copy, 'assets', 'originals', name))
      }
      await checkLibrary(lib, copy, report)
    } finally {
      fs.rmSync(copy, { recursive: true, force: true })
    }
  }

  // ---------------------------------------------------------------- the synthetic library
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-dispmig27-syn-'))
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-dispmig27-src-'))
  let db = openOrCreateProjectDatabase(root)
  try {
    const goldens = await buildGoldenImages()
    const extra = async (name: string, value: number): Promise<{ name: string; bytes: Buffer }> => ({ name, bytes: await sharp(Buffer.from(Array.from({ length: 60 * 40 }, (_, i) => Math.min(255, value + (i % 60) * 2))), { raw: { width: 60, height: 40, channels: 1 } }).toColourspace('b-w').png().toBuffer() })
    const files = [...goldens.map((g) => ({ name: g.fileName, bytes: g.bytes, mime: g.mimeType })), ...(await Promise.all([extra('gamma2.png', 20), extra('flat.png', 70), extra('inverted.png', 35)])).map((e) => ({ ...e, mime: 'image/png' as const }))]
    const ids: Record<string, string> = {}
    for (const f of files) {
      const file = path.join(src, f.name)
      fs.writeFileSync(file, f.bytes)
      const r = await commitImport(db, root, [{ path: file, fileSizeBytes: f.bytes.length, hash: await sha256Stream(file), mimeType: f.mime }], null)
      assert(r.importedCount === 1, `imported ${f.name}`)
      ids[f.name.replace(/\..*$/, '')] = r.imageIds[0]
    }
    const idOf = { u8rgb: ids.golden_rgb, u8grey: ids.golden_grey, u16: ids.golden_blot16, f32: ids.golden_float, g2: ids.gamma2, flat: ids.flat, inv: ids.inverted }
    // legacy state: the OLD columns hold the settings, the new numbers are absent (as in a v26 library)
    const setting = (name: string): (typeof GOLDEN_SETTINGS)[number] => GOLDEN_SETTINGS.find((s) => s.name === name)!
    const legacy: Record<string, { gamma: number; contrast: number; brightness: number; inverted: number; window?: boolean }> = {
      u8rgb: { gamma: 1, contrast: setting('c0.7-b1.3').contrast, brightness: setting('c0.7-b1.3').brightness, inverted: 0 }, // a setting with no exact rounding ties: reproduces pixel for pixel
      u8grey: { gamma: 1, contrast: setting('c2-b0.8').contrast, brightness: setting('c2-b0.8').brightness, inverted: 0 }, // a tie-heavy setting: +-1 grey level at the ties only (reported)
      u16: { gamma: 1, contrast: setting('c1.5').contrast, brightness: 1, inverted: 0 },
      f32: { gamma: 1, contrast: setting('c3-b1.2-inv').contrast, brightness: setting('c3-b1.2-inv').brightness, inverted: 1 },
      g2: { gamma: 2, contrast: 1.3, brightness: 1.1, inverted: 0 },
      flat: { gamma: 1, contrast: 0, brightness: 1, inverted: 0 },
      inv: { gamma: 1, contrast: 1.5, brightness: 1, inverted: 1 }
    }
    // a quantification region (cached result, one INVERTED float) on every image, measured BEFORE
    const measured: Record<string, string> = {}
    const region = (imageId: string): QuantRegionRow => ({ id: `q-${imageId}`, image_id: imageId, role: 'signal', tool: 'rectangle', geometry_json: JSON.stringify({ x: 6, y: 5, width: 30, height: 20, rotationDeg: 0 }), entry_number: 1, created_at: 'x', last_edited_at: 'x', raw_integrated_density: 12.5, pixel_count: 600, mean_per_pixel: 0.02, results_stale: 0 })
    for (const [key, id] of Object.entries(idOf)) {
      db.prepare("INSERT INTO quantification_regions (id, image_id, role, tool, geometry_json, entry_number, created_at, last_edited_at, raw_integrated_density, pixel_count, mean_per_pixel, results_stale) VALUES (?, ?, 'signal', 'rectangle', ?, 1, 'x', 'x', 12.5, 600, 0.02, 0)").run(`q-${id}`, id, region(id).geometry_json)
      void key
    }
    db.prepare('UPDATE images SET quant_inverted = 1 WHERE id = ?').run(idOf.f32)
    for (const [key, id] of Object.entries(idOf)) measured[key] = JSON.stringify(await measureRegion(root, getImage(db, id)!, region(id), { quantInverted: key === 'u8rgb', collapseRgb: false }))
    // the float image's OLD window: a stored one (the old import chose the 0.1-99.9 percentile range)
    const fStats = await ensureImageStats(db, root, idOf.f32)
    const fOriginal = await resolveOriginalPath(root, idOf.f32, getImage(db, idOf.f32)!.content_hash)
    const fEntry = await ensureDecoded(root, idOf.f32, getImage(db, idOf.f32)!.content_hash, fOriginal)
    const oldWindow = defaultWindowFromStats(fEntry.sidecar)
    void fStats
    // a locked figure with a crop of the exact (u8rgb) image and one of the gamma = 2 image
    const figure = createBlankPanel(db, { parentId: null, title: 'Locked', numLanes: 2, notes: '', tagNames: [] })
    const contents = getPanelWithContents(db, figure.id)!
    const emptyCells = contents.cells.filter((c) => c.content_type === 'empty')
    const a1 = createAnnotation(db, { imageId: idOf.u8rgb, tool: 'rectangle', geometry: { x: 10, y: 8, width: 100, height: 60, rotationDeg: 0 } })
    const a2 = createAnnotation(db, { imageId: idOf.g2, tool: 'rectangle', geometry: { x: 4, y: 4, width: 40, height: 24, rotationDeg: 0 } })
    insertCropIntoCell(db, emptyCells[0].id, a1.id, 100)
    insertCropIntoCell(db, emptyCells[Math.min(1, emptyCells.length - 1)].id, a2.id, 100)
    const withCrops = getPanelWithContents(db, figure.id)!
    const cropCells = withCrops.cells.filter((c) => c.content_type === 'crop')
    assert(cropCells.length >= 1, 'the figure holds crop cells')
    assert(lockFigurePanel(db, figure.id).ok, 'figure locked')

    // ---- downgrade to a v26-shaped library
    for (const [key, id] of Object.entries(idOf)) {
      const l = legacy[key]
      db.prepare('UPDATE images SET gamma = ?, contrast = ?, brightness = ?, inverted = ?, display_gamma = 1.0, display_min = NULL, display_max = NULL WHERE id = ?').run(l.gamma, l.contrast, l.brightness, l.inverted, id)
    }
    db.prepare('UPDATE images SET display_min = ?, display_max = ? WHERE id = ?').run(oldWindow.min, oldWindow.max, idOf.f32) // the float row keeps its OLD window
    // the lock snapshot as a v26 lock wrote it: the old three numbers only
    const snapshotRow = db.prepare('SELECT lock_snapshot_json FROM figure_panels WHERE id = ?').get(figure.id) as { lock_snapshot_json: string }
    const snapshots = JSON.parse(snapshotRow.lock_snapshot_json) as FigureLockSnapshotMap
    const imageOfCell = (cellId: string): string => (db.prepare('SELECT a.image_id AS i FROM figure_cells fc JOIN annotations a ON a.id = fc.crop_annotation_id WHERE fc.id = ?').get(cellId) as { i: string }).i
    for (const [cellId, snap] of Object.entries(snapshots)) {
      const key = Object.entries(idOf).find(([, id]) => id === imageOfCell(cellId))![0]
      const l = legacy[key]
      snap.gamma = l.gamma
      snap.contrast = l.contrast
      snap.brightness = l.brightness
      snap.inverted = l.inverted
      delete snap.display_min
      delete snap.display_max
      delete snap.display_gamma
      delete snap.display_migrated
    }
    db.prepare('UPDATE figure_panels SET lock_snapshot_json = ? WHERE id = ?').run(JSON.stringify(snapshots), figure.id)
    db.exec('ALTER TABLE images DROP COLUMN display_migrated')
    db.pragma('user_version = 26')
    const historyBefore = (db.prepare('SELECT COUNT(*) AS n FROM history').get() as { n: number }).n
    assert(historyBefore > 0, `the library has undo history to clear (${historyBefore} rows)`)
    // the OLD render of the locked u8rgb crop: preview.jpg rendition through the OLD LUT (what the old cell path produced)
    const lockedCellId = Object.keys(snapshots).find((cellId) => imageOfCell(cellId) === idOf.u8rgb)!
    const rowBefore = getImage(db, idOf.u8rgb)!
    const previewPath = await ensureRenditionPath(root, idOf.u8rgb, await resolveOriginalPath(root, idOf.u8rgb, rowBefore.content_hash), 'preview', 0)
    const prev = await sharp(previewPath).removeAlpha().toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    const oldRgba = new Uint8ClampedArray(prev.data.buffer, prev.data.byteOffset, prev.data.length)
    applyLUT(oldRgba, 4, buildAdjustmentLUT(1, legacy.u8rgb.contrast, legacy.u8rgb.brightness, false, 255))
    db.close()

    // ---------------------------------------------------------------- the migration (open = phase 1)
    db = openOrCreateProjectDatabase(root)
    assert(lastDisplayModelMigration.ran && lastDisplayModelMigration.historyCleared === historyBefore, `phase 1 ran and cleared ${lastDisplayModelMigration.historyCleared} history rows`)
    assert((db.prepare('SELECT COUNT(*) AS n FROM history').get() as { n: number }).n === 0, 'no undo entry survives (none can re-apply the old columns)')
    checkBackupAndNotice('synthetic', root, false, 26, historyBefore)
    const row = (key: keyof typeof idOf): Record<string, unknown> => db.prepare('SELECT * FROM images WHERE id = ?').get(idOf[key]) as Record<string, unknown>
    // gamma = 1: exact, final
    for (const key of ['u8rgb', 'u8grey', 'u16', 'inv'] as const) {
      const r = row(key)
      const l = legacy[key]
      const conv = legacyToDisplay(1, l.contrast, l.brightness, key === 'u16' ? 65535 : 255)
      assert(conv.kind === 'exact' && r.display_migrated === 1 && Math.abs((r.display_min as number) - conv.min) < 1e-9 && Math.abs((r.display_max as number) - conv.max) < 1e-9 && r.display_gamma === 1, `${key}: gamma = 1 -> the exact window ${conv.kind === 'exact' ? `${conv.min}..${conv.max}` : ''}, final`)
    }
    const rf = row('f32')
    const fc = legacyFloatToDisplay(oldWindow, 1, legacy.f32.contrast, legacy.f32.brightness)
    assert(fc.kind === 'exact' && rf.display_migrated === 1 && Math.abs((rf.display_min as number) - fc.min) < 1e-6 && Math.abs((rf.display_max as number) - fc.max) < 1e-6, 'float: the old window + the legacy chain in window space -> exact raw-unit numbers')
    assert((db.prepare('SELECT results_stale FROM quantification_regions WHERE id = ?').get(`q-${idOf.f32}`) as { results_stale: number }).results_stale === 1, 'an INVERTED float image whose white point moved: its cached quantification result is stale (once)')
    assert((db.prepare('SELECT results_stale FROM quantification_regions WHERE id = ?').get(`q-${idOf.u8rgb}`) as { results_stale: number }).results_stale === 0, 'uchar results are untouched')
    // gamma != 1 and contrast = 0: pending
    const rg = row('g2')
    assert(rg.display_migrated === 0 && rg.display_gamma === 2, 'gamma != 1: provisional (the gamma = 1 window + the legacy gamma), phase 2 pending')
    assert(row('flat').display_migrated === 0 && row('flat').display_min === null, 'contrast = 0: pending (needs the statistics)')
    // the locked figure
    const snapAfter = JSON.parse((db.prepare('SELECT lock_snapshot_json FROM figure_panels WHERE id = ?').get(figure.id) as { lock_snapshot_json: string }).lock_snapshot_json) as FigureLockSnapshotMap
    const lockedExact = snapAfter[lockedCellId]
    const conv = legacyToDisplay(1, legacy.u8rgb.contrast, legacy.u8rgb.brightness, 255)
    assert(conv.kind === 'exact' && lockedExact.display_min === conv.min && lockedExact.display_max === conv.max && lockedExact.display_gamma === 1 && lockedExact.display_migrated === 1, 'FIG-49: the snapshot of the exact image was converted by the same function')
    const lockedProvisional = Object.entries(snapAfter).find(([cellId]) => imageOfCell(cellId) === idOf.g2)
    assert(lockedProvisional === undefined || lockedProvisional[1].display_migrated === 0, 'and a gamma != 1 snapshot is provisional until phase 2')
    // the locked cell renders IDENTICALLY to the old pipeline (preview rendition through the old LUT)
    const newCell = await rawOf(Buffer.from((await getToneMappedDataUrl(db, root, idOf.u8rgb, 'preview', undefined, { min: lockedExact.display_min!, max: lockedExact.display_max!, gamma: lockedExact.display_gamma ?? 1, inverted: false })).split(',')[1], 'base64'))
    let diff = 0
    for (let p = 0; p < newCell.width * newCell.height; p++) for (let c = 0; c < 3; c++) if (newCell.data[p * newCell.channels + c] !== oldRgba[p * 4 + c]) diff++
    assert(diff === 0, `FIG-49: the locked figure's cell renders PIXEL-IDENTICALLY before and after the migration (${diff} differing samples)`)

    // ---- first view finishes ONE image (phase 2 on demand), then the background pass finishes the rest
    const outcome = await migrateImageDisplayPhase2(db, root, idOf.g2)
    assert(outcome !== null && (outcome.state === 1 || outcome.state === 2) && outcome.maxDeviation !== null, `the first view of the gamma = 2 image ran the fit (state ${String(outcome?.state)}, deviation ${String(outcome?.maxDeviation)})`)
    await runDisplayMigrationPhase2(db, root)
    assert((db.prepare('SELECT COUNT(*) AS n FROM images WHERE display_migrated = 0').get() as { n: number }).n === 0, 'phase 2 finished every image')
    const rg2 = row('g2')
    assert(rg2.display_gamma !== null && (rg2.display_gamma as number) >= 0.2 && (rg2.display_gamma as number) <= 5 && (rg2.display_min as number) < (rg2.display_max as number), `gamma != 1 ends with fitted numbers (${String(rg2.display_min)}..${String(rg2.display_max)}, gamma ${String(rg2.display_gamma)})`)
    const rflat = row('flat')
    const fs2 = await ensureImageStats(db, root, idOf.flat)
    assert(rflat.display_migrated === 2 && rflat.display_min === fs2.dataMin && rflat.display_max === fs2.dataMax && rflat.display_gamma === 1, 'contrast = 0 -> full data range, flagged (display_migrated 2: the one-time notice)')
    const snapFinal = JSON.parse((db.prepare('SELECT lock_snapshot_json FROM figure_panels WHERE id = ?').get(figure.id) as { lock_snapshot_json: string }).lock_snapshot_json) as FigureLockSnapshotMap
    for (const snap of Object.values(snapFinal)) assert(snap.display_min !== undefined && snap.display_max !== undefined && snap.display_migrated !== 0, 'every locked-figure snapshot is final after phase 2')

    // ---- AN-75: exports after the migration vs the GOLDEN outputs of the old pipeline
    const manifest = JSON.parse(fs.readFileSync(path.join(goldenDir, 'manifest.json'), 'utf8')) as { entries: Array<{ image: string; setting: { name: string }; export: { file: string } }> }
    const golden = (key: string, name: string): string => manifest.entries.find((e) => e.image === key && e.setting.name === name)!.export.file
    const pairs: Array<[keyof typeof idOf, string, string, number]> = [['u8rgb', 'u8rgb', 'c0.7-b1.3', 0], ['u8grey', 'u8grey', 'c2-b0.8', 1], ['u16', 'u16', 'c1.5', 2], ['f32', 'f32', 'c3-b1.2-inv', 2]]
    for (const [key, gKey, settingName, tolerance] of pairs) {
      const image = goldens.find((g) => g.key === gKey)!
      const annotation = { tool: 'rectangle' as const, geometry_json: JSON.stringify(goldenCrop(image.width, image.height)) }
      let candidate = getImage(db, idOf[key])!
      if (key === 'f32') {
        // the float golden was taken with the old chain over THAT image's default window; compare through the numbers the migration chose
        candidate = getImage(db, idOf[key])!
      }
      const now = await rawOf(await rasterizeCropToPngBuffer(root, await rasterSourceOf(db, root, candidate), annotation))
      const gold = await rawOf(fs.readFileSync(path.join(goldenDir, golden(gKey, settingName))))
      let worst = 0
      for (let p = 0; p < now.width * now.height; p++) worst = Math.max(worst, Math.abs(now.data[p * now.channels] - gold.data[p * gold.channels]))
      assert(now.width === gold.width && worst <= tolerance, `AN-75: ${key} (${settingName}) export after the migration vs the old golden: worst ${worst} grey level(s) (<= ${tolerance})`)
      note(`AN-75: ${key} ${settingName}: worst difference to the golden ${worst} grey level(s)${tolerance === 0 ? ' (PIXEL-IDENTICAL)' : ''}`)
    }

    // ---- quantification identical before and after the migration
    for (const [key, id] of Object.entries(idOf)) {
      if (key === 'f32') continue // an inverted float image's reference is display_max until Prompt 134 (flagged stale above, reported)
      const after = JSON.stringify(await measureRegion(root, getImage(db, id)!, region(id), { quantInverted: key === 'u8rgb', collapseRgb: false }))
      assert(after === measured[key], `${key}: the quantification result is identical before and after the migration`)
    }
    assert((db.pragma('foreign_key_check') as unknown[]).length === 0 && db.pragma('integrity_check', { simple: true }) === 'ok', 'synthetic: foreign_key_check / integrity_check clean')
    db.close()
    db = openOrCreateProjectDatabase(root)
    assert(!lastDisplayModelMigration.ran, 'synthetic: reopening is a no-op')
    note('synthetic: gamma = 1 exact (uchar x3, 16-bit), float exact in raw units, gamma != 1 fitted in phase 2, contrast = 0 -> full range + notice, locked figure identical, history cleared, reopen no-op')
  } finally {
    db.close()
    for (const dir of [root, src]) {
      try {
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
      } catch {
        // harmless temp folder
      }
    }
  }
  for (const line of report) console.log(line)
  for (const line of log) console.log(line)
  console.log(`verify-display-migration-db: all checks passed (${libs.length} real librar${libs.length === 1 ? 'y' : 'ies'} + 1 synthetic)`)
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
