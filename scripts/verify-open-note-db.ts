// Prompt 257 (spec Rev 319 OC-1..OC-3, OC-10, RS-5) - the open-note, on SYNTHETIC libraries in a temp folder (never a user's). Runs under Electron (better-sqlite3).
//   npm run verify -- --lane 257 --only open-note-db --timeout 300
// Checks: the note is written at open with its fields (and no user name or path), by a temp file renamed into place; the heartbeat advances and carries the save
// counter; at release the fingerprint (size + SHA-256 of project.sqlite) is written and the note left in the folder (Prompt 259, Y-1: close, quit, a switch to
// another library; a later take overwrites it with a held note; another computer opening later reads it, is not warned and waits for OneDrive when the fingerprint
// does not match its file; nothing removes it); no note for a
// review package's or the tutorial's direct open, nor for a copy read read-only; a note that cannot be written leaves the library open; this computer's own stale
// note is replaced; another computer's fresh note holds the library (Cancel lets it go, Open anyway opens it and writes this computer's note), also in the launch
// flow and after the split dialog; a stale note never blocks; a heartbeat in the future is fresh (`just now`); an unreadable note is ignored and logged; split
// detection, Storage sizes and the would-be-committed list never take a note; the originals sweep guard says no while another computer's note is fresh.
import { app } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openOrCreateProjectDatabase, projectDbPath } from '../src/main/db/connection'
import { createBlankPanel } from '../src/main/db/figurePanelRepository'
import { fetchLibraryStatus, openLibrary, resolveOpenElsewhere, resolveSplit, resolveSyncWait } from '../src/main/library/libraryActions'
import { openRememberedLibrary } from '../src/main/library/libraryLaunch'
import { closeProject, getProjectDb, isProjectOpen, openProjectAt } from '../src/main/project/currentProject'
import { freshOtherNote, heldOpenNote, readOtherNotes, takeOpenNote } from '../src/main/library/openNote'
import { listSplitCopies, readSplitVersion } from '../src/main/library/splitCopies'
import { mayDeleteOriginals, sweepPausedByCopy } from '../src/main/storage/originalsGuard'
import { computeStorageUsage } from '../src/main/storage/storageUsage'
import { isSplitCopyName } from '../src/shared/librarySplit'
import { isOpenNoteName, lastActiveText, openElsewhereText, openNoteFileName, safeComputerName, type OpenNote } from '../src/shared/libraryOpenNote'
import { parseIgnore } from './helpers/wouldBeCommitted'

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-257-note-'))
app.setPath('userData', path.join(TMP, 'userData'))
process.env['BS_OPEN_NOTE_COMPUTER'] = 'THIS-PC'
process.env['BS_OPEN_NOTE_HEARTBEAT_MS'] = '200'
const OWN = '.blotstudio-open-THIS-PC.json'

let checks = 0
function assert(condition: unknown, message: string, detail = ''): asserts condition {
  checks++
  if (!condition) throw new Error(`FAIL: ${message}${detail ? `: ${detail}` : ''}`)
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const readNote = (file: string): OpenNote => JSON.parse(fs.readFileSync(file, 'utf8')) as OpenNote

function makeLibrary(name: string): string {
  const root = path.join(TMP, name)
  fs.mkdirSync(root, { recursive: true })
  openOrCreateProjectDatabase(root, { backup: false }).close()
  return root
}

function otherNote(root: string, computer: string, heartbeatAgoMs: number, extra: Partial<OpenNote> = {}): string {
  const hb = new Date(Date.now() - heartbeatAgoMs).toISOString()
  const note: OpenNote = { format: 1, computer, openedAt: new Date(Date.now() - 3_600_000).toISOString(), appVersion: '0.3.1', heartbeatAt: hb, saves: 4, lastSaveAt: hb, fingerprint: null, ...extra }
  const file = path.join(root, openNoteFileName(computer))
  fs.writeFileSync(file, JSON.stringify(note), 'utf8')
  return file
}

// capture the main log (console.error)
const logged: string[] = []
const realError = console.error
console.error = (...args: unknown[]): void => {
  logged.push(args.map(String).join(' '))
}

// record renames and read each note just before it is removed (the fingerprint written at release)
const renames: Array<[string, string]> = []
const removedNotes: OpenNote[] = []
const realRename = fs.renameSync
const realRm = fs.rmSync
;(fs as { renameSync: typeof fs.renameSync }).renameSync = (from, to) => {
  renames.push([String(from), String(to)])
  return realRename(from, to)
}
;(fs as { rmSync: typeof fs.rmSync }).rmSync = (p, opts) => {
  if (isOpenNoteName(path.basename(String(p))) && fs.existsSync(p) && fs.statSync(p).isFile()) {
    try {
      removedNotes.push(readNote(String(p)))
    } catch {
      // a broken note the test wrote itself
    }
  }
  return realRm(p, opts)
}

let exampleNote = ''

async function run(): Promise<void> {
  // names
  assert(safeComputerName('DESK TOP:1/ab?.') === 'DESK_TOP_1_ab', 'computer name made safe for a file name')
  assert(openNoteFileName('OTHER-PC') === '.blotstudio-open-OTHER-PC.json', 'the note file name')
  assert(isOpenNoteName('.blotstudio-open-OTHER-PC.json') && !isOpenNoteName('.blotstudio-open-OTHER-PC.json.tmp-12') && !isOpenNoteName('project.sqlite'), 'note names (a temp file is not a note)')
  assert(!isSplitCopyName('.blotstudio-open-OTHER-PC.json') && !isSplitCopyName(OWN), 'SD-1 never matches a note name')
  assert(openElsewhereText('OTHER-PC', '19 Dec 2026 10:00', 2) === 'OTHER-PC has had it open since 19 Dec 2026 10:00 (last active 2 min ago).', 'the warning sentence')
  assert(lastActiveText(null) === 'last active just now', '`just now`')

  // 1. OC-1: written at open, with its fields, by temp file + rename
  const lib = makeLibrary('Library A')
  const r1 = await openLibrary(lib)
  assert(r1.ok && isProjectOpen(), 'library A opens (no other note)')
  const ownFile = path.join(lib, OWN)
  assert(fs.existsSync(ownFile), 'this computer\'s note is written at open')
  const n1 = readNote(ownFile)
  assert(n1.format === 1 && n1.computer === 'THIS-PC' && typeof n1.appVersion === 'string' && n1.saves === 0 && n1.lastSaveAt === null && n1.fingerprint === null, 'note fields at open', JSON.stringify(n1))
  assert(!Number.isNaN(Date.parse(n1.openedAt)) && n1.heartbeatAt === n1.openedAt, 'open time and first heartbeat')
  const text = fs.readFileSync(ownFile, 'utf8')
  assert(!text.includes(os.userInfo().username) && !text.toLowerCase().includes(TMP.toLowerCase().replace(/\\/g, '\\\\')) && !text.includes('@'), 'no user name, path or email in the note')
  assert(renames.some(([from, to]) => to === ownFile && path.basename(from).startsWith(`${OWN}.tmp-`)), 'written as a temp file, then renamed into place')
  assert(!fs.readdirSync(lib).some((n) => n.includes('.tmp-')), 'no temp file left behind')

  // heartbeat advances and carries the save counter
  createBlankPanel(getProjectDb(), { parentId: null, title: 'Figure 1', numLanes: 2, notes: '', tagNames: [] })
  await sleep(700)
  const n2 = readNote(ownFile)
  assert(Date.parse(n2.heartbeatAt) > Date.parse(n1.heartbeatAt), 'the heartbeat advances')
  assert(n2.saves >= 1 && n2.lastSaveAt !== null && n2.openedAt === n1.openedAt, 'the save counter and last save time are carried', JSON.stringify(n2))

  // listing content never takes a note: split copies, Storage sizes, the would-be-committed list
  assert(listSplitCopies(lib).length === 0, 'split detection does not list the note as a copy')
  const usage = await computeStorageUsage(lib)
  assert(usage.database === fs.statSync(projectDbPath(lib)).size, 'Storage sizes: the database size leaves the note out')
  const ignoreRules = parseIgnore(fs.readFileSync(path.resolve('.gitignore'), 'utf8')).rules
  let ignored = false
  for (const r of ignoreRules) if (!r.dirOnly && r.re.test(`some library/${OWN}`)) ignored = !r.negate
  assert(ignored, 'the would-be-committed list (.gitignore) leaves a note out')
  assert(mayDeleteOriginals(lib).ok, 'the sweep guard: only this computer\'s note, deletion allowed')

  // 2. released at close (= a clean quit, before-quit's close): the fingerprint is written and the note stays (Prompt 259, Y-1)
  removedNotes.length = 0
  closeProject()
  assert(fs.existsSync(ownFile) && removedNotes.length === 0, 'the final note stays in the folder at close / quit')
  const released = readNote(ownFile)
  const bytes = fs.readFileSync(projectDbPath(lib))
  assert(released.fingerprint?.size === bytes.length && released.fingerprint.sha256 === crypto.createHash('sha256').update(bytes).digest('hex'), 'the fingerprint (size + SHA-256) is written at release', JSON.stringify(released.fingerprint))
  assert(released.saves >= 1 && released.lastSaveAt !== null, 'the released note keeps the save counter and the last save', JSON.stringify(released))
  assert(heldOpenNote() === null, 'nothing held after close')
  exampleNote = JSON.stringify({ ...released, computer: 'DESKTOP-EXAMPLE' })
  // a released note never blocks and never counts as fresh, at any age; it is not deleted by another computer opening
  process.env['BS_OPEN_NOTE_COMPUTER'] = 'SECOND-PC'
  assert(readOtherNotes(lib).some((n) => n.note.computer === 'THIS-PC' && !n.fresh) && freshOtherNote(lib) === null, 'another computer sees the released note: not fresh')
  assert(mayDeleteOriginals(lib).ok, 'a released note does not hold the sweep back')
  const r2 = await openLibrary(lib)
  assert(r2.ok && !r2.openElsewhere && !r2.syncWait && isProjectOpen(), 'a second computer opening later: not warned, opens (its file is the released version)')
  assert(fs.existsSync(ownFile) && readNote(ownFile).fingerprint?.sha256 === released.fingerprint?.sha256, 'the second computer leaves the released note alone')
  closeProject()
  const secondNote = path.join(lib, openNoteFileName('SECOND-PC'))
  assert(fs.existsSync(secondNote) && readNote(secondNote).fingerprint !== null, 'the second computer\'s own released note stays too')
  fs.rmSync(secondNote)
  // the second computer's file is not the released version (OneDrive has not brought it yet): `Waiting for OneDrive…`
  const lagging = makeLibrary('Library A lagging')
  fs.writeFileSync(path.join(lagging, OWN), JSON.stringify({ ...released, lastSaveAt: new Date(Date.now() + 60_000).toISOString() }), 'utf8')
  const rWait = await openLibrary(lagging)
  const sWait = await fetchLibraryStatus()
  assert(!rWait.ok && rWait.syncWait === true && !rWait.openElsewhere && sWait.syncWait?.computer === 'THIS-PC', 'a second computer whose file does not match the fingerprint: `Waiting for OneDrive…`, no warning', JSON.stringify(rWait))
  await resolveSyncWait('cancel')
  assert(fs.existsSync(path.join(lagging, OWN)), 'the old released note is only read, never deleted')
  process.env['BS_OPEN_NOTE_COMPUTER'] = 'THIS-PC'
  // a later take by this computer overwrites it with a held note
  const r2b = await openLibrary(lib)
  const retaken = readNote(ownFile)
  assert(r2b.ok && retaken.fingerprint === null && retaken.saves === 0 && Date.parse(retaken.openedAt) > Date.parse(released.openedAt), 'a later take overwrites the released note with a held note', JSON.stringify(retaken))
  closeProject()
  assert(readNote(ownFile).fingerprint !== null, 'released again at close')

  // a switch: taking another library's note releases the first one's (its final note stays)
  const libB = makeLibrary('Library B')
  assert(takeOpenNote(lib) && readNote(ownFile).fingerprint === null, 'a note for A')
  assert(takeOpenNote(libB) && readNote(ownFile).fingerprint !== null && fs.existsSync(path.join(libB, OWN)) && readNote(path.join(libB, OWN)).fingerprint === null, 'switching to B leaves A\'s final note (with its fingerprint) before B\'s is written')
  closeProject()
  const bReleased = fs.readFileSync(path.join(libB, OWN), 'utf8')
  assert((JSON.parse(bReleased) as OpenNote).fingerprint !== null, 'B\'s final note stays')

  // 3. not for a review package's or the tutorial sample's direct open, nor a copy read read-only (B's released note is left as it is)
  openProjectAt(libB, { viewOnly: true })
  assert(fs.readFileSync(path.join(libB, OWN), 'utf8') === bReleased && heldOpenNote() === null, 'no note for a view-only (review package) open')
  closeProject()
  openProjectAt(libB)
  assert(fs.readFileSync(path.join(libB, OWN), 'utf8') === bReleased && heldOpenNote() === null, 'no note for the tutorial sample\'s direct open')
  closeProject()
  fs.copyFileSync(projectDbPath(libB), path.join(libB, 'project-COPY.sqlite'))
  assert(readSplitVersion(libB, 'project-COPY.sqlite', false).readable && fs.readFileSync(path.join(libB, OWN), 'utf8') === bReleased && fs.readdirSync(libB).filter(isOpenNoteName).length === 1, 'no note for a copy read read-only')
  // Prompt 259 (Z-1): the Storage line's rule: a copy in the folder holds the clean-up back; without one it does not; another computer's fresh note alone does not show it
  assert(sweepPausedByCopy(libB) && !mayDeleteOriginals(libB).ok, 'Z-1: a project*.sqlite copy in the folder: clean-up paused (the line shows)')
  fs.rmSync(path.join(libB, 'project-COPY.sqlite'))
  assert(!sweepPausedByCopy(libB) && mayDeleteOriginals(libB).ok, 'Z-1: no copy: not paused (no line)')
  const freshB = otherNote(libB, 'OTHER-PC', 10_000)
  assert(!sweepPausedByCopy(libB) && !mayDeleteOriginals(libB).ok, 'Z-1: another computer\'s fresh note alone: the sweep waits, but no copy line')
  fs.rmSync(freshB)

  // 4. a note that cannot be written: the library still opens, no dialog, the main log says why
  fs.rmSync(path.join(libB, OWN)) // (B's released note, Y-1)
  fs.mkdirSync(path.join(libB, OWN)) // a folder in the note's place
  logged.length = 0
  const r4 = await openLibrary(libB)
  assert(r4.ok && isProjectOpen() && heldOpenNote() === null, 'the library opens without a note')
  assert(logged.some((l) => l.includes('open-note') && l.includes('could not be written')), 'the main log says the note could not be written')
  closeProject()
  fs.rmdirSync(path.join(libB, OWN))

  // 5. this computer's own stale note (a crash) is replaced without a word
  const crashed = otherNote(lib, 'THIS-PC', 30 * 60_000)
  const r5 = await openLibrary(lib)
  assert(r5.ok && !r5.openElsewhere, 'own note left by a crash: no warning')
  assert(readNote(crashed).heartbeatAt !== new Date(Date.now() - 30 * 60_000).toISOString() && Date.now() - Date.parse(readNote(crashed).openedAt) < 60_000, 'own note replaced with a new one')
  closeProject()

  // 6. OC-2: another computer's fresh note holds the library; Cancel lets it go; Open anyway opens it
  const other = otherNote(lib, 'OTHER-PC', 2 * 60_000 + 5_000)
  const r6 = await openLibrary(lib)
  assert(!r6.ok && r6.openElsewhere === true && !isProjectOpen(), 'a fresh other note: held, not opened')
  const s6 = await fetchLibraryStatus()
  assert(s6.openElsewhere?.computer === 'OTHER-PC' && s6.openElsewhere.minutesAgo === 2 && s6.openElsewhere.libraryPath === lib, 'the status carries the warning (computer, 2 min ago)', JSON.stringify(s6.openElsewhere))
  assert(heldOpenNote() === null && readNote(ownFile).fingerprint !== null, 'no own held note while held (only the released one)')
  assert(!mayDeleteOriginals(lib).ok && /another computer \(OTHER-PC\)/.test((mayDeleteOriginals(lib) as { reason: string }).reason), 'the sweep guard says no while another computer\'s note is fresh')
  const c6 = await resolveOpenElsewhere('cancel')
  assert(c6.ok && !c6.status.isOpen && !c6.status.openElsewhere && heldOpenNote() === null && readNote(ownFile).fingerprint !== null, 'Cancel: the library is let go (the chooser shows), no own held note')
  await openLibrary(lib)
  const o6 = await resolveOpenElsewhere('open')
  assert(o6.ok && o6.status.isOpen && readNote(ownFile).fingerprint === null, 'Open anyway: opened and this computer\'s note written')
  assert(fs.existsSync(other), 'the other computer\'s note is left alone')
  closeProject()

  // the launch flow asks too
  const l6 = await openRememberedLibrary().then(fetchLibraryStatus)
  assert(!l6.isOpen && l6.openElsewhere?.computer === 'OTHER-PC', 'the launch flow holds the remembered library for the warning')
  await resolveOpenElsewhere('cancel')

  // 7. OC-3: a stale note never blocks (and is left); the sweep guard allows again
  otherNote(lib, 'OTHER-PC', 3 * 60_000 + 10_000)
  const r7 = await openLibrary(lib)
  assert(r7.ok && isProjectOpen(), 'a stale note (over 3 min): opens without asking')
  assert(fs.existsSync(other), 'the stale note is left for its own computer')
  assert(mayDeleteOriginals(lib).ok, 'the sweep guard allows with only a stale note')
  closeProject()

  // a heartbeat in the future (another clock) counts as fresh, `just now`
  otherNote(lib, 'OTHER-PC', -10 * 60_000)
  const fut = freshOtherNote(lib)
  assert(fut !== null && fut.minutesAgo === null, 'a heartbeat 10 min in the future: fresh, last active just now')

  // an unreadable note is ignored and named in the main log
  fs.rmSync(other)
  const bad = path.join(lib, '.blotstudio-open-BROKEN.json')
  fs.writeFileSync(bad, '{ not json', 'utf8')
  logged.length = 0
  assert(readOtherNotes(lib).length === 0 && freshOtherNote(lib) === null, 'an unreadable note is ignored')
  assert(logged.some((l) => l.includes('unreadable') && l.includes('.blotstudio-open-BROKEN.json')), 'and named in the main log')
  const r8 = await openLibrary(lib)
  assert(r8.ok, 'an unreadable note never blocks')
  closeProject()
  fs.rmSync(bad)

  // 8. the split dialog comes first, then the warning
  fs.copyFileSync(projectDbPath(lib), path.join(lib, 'project-OTHER-PC.sqlite'))
  otherNote(lib, 'OTHER-PC', 10_000)
  const r9 = await openLibrary(lib)
  assert(!r9.ok && r9.split === true && !r9.openElsewhere, 'split copy + fresh note: the split dialog first')
  assert(listSplitCopies(lib).map((c) => c.name).join() === 'project-OTHER-PC.sqlite', 'split detection lists the copy, never the note')
  const s9 = await resolveSplit({ kind: 'open', dontShowAgain: false })
  assert(!s9.status.isOpen && s9.status.openElsewhere?.computer === 'OTHER-PC' && !s9.status.split, 'after `Open with project.sqlite`: the warning')
  await resolveOpenElsewhere('cancel')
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
  if (failed) console.log(failed)
  if (!failed) console.log(`example released note (stand-in computer name): ${exampleNote}`)
  console.log(failed ? `verify-open-note-db: FAILED after ${checks} checks` : `verify-open-note-db: all ${checks} checks passed`)
  try {
    realRm(TMP, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failed ? 1 : 0)
}

void app.whenReady().then(main)
