// UI-9 (Prompt 170) - finds why a folder cannot be opened as a library, BEFORE anything opens it for writing: the folder is gone; it has no project.sqlite;
// the file cannot be read; the database is locked by another program; or it was made by a newer BlotStudio (its format number, SQLite user_version, is
// above SCHEMA_VERSION - opening it here would run this version's migrations on it and mark it as this older format). The probe opens the database
// READ-ONLY and only reads; it never changes the library. null = no known problem (open it normally).
import fs from 'node:fs'
import Database from 'better-sqlite3'
import { projectDbPath } from '../db/connection'
import { SCHEMA_VERSION } from '../db/schema'
import type { LibraryOpenCause } from '../../shared/libraryOpenCause'

export interface LibraryOpenProblem {
  cause: LibraryOpenCause
  format?: number
  supported?: number
}

// An error thrown while opening a library, mapped to a cause (null = unknown).
export function causeOfOpenError(error: unknown): LibraryOpenCause | null {
  const code = String((error as { code?: unknown } | null)?.code ?? '')
  if (code === 'SQLITE_BUSY' || code.startsWith('SQLITE_BUSY_') || code === 'SQLITE_LOCKED' || code.startsWith('SQLITE_LOCKED_') || code === 'EBUSY') return 'locked'
  if (code === 'EACCES' || code === 'EPERM' || code === 'SQLITE_PERM' || code === 'SQLITE_AUTH' || code === 'SQLITE_READONLY' || code.startsWith('SQLITE_READONLY_') || code === 'SQLITE_CANTOPEN') return 'no-permission'
  if (code === 'SQLITE_NOTADB') return 'not-library'
  if (code === 'ENOENT') return 'missing-folder'
  return null
}

export function checkLibraryFolder(folderPath: string): LibraryOpenProblem | null {
  try {
    if (!fs.existsSync(folderPath)) return { cause: 'missing-folder' }
    if (!fs.statSync(folderPath).isDirectory()) return { cause: 'not-library' }
    const dbPath = projectDbPath(folderPath)
    if (!fs.existsSync(dbPath)) return { cause: 'not-library' }
    fs.accessSync(dbPath, fs.constants.R_OK)
    const probe = new Database(dbPath, { readonly: true, fileMustExist: true, timeout: 0 })
    try {
      const format = Number(probe.pragma('user_version', { simple: true }))
      probe.prepare('SELECT COUNT(*) FROM sqlite_master').get() // a lock held by another program shows here
      if (format > SCHEMA_VERSION) return { cause: 'newer', format, supported: SCHEMA_VERSION }
    } finally {
      probe.close()
    }
    return null
  } catch (error) {
    const cause = causeOfOpenError(error)
    return cause ? { cause } : null // unknown: let the normal open try (and report the plain sentence if it fails)
  }
}
