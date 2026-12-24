// Prompt 302 (spec Rev 337 DU-3) - schema v34: images.duplicate_of_image_id, on SYNTHETIC libraries in temporary folders (never a user library).
//   a fresh library is v34 with the column; a v33 library (built from this build's DDL without the column, user_version 33, an image in it) upgrades at open: the column is
//   added (NULL for every image), every other value unchanged, no backup (additive step), no pre-v33 copy; opening again is a no-op; the column is a foreign key to images(id)
//   ON DELETE SET NULL (deleting the original leaves the copy, its pointer NULL); a v32 library (no shared_from either) gets both and its pre-v33 copy as before; a review
//   package's cache copy (`backup: false`) upgrades the same.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-schema-v34.js
import { app } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { openOrCreateProjectDatabase, PRE_V33_BACKUP_SUFFIX, projectDbPath } from '../src/main/db/connection'
import { SCHEMA_VERSION } from '../src/main/db/schema'

const log: string[] = []
let failures = 0
function check(cond: unknown, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const tmp = (p: string): string => fs.mkdtempSync(path.join(os.tmpdir(), p))
const version = (db: Database.Database): number => Number(db.pragma('user_version', { simple: true }))
const columns = (db: Database.Database): string[] => (db.prepare('PRAGMA table_info(images)').all() as Array<{ name: string }>).map((c) => c.name)
const hasColumn = (db: Database.Database): boolean => columns(db).includes('duplicate_of_image_id')
// every table's rows, the images rows without the new column
function fingerprint(db: Database.Database): string {
  const h = crypto.createHash('sha256')
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT IN ('sqlite_sequence') ORDER BY name").all() as Array<{ name: string }>) {
    h.update(name)
    for (const row of db.prepare(`SELECT * FROM "${name}" ORDER BY rowid`).all() as Array<Record<string, unknown>>) {
      const rest = { ...row }
      delete rest['duplicate_of_image_id']
      h.update(JSON.stringify(rest))
    }
  }
  return h.digest('hex')
}

// a library with a folder and an image, then rebuilt as a v33 file: the images table recreated WITHOUT the column (its v33 shape), user_version 33
function makeV33(root: string): void {
  const db = openOrCreateProjectDatabase(root)
  const ts = '2026-12-01T10:00:00.000Z'
  db.prepare("INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES ('img-1', NULL, 'image', 'blot.png', 0, 0, ?, ?)").run(ts, ts)
  db.prepare("INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, uploaded_at, last_edited_at) VALUES ('img-1', 'image/png', 'blot.png', 10, 10, 100, 'abc123abc123abc123', ?, ?)").run(ts, ts)
  db.pragma('foreign_keys = OFF')
  const ddl = (db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'images'").get() as { sql: string }).sql
  const v33ddl = ddl.replace(/,\s*duplicate_of_image_id[^\n]*\n/, '\n').replace('CREATE TABLE images', 'CREATE TABLE images_v33')
  if (v33ddl.includes('duplicate_of_image_id')) throw new Error('could not strip the column from the DDL')
  const keep = columns(db).filter((c) => c !== 'duplicate_of_image_id').join(', ')
  const indexes = (db.prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'images' AND sql IS NOT NULL").all() as Array<{ sql: string }>).map((r) => r.sql)
  db.exec(`${v33ddl}; INSERT INTO images_v33 (${keep}) SELECT ${keep} FROM images; DROP TABLE images; ALTER TABLE images_v33 RENAME TO images;`)
  for (const sql of indexes) db.exec(sql)
  db.pragma('user_version = 33')
  db.close()
}

function run(): void {
  const roots: string[] = []
  const lib = (): string => {
    const r = tmp('bs-302-v34-')
    roots.push(r)
    return r
  }
  try {
    log.push('1. a fresh library')
    const fresh = lib()
    const f = openOrCreateProjectDatabase(fresh)
    check(SCHEMA_VERSION === 35 && version(f) === 35 && hasColumn(f), `v${version(f)} with images.duplicate_of_image_id`)
    const fk = (f.prepare('PRAGMA foreign_key_list(images)').all() as Array<{ table: string; from: string; to: string; on_delete: string }>).find((k) => k.from === 'duplicate_of_image_id')
    check(fk?.table === 'images' && fk.to === 'id' && fk.on_delete === 'SET NULL', `a foreign key to images(id) ON DELETE ${fk?.on_delete}`)
    f.close()

    log.push('2. a v33 library upgrades at open')
    const old = lib()
    makeV33(old)
    const pre = new Database(projectDbPath(old), { readonly: true })
    check(version(pre) === 33 && !hasColumn(pre), 'the fixture is v33 without the column')
    const before = fingerprint(pre)
    pre.close()
    const up = openOrCreateProjectDatabase(old)
    check(version(up) === 35 && hasColumn(up), `v33 -> v${version(up)} with the column`)
    check(up.prepare('SELECT duplicate_of_image_id AS d FROM images WHERE id = ?').get('img-1') !== undefined && (up.prepare('SELECT duplicate_of_image_id AS d FROM images WHERE id = ?').get('img-1') as { d: unknown }).d === null, 'the existing image is not a copy (NULL)')
    check(fingerprint(up) === before, 'every other value is unchanged by the upgrade')
    check(!fs.readdirSync(old).some((n) => n.includes('.pre-v34') || n.endsWith(PRE_V33_BACKUP_SUFFIX)), 'no backup for the additive step (and no pre-v33 copy: the v33 library has shared_from)')
    const fk2 = (up.prepare('PRAGMA foreign_key_list(images)').all() as Array<{ from: string; table: string; on_delete: string }>).find((k) => k.from === 'duplicate_of_image_id')
    check(fk2?.table === 'images' && fk2.on_delete === 'SET NULL', 'the upgraded column is the same foreign key')
    check((up.prepare('PRAGMA foreign_key_check').all() as unknown[]).length === 0 && up.pragma('integrity_check', { simple: true }) === 'ok', 'integrity and foreign keys ok')

    log.push('3. ON DELETE SET NULL')
    const ts = '2026-12-02T10:00:00.000Z'
    up.prepare("INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES ('img-2', NULL, 'image', 'blot (copy).png', 0, 1, ?, ?)").run(ts, ts)
    up.prepare("INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, uploaded_at, last_edited_at, duplicate_of_image_id) VALUES ('img-2', 'image/png', 'blot.png', 10, 10, 100, 'abc123abc123abc123', ?, ?, 'img-1')").run(ts, ts)
    let refused = false
    try {
      up.prepare("UPDATE images SET duplicate_of_image_id = 'no-such-image' WHERE id = 'img-2'").run()
    } catch {
      refused = true
    }
    check(refused, 'a pointer to an image that does not exist is refused (foreign keys on)')
    up.prepare("DELETE FROM filesystem_items WHERE id = 'img-1'").run()
    const left = up.prepare("SELECT duplicate_of_image_id AS d FROM images WHERE id = 'img-2'").get() as { d: unknown } | undefined
    check(left !== undefined && left.d === null, 'deleting the original keeps the copy and sets its pointer NULL')
    up.close()

    log.push('4. a v34 library opens again (a no-op)')
    const pre2 = new Database(projectDbPath(old), { readonly: true })
    const before2 = fingerprint(pre2)
    pre2.close()
    const again = openOrCreateProjectDatabase(old)
    check(version(again) === 35 && hasColumn(again) && fingerprint(again) === before2, 'opens at v34, nothing changed')
    again.close()

    log.push('5. a v32 library (no shared_from either) gets both; its pre-v33 copy as before')
    const v32 = lib()
    makeV33(v32)
    const d = new Database(projectDbPath(v32))
    d.exec('DROP TABLE shared_from')
    d.pragma('user_version = 32')
    d.close()
    const o32 = openOrCreateProjectDatabase(v32)
    check(version(o32) === 35 && hasColumn(o32) && fs.existsSync(`${projectDbPath(v32)}${PRE_V33_BACKUP_SUFFIX}`), `v32 -> v${version(o32)}, the column, and project.sqlite${PRE_V33_BACKUP_SUFFIX}`)
    o32.close()

    log.push('6. a review package cache copy (backup: false)')
    const cache = lib()
    makeV33(cache)
    const c = openOrCreateProjectDatabase(cache, { backup: false })
    check(version(c) === 35 && hasColumn(c), 'v34 with the column')
    c.close()
  } finally {
    for (const r of roots) fs.rmSync(r, { recursive: true, force: true })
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
  console.log(failures === 0 ? 'verify-schema-v34: all checks passed' : `verify-schema-v34: ${failures} FAILED`)
  app.exit(failures === 0 ? 0 : 1)
})
