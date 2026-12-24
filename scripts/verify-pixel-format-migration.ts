// §8.2.5.3 - schema v24 (images.pixel_format / display_min / display_max) against COPIES of real libraries (never the originals), plus a synthetic
// v23 library that already holds a half-float TIFF imported the old (garbage) way.
//   BS_REAL_LIBS="C:\lib1;C:\lib2" env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-pixel-format-migration.js
// Per real library only project.sqlite (+ -wal/-shm) and the originals of its image/tiff rows are copied (the migration reads TIFF headers).
import { app } from 'electron'
import Database from 'better-sqlite3'
import sharp from 'sharp'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { lastPixelFormatMigration, openOrCreateProjectDatabase } from '../src/main/db/connection'
import { renditionDirFor, resolveOriginalPathSync } from '../src/main/storage/originalFiles'
import { SCHEMA_VERSION } from '../src/main/db/schema'
import { encodeFloat32Tiff } from '../src/main/import/tiffReader'
import { ensureImageStats } from '../src/main/import/imageStats'
import { getDisplayImageDataUrl } from '../src/main/db/imageRepository'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
function tableCounts(db: Database.Database): Record<string, number> {
  const out: Record<string, number> = {}
  for (const t of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as Array<{ name: string }>) out[t.name] = (db.prepare(`SELECT COUNT(*) AS n FROM "${t.name}"`).get() as { n: number }).n
  return out
}
function dumpImages(db: Database.Database): string {
  return JSON.stringify(db.prepare('SELECT * FROM images ORDER BY id').all())
}

async function checkLibrary(label: string, copy: string, report: string[]): Promise<void> {
  const beforeDb = new Database(join(copy, 'project.sqlite'), { readonly: true })
  const versionBefore = beforeDb.pragma('user_version', { simple: true }) as number
  const hadColumn = (beforeDb.prepare('PRAGMA table_info(images)').all() as Array<{ name: string }>).some((c) => c.name === 'pixel_format')
  const countsBefore = tableCounts(beforeDb)
  const imagesBefore = beforeDb.prepare('SELECT * FROM images').all() as Array<Record<string, unknown>>
  beforeDb.close()

  const originalsDir = join(copy, 'assets', 'originals')
  const originalsBefore = new Map<string, string>()
  if (existsSync(originalsDir)) for (const name of readdirSync(originalsDir)) originalsBefore.set(name, createHash('sha256').update(readFileSync(join(originalsDir, name))).digest('hex'))

  const db = openOrCreateProjectDatabase(copy)
  try {
    assert((db.pragma('user_version', { simple: true }) as number) === SCHEMA_VERSION && SCHEMA_VERSION >= 24, `${label}: user_version is the current version (>= 24) after opening (was ${versionBefore})`)
    const columns = db.prepare('PRAGMA table_info(images)').all() as Array<{ name: string; type: string; notnull: number }>
    for (const [name, type] of [['pixel_format', 'TEXT'], ['display_min', 'REAL'], ['display_max', 'REAL']] as const) {
      const column = columns.find((c) => c.name === name)
      assert(column && column.type === type && column.notnull === 0, `${label}: images.${name} ${type} nullable`)
    }
    const countsAfter = tableCounts(db)
    assert(Object.keys(countsBefore).every((t) => t === 'history' || countsAfter[t] === countsBefore[t]), `${label}: no table changed its row count (the undo history is cleared once by the v27 step, R7)`)
    assert((db.pragma('foreign_key_check') as unknown[]).length === 0, `${label}: foreign_key_check clean`)
    assert(db.pragma('integrity_check', { simple: true }) === 'ok', `${label}: integrity_check ok`)

    const rows = db.prepare('SELECT id, mime_type, pixel_format, display_min, display_max FROM images').all() as Array<{ id: string; mime_type: string; pixel_format: string | null; display_min: number | null; display_max: number | null }>
    assert(rows.length === imagesBefore.length, `${label}: same number of images`)
    let tiffRows = 0
    let filled = 0
    for (const row of rows) {
      // only meaningful when the column was just added: a library that is already >= v24 legitimately holds windows the user set (MyLibrary has float images)
      // (since Prompt 133 the v27 display migration sets display_min / display_max for every row, so the "no window invented" check of v24 no longer applies)
      if (row.mime_type !== 'image/tiff') {
        assert(row.pixel_format === null, `${label}: ${row.mime_type} row ${row.id} stays NULL`)
        continue
      }
      tiffRows++
      const file = existsSync(originalsDir) ? readdirSync(originalsDir).find((n) => n.startsWith(`${row.id}.`)) : undefined
      if (!file) {
        assert(row.pixel_format === null, `${label}: a TIFF row whose original is missing stays NULL`)
        continue
      }
      // independent reference: libvips' own depth for the file
      const depth = (await sharp(join(originalsDir, file)).metadata()).depth
      const expected = depth === 'uchar' ? 'uchar' : depth === 'ushort' ? 'ushort' : depth === 'float' ? 'float' : null
      assert(row.pixel_format === expected, `${label}: TIFF ${row.id} pixel_format ${row.pixel_format} equals libvips depth ${depth}`)
      if (row.pixel_format) filled++
    }
    const imagesAfter = db.prepare('SELECT * FROM images').all() as Array<Record<string, unknown>>
    for (const before of imagesBefore) {
      const after = imagesAfter.find((r) => r.id === before.id)
      assert(after, `${label}: image ${String(before.id)} still present`)
      for (const key of Object.keys(before)) if (key !== 'display_min' && key !== 'display_max') assert(after[key] === before[key], `${label}: images.${key} of ${String(before.id)} unchanged`)
    }
    // Prompt 177: opening now also runs v31, whose legacy-original rename (RN-9 fix 3) moves `<id>.<ext>` to `<id>.r<hash12>.<ext>`: same bytes, new name
    const nowNamed = (name: string): string => (existsSync(join(originalsDir, name)) ? name : (readdirSync(originalsDir).find((n) => n.startsWith(`${name.slice(0, name.indexOf('.'))}.r`) && n.endsWith(name.slice(name.lastIndexOf('.')))) ?? name))
    for (const [name, hash] of originalsBefore) assert(createHash('sha256').update(readFileSync(join(originalsDir, nowNamed(name)))).digest('hex') === hash, `${label}: original ${name} untouched`)
    const flagged = lastPixelFormatMigration.floatImageIds.length
    report.push(`${label}: v${versionBefore} -> v${SCHEMA_VERSION}${hadColumn ? ' (column already there)' : ''}, ${rows.length} images, ${tiffRows} TIFF rows (${filled} formats filled from headers, each equal to libvips' own depth), other rows NULL, ${Object.keys(countsBefore).length} tables' row counts unchanged, FK + integrity clean${flagged ? `, ${flagged} float row(s) flagged` : ''}`)
  } finally {
    db.close()
  }
  const first = new Database(join(copy, 'project.sqlite'), { readonly: true })
  const dumpFirst = dumpImages(first)
  const countsFirst = JSON.stringify(tableCounts(first))
  first.close()
  const reopened = openOrCreateProjectDatabase(copy)
  const noop = !lastPixelFormatMigration.ran
  const dumpSecond = dumpImages(reopened)
  const countsSecond = JSON.stringify(tableCounts(reopened))
  reopened.close()
  assert(noop && dumpFirst === dumpSecond && countsFirst === countsSecond, `${label}: reopening is a no-op`)
}

async function run(): Promise<void> {
  const report: string[] = []
  const libs = (process.env.BS_REAL_LIBS ?? '').split(';').filter(Boolean)
  for (const lib of libs) {
    const copy = mkdtempSync(join(tmpdir(), 'bs-pixmig-'))
    try {
      for (const name of ['project.sqlite', 'project.sqlite-wal', 'project.sqlite-shm']) if (existsSync(join(lib, name))) copyFileSync(join(lib, name), join(copy, name))
      const src = new Database(join(copy, 'project.sqlite'), { readonly: true })
      const tiffIds = (src.prepare("SELECT id FROM images WHERE mime_type = 'image/tiff'").all() as Array<{ id: string }>).map((r) => r.id)
      src.close()
      const srcOriginals = join(lib, 'assets', 'originals')
      if (tiffIds.length > 0 && existsSync(srcOriginals)) {
        mkdirSync(join(copy, 'assets', 'originals'), { recursive: true })
        for (const name of readdirSync(srcOriginals)) {
          if (tiffIds.some((id) => name.startsWith(`${id}.`)) && statSync(join(srcOriginals, name)).size < 200e6) copyFileSync(join(srcOriginals, name), join(copy, 'assets', 'originals', name))
        }
      }
      await checkLibrary(lib, copy, report)
    } finally {
      rmSync(copy, { recursive: true, force: true })
    }
  }

  // synthetic v23 library holding a float TIFF imported the OLD way (garbage renditions already on disk)
  const synthetic = mkdtempSync(join(tmpdir(), 'bs-pixmig-syn-'))
  try {
    const seed = openOrCreateProjectDatabase(synthetic)
    const id = 'old-float-image'
    const floatTiff = encodeFloat32Tiff(Float32Array.from({ length: 64 * 48 }, (_, i) => (i % 64) * 40), 64, 48)
    mkdirSync(join(synthetic, 'assets', 'originals'), { recursive: true })
    mkdirSync(join(synthetic, 'assets', 'renditions', id), { recursive: true })
    writeFileSync(join(synthetic, 'assets', 'originals', `${id}.tif`), floatTiff)
    for (const name of ['preview.jpg', 'display.jpg']) writeFileSync(join(synthetic, 'assets', 'renditions', id, name), await sharp({ create: { width: 8, height: 6, channels: 3, background: '#000000' } }).jpeg().toBuffer())
    const hash = createHash('sha256').update(floatTiff).digest('hex')
    seed.prepare("INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES (?, NULL, 'image', 'old float', 0, 0, 'x', 'x')").run(id)
    seed.prepare("INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, uploaded_at, last_edited_at) VALUES (?, 'image/tiff', 'old.tif', 64, 48, ?, ?, 'x', 'x')").run(id, floatTiff.length, hash)
    const pngId = 'old-png'
    seed.prepare("INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES (?, NULL, 'image', 'old png', 0, 0, 'x', 'x')").run(pngId)
    seed.prepare("INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, uploaded_at, last_edited_at) VALUES (?, 'image/png', 'old.png', 8, 8, 1, 'h', 'x', 'x')").run(pngId)
    for (const column of ['pixel_format', 'display_min', 'display_max']) seed.exec(`ALTER TABLE images DROP COLUMN ${column}`)
    seed.pragma('user_version = 23')
    seed.close()
    const garbageBefore = readFileSync(join(synthetic, 'assets', 'renditions', id, 'display.jpg'))
    await checkLibrary('synthetic v23 library with an old float import', synthetic, report)
    const reopened = openOrCreateProjectDatabase(synthetic)
    // Prompt 177: v31's legacy-original rename moved the renditions beside the renamed original (renditions/<id>/r<hash12>/): same files, new folder
    const renditionDir = renditionDirFor(synthetic, id, resolveOriginalPathSync(synthetic, id, hash)!)
    try {
      assert((reopened.prepare('SELECT pixel_format FROM images WHERE id = ?').get(id) as { pixel_format: string | null }).pixel_format === 'float', 'the old float TIFF row became float')
      assert((reopened.prepare('SELECT pixel_format FROM images WHERE id = ?').get(pngId) as { pixel_format: string | null }).pixel_format === null, 'the PNG row stayed NULL')
      assert(Buffer.compare(garbageBefore, readFileSync(join(renditionDir, 'display.jpg'))) === 0, 'the old rendition files are left untouched by the migration')
      const stats = await ensureImageStats(reopened, synthetic, id)
      assert(stats.dataMax === 63 * 40, 'the statistics read the real values on first use')
      const url = await getDisplayImageDataUrl(reopened, synthetic, id)
      const grey = await sharp(Buffer.from(url.slice(url.indexOf(',') + 1), 'base64')).toColourspace('b-w').raw().toBuffer()
      assert(Math.max(...grey) > 200 && Math.min(...grey) < 60, 'the first view shows the real picture (a ramp), not the old black rendition')
      assert(readdirSync(renditionDir).some((n) => /^t_/.test(n)), 'regenerated THROUGH the display transfer into a numbers-keyed folder (Prompt 133)')
      report.push('synthetic: the old float row was flagged float, its garbage renditions left in place and bypassed; the first view regenerated a correct picture lazily')
    } finally {
      reopened.close()
    }
  } finally {
    rmSync(synthetic, { recursive: true, force: true })
  }
  for (const line of report) console.log(line)
  console.log(`verify-pixel-format-migration: all checks passed (${libs.length} real librar${libs.length === 1 ? 'y' : 'ies'} + 1 synthetic)`)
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
