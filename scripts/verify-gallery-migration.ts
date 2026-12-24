// §10A.4 - schema v23 (gallery_stars / gallery_recent / gallery_albums, additive) against COPIES of real libraries (never the originals).
// BS_REAL_LIBS = ';'-separated library folders (each containing project.sqlite). Only project.sqlite (+ -wal/-shm) is copied to a temp folder.
//   BS_REAL_LIBS="C:\lib1;C:\lib2" env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-gallery-migration.js
// Also runs on a synthetic v22 project (the v23 tables dropped, version set back) so the migration is exercised even without a real library.
import { app } from 'electron'
import Database from 'better-sqlite3'
import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { SCHEMA_VERSION } from '../src/main/db/schema'
import { createBlankPanel } from '../src/main/db/figurePanelRepository'
import { listGalleryFigures, recordFigureViewed, setFigureStarred } from '../src/main/db/galleryRepository'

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

interface Before {
  version: number
  counts: Record<string, number>
  hadGallery: boolean
  schema: Record<string, string> // sql of every pre-existing table
}

function snapshotBefore(file: string): Before {
  const raw = new Database(file, { readonly: true })
  try {
    const schema: Record<string, string> = {}
    for (const r of raw.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as Array<{ name: string; sql: string }>) schema[r.name] = r.sql
    return { version: raw.pragma('user_version', { simple: true }) as number, counts: tableCounts(raw), hadGallery: 'gallery_stars' in schema, schema }
  } finally {
    raw.close()
  }
}

function check(label: string, copy: string, before: Before): string {
  const db = openOrCreateProjectDatabase(copy)
  try {
    assert((db.pragma('user_version', { simple: true }) as number) === SCHEMA_VERSION && SCHEMA_VERSION >= 23, `${label}: user_version is 23 after opening (was ${before.version})`)
    const cols = (t: string): string => (db.prepare(`PRAGMA table_info(${t})`).all() as Array<{ name: string; type: string; notnull: number; pk: number }>).map((c) => `${c.name}:${c.type}:${c.notnull}:${c.pk}`).join(',')
    assert(cols('gallery_stars') === 'figure_id:TEXT:0:1,starred_at:TEXT:1:0', `${label}: gallery_stars columns`)
    assert(cols('gallery_recent') === 'figure_id:TEXT:0:1,last_viewed_at:TEXT:1:0,view_count:INTEGER:1:0', `${label}: gallery_recent columns`)
    assert(cols('gallery_albums') === 'id:TEXT:0:1,name:TEXT:1:0,query_json:TEXT:1:0,sort_order:INTEGER:1:0,created_at:TEXT:1:0', `${label}: gallery_albums columns`)
    const fks = (t: string): string => (db.prepare(`PRAGMA foreign_key_list(${t})`).all() as Array<{ table: string; from: string; on_delete: string }>).map((f) => `${f.from}->${f.table} ${f.on_delete}`).join()
    assert(fks('gallery_stars') === 'figure_id->figure_panels CASCADE' && fks('gallery_recent') === 'figure_id->figure_panels CASCADE' && fks('gallery_albums') === '', `${label}: stars / recents cascade with their figure`)
    // additive only: every pre-existing table keeps its row count
    const countsAfter = tableCounts(db)
    // the undo `history` table is cleared ONCE by the v27 display migration (R7, user decision of 2026-12-02): it is the one table allowed to shrink
    const changedRows = Object.keys(before.counts).filter((t) => t !== 'history' && countsAfter[t] !== before.counts[t])
    assert(changedRows.length === 0, `${label}: no row count of any pre-existing table changed (${changedRows.map((t) => `${t}: ${before.counts[t]} -> ${countsAfter[t]}`).join(', ')})`)
    // freshly created tables are empty; a library already opened in a v23 build keeps whatever stars / views / albums it has (checked by the unchanged row counts above)
    if (!before.hadGallery) assert(countsAfter.gallery_stars === 0 && countsAfter.gallery_recent === 0 && countsAfter.gallery_albums === 0, `${label}: the new tables start empty`)
    assert((db.pragma('foreign_key_check') as unknown[]).length === 0, `${label}: foreign_key_check clean`)
    assert(db.pragma('integrity_check', { simple: true }) === 'ok', `${label}: integrity_check ok`)
    // the Gallery reads the migrated library, and a star / view round-trips on a real figure (inside a rolled-back savepoint: nothing persists)
    const figures = listGalleryFigures(db)
    db.exec('SAVEPOINT probe')
    try {
      const target = figures[0]?.id ?? createBlankPanel(db, { parentId: null, title: 'migration probe', numLanes: 3, notes: '', tagNames: [] }).id
      assert(setFigureStarred(db, target, true) && listGalleryFigures(db).find((f) => f.id === target)?.starred === true, `${label}: a star works on the migrated library`)
      const viewsBefore = listGalleryFigures(db).find((f) => f.id === target)?.viewCount ?? 0 // a library already used in a v23 build has real view counts
      recordFigureViewed(db, target)
      assert(listGalleryFigures(db).find((f) => f.id === target)?.viewCount === viewsBefore + 1, `${label}: a view is recorded`)
    } finally {
      db.exec('ROLLBACK TO probe')
      db.exec('RELEASE probe')
    }
    return `${label}: v${before.version} -> v23, ${figures.length} Gallery figures read, ${Object.keys(before.counts).length} pre-existing tables / ${Object.values(before.counts).reduce((a, b) => a + b, 0)} rows unchanged${before.hadGallery ? ' (already had the tables)' : ''}`
  } finally {
    db.close()
  }
}

function dump(db: Database.Database): string {
  return JSON.stringify(db.prepare("SELECT type, name, sql FROM sqlite_master WHERE name LIKE 'gallery_%' OR name LIKE 'idx_gallery_%' ORDER BY name").all())
}

function run(): void {
  const report: string[] = []
  const libs = (process.env.BS_REAL_LIBS ?? '').split(';').filter(Boolean)
  for (const lib of libs) {
    const copy = mkdtempSync(join(tmpdir(), 'bs-gallerymig-'))
    try {
      for (const name of ['project.sqlite', 'project.sqlite-wal', 'project.sqlite-shm']) {
        if (existsSync(join(lib, name))) copyFileSync(join(lib, name), join(copy, name))
      }
      const before = snapshotBefore(join(copy, 'project.sqlite'))
      report.push(check(lib, copy, before))
      // reopening the migrated copy is a no-op
      const first = new Database(join(copy, 'project.sqlite'), { readonly: true })
      const sqlFirst = dump(first)
      const countsFirst = JSON.stringify(tableCounts(first))
      first.close()
      const reopened = openOrCreateProjectDatabase(copy)
      const sqlSecond = dump(reopened)
      const countsSecond = JSON.stringify(tableCounts(reopened))
      reopened.close()
      assert(sqlFirst === sqlSecond && countsFirst === countsSecond, `${lib}: reopening is a no-op`)
    } finally {
      rmSync(copy, { recursive: true, force: true })
    }
  }

  // a synthetic v22 project: a current project with the v23 tables removed and the version set back
  const synthetic = mkdtempSync(join(tmpdir(), 'bs-gallerymig-syn-'))
  try {
    const seed = openOrCreateProjectDatabase(synthetic)
    createBlankPanel(seed, { parentId: null, title: 'seed', numLanes: 4, notes: 'n', tagNames: ['t'] })
    seed.exec('DROP TABLE gallery_stars; DROP TABLE gallery_recent; DROP TABLE gallery_albums;')
    seed.pragma('user_version = 22')
    seed.close()
    const before = snapshotBefore(join(synthetic, 'project.sqlite'))
    assert(!before.hadGallery && before.version === 22, 'synthetic: starts at v22 without the gallery tables')
    report.push(check('synthetic v22 project', synthetic, before))
  } finally {
    rmSync(synthetic, { recursive: true, force: true })
  }
  for (const line of report) console.log(line)
  console.log(`verify-gallery-migration: all checks passed (${libs.length} real librar${libs.length === 1 ? 'y' : 'ies'} + 1 synthetic)`)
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
