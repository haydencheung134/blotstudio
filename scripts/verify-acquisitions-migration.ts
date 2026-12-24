// §8.2.5.6 - schema v25 (the `acquisitions` table + images.acquisition_id / channel_raw_label / channel_excitation_nm / channel_emission_nm / acq_settings_text)
// against COPIES of real libraries (never the originals), plus a synthetic v24 project.
//   BS_REAL_LIBS="C:\lib1;C:\lib2" env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-acquisitions-migration.js
// Only project.sqlite (+ -wal/-shm) is copied (this migration never reads files).
import { app } from 'electron'
import Database from 'better-sqlite3'
import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { SCHEMA_VERSION } from '../src/main/db/schema'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
function tableCounts(db: Database.Database): Record<string, number> {
  const out: Record<string, number> = {}
  for (const t of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as Array<{ name: string }>) out[t.name] = (db.prepare(`SELECT COUNT(*) AS n FROM "${t.name}"`).get() as { n: number }).n
  return out
}
const schemaOf = (db: Database.Database): string => JSON.stringify(db.prepare("SELECT type, name, sql FROM sqlite_master WHERE name = 'acquisitions' OR name LIKE 'idx_acq%'").all())

function check(label: string, copy: string, report: string[]): void {
  const raw = new Database(join(copy, 'project.sqlite'), { readonly: true })
  const versionBefore = raw.pragma('user_version', { simple: true }) as number
  const countsBefore = tableCounts(raw)
  const imagesBefore = raw.prepare('SELECT * FROM images ORDER BY id').all() as Array<Record<string, unknown>>
  const hadTable = 'acquisitions' in countsBefore
  const sqlBefore = new Map((raw.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as Array<{ name: string; sql: string }>).map((r) => [r.name, r.sql]))
  raw.close()

  const db = openOrCreateProjectDatabase(copy)
  try {
    assert((db.pragma('user_version', { simple: true }) as number) === SCHEMA_VERSION && SCHEMA_VERSION >= 25, `${label}: user_version is the current version (>= 25) after opening (was ${versionBefore})`)
    const table = db.prepare('PRAGMA table_info(acquisitions)').all() as Array<{ name: string; type: string; notnull: number; pk: number }>
    const expected = ['id:TEXT:0:1', 'source_kind:TEXT:1:0', 'source_name:TEXT:0:0', 'source_sha256:TEXT:0:0', 'instrument_vendor:TEXT:0:0', 'instrument_model:TEXT:0:0', 'instrument_name:TEXT:0:0', 'software_version:TEXT:0:0', 'firmware_version:TEXT:0:0', 'acquired_at:TEXT:0:0', 'scan_user:TEXT:0:0', 'scan_comment:TEXT:0:0', 'scan_area_name:TEXT:0:0', 'area_x_mm:REAL:0:0', 'area_y_mm:REAL:0:0', 'area_w_mm:REAL:0:0', 'area_h_mm:REAL:0:0', 'raw_metadata_text:TEXT:0:0', 'imported_at:TEXT:1:0']
    assert(table.map((c) => `${c.name}:${c.type}:${c.notnull}:${c.pk}`).join() === expected.join(), `${label}: acquisitions columns exactly as §8.2.5.6`)
    const cols = db.prepare('PRAGMA table_info(images)').all() as Array<{ name: string; type: string; notnull: number }>
    for (const [name, type] of [['acquisition_id', 'TEXT'], ['channel_raw_label', 'TEXT'], ['channel_excitation_nm', 'INTEGER'], ['channel_emission_nm', 'INTEGER'], ['acq_settings_text', 'TEXT']] as const) {
      const column = cols.find((c) => c.name === name)
      assert(column && column.type === type && column.notnull === 0, `${label}: images.${name} ${type} nullable`)
    }
    const fk = (db.prepare('PRAGMA foreign_key_list(images)').all() as Array<{ from: string; table: string; on_delete: string }>).find((f) => f.from === 'acquisition_id')
    assert(fk && fk.table === 'acquisitions' && fk.on_delete === 'SET NULL', `${label}: images.acquisition_id REFERENCES acquisitions ON DELETE SET NULL`)
    const countsAfter = tableCounts(db)
    for (const t of Object.keys(countsBefore)) if (t !== 'history') assert(countsAfter[t] === countsBefore[t], `${label}: ${t} keeps its row count (the undo history is cleared once by the v27 step, R7)`)
    assert(countsAfter.acquisitions === (hadTable ? countsBefore.acquisitions : 0), `${label}: acquisitions starts empty`)
    const imagesAfter = db.prepare('SELECT * FROM images ORDER BY id').all() as Array<Record<string, unknown>>
    for (const before of imagesBefore) {
      const after = imagesAfter.find((r) => r.id === before.id)
      assert(after, `${label}: image ${String(before.id)} present`)
      for (const key of Object.keys(before)) if (key !== 'display_min' && key !== 'display_max') assert(after[key] === before[key], `${label}: images.${key} of ${String(before.id)} unchanged`) // display_min / display_max are rewritten by the v27 display migration (Prompt 133)
      if (!hadTable) for (const key of ['acquisition_id', 'channel_raw_label', 'channel_excitation_nm', 'channel_emission_nm', 'acq_settings_text']) assert(after[key] === null, `${label}: new column ${key} is NULL`)
    }
    // other tables' definitions are compared only for a library that was already v24+ (an older one legitimately has OTHER, earlier migrations applied on this open)
    if (versionBefore >= 24) for (const [name, sql] of sqlBefore) if (name !== 'images' && name !== 'quantification_regions' && name !== 'image_stats') assert(db.prepare("SELECT sql FROM sqlite_master WHERE name = ?").get(name) !== undefined && (db.prepare('SELECT sql FROM sqlite_master WHERE name = ?').get(name) as { sql: string }).sql === sql, `${label}: table ${name} definition unchanged`)
    if (versionBefore >= 24) assert(((db.prepare("SELECT sql FROM sqlite_master WHERE name = 'quantification_regions'").get() as { sql: string }).sql).includes('non_finite_count'), `${label}: quantification_regions gained non_finite_count (v27, Prompt 133)`)
    assert((db.pragma('foreign_key_check') as unknown[]).length === 0, `${label}: foreign_key_check clean`)
    assert(db.pragma('integrity_check', { simple: true }) === 'ok', `${label}: integrity_check ok`)
    report.push(`${label}: v${versionBefore} -> v25${hadTable ? ' (table already there)' : ''}, ${imagesBefore.length} images unchanged, ${Object.keys(countsBefore).length} tables' row counts unchanged, new table empty, FK + integrity clean`)
  } finally {
    db.close()
  }
  const first = new Database(join(copy, 'project.sqlite'), { readonly: true })
  const sqlFirst = schemaOf(first) + JSON.stringify(tableCounts(first)) + JSON.stringify(first.prepare('SELECT * FROM images ORDER BY id').all())
  first.close()
  const again = openOrCreateProjectDatabase(copy)
  const sqlSecond = schemaOf(again) + JSON.stringify(tableCounts(again)) + JSON.stringify(again.prepare('SELECT * FROM images ORDER BY id').all())
  again.close()
  assert(sqlFirst === sqlSecond, `${label}: reopening is a no-op`)
}

function run(): void {
  const report: string[] = []
  const libs = (process.env.BS_REAL_LIBS ?? '').split(';').filter(Boolean)
  for (const lib of libs) {
    const copy = mkdtempSync(join(tmpdir(), 'bs-acqmig-'))
    try {
      for (const name of ['project.sqlite', 'project.sqlite-wal', 'project.sqlite-shm']) if (existsSync(join(lib, name))) copyFileSync(join(lib, name), join(copy, name))
      check(lib, copy, report)
    } finally {
      rmSync(copy, { recursive: true, force: true })
    }
  }
  // synthetic v24 project: the five columns and the table removed, version set back
  const synthetic = mkdtempSync(join(tmpdir(), 'bs-acqmig-syn-'))
  try {
    const seed = openOrCreateProjectDatabase(synthetic)
    seed.prepare("INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES ('i1', NULL, 'image', 'one', 0, 0, 'x', 'x')").run()
    seed.prepare("INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, uploaded_at, last_edited_at, channel_slot) VALUES ('i1', 'image/png', 'one.png', 4, 4, 1, 'h', 'x', 'x', 'C1')").run()
    for (const column of ['acquisition_id', 'channel_raw_label', 'channel_excitation_nm', 'channel_emission_nm', 'acq_settings_text']) seed.exec(`ALTER TABLE images DROP COLUMN ${column}`)
    seed.exec('DROP TABLE acquisitions')
    seed.pragma('user_version = 24')
    seed.close()
    check('synthetic v24 project', synthetic, report)
  } finally {
    rmSync(synthetic, { recursive: true, force: true })
  }
  for (const line of report) console.log(line)
  console.log(`verify-acquisitions-migration: all checks passed (${libs.length} real librar${libs.length === 1 ? 'y' : 'ies'} + 1 synthetic)`)
}

void app.whenReady().then(() => {
  try {
    run()
    app.exit(0)
  } catch (error) {
    console.error(error)
    app.exit(1)
  }
})
