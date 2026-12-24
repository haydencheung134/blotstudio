// Prompt 132 (spec §6B.1, R1, R11) - schema v25 -> v26 (images.display_gamma / nominal_max / saturation_value / instrument_min / instrument_max + the image_stats table)
// against COPIES of real libraries (never the originals) and a synthetic v25 library: the column list, an EMPTY image_stats, pixel_format backfilled from file HEADERS
// only (equal to libvips' own depth where libvips can tell), nominal_max by pixel_format, every old column and every other table unchanged, reopening is a no-op, and
// foreign_key_check / integrity_check clean.
//   BS_REAL_LIBS="C:\lib1;C:\lib2" env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-display-schema-migration.js
import { app } from 'electron'
import Database from 'better-sqlite3'
import sharp from 'sharp'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { lastDisplayFoundationsMigration, openOrCreateProjectDatabase } from '../src/main/db/connection'
import { SCHEMA_VERSION } from '../src/main/db/schema'
import { encodeFloat32Tiff } from '../src/main/import/tiffReader'
import { png16, tiff16 } from './helpers/syntheticImages'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
function tableCounts(db: Database.Database): Record<string, number> {
  const out: Record<string, number> = {}
  for (const t of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as Array<{ name: string }>) out[t.name] = (db.prepare(`SELECT COUNT(*) AS n FROM "${t.name}"`).get() as { n: number }).n
  return out
}
const dumpImages = (db: Database.Database): string => JSON.stringify(db.prepare('SELECT * FROM images ORDER BY id').all())
const NEW_COLUMNS: Array<[string, string, number, string | null]> = [
  ['display_gamma', 'REAL', 1, '1.0'],
  ['nominal_max', 'REAL', 0, null],
  ['saturation_value', 'REAL', 0, null],
  ['instrument_min', 'REAL', 0, null],
  ['instrument_max', 'REAL', 0, null]
]
const STATS_COLUMNS = ['image_id:TEXT:0:1', 'source_hash:TEXT:1:0', 'algo_version:INTEGER:1:0', 'data_min:REAL:1:0', 'data_max:REAL:1:0', 'hist_lo:REAL:1:0', 'hist_hi:REAL:1:0', 'hist_bins:BLOB:1:0', 'pct_json:TEXT:1:0', 'n_pixels:INTEGER:1:0', 'n_at_saturation:INTEGER:0:0', 'n_nonfinite:INTEGER:1:0']

async function checkLibrary(label: string, copy: string, report: string[], expectBackfill: (row: Record<string, unknown>) => Promise<string | null | undefined>): Promise<void> {
  const beforeDb = new Database(join(copy, 'project.sqlite'), { readonly: true })
  const versionBefore = beforeDb.pragma('user_version', { simple: true }) as number
  const countsBefore = tableCounts(beforeDb)
  const imagesBefore = beforeDb.prepare('SELECT * FROM images').all() as Array<Record<string, unknown>>
  const hadNewColumns = (beforeDb.prepare('PRAGMA table_info(images)').all() as Array<{ name: string }>).some((c) => c.name === 'display_gamma')
  beforeDb.close()

  const originalsDir = join(copy, 'assets', 'originals')
  const originalsBefore = new Map<string, string>()
  if (existsSync(originalsDir)) for (const name of readdirSync(originalsDir)) originalsBefore.set(name, createHash('sha256').update(readFileSync(join(originalsDir, name))).digest('hex'))

  const db = openOrCreateProjectDatabase(copy)
  let backfilled = 0
  try {
    assert((db.pragma('user_version', { simple: true }) as number) === SCHEMA_VERSION && SCHEMA_VERSION >= 26, `${label}: user_version is the current version (>= 26) after opening (was ${versionBefore})`)
    const columns = db.prepare('PRAGMA table_info(images)').all() as Array<{ name: string; type: string; notnull: number; dflt_value: string | null }>
    for (const [name, type, notnull, dflt] of NEW_COLUMNS) {
      const column = columns.find((c) => c.name === name)
      assert(column && column.type === type && column.notnull === notnull && column.dflt_value === dflt, `${label}: images.${name} ${type}${notnull ? ' NOT NULL' : ''}${dflt ? ' DEFAULT ' + dflt : ''}`)
    }
    assert(!columns.some((c) => c.name === 'sample_format'), `${label}: no sample_format column (R1: pixel_format is the one)`)
    const stats = db.prepare('PRAGMA table_info(image_stats)').all() as Array<{ name: string; type: string; notnull: number; pk: number }>
    assert(stats.map((c) => `${c.name}:${c.type}:${c.notnull}:${c.pk}`).join() === STATS_COLUMNS.join(), `${label}: image_stats columns exactly as §6B.1 plus n_nonfinite (Prompt 133)`)
    assert((db.prepare('SELECT COUNT(*) AS n FROM image_stats').get() as { n: number }).n === 0, `${label}: image_stats starts empty (statistics are computed lazily)`)
    const countsAfter = tableCounts(db)
    assert(Object.keys(countsBefore).every((t) => t === 'history' || countsAfter[t] === countsBefore[t]), `${label}: no existing table changed its row count (the undo history is cleared once by the v27 step, R7)`)
    assert((db.pragma('foreign_key_check') as unknown[]).length === 0, `${label}: foreign_key_check clean`)
    assert(db.pragma('integrity_check', { simple: true }) === 'ok', `${label}: integrity_check ok`)

    const imagesAfter = db.prepare('SELECT * FROM images').all() as Array<Record<string, unknown>>
    assert(imagesAfter.length === imagesBefore.length, `${label}: same number of images`)
    for (const before of imagesBefore) {
      const after = imagesAfter.find((r) => r.id === before.id)
      assert(after, `${label}: image ${String(before.id)} still present`)
      for (const key of Object.keys(before)) {
        if ((key === 'pixel_format' && before.pixel_format === null) || key === 'display_min' || key === 'display_max') continue // pixel_format may be backfilled below; display_min / display_max are rewritten by the v27 display migration (Prompt 133)
        assert(after[key] === before[key], `${label}: images.${key} of ${String(before.id)} unchanged`)
      }
      // pixel_format: never changed when set; when NULL, exactly what the header (independently: libvips) says, or still NULL when the file is not there
      if ((before.pixel_format ?? null) === null) {
        const expected = await expectBackfill(before)
        assert((after.pixel_format ?? null) === (expected ?? null), `${label}: ${String(before.mime_type)} row ${String(before.id)} pixel_format ${String(after.pixel_format)} equals the independent reading ${String(expected)}`)
        if (after.pixel_format !== null) backfilled++
      }
      const nominal = after.pixel_format === 'uchar' ? 255 : after.pixel_format === 'ushort' ? 65535 : null
      assert(after.nominal_max === nominal, `${label}: nominal_max of ${String(before.id)} is ${String(nominal)} for pixel_format ${String(after.pixel_format)}`)
      assert(after.display_gamma === 1 && after.saturation_value === null && after.instrument_min === null && after.instrument_max === null, `${label}: new columns at their defaults for ${String(before.id)} (saturation is never guessed)`)
    }
    // Prompt 177: opening now also runs v31, whose legacy-original rename (RN-9 fix 3) moves `<id>.<ext>` to `<id>.r<hash12>.<ext>`: same bytes, new name
    const nowNamed = (name: string): string => (existsSync(join(originalsDir, name)) ? name : (readdirSync(originalsDir).find((n) => n.startsWith(`${name.slice(0, name.indexOf('.'))}.r`) && n.endsWith(name.slice(name.lastIndexOf('.')))) ?? name))
    for (const [name, hash] of originalsBefore) assert(createHash('sha256').update(readFileSync(join(originalsDir, nowNamed(name)))).digest('hex') === hash, `${label}: original ${name} untouched`)
    report.push(`${label}: v${versionBefore} -> v${SCHEMA_VERSION}${hadNewColumns ? ' (columns already there)' : ''}, ${imagesAfter.length} images, ${backfilled} pixel_format values filled from headers (each equal to libvips' own reading), nominal_max set by format, image_stats empty, every old column and ${Object.keys(countsBefore).length} tables' row counts unchanged, FK + integrity clean`)
  } finally {
    db.close()
  }
  const first = new Database(join(copy, 'project.sqlite'), { readonly: true })
  const dumpFirst = dumpImages(first)
  const countsFirst = JSON.stringify(tableCounts(first))
  first.close()
  const reopened = openOrCreateProjectDatabase(copy)
  const noop = !lastDisplayFoundationsMigration.ran
  const dumpSecond = dumpImages(reopened)
  const countsSecond = JSON.stringify(tableCounts(reopened))
  reopened.close()
  assert(noop && dumpFirst === dumpSecond && countsFirst === countsSecond, `${label}: reopening is a no-op`)
}

// the independent reference: libvips' own depth for the file (JPEG is always 8-bit)
async function libvipsFormat(file: string): Promise<string | null> {
  try {
    const depth = (await sharp(file).metadata()).depth
    return depth === 'uchar' ? 'uchar' : depth === 'ushort' ? 'ushort' : depth === 'float' ? 'float' : null
  } catch {
    return null
  }
}

async function run(): Promise<void> {
  const report: string[] = []
  const libs = (process.env.BS_REAL_LIBS ?? '').split(';').filter(Boolean)
  for (const lib of libs) {
    const copy = mkdtempSync(join(tmpdir(), 'bs-dispmig-'))
    try {
      for (const name of ['project.sqlite', 'project.sqlite-wal', 'project.sqlite-shm']) if (existsSync(join(lib, name))) copyFileSync(join(lib, name), join(copy, name))
      const srcOriginals = join(lib, 'assets', 'originals')
      if (existsSync(srcOriginals)) {
        mkdirSync(join(copy, 'assets', 'originals'), { recursive: true })
        for (const name of readdirSync(srcOriginals)) if (statSync(join(srcOriginals, name)).size < 200e6) copyFileSync(join(srcOriginals, name), join(copy, 'assets', 'originals', name))
      }
      await checkLibrary(lib, copy, report, async (row) => {
        const dir = join(copy, 'assets', 'originals')
        const file = existsSync(dir) ? readdirSync(dir).find((n) => n.startsWith(`${String(row.id)}.`) || n.startsWith(`${String(row.id)}-`)) : undefined
        if (!file) return null
        return libvipsFormat(join(dir, file))
      })
    } finally {
      rmSync(copy, { recursive: true, force: true })
    }
  }

  // synthetic v25 library: 8-bit PNG, 16-bit PNG, 8-bit JPEG, 16-bit TIFF, float TIFF (window already set), a row whose original is missing, and a row that already has a format
  const synthetic = mkdtempSync(join(tmpdir(), 'bs-dispmig-syn-'))
  try {
    const seed = openOrCreateProjectDatabase(synthetic)
    mkdirSync(join(synthetic, 'assets', 'originals'), { recursive: true })
    const add = (id: string, mime: string, ext: string | null, bytes: Buffer | null, pixelFormat: string | null, extra = ''): void => {
      if (bytes && ext) writeFileSync(join(synthetic, 'assets', 'originals', `${id}.${ext}`), bytes)
      seed.prepare("INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES (?, NULL, 'image', ?, 0, 0, 'x', 'x')").run(id, id)
      seed.prepare(`INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, uploaded_at, last_edited_at, pixel_format ${extra ? ', display_min, display_max' : ''}) VALUES (?, ?, ?, 8, 8, 1, ?, 'x', 'x', ? ${extra ? ', 10, 900' : ''})`).run(id, mime, `${id}.${ext ?? 'png'}`, 'h-' + id, pixelFormat)
    }
    const u16 = Uint16Array.from({ length: 64 }, (_, i) => i * 900)
    add('png8', 'image/png', 'png', await sharp({ create: { width: 8, height: 8, channels: 3, background: '#336699' } }).png().toBuffer(), null)
    add('png16', 'image/png', 'png', png16(8, 8, u16), null)
    add('jpg8', 'image/jpeg', 'jpg', await sharp({ create: { width: 8, height: 8, channels: 3, background: '#996633' } }).jpeg().toBuffer(), null)
    add('tif16', 'image/tiff', 'tif', tiff16(8, 8, u16, 65535), 'ushort')
    add('tif32', 'image/tiff', 'tif', encodeFloat32Tiff(Float32Array.from({ length: 64 }, (_, i) => i * 40), 8, 8), 'float', 'window')
    add('gone', 'image/png', null, null, null)
    add('preset', 'image/png', 'png', await sharp({ create: { width: 8, height: 8, channels: 3, background: '#000000' } }).png().toBuffer(), 'uchar')
    // make it a v25 library: remove the v26 additions
    seed.exec('DROP TABLE image_stats')
    for (const [name] of NEW_COLUMNS) seed.exec(`ALTER TABLE images DROP COLUMN ${name}`)
    seed.pragma('user_version = 25')
    seed.close()
    await checkLibrary('synthetic v25 library', synthetic, report, async (row) => {
      const dir = join(synthetic, 'assets', 'originals')
      const file = readdirSync(dir).find((n) => n.startsWith(`${String(row.id)}.`))
      return file ? libvipsFormat(join(dir, file)) : null
    })
    const after = openOrCreateProjectDatabase(synthetic)
    try {
      const get = (id: string): Record<string, unknown> => after.prepare('SELECT pixel_format, nominal_max, display_min, display_max FROM images WHERE id = ?').get(id) as Record<string, unknown>
      assert(get('png8').pixel_format === 'uchar' && get('png8').nominal_max === 255, 'the 8-bit PNG became uchar / 255')
      assert(get('png16').pixel_format === 'ushort' && get('png16').nominal_max === 65535, 'the 16-bit PNG became ushort / 65535 (IHDR bit depth)')
      assert(get('jpg8').pixel_format === 'uchar', 'the JPEG became uchar')
      assert(get('tif16').pixel_format === 'ushort' && get('tif16').nominal_max === 65535, 'a TIFF that already had a format keeps it and gets nominal_max')
      assert(get('tif32').pixel_format === 'float' && get('tif32').nominal_max === null && get('tif32').display_min === 10 && get('tif32').display_max === 900, 'float: nominal_max NULL, its window untouched')
      assert(get('gone').pixel_format === null && get('gone').nominal_max === null, 'a row whose original is missing stays NULL (derived lazily at runtime)')
      assert(get('preset').pixel_format === 'uchar', 'an existing format is never overwritten')
      report.push('synthetic: PNG8 / PNG16 / JPEG / TIFF16 / float / missing-original / preset rows all as expected')
    } finally {
      after.close()
    }
  } finally {
    rmSync(synthetic, { recursive: true, force: true })
  }

  // a fresh project gets the same schema from SCHEMA_SQL
  const fresh = mkdtempSync(join(tmpdir(), 'bs-dispmig-fresh-'))
  try {
    const db = openOrCreateProjectDatabase(fresh)
    const cols = (db.prepare('PRAGMA table_info(images)').all() as Array<{ name: string }>).map((c) => c.name)
    assert(NEW_COLUMNS.every(([n]) => cols.includes(n)) && (db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'image_stats'").get() !== undefined), 'a fresh project has the v26 columns and image_stats from SCHEMA_SQL')
    assert(!lastDisplayFoundationsMigration.ran, 'and the migration does not run on it')
    db.close()
    report.push('fresh project: identical schema from SCHEMA_SQL, migration not needed')
  } finally {
    rmSync(fresh, { recursive: true, force: true })
  }
  for (const line of report) console.log(line)
  console.log(`verify-display-schema-migration: all checks passed (${libs.length} real librar${libs.length === 1 ? 'y' : 'ies'} + 1 synthetic + 1 fresh)`)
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
