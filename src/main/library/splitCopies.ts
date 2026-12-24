// Prompt 245 (spec Rev 314 SD-1..SD-6) - split detection at open. A sync app (OneDrive `project-<COMPUTER>.sqlite`, Google Drive `project (1).sqlite`, Dropbox
// `project (<name>'s conflicted copy <date>).sqlite`, iCloud `project 2.sqlite`) can keep a second copy of project.sqlite beside it when the library was changed on two
// computers before syncing finished. Before a library is used, such a copy is found (SD-1), read read-only with IR-7 style checks (SD-3) and named in a dialog
// (SD-2); the user may swap it in (SD-4), or not be asked again for that exact copy (SD-5). While the library is open, a new copy is noticed on window focus (SD-6).
// Nothing here ever writes to, renames or deletes a copy except swapCopyIn (SD-4); nothing merges.
import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { PROJECT_DB_FILENAME, projectDbPath } from '../db/connection'
import { SCHEMA_VERSION } from '../db/schema'
import { readSettings, writeSettingsPartial } from '../settings/appSettings'
import { isSplitCopyName, replacedName, SPLIT_SWAP_FAILED, type LibrarySplitReport, type SplitDismissal, type SplitVersion } from '../../shared/librarySplit'

const SQLITE_HEADER = Buffer.from('SQLite format 3\0', 'latin1')

export interface SplitCopyFile {
  name: string
  size: number
  mtimeMs: number
}

function hasSqliteHeader(file: string): boolean {
  let fd: number | null = null
  try {
    fd = fs.openSync(file, 'r')
    const head = Buffer.alloc(16)
    const read = fs.readSync(fd, head, 0, 16, 0)
    return read === 16 && head.equals(SQLITE_HEADER)
  } catch {
    return false
  } finally {
    if (fd !== null) fs.closeSync(fd)
  }
}

// SD-1: the sync conflict copies in the library folder itself (never its subfolders), by name; `knownNames` skips the header read for names already checked
export function listSplitCopies(root: string, knownNames?: ReadonlySet<string>): SplitCopyFile[] {
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(root, { withFileTypes: true })
  } catch {
    return []
  }
  const out: SplitCopyFile[] = []
  for (const e of entries) {
    if (!e.isFile() || !isSplitCopyName(e.name)) continue
    const full = path.join(root, e.name)
    if (!knownNames?.has(e.name) && !hasSqliteHeader(full)) continue
    try {
      const st = fs.statSync(full)
      out.push({ name: e.name, size: st.size, mtimeMs: Math.round(st.mtimeMs) })
    } catch {
      // gone between the listing and the stat (a sync app at work): not a copy now
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

function tableColumns(db: Database.Database, table: string): Set<string> | null {
  const cols = db.prepare(`PRAGMA table_info("${table}")`).all() as Array<{ name: string }>
  return cols.length > 0 ? new Set(cols.map((c) => c.name)) : null
}

function countsOf(db: Database.Database): Pick<SplitVersion, 'images' | 'crops' | 'figures' | 'newest'> {
  const fsCols = tableColumns(db, 'filesystem_items')
  const annCols = tableColumns(db, 'annotations')
  const live = fsCols?.has('is_archived') ? ' AND is_archived = 0' : ''
  const count = (sql: string): number | null => {
    try {
      return Number((db.prepare(sql).get() as { n: number }).n)
    } catch {
      return null
    }
  }
  const hasType = fsCols?.has('type') === true
  const images = hasType ? count(`SELECT COUNT(*) AS n FROM filesystem_items WHERE type = 'image'${live}`) : null
  const figures = hasType ? count(`SELECT COUNT(*) AS n FROM filesystem_items WHERE type = 'figurePanel'${live}`) : null
  const crops = annCols ? count(`SELECT COUNT(*) AS n FROM annotations${annCols.has('is_orphaned') ? ' WHERE is_orphaned = 0' : ''}`) : null
  let newest: string[] = []
  if (hasType && fsCols?.has('name') && fsCols.has('last_edited_at')) {
    try {
      newest = (db.prepare(`SELECT name FROM filesystem_items WHERE type IN ('image', 'figurePanel')${live} ORDER BY last_edited_at DESC LIMIT 3`).all() as Array<{ name: string }>).map((r) => r.name)
    } catch {
      newest = []
    }
  }
  return { images, crops, figures, newest }
}

// Prompt 259 (Q-1): `PRAGMA integrity_check` on a copy took 22-33 s on a 2.1 GiB synthetic file (0.4-0.5 s at 212 MiB), so its result is remembered per copy (path -> size,
// modified time, result) in the app's own folder (userData/split-check-cache.json), never in the library. A copy whose size or modified time changed is checked
// again. A cache that cannot be read or written only means the check runs again.
const CHECK_CACHE_FILE = 'split-check-cache.json'
type CheckEntry = { size: number; mtimeMs: number; ok: boolean }
let checksRun = 0

function checkCachePath(): string | null {
  try {
    return path.join(app.getPath('userData'), CHECK_CACHE_FILE)
  } catch {
    return null
  }
}

function readCheckCache(): Record<string, CheckEntry> {
  const file = checkCachePath()
  if (!file) return {}
  try {
    const v = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown
    if (v === null || typeof v !== 'object' || Array.isArray(v)) return {}
    const out: Record<string, CheckEntry> = {}
    for (const [k, e] of Object.entries(v as Record<string, unknown>)) {
      const o = e as Record<string, unknown> | null
      if (o && typeof o['size'] === 'number' && typeof o['mtimeMs'] === 'number' && typeof o['ok'] === 'boolean') out[k] = { size: o['size'], mtimeMs: o['mtimeMs'], ok: o['ok'] }
    }
    return out
  } catch {
    return {}
  }
}

function rememberedCheck(file: string, st: fs.Stats): boolean | null {
  const e = readCheckCache()[path.resolve(file)]
  return e && e.size === st.size && e.mtimeMs === Math.round(st.mtimeMs) ? e.ok : null
}

function rememberCheck(file: string, st: fs.Stats, ok: boolean): void {
  const cacheFile = checkCachePath()
  if (!cacheFile) return
  const cache = readCheckCache()
  for (const k of Object.keys(cache)) if (!fs.existsSync(k)) delete cache[k] // copies gone (swapped in, deleted) are forgotten
  cache[path.resolve(file)] = { size: st.size, mtimeMs: Math.round(st.mtimeMs), ok }
  try {
    fs.mkdirSync(path.dirname(cacheFile), { recursive: true })
    fs.writeFileSync(`${cacheFile}.tmp`, JSON.stringify(cache), 'utf8')
    fs.renameSync(`${cacheFile}.tmp`, cacheFile)
  } catch {
    // not remembered: the next open checks again
  }
}

function integrityOk(db: Database.Database): boolean {
  checksRun++
  const integrity = db.pragma('integrity_check') as Array<Record<string, unknown>>
  return integrity.length === 1 && Object.values(integrity[0])[0] === 'ok'
}

// tests: how many integrity checks have run in this process
export function splitIntegrityChecksRun(): number {
  return checksRun
}

// SD-3: one version, read READ-ONLY. A copy (not the one in use) gets the IR-7 style checks first: no journal / WAL beside it, read-only, DEFENSIVE on,
// trusted_schema OFF, cell_size_check ON, integrity_check ok, a library user_version, no triggers or views. Read-only opens create no journal and write nothing.
export function readSplitVersion(root: string, fileName: string, inUse: boolean): SplitVersion {
  const file = path.join(root, fileName)
  let st: fs.Stats | null
  try {
    st = fs.statSync(file)
  } catch {
    st = null
  }
  const base: SplitVersion = { fileName, inUse, modifiedMs: st ? Math.round(st.mtimeMs) : 0, sizeBytes: st?.size ?? 0, readable: false, made: 'same', images: null, crops: null, figures: null, newest: [], canUse: false }
  if (!st) return base
  if (!inUse) for (const extra of ['-journal', '-wal', '-shm']) if (fs.existsSync(`${file}${extra}`)) return base
  let db: Database.Database
  try {
    db = new Database(file, { readonly: true, fileMustExist: true, timeout: 0 })
  } catch {
    return base
  }
  try {
    db.unsafeMode(false)
    db.pragma('trusted_schema = OFF')
    db.pragma('cell_size_check = ON')
    if (!inUse) {
      const odd = db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type IN ('trigger', 'view')").get() as { n: number }
      if (odd.n > 0) return base
      // Prompt 259 (Q-1): the integrity check is run again only when the copy's size or modified time changed since the last check
      const known = rememberedCheck(file, st)
      const ok = known ?? integrityOk(db)
      if (known === null) rememberCheck(file, st, ok)
      if (!ok) return base
    }
    const version = Number(db.pragma('user_version', { simple: true }))
    if (!Number.isInteger(version) || version < 1) return base
    const made: SplitVersion['made'] = version > SCHEMA_VERSION ? 'newer' : version < SCHEMA_VERSION ? 'older' : 'same'
    return { ...base, readable: true, made, ...countsOf(db), canUse: !inUse && made !== 'newer' }
  } catch {
    return base
  } finally {
    db.close()
  }
}

function dismissalMatches(list: SplitDismissal[] | undefined, copy: SplitCopyFile): boolean {
  return (list ?? []).some((d) => d.name === copy.name && d.size === copy.size && d.mtimeMs === copy.mtimeMs)
}

// the copies the dialog is shown for (SD-5: a dismissed copy with the same name, size and modified time is left out)
export async function undismissedCopies(root: string): Promise<SplitCopyFile[]> {
  const copies = listSplitCopies(root)
  if (copies.length === 0) return []
  const settings = await readSettings()
  const list = settings.splitCopiesDismissed[path.resolve(root)]
  return copies.filter((c) => !dismissalMatches(list, c))
}

export async function dismissCopies(root: string, fileNames: string[]): Promise<void> {
  if (fileNames.length === 0) return
  const key = path.resolve(root)
  const settings = await readSettings()
  const now = listSplitCopies(root).filter((c) => fileNames.includes(c.name))
  const kept = (settings.splitCopiesDismissed[key] ?? []).filter((d) => !now.some((c) => c.name === d.name))
  await writeSettingsPartial({ splitCopiesDismissed: { ...settings.splitCopiesDismissed, [key]: [...kept, ...now.map((c) => ({ name: c.name, size: c.size, mtimeMs: c.mtimeMs }))] } })
}

// SD-2: every version (project.sqlite first, then every copy present, dismissed ones too: the dialog shows the whole picture)
export function buildSplitReport(root: string): LibrarySplitReport {
  const copies = listSplitCopies(root)
  return {
    libraryPath: root,
    libraryName: path.basename(root),
    versions: [readSplitVersion(root, PROJECT_DB_FILENAME, true), ...copies.map((c) => readSplitVersion(root, c.name, false))]
  }
}

// a test can force a rename to fail (the forced-failure case of SD-4)
type RenameFn = (from: string, to: string) => void
let renameImpl: RenameFn = (from, to) => fs.renameSync(from, to)
export function setSplitRenameForTest(fn: RenameFn | null): void {
  renameImpl = fn ?? ((from, to) => fs.renameSync(from, to))
}

function reasonOf(error: unknown): string {
  const code = String((error as { code?: unknown } | null)?.code ?? '')
  if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') return 'a file is in use by another program: a sync app (for example OneDrive) may still be syncing it'
  if (code === 'ENOENT') return 'a file is no longer there'
  return error instanceof Error ? error.message : String(error)
}

// the free `project (replaced <stamp>).sqlite` name (` (2)`, ` (3)` before `.sqlite` when one is taken)
export function keptNameFor(root: string, when = new Date()): string {
  const first = replacedName(when)
  if (!fs.existsSync(path.join(root, first))) return first
  for (let i = 2; ; i++) {
    const next = first.replace(/\)\.sqlite$/, `) (${i}).sqlite`)
    if (!fs.existsSync(path.join(root, next))) return next
  }
}

// SD-4: project.sqlite -> `project (replaced <YYYY-MM-DD HHMM>).sqlite`, the copy -> project.sqlite. Both files are kept. Refused for a copy that is newer or cannot be
// read, and while project.sqlite has a journal or WAL beside it (it would be applied to the wrong file). A failed second rename undoes the first.
// The library must be closed. Returns null when swapped, else the sentence to show.
export function swapCopyIn(root: string, fileName: string, keptName = keptNameFor(root)): string | null {
  if (!isSplitCopyName(fileName) || path.basename(fileName) !== fileName) return SPLIT_SWAP_FAILED('that file is not a copy of this library')
  const copy = readSplitVersion(root, fileName, false)
  if (!copy.readable) return SPLIT_SWAP_FAILED('the copy cannot be read')
  if (copy.made === 'newer') return SPLIT_SWAP_FAILED('the copy was made by a newer BlotStudio')
  const live = projectDbPath(root)
  for (const extra of ['-journal', '-wal']) if (fs.existsSync(`${live}${extra}`)) return SPLIT_SWAP_FAILED(`project.sqlite${extra} is beside project.sqlite`)
  const kept = path.join(root, keptName)
  try {
    renameImpl(live, kept)
  } catch (error) {
    return SPLIT_SWAP_FAILED(reasonOf(error))
  }
  try {
    renameImpl(path.join(root, fileName), live)
  } catch (error) {
    try {
      fs.renameSync(kept, live)
    } catch {
      return `The versions could not be swapped: ${reasonOf(error)}. project.sqlite is now named "${keptName}": rename it back to project.sqlite.`
    }
    return SPLIT_SWAP_FAILED(reasonOf(error))
  }
  return null
}

// SD-6: while a library is open, the copies already known (present at open, or already announced) are not announced again. Checked on window focus, at most
// once a minute (BS_SPLIT_CHECK_MIN_MS overrides, for tests), by a directory listing (a new name's 16-byte header is read once).
let watched: { root: string; known: Set<string>; lastCheck: number } | null = null

export function watchSplitCopies(root: string): void {
  watched = { root, known: new Set(listSplitCopies(root).map((c) => c.name)), lastCheck: Date.now() }
}

export function stopWatchingSplitCopies(): void {
  watched = null
}

export async function newSplitCopiesOnFocus(root: string): Promise<string[]> {
  if (!watched || watched.root !== root) watchSplitCopies(root)
  const w = watched!
  const minMs = Number(process.env['BS_SPLIT_CHECK_MIN_MS'] ?? 60_000)
  if (Date.now() - w.lastCheck < minMs) return []
  w.lastCheck = Date.now()
  const fresh = listSplitCopies(root).filter((c) => !w.known.has(c.name))
  if (fresh.length === 0) return []
  for (const c of fresh) w.known.add(c.name)
  const settings = await readSettings()
  const list = settings.splitCopiesDismissed[path.resolve(root)]
  return fresh.filter((c) => !dismissalMatches(list, c)).map((c) => c.name)
}

// SD-2: the library waiting for the dialog's answer (nothing is open meanwhile), with the report the dialog shows
let held: { root: string; report: LibrarySplitReport } | null = null

// true = the library has copies the user has not dismissed: it is held (not opened) and the dialog shows
export async function holdForSplit(root: string): Promise<boolean> {
  if ((await undismissedCopies(root)).length === 0) return false
  held = { root, report: buildSplitReport(root) }
  return true
}

export function heldSplit(): { root: string; report: LibrarySplitReport } | null {
  return held
}

export function releaseHeldSplit(): void {
  held = null
}
