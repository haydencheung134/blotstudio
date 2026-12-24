// Prompt 257 (spec Rev 319 OC-1..OC-3, OC-9, OC-10) - the open-note. While this computer holds a library it keeps `.blotstudio-open-<COMPUTER>.json` in the library
// folder (one file per computer: a sync app never makes conflict copies of one shared note). Written after the open succeeds, its heartbeat refreshed every minute
// while held, its fingerprint (size + SHA-256 of project.sqlite) written at release (clean quit, switching library, the tutorial or a review package taking the
// window, an auto-release); Prompt 259 (Y-1): the released note then stays in the folder until this computer takes the library again. Always written to a temp file and renamed, so a sync app never reads half a note. Never for a review package or the tutorial
// sample (their opens do not take a note). A note that cannot be written leaves the library open; the main log says why.
// Before a library opens, the OTHER computers' notes are read (OC-2, OC-3): a heartbeat newer than 3 min = fresh (asks first; a heartbeat in the future counts as
// fresh, `last active just now`); older = released (never blocks, left in place); an unreadable note is ignored and named in the main log;
// this computer's own note (left by a crash) is simply replaced.
// Test-only switches (OC-10), read only when set, next to BS_SPLIT_CHECK_MIN_MS (splitCopies.ts):
//   BS_OPEN_NOTE_COMPUTER      this computer's name (a second "computer" in one test); default os.hostname()
//   BS_OPEN_NOTE_HEARTBEAT_MS  heartbeat interval; default 60000
//   BS_OPEN_NOTE_STALE_MS      a heartbeat older than this is released; default 180000
//   BS_OPEN_NOTE_CHECK_MIN_MS  the `Also open on` banner's focus check limit; default 60000
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { isOpenNoteName, OPEN_NOTE_FORMAT, openNoteFileName, type OpenElsewhereReport, type OpenNote } from '../../shared/libraryOpenNote'

const envMs = (name: string, fallback: number): number => {
  const raw = process.env[name]
  if (raw === undefined || raw === '') return fallback
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0 ? n : fallback
}
export const heartbeatMs = (): number => envMs('BS_OPEN_NOTE_HEARTBEAT_MS', 60_000)
export const staleMs = (): number => envMs('BS_OPEN_NOTE_STALE_MS', 180_000)
const checkMinMs = (): number => envMs('BS_OPEN_NOTE_CHECK_MIN_MS', 60_000)

export function thisComputer(): string {
  const override = process.env['BS_OPEN_NOTE_COMPUTER']
  return override && override.trim() ? override.trim() : os.hostname()
}

export function ownNoteName(): string {
  return openNoteFileName(thisComputer())
}

let appVersion = process.env['npm_package_version'] ?? 'unknown'
export function setOpenNoteAppVersion(version: string): void {
  appVersion = version
}

function log(message: string): void {
  console.error(`[BlotStudio] open-note: ${message}`)
}

// temp file, then rename (a sync app never sees half a note)
function writeNoteFile(file: string, note: OpenNote): void {
  const temp = `${file}.tmp-${process.pid}`
  try {
    fs.writeFileSync(temp, JSON.stringify(note, null, 2), 'utf8')
    fs.renameSync(temp, file)
  } catch (error) {
    try {
      fs.rmSync(temp, { force: true })
    } catch {
      // nothing more to do
    }
    throw error
  }
}

export function fingerprintOf(dbFile: string): { size: number; sha256: string } | null {
  let fd: number | null = null
  try {
    fd = fs.openSync(dbFile, 'r')
    const hash = crypto.createHash('sha256')
    const buf = Buffer.alloc(1 << 20)
    let size = 0
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, null)
      if (n <= 0) break
      hash.update(buf.subarray(0, n))
      size += n
    }
    return { size, sha256: hash.digest('hex') }
  } catch {
    return null
  } finally {
    if (fd !== null) fs.closeSync(fd)
  }
}

// ---------------------------------------------------------------- this computer's note
interface Held {
  root: string
  file: string
  note: OpenNote
  timer: ReturnType<typeof setInterval> | null
}
let held: Held | null = null

function refresh(): void {
  if (!held) return
  held.note = { ...held.note, heartbeatAt: new Date().toISOString() }
  try {
    writeNoteFile(held.file, held.note)
  } catch (error) {
    log(`the heartbeat could not be written to ${held.file}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

// OC-1: after the library opened. A failure is logged, never shown (the library stays open).
export function takeOpenNote(root: string): boolean {
  // never two at once: the same library's note is overwritten below; another library's note is released and left there (Y-1)
  const sameRoot = held !== null && path.resolve(held.root).toLowerCase() === path.resolve(root).toLowerCase()
  releaseOpenNote(sameRoot ? { fingerprint: false } : {})
  const now = new Date().toISOString()
  const file = path.join(root, ownNoteName())
  const note: OpenNote = { format: OPEN_NOTE_FORMAT, computer: thisComputer(), openedAt: now, appVersion, heartbeatAt: now, saves: 0, lastSaveAt: null, fingerprint: null }
  try {
    writeNoteFile(file, note)
  } catch (error) {
    log(`the note could not be written to ${file}, so other computers will not see that this library is open: ${error instanceof Error ? error.message : String(error)}`)
    return false
  }
  const timer = setInterval(refresh, Math.max(50, heartbeatMs()))
  timer.unref?.()
  held = { root, file, note, timer }
  return true
}

// a committed write to project.sqlite (mutate.ts): counted; the note carries it from the next heartbeat on
export function countOpenNoteSave(): void {
  if (!held) return
  held.note = { ...held.note, saves: held.note.saves + 1, lastSaveAt: new Date().toISOString() }
}

export function heldOpenNote(): { root: string; file: string; note: OpenNote } | null {
  return held ? { root: held.root, file: held.file, note: held.note } : null
}

// Prompt 258 (OC-4) kept the final note 10 s and then removed it. Prompt 259 (Y-1): the released note (with the fingerprint) stays in the library folder until this
// computer takes the library again (takeOpenNote overwrites it with a held note); the same at a clean quit and when switching library. A released note never blocks
// anyone and never counts as fresh; another computer opening later reads it for `Waiting for OneDrive…` (OC-7). Nothing removes it, at any age.

// release: the heartbeat stops; with `fingerprint` (the default; project.sqlite closed first) the fingerprint is written into the note, which is then left in the
// folder as the released note. `fingerprint: false` only stops the heartbeat (the caller writes the same note again at once). Returns the fingerprint (null = none).
export function releaseOpenNote(options: { fingerprint?: boolean } = {}): { size: number; sha256: string } | null {
  const h = held
  if (!h) return null
  held = null
  if (h.timer) clearInterval(h.timer)
  if (options.fingerprint === false) return null
  const fingerprint = fingerprintOf(path.join(h.root, 'project.sqlite'))
  try {
    writeNoteFile(h.file, { ...h.note, heartbeatAt: new Date().toISOString(), fingerprint })
  } catch (error) {
    log(`the release could not be written to ${h.file}: ${error instanceof Error ? error.message : String(error)}`)
  }
  return fingerprint
}

// ---------------------------------------------------------------- the other computers' notes
export interface OtherNote {
  fileName: string
  note: OpenNote
  fresh: boolean
  minutesAgo: number | null // null = just now (under a minute, or in the future)
}

function parseNote(text: string): OpenNote | null {
  let v: unknown
  try {
    v = JSON.parse(text)
  } catch {
    return null
  }
  if (v === null || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  if (typeof o['computer'] !== 'string' || !o['computer'] || typeof o['heartbeatAt'] !== 'string' || Number.isNaN(Date.parse(o['heartbeatAt']))) return null
  const openedAt = typeof o['openedAt'] === 'string' && !Number.isNaN(Date.parse(o['openedAt'])) ? o['openedAt'] : o['heartbeatAt']
  const fp = o['fingerprint'] as Record<string, unknown> | null | undefined
  return {
    format: typeof o['format'] === 'number' ? o['format'] : OPEN_NOTE_FORMAT,
    computer: o['computer'],
    openedAt,
    appVersion: typeof o['appVersion'] === 'string' ? o['appVersion'] : 'unknown',
    heartbeatAt: o['heartbeatAt'],
    saves: typeof o['saves'] === 'number' ? o['saves'] : 0,
    lastSaveAt: typeof o['lastSaveAt'] === 'string' ? o['lastSaveAt'] : null,
    fingerprint: fp && typeof fp === 'object' && typeof fp['size'] === 'number' && typeof fp['sha256'] === 'string' ? { size: fp['size'], sha256: fp['sha256'] } : null
  }
}

// every other computer's readable note (this computer's own is left out: replaced at open without a word); unreadable notes are logged and ignored
export function readOtherNotes(root: string, now = Date.now()): OtherNote[] {
  let names: string[]
  try {
    names = fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isFile() && isOpenNoteName(e.name)).map((e) => e.name)
  } catch {
    return []
  }
  const own = ownNoteName().toLowerCase()
  const out: OtherNote[] = []
  for (const name of names.sort((a, b) => a.localeCompare(b))) {
    if (name.toLowerCase() === own) continue
    let note: OpenNote | null
    try {
      note = parseNote(fs.readFileSync(path.join(root, name), 'utf8'))
    } catch {
      note = null
    }
    if (!note) {
      log(`ignored an unreadable note: ${path.join(root, name)}`)
      continue
    }
    const age = now - Date.parse(note.heartbeatAt)
    const fresh = age < staleMs() && note.fingerprint === null // a heartbeat in the future (another clock) counts as fresh; Prompt 258: a note with a fingerprint is released
    out.push({ fileName: name, note, fresh, minutesAgo: age < 60_000 ? null : Math.floor(age / 60_000) })
  }
  return out
}

// the freshest other computer's fresh note (null = none: the library opens without asking)
export function freshOtherNote(root: string, now = Date.now()): OtherNote | null {
  const fresh = readOtherNotes(root, now).filter((n) => n.fresh)
  fresh.sort((a, b) => Date.parse(b.note.heartbeatAt) - Date.parse(a.note.heartbeatAt))
  return fresh[0] ?? null
}

export function openElsewhereReport(root: string, other: OtherNote): OpenElsewhereReport {
  return { libraryPath: root, libraryName: path.basename(root), computer: other.note.computer, openedAt: other.note.openedAt, minutesAgo: other.minutesAgo }
}

// ---------------------------------------------------------------- OC-2: the library held for the warning
let heldForNote: OpenElsewhereReport | null = null

// true = another computer's note is fresh: the library is held (not opened) and the warning shows
export function holdForOpenNote(root: string): boolean {
  const other = freshOtherNote(root)
  heldForNote = other ? openElsewhereReport(root, other) : null
  return heldForNote !== null
}

export function heldOpenElsewhere(): OpenElsewhereReport | null {
  return heldForNote
}

export function releaseHeldOpenElsewhere(): void {
  heldForNote = null
}

// the banner while open: another computer's fresh note, checked on window focus at most once a minute (`force`: at once, when the shell first shows)
let lastBannerCheck = 0
export function otherComputerOnFocus(root: string, force: boolean): { checked: boolean; computer: string | null } {
  if (!force && Date.now() - lastBannerCheck < checkMinMs()) return { checked: false, computer: null }
  lastBannerCheck = Date.now()
  return { checked: true, computer: freshOtherNote(root)?.note.computer ?? null }
}
