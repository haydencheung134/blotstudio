// Prompt 258 (spec Rev 319 OC-4..OC-10) - auto-release, on SYNTHETIC libraries in a temp folder (never a user's). Runs under Electron (better-sqlite3), no window.
//   npm run verify -- --lane 258 --only auto-release-db --timeout 300
// Plain logic: the setting's values (Off, 2-30 min, anything else = 5 min), the clock (idle from the last edit, Off never, minimised for 1 min, a write in progress,
// a drag or a typed-input dialog postpones), the wait for OneDrive (a newer save elsewhere: released note with a fingerprint / note still held; tolerance), the
// changed-while-paused test. Then the real controller with short test times: idle -> released (project.sqlite closed: it can be renamed; the IPC gate holds new
// calls), the final note carries the fingerprint, the save counter and the last save and stays (Prompt 259, Y-1); an edit restarts the clock, and so does the
// renderer's report of a click, key press or scroll (Y-2; mouse moves are never reported); a direct write
// (background work) does not; a write in progress (a gated call running) and the renderer's busy postpone it; sleep releases at once; Off never releases; the
// re-take opens the library again and writes the note; a file changed while paused is reported (the waiting writes are refused, reads go on); the wait at open
// holds the library until the file matches.
import { app, powerMonitor } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { createBlankPanel } from '../src/main/db/figurePanelRepository'
import { fetchLibraryStatus, openLibrary, resolveSyncWait } from '../src/main/library/libraryActions'
import { closeProject, getProjectDb, isProjectOpen, isProjectPaused } from '../src/main/project/currentProject'
import { fingerprintOf, heldOpenNote } from '../src/main/library/openNote'
import { autoReleaseSnapshot, isPaused, noteUserActivity, retake, setRendererBusy, startAutoRelease } from '../src/main/library/autoRelease'
import { gateHandler, inFlightCalls, isGateClosed, RELOAD_REFUSED_MESSAGE, waitingCalls } from '../src/main/library/libraryPause'
import {
  DEFAULT_RELEASE_IDLE_MINUTES,
  RELEASE_IDLE_CHOICES,
  changedSinceRelease,
  normalizeReleaseIdleMinutes,
  releaseDue,
  releaseIdleMs,
  syncWaitFor,
  type ReleaseClockState
} from '../src/shared/autoRelease'
import { DEFAULT_SETTINGS } from '../src/shared/appSettingsTypes'
import { openNoteFileName, type OpenNote } from '../src/shared/libraryOpenNote'

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-258-release-'))
app.setPath('userData', path.join(TMP, 'userData'))
process.env['BS_OPEN_NOTE_COMPUTER'] = 'THIS-PC'
process.env['BS_OPEN_NOTE_HEARTBEAT_MS'] = '200'
process.env['BS_AUTO_RELEASE'] = 'on'
process.env['BS_AUTO_RELEASE_IDLE_MS'] = '1200'
process.env['BS_AUTO_RELEASE_TICK_MS'] = '50'
process.env['BS_SYNC_WAIT_CHECK_MS'] = '300'
const OWN = openNoteFileName('THIS-PC')

let checks = 0
function assert(condition: unknown, message: string, detail = ''): asserts condition {
  checks++
  if (!condition) throw new Error(`FAIL: ${message}${detail ? `: ${detail}` : ''}`)
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
async function until(cond: () => boolean, ms: number): Promise<boolean> {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    if (cond()) return true
    await sleep(25)
  }
  return cond()
}
const readNote = (file: string): OpenNote => JSON.parse(fs.readFileSync(file, 'utf8')) as OpenNote

function makeLibrary(name: string): string {
  const root = path.join(TMP, name)
  fs.mkdirSync(root, { recursive: true })
  openOrCreateProjectDatabase(root, { backup: false }).close()
  return root
}

function writeSettingsFile(minutes: unknown): void {
  const file = path.join(TMP, 'userData', 'settings.json')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const current = fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>) : {}
  fs.writeFileSync(file, JSON.stringify({ ...current, releaseWhenIdleMinutes: minutes }), 'utf8')
}

// renaming project.sqlite away and back: proves no handle is open (Windows refuses to rename an open file)
function canRename(file: string): boolean {
  try {
    fs.renameSync(file, `${file}.moved`)
    fs.renameSync(`${file}.moved`, file)
    return true
  } catch {
    return false
  }
}

// the main log stays readable but quiet
const logged: string[] = []
const realError = console.error
console.error = (...args: unknown[]): void => {
  logged.push(args.map(String).join(' '))
}

function plainLogic(): void {
  // the setting
  assert(RELEASE_IDLE_CHOICES.map((c) => c.label).join('|') === 'Off|2 min|5 min|10 min|15 min|30 min', 'the six choices in order')
  assert(DEFAULT_RELEASE_IDLE_MINUTES === 5 && DEFAULT_SETTINGS.releaseWhenIdleMinutes === 5, 'default 5 min (and in the default settings)')
  for (const c of RELEASE_IDLE_CHOICES) assert(normalizeReleaseIdleMinutes(c.minutes) === c.minutes, `a listed value is kept: ${c.label}`)
  for (const bad of [undefined, null, 1, 7, -5, '5', 'Off', 2.5, NaN]) assert(normalizeReleaseIdleMinutes(bad) === 5, `anything else is 5 min: ${String(bad)}`)
  assert(releaseIdleMs(0) === null && releaseIdleMs(2) === 120_000 && releaseIdleMs(5) === 300_000 && releaseIdleMs(10) === 600_000 && releaseIdleMs(15) === 900_000 && releaseIdleMs(30) === 1_800_000, 'each value in ms; Off = null')

  // the clock
  const base: ReleaseClockState = { now: 1_000_000, idleMs: 300_000, minimisedMs: 60_000, lastEditAt: 1_000_000, minimisedSince: null, held: true, busy: false, inFlight: 0 }
  assert(releaseDue({ ...base, now: base.lastEditAt + 299_999 }) === null, 'idle: not before the time since the last edit')
  assert(releaseDue({ ...base, now: base.lastEditAt + 300_000 }) === 'idle', 'idle: at the time since the last edit')
  for (const c of RELEASE_IDLE_CHOICES) {
    const ms = releaseIdleMs(c.minutes)
    const at = releaseDue({ ...base, idleMs: ms, now: base.lastEditAt + (ms ?? 0) })
    const before = releaseDue({ ...base, idleMs: ms, now: base.lastEditAt + (ms ?? 0) - 1 })
    assert(c.minutes === 0 ? at === null : at === 'idle' && before === null, `the clock with ${c.label}`)
  }
  assert(releaseDue({ ...base, idleMs: null, now: base.now + 1e9, minimisedSince: base.now }) === null, 'Off never releases (not idle, not minimised)')
  assert(releaseDue({ ...base, now: base.now + 59_999, minimisedSince: base.now }) === null && releaseDue({ ...base, now: base.now + 60_000, minimisedSince: base.now }) === 'minimised', 'minimised for 1 min releases')
  assert(releaseDue({ ...base, now: base.now + 1e9, inFlight: 1 }) === null, 'a write in progress postpones')
  assert(releaseDue({ ...base, now: base.now + 1e9, busy: true }) === null, 'a drag or a typed-input dialog postpones')
  assert(releaseDue({ ...base, now: base.now + 1e9, held: false }) === null, 'nothing held (tutorial, review package, already paused): never')

  // the wait for OneDrive
  const local = { size: 100, mtimeMs: Date.parse('2026-12-19T10:00:00Z'), sha256: () => 'aaa' }
  const later = '2026-12-19T10:05:00.000Z'
  assert(syncWaitFor(local, [{ computer: 'PC2', lastSaveAt: later, fingerprint: { size: 120, sha256: 'bbb' } }])?.computer === 'PC2', 'released note, newer save, other fingerprint: wait')
  assert(syncWaitFor(local, [{ computer: 'PC2', lastSaveAt: later, fingerprint: { size: 100, sha256: 'aaa' } }]) === null, 'released note whose fingerprint the local file matches: open')
  assert(syncWaitFor(local, [{ computer: 'PC2', lastSaveAt: '2026-12-19T09:59:00Z', fingerprint: { size: 120, sha256: 'bbb' } }]) === null, 'a save older than the local file: open (never waits for an older copy)')
  assert(syncWaitFor(local, [{ computer: 'PC2', lastSaveAt: '2026-12-19T10:00:01.500Z', fingerprint: null }]) === null, 'within the 2 s tolerance: open')
  assert(syncWaitFor(local, [{ computer: 'PC2', lastSaveAt: later, fingerprint: null }])?.savedAt === later, 'a note still held with a newer save: wait')
  assert(syncWaitFor(local, [{ computer: 'PC2', lastSaveAt: null, fingerprint: null }]) === null, 'no save on the other computer: open')
  const two = syncWaitFor(local, [{ computer: 'PC2', lastSaveAt: later, fingerprint: null }, { computer: 'PC3', lastSaveAt: '2026-12-19T10:09:00Z', fingerprint: null }])
  assert(two?.computer === 'PC3', 'several: the newest save is named')
  let shaAsked = 0
  syncWaitFor({ ...local, sha256: () => (shaAsked++, 'aaa') }, [{ computer: 'PC2', lastSaveAt: '2026-12-19T09:00:00Z', fingerprint: { size: 1, sha256: 'x' } }])
  assert(shaAsked === 0, 'the SHA-256 is read only when a newer save needs it')

  // changed while paused
  const fp = { size: 100, mtimeMs: 5000, sha256: 'aaa' }
  assert(!changedSinceRelease(fp, { size: 100, mtimeMs: 5000, sha256: () => 'aaa' }), 'same size, time and SHA-256: unchanged')
  assert(changedSinceRelease(fp, { size: 101, mtimeMs: 5000, sha256: () => 'aaa' }) && changedSinceRelease(fp, { size: 100, mtimeMs: 9000, sha256: () => 'aaa' }) && changedSinceRelease(fp, { size: 100, mtimeMs: 5000, sha256: () => 'bbb' }), 'size, time or SHA-256 differ: changed')
}

async function gateLogic(): Promise<void> {
  // a call in progress is counted; a closed gate holds new calls; a re-take that reloads refuses the waiting writes, the reads go on
  let release: () => void = () => undefined
  const slow = gateHandler(false, () => new Promise<string>((r) => (release = () => r('done'))))
  const p = slow()
  await sleep(10)
  assert(inFlightCalls() === 1, 'a call in progress is counted')
  release()
  assert((await p) === 'done' && inFlightCalls() === 0, 'and uncounted when it ends')
}

async function controller(): Promise<void> {
  writeSettingsFile(5)
  const lib = makeLibrary('Library A')
  const dbFile = path.join(lib, 'project.sqlite')
  const ownFile = path.join(lib, OWN)
  const r = await openLibrary(lib)
  assert(r.ok && isProjectOpen() && !!heldOpenNote(), 'library A opens and its note is held')
  startAutoRelease()
  powerMonitor.on('suspend', () => undefined) // (the controller's listener is registered; this keeps the emitter quiet in a test without sleep)
  assert(autoReleaseSnapshot().idleMs === 1200, 'the test idle time applies (setting 5 min, BS_AUTO_RELEASE_IDLE_MS)', JSON.stringify(autoReleaseSnapshot()))

  // edits restart the clock: an edit every 400 ms for 2 s keeps it held
  for (let i = 0; i < 5; i++) {
    createBlankPanel(getProjectDb(), { parentId: null, title: `Figure ${i}`, numLanes: 2, notes: '', tagNames: [] })
    await sleep(400)
  }
  assert(!isPaused() && isProjectOpen() && !isProjectPaused(), 'edits restart the idle clock (held for 2 s with an edit every 400 ms)')
  // background work (a direct write, not through mutate) is not an edit
  const t0 = Date.now()
  await sleep(500)
  getProjectDb().prepare('UPDATE images SET display_migrated = display_migrated').run()
  assert(await until(() => isPaused(), 3000), 'idle -> released')
  const took = Date.now() - t0
  assert(took < 1200 + 900, 'a direct write (background work) did not restart the clock', `${took} ms`)
  assert(isProjectPaused() && isGateClosed(), 'project.sqlite closed, the gate holds new calls')
  assert(canRename(dbFile), 'no database handle open: project.sqlite can be renamed')
  const final = readNote(ownFile)
  const fp = fingerprintOf(dbFile)
  assert(final.fingerprint !== null && final.fingerprint.size === fp?.size && final.fingerprint.sha256 === fp?.sha256, 'the final note carries the fingerprint (size + SHA-256)', JSON.stringify(final.fingerprint))
  assert(final.saves >= 5 && final.lastSaveAt !== null, 'the final note carries the save counter and the last save', `${final.saves} ${final.lastSaveAt}`)
  await sleep(1500)
  assert(fs.existsSync(ownFile) && readNote(ownFile).fingerprint?.sha256 === fp?.sha256, 'Y-1: the released note stays in the folder with its fingerprint (no removal after a delay)')
  assert(!heldOpenNote(), 'no note held while paused')
  const status = await fetchLibraryStatus()
  assert(status.isOpen && status.currentPath === lib, 'the library still counts as open (the window keeps its views)')

  // a call made while paused waits; the re-take lets it run
  let ran = false
  const read = gateHandler(false, () => (ran = true))
  const waiting = read()
  await sleep(100)
  assert(!ran && waitingCalls() === 1, 'a call made while paused waits')
  const back = await retake({})
  assert(back.kind === 'done' && !back.reloaded, 're-take: done, unchanged', JSON.stringify(back))
  await waiting
  assert(ran && isProjectOpen() && !isProjectPaused() && !isGateClosed(), 'the waiting call ran after the re-take; the library is open again')
  assert(fs.existsSync(ownFile) && readNote(ownFile).fingerprint === null && !!heldOpenNote(), 'the re-take overwrites the released note with a held note')

  // Y-2: the renderer's activity report (a click, key press or scroll) restarts the clock as an edit does
  for (let i = 0; i < 5; i++) {
    noteUserActivity()
    await sleep(400)
  }
  assert(!isPaused() && autoReleaseSnapshot().idleForMs < 1200, 'Y-2: activity every 400 ms keeps it held for 2 s')
  assert(await until(() => isPaused(), 3000), 'Y-2: no activity: idle -> released')
  await retake({})

  // a write in progress postpones the release
  let finish: () => void = () => undefined
  const longWrite = gateHandler(true, () => new Promise<void>((r) => (finish = r)))
  const writing = longWrite()
  await sleep(1800)
  assert(!isPaused(), 'a write in progress postpones the release')
  finish()
  await writing
  // a drag / typed-input dialog postpones it; when it ends the clock starts again
  setRendererBusy(true)
  await sleep(1600)
  assert(!isPaused(), 'the renderer busy (drag, typed-input dialog) postpones the release')
  setRendererBusy(false)
  await sleep(700)
  assert(!isPaused(), 'the clock starts again when the dialog closes')
  assert(await until(() => isPaused(), 2500), 'then idle -> released')
  await retake({})

  // sleep releases at once
  powerMonitor.emit('suspend')
  assert(await until(() => isPaused(), 1000), 'sleep releases at once', JSON.stringify(autoReleaseSnapshot()))
  assert(autoReleaseSnapshot().reason === 'sleep', 'the reason is sleep')

  // changed while paused: the waiting writes are refused, the reads go on; reported as reloaded
  const second = openOrCreateProjectDatabase(lib, { backup: false })
  createBlankPanel(second, { parentId: null, title: 'From the other computer', numLanes: 2, notes: '', tagNames: [] })
  second.close()
  const w = gateHandler(true, () => 'written')
  const rd = gateHandler(false, () => 'read')
  const wP = w().then(
    () => 'ran',
    (e: unknown) => (e instanceof Error ? e.message : String(e))
  )
  const rP = rd()
  await sleep(50)
  const changed = await retake({})
  assert(changed.kind === 'done' && changed.reloaded, 'a file changed while paused: reloaded', JSON.stringify(changed))
  assert((await wP) === RELOAD_REFUSED_MESSAGE && (await rP) === 'read', 'the write that waited is refused, the read goes on')
  const titles = (getProjectDb().prepare('SELECT name FROM filesystem_items').all() as Array<{ name: string }>).map((x) => x.name)
  assert(titles.includes('From the other computer'), 'the reopened library holds the other computer\'s change')

  // the wait for OneDrive at re-take: a released note from PC2 with a newer save and a fingerprint this file does not match
  powerMonitor.emit('suspend')
  assert(await until(() => isPaused(), 1000), 'released again (sleep)')
  const newer = new Date(Date.now() + 60_000).toISOString()
  const pc2 = path.join(lib, openNoteFileName('PC2'))
  const pc2Note: OpenNote = { format: 1, computer: 'PC2', openedAt: newer, appVersion: '0.3.1', heartbeatAt: newer, saves: 3, lastSaveAt: newer, fingerprint: { size: 1, sha256: 'not-this-file' } }
  fs.writeFileSync(pc2, JSON.stringify(pc2Note), 'utf8')
  const waitR = await retake({})
  assert(waitR.kind === 'waiting' && waitR.computer === 'PC2' && waitR.savedAt === newer && waitR.checkEveryMs === 300, 'Waiting for OneDrive: the other computer and its save time', JSON.stringify(waitR))
  assert(isPaused(), 'still paused while waiting')
  const localFp = fingerprintOf(dbFile)!
  fs.writeFileSync(pc2, JSON.stringify({ ...pc2Note, fingerprint: localFp }), 'utf8') // the file "arrived": it matches the note
  const goOn = await retake({})
  assert(goOn.kind === 'done', 'when the local file matches, the re-take goes on', JSON.stringify(goOn))
  // a fresh held note from PC2: the warning first
  powerMonitor.emit('suspend')
  await until(() => isPaused(), 1000)
  fs.writeFileSync(pc2, JSON.stringify({ ...pc2Note, heartbeatAt: new Date().toISOString(), lastSaveAt: null, fingerprint: null }), 'utf8')
  const warn = await retake({})
  assert(warn.kind === 'openElsewhere' && warn.report.computer === 'PC2', 'another computer\'s fresh note: the warning first', JSON.stringify(warn))
  const anyway = await retake({ openAnyway: true })
  assert(anyway.kind === 'done', '`Open anyway` re-takes')
  fs.rmSync(pc2, { force: true })

  // Off never releases (the setting is read on the clock's next look)
  writeSettingsFile(0)
  await sleep(300)
  assert(autoReleaseSnapshot().idleMs === null, 'Off: no idle time')
  await sleep(1800)
  assert(!isPaused(), 'Off never releases')
  powerMonitor.emit('suspend')
  await sleep(300)
  assert(!isPaused(), 'Off: not even at sleep')
  writeSettingsFile(5)

  // the wait at a normal open (after the warning): the library is held until the file matches
  closeProject()
  const libB = makeLibrary('Library B')
  const pcB = path.join(libB, openNoteFileName('PC2'))
  fs.writeFileSync(pcB, JSON.stringify({ ...pc2Note, fingerprint: { size: 1, sha256: 'other' } }), 'utf8')
  const rb = await openLibrary(libB)
  const sb = await fetchLibraryStatus()
  assert(!rb.ok && rb.syncWait === true && !sb.isOpen && sb.syncWait?.computer === 'PC2', 'at open: held for `Waiting for OneDrive…`', JSON.stringify(rb))
  const still = await resolveSyncWait('check')
  assert(still.ok && !still.status.isOpen && !!still.status.syncWait, 'check: still waiting')
  fs.writeFileSync(pcB, JSON.stringify({ ...pc2Note, fingerprint: fingerprintOf(path.join(libB, 'project.sqlite')) }), 'utf8')
  const opened = await resolveSyncWait('check')
  assert(opened.ok && opened.status.isOpen && opened.status.currentPath === libB, 'check: opens by itself when the file matches')
  closeProject()
  fs.writeFileSync(pcB, JSON.stringify({ ...pc2Note, fingerprint: { size: 1, sha256: 'other' } }), 'utf8')
  await openLibrary(libB)
  const cancelled = await resolveSyncWait('cancel')
  assert(cancelled.ok && !cancelled.status.isOpen && !cancelled.status.syncWait, '`Cancel`: the chooser')
  await openLibrary(libB)
  const anyCopy = await resolveSyncWait('open')
  assert(anyCopy.ok && anyCopy.status.isOpen, '`Open this copy anyway` opens it as it is')
}

async function run(): Promise<void> {
  plainLogic()
  await gateLogic()
  await controller()
}

async function main(): Promise<void> {
  let failed: string | null = null
  try {
    await run()
  } catch (error) {
    failed = error instanceof Error ? error.message : String(error)
  }
  try {
    closeProject()
  } catch {
    // already closed
  }
  console.error = realError
  if (failed) {
    console.log(failed)
    console.log(logged.filter((l) => l.includes('auto-release') || l.includes('open-note')).slice(-10).join('\n'))
  }
  console.log(failed ? `verify-auto-release-db: FAILED after ${checks} checks` : `verify-auto-release-db: all ${checks} checks passed`)
  try {
    fs.rmSync(TMP, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failed ? 1 : 0)
}

void app.whenReady().then(main)
