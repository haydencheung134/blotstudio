// Prompt 305 (spec Rev 338) - schema v35: quantification_regions.group_name (RS-1) and figure_panels.column_spacings_json (FE-3), on SYNTHETIC libraries in temporary
// folders (never a user library). A fresh library has both columns; a v34 library (this build's DDL with both columns dropped, user_version 34, a quant region
// and a figure in it) upgrades at open: both columns added (NULL), every other value unchanged, no backup (additive step); opening again is a no-op; a v33 library
// (no duplicate_of_image_id either) gets all three; a review package's cache copy (`backup: false`) upgrades the same; the figure repository round-trips a NULL and
// an array in column_spacings_json.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-schema-v35.js
import { app } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { openOrCreateProjectDatabase, projectDbPath } from '../src/main/db/connection'
import { SCHEMA_VERSION } from '../src/main/db/schema'
import { createBlankPanel, createPanelFromSource, getPanelWithContents, readColumnSpacings, updateColumnSpacings } from '../src/main/db/figurePanelRepository'
import { undo } from '../src/main/db/mutate'

const log: string[] = []
let failures = 0
function check(cond: unknown, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const tmp = (p: string): string => fs.mkdtempSync(path.join(os.tmpdir(), p))
const version = (db: Database.Database): number => Number(db.pragma('user_version', { simple: true }))
const has = (db: Database.Database, table: string, column: string): boolean => (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).some((c) => c.name === column)
const both = (db: Database.Database): boolean => has(db, 'quantification_regions', 'group_name') && has(db, 'figure_panels', 'column_spacings_json')
const NEW = new Set(['group_name', 'column_spacings_json'])
function fingerprint(db: Database.Database): string {
  const h = crypto.createHash('sha256')
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT IN ('sqlite_sequence') ORDER BY name").all() as Array<{ name: string }>) {
    h.update(name)
    for (const row of db.prepare(`SELECT * FROM "${name}" ORDER BY rowid`).all() as Array<Record<string, unknown>>) {
      const rest = { ...row }
      for (const k of NEW) delete rest[k]
      h.update(JSON.stringify(rest))
    }
  }
  return h.digest('hex')
}

// a library with an image, a quant region and a figure, then turned into a v34 file: both columns dropped, user_version 34
function makeV34(root: string): void {
  const db = openOrCreateProjectDatabase(root)
  const ts = '2026-12-01T10:00:00.000Z'
  db.prepare("INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES ('img-1', NULL, 'image', 'blot.png', 0, 0, ?, ?)").run(ts, ts)
  db.prepare("INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, uploaded_at, last_edited_at) VALUES ('img-1', 'image/png', 'blot.png', 10, 10, 100, 'abc123abc123abc123', ?, ?)").run(ts, ts)
  db.prepare("INSERT INTO quantification_regions (id, image_id, role, tool, geometry_json, entry_number, created_at, last_edited_at) VALUES ('q-1', 'img-1', 'signal', 'rectangle', '{}', 1, ?, ?)").run(ts, ts)
  db.prepare("INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES ('fig-1', NULL, 'figurePanel', 'Figure', 0, 1, ?, ?)").run(ts, ts)
  db.prepare("INSERT INTO figure_panels (id, column_widths_json) VALUES ('fig-1', '[40,40,40]')").run()
  db.exec('ALTER TABLE quantification_regions DROP COLUMN group_name; ALTER TABLE figure_panels DROP COLUMN column_spacings_json')
  db.pragma('user_version = 34')
  db.close()
}

function run(): void {
  const roots: string[] = []
  const lib = (): string => {
    const r = tmp('bs-305-v35-')
    roots.push(r)
    return r
  }
  try {
    log.push('1. a fresh library')
    const f = openOrCreateProjectDatabase(lib())
    check(SCHEMA_VERSION === 37 && version(f) === 37 && both(f), `v${version(f)} with quantification_regions.group_name and figure_panels.column_spacings_json`)
    f.close()

    log.push('2. a v34 library upgrades at open')
    const old = lib()
    makeV34(old)
    const pre = new Database(projectDbPath(old), { readonly: true })
    check(version(pre) === 34 && !has(pre, 'quantification_regions', 'group_name') && !has(pre, 'figure_panels', 'column_spacings_json'), 'the fixture is v34 without either column')
    const before = fingerprint(pre)
    pre.close()
    const up = openOrCreateProjectDatabase(old)
    check(version(up) === 37 && both(up), `v34 -> v${version(up)} with both columns`)
    const q = up.prepare("SELECT group_name AS g FROM quantification_regions WHERE id = 'q-1'").get() as { g: unknown } | undefined
    const p = up.prepare("SELECT column_spacings_json AS c FROM figure_panels WHERE id = 'fig-1'").get() as { c: unknown } | undefined
    check(q !== undefined && q.g === null && p !== undefined && p.c === null, 'existing rows: no group, every gap uses column_spacing (NULL)')
    check(fingerprint(up) === before, 'every other value is unchanged by the upgrade')
    check(!fs.readdirSync(old).some((n) => n.includes('.pre-v35')), 'no backup for the additive step')
    check((up.prepare('PRAGMA foreign_key_check').all() as unknown[]).length === 0 && up.pragma('integrity_check', { simple: true }) === 'ok', 'integrity and foreign keys ok')
    up.close()

    log.push('3. a v35 library opens again (a no-op)')
    const pre2 = new Database(projectDbPath(old), { readonly: true })
    const before2 = fingerprint(pre2)
    pre2.close()
    const again = openOrCreateProjectDatabase(old)
    check(version(again) === 37 && both(again) && fingerprint(again) === before2, 'opens at the current version, nothing changed')
    again.close()

    log.push('4. a v33 library (no duplicate_of_image_id either) gets all three')
    const v33 = lib()
    makeV34(v33)
    const d = new Database(projectDbPath(v33))
    d.exec('ALTER TABLE images DROP COLUMN duplicate_of_image_id')
    d.pragma('user_version = 33')
    d.close()
    const o33 = openOrCreateProjectDatabase(v33)
    check(version(o33) === 37 && both(o33) && has(o33, 'images', 'duplicate_of_image_id'), `v33 -> v${version(o33)} with the v34 and v35 columns`)
    o33.close()

    log.push('5. the figure repository: column_spacings_json (FE-3 builds on it)')
    const r = openOrCreateProjectDatabase(lib())
    const fig = createBlankPanel(r, { parentId: null, title: 'Fig', numLanes: 4, notes: '', tagNames: [] }).id
    const panel = (): ReturnType<typeof getPanelWithContents> => getPanelWithContents(r, fig)
    check(panel()?.panel.column_spacings_json === null && readColumnSpacings(panel()!.panel) === null, 'a new figure reads NULL (every gap uses column_spacing)')
    const gaps = Array.from({ length: (panel()?.panel.column_count ?? 2) - 1 }, (_, i) => (i === 0 ? 6 : null))
    updateColumnSpacings(r, fig, gaps)
    check(JSON.stringify(readColumnSpacings(panel()!.panel)) === JSON.stringify(gaps), `an array round-trips (${panel()?.panel.column_spacings_json})`)
    const copy = createPanelFromSource(r, { sourceId: fig, parentId: null, title: 'Fig copy', notes: '', tagNames: [], asTemplate: false, stripImages: false }).id
    check(getPanelWithContents(r, copy)?.panel.column_spacings_json === panel()?.panel.column_spacings_json, 'a copy of the figure keeps it')
    updateColumnSpacings(r, fig, null)
    check(panel()?.panel.column_spacings_json === null, 'NULL round-trips')
    undo(r)
    check(JSON.stringify(readColumnSpacings(panel()!.panel)) === JSON.stringify(gaps), 'one undo step brings the array back')
    r.close()

    log.push('6. a review package cache copy (backup: false)')
    const cache = lib()
    makeV34(cache)
    const c = openOrCreateProjectDatabase(cache, { backup: false })
    check(version(c) === 37 && both(c), 'the current version with both columns')
    c.close()
  } finally {
    for (const r of roots) {
      try {
        fs.rmSync(r, { recursive: true, force: true })
      } catch {
        // a file still open after a failed step: left in the temp folder
      }
    }
  }
}

void app.whenReady().then(() => {
  try {
    run()
  } catch (error) {
    failures++
    log.push(`  FAIL threw: ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-schema-v35: all checks passed' : `verify-schema-v35: ${failures} FAILED`)
  app.exit(failures === 0 ? 0 : 1)
})
