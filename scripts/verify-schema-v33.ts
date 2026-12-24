// Prompt 274 (spec Rev 326 SH-6) - schema v33: the additive `shared_from` table, on SYNTHETIC libraries in temporary folders (never a user library).
//   a fresh library is v33 with the table and no backup; a v32 library (the table dropped, user_version 32) upgrades at open with `project.sqlite.pre-v33.bak`
//   (a byte copy of the v32 file, never overwritten), every other table unchanged; a v33 library opens again as a no-op; a review package's cache copy
//   (`backup: false`) upgrades without a backup; a library whose v31 step is blocked (stays v30) gets the table and stays v30.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-schema-v33.js
import { app } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { lastSharedFromBackup, openOrCreateProjectDatabase, PRE_V33_BACKUP_SUFFIX, projectDbPath } from '../src/main/db/connection'
import { SCHEMA_VERSION } from '../src/main/db/schema'
import { createFolder, renameItem } from '../src/main/db/filesystemRepository'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const tmp = (p: string): string => fs.mkdtempSync(path.join(os.tmpdir(), p))
const version = (db: Database.Database): number => Number(db.pragma('user_version', { simple: true }))
const hasTable = (db: Database.Database): boolean => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'shared_from'").get() !== undefined
function fingerprint(db: Database.Database): string {
  const h = crypto.createHash('sha256')
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT IN ('shared_from', 'sqlite_sequence') ORDER BY name").all() as Array<{ name: string }>) {
    h.update(name)
    for (const row of db.prepare(`SELECT * FROM "${name}"`).all()) h.update(JSON.stringify(row))
  }
  return h.digest('hex')
}

// a library with something in it, then made into a v32 file (the table dropped, user_version 32)
function makeV32(root: string): void {
  const db = openOrCreateProjectDatabase(root)
  const f = createFolder(db, null).id
  renameItem(db, f, 'Blots')
  db.exec('DROP TABLE shared_from')
  db.pragma('user_version = 32')
  db.close()
}

function run(): void {
  const roots: string[] = []
  const lib = (): string => {
    const r = tmp('bs-274-v33-')
    roots.push(r)
    return r
  }
  try {
    log.push('1. a fresh library')
    const fresh = lib()
    const f = openOrCreateProjectDatabase(fresh)
    check(SCHEMA_VERSION === 34 && version(f) === 34 && hasTable(f), `v${version(f)} with the shared_from table`)
    check(!fs.existsSync(`${projectDbPath(fresh)}${PRE_V33_BACKUP_SUFFIX}`) && lastSharedFromBackup === null, 'no backup for a fresh library')
    const cols = (f.prepare('PRAGMA table_info(shared_from)').all() as Array<{ name: string }>).map((c) => c.name).join(',')
    check(cols === 'id,item_id,item_kind,share_id,source_library,shared_at,added_at,original_id,sha256', `columns: ${cols}`)
    f.close()

    log.push('2. a v32 library upgrades at open, with a backup')
    const old = lib()
    makeV32(old)
    const v32Bytes = fs.readFileSync(projectDbPath(old))
    const pre = new Database(projectDbPath(old), { readonly: true })
    const before = fingerprint(pre)
    pre.close()
    const up = openOrCreateProjectDatabase(old)
    const backup = `${projectDbPath(old)}${PRE_V33_BACKUP_SUFFIX}`
    check(version(up) === 34 && hasTable(up), `v32 -> v${version(up)} with the table`)
    check(fs.existsSync(backup) && lastSharedFromBackup === path.basename(backup), `the backup ${path.basename(backup)} is written`)
    const bak = new Database(backup, { readonly: true })
    check(version(bak) === 32 && !hasTable(bak) && fingerprint(bak) === before, 'the backup is the v32 library as it was')
    bak.close()
    check(v32Bytes.length > 0 && fingerprint(up) === before, 'every other table is unchanged by the upgrade')
    check((up.prepare('PRAGMA foreign_key_check').all() as unknown[]).length === 0 && up.pragma('integrity_check', { simple: true }) === 'ok', 'integrity and foreign keys ok')
    up.close()
    const backupBytes = fs.readFileSync(backup)

    log.push('3. a v33 library opens (a no-op)')
    const again = openOrCreateProjectDatabase(old)
    check(version(again) === 34 && hasTable(again) && fingerprint(again) === before && lastSharedFromBackup === null, 'opens at v33, nothing changed, no new backup')
    again.close()
    check(Buffer.compare(fs.readFileSync(backup), backupBytes) === 0, 'the backup is never overwritten')

    log.push('4. a review package cache copy (backup: false) upgrades without a backup')
    const cache = lib()
    makeV32(cache)
    const c = openOrCreateProjectDatabase(cache, { backup: false })
    check(version(c) === 34 && hasTable(c) && !fs.existsSync(`${projectDbPath(cache)}${PRE_V33_BACKUP_SUFFIX}`), 'v33, no backup')
    c.close()

    log.push('5. a v30 library (no v33 backup: its own v31 step decides)')
    const v30 = lib()
    const d = openOrCreateProjectDatabase(v30)
    d.exec('DROP TABLE shared_from')
    d.pragma('user_version = 30')
    d.close()
    const o30 = openOrCreateProjectDatabase(v30)
    check(hasTable(o30) && version(o30) === 34 && !fs.existsSync(`${projectDbPath(v30)}${PRE_V33_BACKUP_SUFFIX}`), `an empty v30 library opens at v${version(o30)} with the table and no pre-v33 backup`)
    o30.close()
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
  console.log(failures === 0 ? 'verify-schema-v33: all checks passed' : `verify-schema-v33: ${failures} FAILED`)
  app.exit(failures === 0 ? 0 : 1)
})
