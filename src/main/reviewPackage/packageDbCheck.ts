// Prompt 237 (spec Rev 310 IR-7) - a review package's database is a stranger's file: it is checked DEFENSIVELY before anything of it is read, and before the
// normal library-opening path (which runs migrations on it) ever sees it. Only packages are checked; a user's own library opens as before.
//   1. opened read-only; SQLite's DEFENSIVE flag on (better-sqlite3 sets SQLITE_DBCONFIG_DEFENSIVE at every open; `unsafeMode(false)` sets it again
//      explicitly); `trusted_schema = OFF` (no schema-defined function or virtual table runs with side effects); `cell_size_check = ON`;
//   2. `PRAGMA integrity_check` must answer exactly `ok`;
//   3. `user_version` between 1 and this app's SCHEMA_VERSION (newer = RP-7's own `made by a newer BlotStudio` sentence);
//   4. every row of `sqlite_master` must be a table or index the app's own schema defines (same name, type and table; SQLite's built-in
//      `sqlite_autoindex_*` allowed), with NO triggers and NO views; every column of a package table must be a column the app's table has (an older package
//      may have fewer, never others), and no hidden / generated column.
// The app's schema is read from a fresh library made once per run in a temporary folder by openOrCreateProjectDatabase itself, so it always matches the code.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { openOrCreateProjectDatabase } from '../db/connection'
import { SCHEMA_VERSION } from '../db/schema'

export const UNSAFE_PACKAGE_MESSAGE = 'This review package could not be opened safely: its database is damaged or has parts BlotStudio did not make.'

// Prompt 275 (SH-8): a share made by a NEWER app is read, not refused (`allowNewer`): the same defensive checks (integrity, no triggers or views, nothing but tables
// and indexes, no hidden columns), but tables and columns this app does not know are allowed and listed in `leftOut` (they are never read). Review packages keep RP-7.
export type PackageDbCheck =
  | { ok: true; schemaVersion: number; newer?: false }
  | { ok: true; schemaVersion: number; newer: true; leftOut: string[] }
  | { ok: false; kind: 'unsafe'; reason: string }
  | { ok: false; kind: 'newer'; schemaVersion: number }

interface SchemaObject {
  type: string
  tblName: string
}
interface AppSchema {
  objects: Map<string, SchemaObject>
  columns: Map<string, Set<string>>
}

let appSchema: AppSchema | null = null
function readAppSchema(): AppSchema {
  if (appSchema) return appSchema
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-schema-'))
  try {
    const db = openOrCreateProjectDatabase(dir, { backup: false })
    try {
      const objects = new Map<string, SchemaObject>()
      const columns = new Map<string, Set<string>>()
      for (const r of db.prepare('SELECT type, name, tbl_name FROM sqlite_master').all() as Array<{ type: string; name: string; tbl_name: string }>) {
        objects.set(r.name, { type: r.type, tblName: r.tbl_name })
        if (r.type === 'table') columns.set(r.name, new Set((db.prepare(`PRAGMA table_info("${r.name.replace(/"/g, '""')}")`).all() as Array<{ name: string }>).map((c) => c.name)))
      }
      appSchema = { objects, columns }
      return appSchema
    } finally {
      db.close()
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

const unsafe = (reason: string): PackageDbCheck => ({ ok: false, kind: 'unsafe', reason })

export function checkPackageDatabase(dbPath: string, options: { allowNewer?: boolean } = {}): PackageDbCheck {
  const expected = readAppSchema()
  for (const extra of ['-journal', '-wal', '-shm']) if (fs.existsSync(`${dbPath}${extra}`)) return unsafe(`a ${extra.slice(1)} file sits beside the database`)
  let db: Database.Database
  try {
    db = new Database(dbPath, { readonly: true, fileMustExist: true })
  } catch (error) {
    return unsafe(`the database could not be opened: ${error instanceof Error ? error.message : String(error)}`)
  }
  try {
    db.unsafeMode(false) // SQLITE_DBCONFIG_DEFENSIVE = 1
    db.pragma('trusted_schema = OFF')
    db.pragma('cell_size_check = ON')
    if (Number(db.pragma('trusted_schema', { simple: true })) !== 0) return unsafe('trusted_schema could not be turned off')
    const integrity = db.pragma('integrity_check') as Array<Record<string, unknown>>
    if (integrity.length !== 1 || Object.values(integrity[0])[0] !== 'ok') return unsafe(`integrity_check: ${integrity.slice(0, 3).map((r) => String(Object.values(r)[0])).join('; ')}`)
    const version = Number(db.pragma('user_version', { simple: true }))
    const newer = version > SCHEMA_VERSION
    if (newer && !options.allowNewer) return { ok: false, kind: 'newer', schemaVersion: version }
    if (!Number.isInteger(version) || version < 1) return unsafe(`user_version ${version} is not a library version`)
    const leftOut: string[] = []
    const rows = db.prepare('SELECT type, name, tbl_name FROM sqlite_master').all() as Array<{ type: string; name: string; tbl_name: string }>
    for (const r of rows) {
      const article = r.type === 'index' ? 'an' : 'a'
      if (r.type === 'trigger' || r.type === 'view') return unsafe(`a ${r.type} "${r.name}"`)
      if (r.type !== 'table' && r.type !== 'index') return unsafe(`${article} ${r.type} "${r.name}" the app's schema does not define`)
      if (r.type === 'index' && r.name.startsWith('sqlite_autoindex_') && (expected.columns.has(r.tbl_name) || newer)) continue
      const own = expected.objects.get(r.name)
      if (!own || own.type !== r.type || own.tblName !== r.tbl_name) {
        if (!newer || r.name.startsWith('sqlite_')) return unsafe(`${article} ${r.type} "${r.name}" (on "${r.tbl_name}") the app's schema does not define`)
        // SH-8: a newer app's own table is left out (never read); its indexes simply come with it
        if (r.type === 'table') {
          for (const c of db.prepare(`PRAGMA table_xinfo("${r.name.replace(/"/g, '""')}")`).all() as Array<{ name: string; hidden: number }>) if (c.hidden !== 0) return unsafe(`a hidden or generated column "${r.name}.${c.name}"`)
          const n = Number((db.prepare(`SELECT COUNT(*) AS n FROM "${r.name.replace(/"/g, '""')}"`).get() as { n: number }).n)
          leftOut.push(`table "${r.name}" (${n} ${n === 1 ? 'row' : 'rows'})`)
        }
        continue
      }
      if (r.type === 'table') {
        const allowed = expected.columns.get(r.name) ?? new Set<string>()
        for (const c of db.prepare(`PRAGMA table_xinfo("${r.name.replace(/"/g, '""')}")`).all() as Array<{ name: string; hidden: number }>) {
          if (c.hidden !== 0) return unsafe(`a hidden or generated column "${r.name}.${c.name}"`)
          if (allowed.has(c.name)) continue
          if (!newer) return unsafe(`a column "${r.name}.${c.name}" the app's schema does not define`)
          leftOut.push(`column "${r.name}.${c.name}"`)
        }
      }
    }
    return newer ? { ok: true, schemaVersion: version, newer: true, leftOut } : { ok: true, schemaVersion: version }
  } catch (error) {
    return unsafe(error instanceof Error ? error.message : String(error))
  } finally {
    db.close()
  }
}
