// §10.6.2 - schema v22 (panel_shapes.shape_type CHECK widened to 'chart') against COPIES of real libraries (never the originals).
// BS_REAL_LIBS = ';'-separated library folders (each containing project.sqlite). Only project.sqlite (+ -wal/-shm) is copied to a temp folder.
//   BS_REAL_LIBS="C:\lib1;C:\lib2" env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-chart-migration.js
// Also runs on a synthetic project that has panel shapes (so the "every column of every row" claim is exercised even when a real library has none).
import { app } from 'electron'
import Database from 'better-sqlite3'
import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { SCHEMA_VERSION } from '../src/main/db/schema'
import { createBlankPanel } from '../src/main/db/figurePanelRepository'
import { insertPanelShape } from '../src/main/db/panelShapeRepository'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

function tableCounts(db: Database.Database): Record<string, number> {
  const out: Record<string, number> = {}
  for (const t of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as Array<{ name: string }>) {
    out[t.name] = (db.prepare(`SELECT COUNT(*) AS n FROM "${t.name}"`).get() as { n: number }).n
  }
  return out
}

function checkMigrated(label: string, copy: string, before: { version: number; shapes: unknown[]; counts: Record<string, number>; shapeSql: string; indexes: unknown[] }): string {
  const db = openOrCreateProjectDatabase(copy)
  try {
    assert((db.pragma('user_version', { simple: true }) as number) === SCHEMA_VERSION && SCHEMA_VERSION >= 23, `${label}: user_version is 23 after opening (was ${before.version})`)
    const sql = (db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='panel_shapes'").get() as { sql: string }).sql
    assert(sql.includes("'chart'") && sql.includes("'textBox'"), `${label}: the CHECK admits chart (and still every older type)`)
    const shapesAfter = db.prepare('SELECT * FROM panel_shapes ORDER BY id').all()
    assert(JSON.stringify(shapesAfter) === JSON.stringify(before.shapes), `${label}: every panel_shapes row identical, column for column (${before.shapes.length} rows)`)
    const columns = (db.prepare('PRAGMA table_info(panel_shapes)').all() as Array<{ name: string; type: string; notnull: number; dflt_value: string | null; pk: number }>).map((c) => `${c.name}:${c.type}:${c.notnull}:${c.dflt_value}:${c.pk}`)
    assert(columns.join() === 'id:TEXT:0:null:1,panel_id:TEXT:1:null:0,shape_type:TEXT:1:null:0,x:REAL:1:null:0,y:REAL:1:null:0,width:REAL:1:null:0,height:REAL:1:null:0,rotation_deg:REAL:1:0:0,style_json:TEXT:1:\'{}\':0,created_at:TEXT:1:null:0,text_value:TEXT:0:null:0', `${label}: column definitions unchanged (${columns.join(' ')})`)
    const indexes = db.prepare("SELECT name, sql FROM sqlite_master WHERE type='index' AND tbl_name='panel_shapes' ORDER BY name").all()
    assert(JSON.stringify(indexes) === JSON.stringify(before.indexes), `${label}: indexes unchanged`)
    // every table that existed before keeps its row count (an older library also gains the tables v12-v21 added - those start empty)
    const countsAfter = tableCounts(db)
    // the undo `history` table is cleared ONCE by the v27 display migration (R7, user decision of 2026-12-02): it is the one table allowed to shrink
    const changed = Object.keys(before.counts).filter((t) => t !== 'history' && countsAfter[t] !== before.counts[t])
    assert(changed.length === 0, `${label}: no row count of any pre-existing table changed (${changed.map((t) => `${t}: ${before.counts[t]} -> ${countsAfter[t]}`).join(', ')})`)
    const fk = db.pragma('foreign_key_check') as unknown[]
    assert(fk.length === 0, `${label}: foreign_key_check clean`)
    assert(((db.pragma('integrity_check', { simple: true }) as string) === 'ok'), `${label}: integrity_check ok`)
    // the widened CHECK works, and still rejects nonsense
    let panelId = (db.prepare('SELECT id FROM figure_panels LIMIT 1').get() as { id: string } | undefined)?.id
    if (!panelId) panelId = createBlankPanel(db, { parentId: null, title: 'migration probe', numLanes: 3, notes: '', tagNames: [] }).id
    const insert = (type: string): void => {
      db.prepare("INSERT INTO panel_shapes (id, panel_id, shape_type, x, y, width, height, rotation_deg, style_json, created_at, text_value) VALUES (?, ?, ?, 0, 0, 10, 10, 0, '{}', 'now', NULL)").run(`probe-${type}`, panelId, type)
    }
    db.exec('SAVEPOINT probe')
    insert('chart')
    let rejected = false
    try {
      insert('bogus')
    } catch {
      rejected = true
    }
    db.exec('ROLLBACK TO probe')
    db.exec('RELEASE probe')
    assert(rejected, `${label}: an unknown shape type is still rejected`)
    return `${label}: v${before.version} -> v23, panel_shapes ${before.shapes.length} rows identical, ${Object.keys(before.counts).length} pre-existing tables / ${Object.values(before.counts).reduce((a, b) => a + b, 0)} rows unchanged`
  } finally {
    db.close()
  }
}

function snapshotBefore(file: string): { version: number; shapes: unknown[]; counts: Record<string, number>; shapeSql: string; indexes: unknown[] } {
  const raw = new Database(file, { readonly: true })
  try {
    const hasTable = raw.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='panel_shapes'").get() !== undefined
    return {
      version: raw.pragma('user_version', { simple: true }) as number,
      shapes: hasTable ? raw.prepare('SELECT * FROM panel_shapes ORDER BY id').all() : [],
      counts: tableCounts(raw),
      shapeSql: hasTable ? (raw.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='panel_shapes'").get() as { sql: string }).sql : '',
      indexes: hasTable ? raw.prepare("SELECT name, sql FROM sqlite_master WHERE type='index' AND tbl_name='panel_shapes' ORDER BY name").all() : []
    }
  } finally {
    raw.close()
  }
}

function run(): void {
  const report: string[] = []
  const libs = (process.env.BS_REAL_LIBS ?? '').split(';').filter(Boolean)
  for (const lib of libs) {
    const copy = mkdtempSync(join(tmpdir(), 'bs-chartmig-'))
    try {
      for (const name of ['project.sqlite', 'project.sqlite-wal', 'project.sqlite-shm']) {
        if (existsSync(join(lib, name))) copyFileSync(join(lib, name), join(copy, name))
      }
      const before = snapshotBefore(join(copy, 'project.sqlite'))
      const sawBefore = before.shapeSql.includes("'chart'")
      const line = checkMigrated(lib, copy, before)
      // reopening the migrated copy is a no-op
      const again = new Database(join(copy, 'project.sqlite'), { readonly: true })
      const sqlAfterFirst = (again.prepare("SELECT sql FROM sqlite_master WHERE name='panel_shapes'").get() as { sql: string }).sql
      again.close()
      const reopened = openOrCreateProjectDatabase(copy)
      const sqlAfterSecond = (reopened.prepare("SELECT sql FROM sqlite_master WHERE name='panel_shapes'").get() as { sql: string }).sql
      reopened.close()
      assert(sqlAfterFirst === sqlAfterSecond, `${lib}: reopening is a no-op`)
      report.push(`${line}${sawBefore ? ' (already had chart)' : ''}`)
    } finally {
      rmSync(copy, { recursive: true, force: true })
    }
  }

  // a project that has shapes of every older kind, created at v21 shape (CHECK without 'chart') by hand
  const synthetic = mkdtempSync(join(tmpdir(), 'bs-chartmig-syn-'))
  try {
    const seed = openOrCreateProjectDatabase(synthetic)
    const panelId = createBlankPanel(seed, { parentId: null, title: 'seed', numLanes: 4, notes: '', tagNames: [] }).id
    for (const [i, type] of (['rectangle', 'oval', 'line', 'arrow', 'textBox'] as const).entries()) {
      insertPanelShape(seed, { panelId, shapeType: type, x: i * 10, y: i * 5, width: 30 + i, height: type === 'line' || type === 'arrow' ? 0 : 20, rotationDeg: i * 7, textValue: type === 'textBox' ? 'héllo\nworld' : null })
    }
    // put the table back to the v21 definition (CHECK without 'chart') and an extra index, then downgrade the version
    seed.exec('PRAGMA foreign_keys = OFF')
    seed.exec('ALTER TABLE panel_shapes RENAME TO ps_tmp')
    seed.exec('DROP INDEX IF EXISTS idx_panel_shapes_panel')
    seed.exec(`CREATE TABLE panel_shapes (
      id TEXT PRIMARY KEY, panel_id TEXT NOT NULL REFERENCES figure_panels(id) ON DELETE CASCADE,
      shape_type TEXT NOT NULL CHECK(shape_type IN ('rectangle','oval','line','arrow','textBox')),
      x REAL NOT NULL, y REAL NOT NULL, width REAL NOT NULL, height REAL NOT NULL, rotation_deg REAL NOT NULL DEFAULT 0,
      style_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, text_value TEXT)`)
    seed.exec('INSERT INTO panel_shapes SELECT * FROM ps_tmp')
    seed.exec('DROP TABLE ps_tmp')
    seed.exec('CREATE INDEX idx_panel_shapes_panel ON panel_shapes(panel_id)')
    seed.exec('CREATE INDEX idx_panel_shapes_extra ON panel_shapes(created_at)')
    seed.pragma('user_version = 21')
    seed.close()
    const before = snapshotBefore(join(synthetic, 'project.sqlite'))
    assert(!before.shapeSql.includes("'chart'") && before.shapes.length === 5, 'synthetic: starts at the v21 shape with 5 shapes')
    const line = checkMigrated('synthetic v21 project', synthetic, { ...before, indexes: [...before.indexes].map((i) => i) })
    report.push(line)
  } finally {
    rmSync(synthetic, { recursive: true, force: true })
  }
  for (const line of report) console.log(line)
  console.log(`verify-chart-migration: all checks passed (${libs.length} real librar${libs.length === 1 ? 'y' : 'ies'} + 1 synthetic)`)
}

app
  .whenReady()
  .then(() => {
    try {
      run()
      app.exit(0)
    } catch (error) {
      console.error(error)
      app.exit(1)
    }
  })
  .catch((error) => {
    console.error(error)
    app.exit(1)
  })
