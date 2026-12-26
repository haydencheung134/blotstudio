// Prompt 245 (spec Rev 314 SD-1..SD-6) - split detection at open, on SYNTHETIC libraries in a temp folder (never a user's). Runs under Electron (better-sqlite3).
//   npm run verify -- --lane 245 --only library-split-detect --timeout 300
// Checks: the four sync-app name patterns (OneDrive, Google Drive, Dropbox, iCloud) are flagged in any case; a `.bak`, a `-journal`, a non-SQLite `project-x.sqlite`
// text file, the upgrade notice and a project.sqlite in a subfolder are not; counts and newest names for a fresh copy, an older-schema copy, a very old copy (a
// count its schema cannot give is left out) and a damaged copy; a newer copy is marked and not offered; reading changes no copy's bytes or time and makes no
// journal; `Use … instead` swaps and keeps both (the kept name is flagged next time), is refused for a newer copy, and a forced rename failure leaves both
// names as they were; don't-show-again is keyed by name, size and modified time; the held library opens through the dialog's answers; a copy created while the
// library is open is named once on focus (and not inside the once-a-minute limit).
import { app } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import Database from 'better-sqlite3'
import { openOrCreateProjectDatabase, projectDbPath } from '../src/main/db/connection'
import { SCHEMA_VERSION } from '../src/main/db/schema'
import { commitImport } from '../src/main/import/importPipeline'
import { sha256Stream } from '../src/main/import/hash'
import { createAnnotation } from '../src/main/db/annotationRepository'
import { createBlankPanel } from '../src/main/db/figurePanelRepository'
import { buildSplitReport, dismissCopies, heldSplit, holdForSplit, listSplitCopies, newSplitCopiesOnFocus, readSplitVersion, setSplitRenameForTest, splitIntegrityChecksRun, swapCopyIn, undismissedCopies, watchSplitCopies } from '../src/main/library/splitCopies'
import { fetchLibraryStatus, openLibrary, resolveSplit } from '../src/main/library/libraryActions'
import { closeProject, getProjectRoot, isProjectOpen } from '../src/main/project/currentProject'
import { isSplitCopyName, KEPT_NAME_PATTERN, replacedName, SPLIT_INTRO, SPLIT_UNDER_ROWS, splitBannerText, splitCountsText } from '../src/shared/librarySplit'

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-245-split-'))
app.setPath('userData', path.join(TMP, 'userData'))

let checks = 0
function assert(condition: unknown, message: string): asserts condition {
  checks++
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const sha = (file: string): string => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')

// a library with `images` images (one crop each), `figures` figures; the newest names are set by last_edited_at
async function makeLibrary(root: string, label: string, images: number, figures: number): Promise<void> {
  fs.mkdirSync(root, { recursive: true })
  const db = openOrCreateProjectDatabase(root, { backup: false })
  try {
    const src = path.join(TMP, `src-${label}`)
    fs.mkdirSync(src, { recursive: true })
    for (let i = 0; i < images; i++) {
      const file = path.join(src, `${label} blot ${i + 1}.png`)
      await sharp({ create: { width: 40 + i, height: 30, channels: 3, background: { r: 10 * i, g: 80, b: 120 } } }).png().toFile(file)
      const r = await commitImport(db, root, [{ path: file, fileSizeBytes: fs.statSync(file).size, hash: await sha256Stream(file), mimeType: 'image/png' }], null)
      createAnnotation(db, { imageId: r.imageIds[0], tool: 'rectangle', geometry: { x: 2, y: 2, width: 20, height: 10, rotationDeg: 0 } })
    }
    for (let i = 0; i < figures; i++) createBlankPanel(db, { parentId: null, title: `${label} figure ${i + 1}`, numLanes: 2, notes: '', tagNames: [] })
    // a known order for `Newest`: figures newer than images, the last made first
    const rows = db.prepare("SELECT id, name FROM filesystem_items WHERE type IN ('image', 'figurePanel') ORDER BY type DESC, name").all() as Array<{ id: string; name: string }>
    rows.forEach((r, i) => db.prepare('UPDATE filesystem_items SET last_edited_at = ? WHERE id = ?').run(`2026-12-1${i}T10:00:00.000Z`, r.id))
  } finally {
    db.close()
  }
}

function setUserVersion(file: string, version: number, extraSql = ''): void {
  const db = new Database(file)
  try {
    if (extraSql) db.exec(extraSql)
    db.pragma(`user_version = ${version}`)
  } finally {
    db.close()
  }
}

async function names(): Promise<void> {
  for (const n of ['project-DESKTOP-ABC123.sqlite', 'project-LAPTOP-2.sqlite', 'project (1).sqlite', "project (Lab User's conflicted copy 2026-12-14).sqlite", 'project 2.sqlite', 'PROJECT-PC.SQLITE', 'Project (replaced 2026-12-15 0130).sqlite'])
    assert(isSplitCopyName(n), `name flagged: ${n}`)
  for (const n of ['project.sqlite', 'Project.SQLite', 'project.sqlite.pre-v31.bak', 'project.sqlite.pre-v27.bak', 'project.sqlite-journal', 'project.sqlite-wal', 'project.sqlite-shm', 'project.upgrade-notice.json', 'library.sqlite', 'project.sqlite.tmp'])
    assert(!isSplitCopyName(n), `name not flagged: ${n}`)
  assert(KEPT_NAME_PATTERN.test(replacedName(new Date(2026, 11, 15, 1, 30))) && replacedName(new Date(2026, 11, 15, 1, 30)) === 'project (replaced 2026-12-15 0130).sqlite', 'the kept name')
  assert(isSplitCopyName(replacedName(new Date())), 'the kept name is flagged next time (two versions still exist)')

  const root = path.join(TMP, 'names')
  await makeLibrary(root, 'Names', 0, 1)
  const db = projectDbPath(root)
  const flagged = ['project-DESKTOP-ABC123.sqlite', 'project (1).sqlite', "project (Lab User's conflicted copy 2026-12-14).sqlite", 'project 2.sqlite', 'PROJECT-LAPTOP-2.SQLITE']
  for (const n of flagged) fs.copyFileSync(db, path.join(root, n))
  fs.copyFileSync(db, path.join(root, 'project.sqlite.pre-v31.bak'))
  fs.copyFileSync(db, path.join(root, 'project.sqlite-journal'))
  fs.writeFileSync(path.join(root, 'project-x.sqlite'), 'not a database, only text\n')
  fs.writeFileSync(path.join(root, 'project.upgrade-notice.json'), '{}')
  fs.mkdirSync(path.join(root, 'sub'))
  fs.copyFileSync(db, path.join(root, 'sub', 'project.sqlite'))
  fs.copyFileSync(db, path.join(root, 'sub', 'project (1).sqlite'))
  fs.mkdirSync(path.join(root, 'project-folder.sqlite')) // a folder with a matching name is not a file
  const found = listSplitCopies(root).map((c) => c.name).sort()
  assert(JSON.stringify(found) === JSON.stringify([...flagged].sort()), `exactly the four patterns are found: ${JSON.stringify(found)}`)
  fs.rmSync(path.join(root, 'project.sqlite-journal'))
}

async function reading(): Promise<void> {
  const root = path.join(TMP, 'Read library')
  const other = path.join(TMP, 'other')
  await makeLibrary(root, 'Here', 2, 1)
  await makeLibrary(other, 'There', 1, 3)
  const fresh = path.join(root, 'project-LAPTOP.sqlite')
  fs.copyFileSync(projectDbPath(other), fresh)
  const older = path.join(root, 'project (1).sqlite')
  fs.copyFileSync(projectDbPath(other), older)
  setUserVersion(older, 31, 'DROP TABLE IF EXISTS crop_antibodies')
  // a very old copy: a library version whose tables cannot give the crop count
  const ancient = path.join(root, 'project 2.sqlite')
  const a = new Database(ancient)
  a.exec("CREATE TABLE filesystem_items (id TEXT PRIMARY KEY, parent_id TEXT, type TEXT NOT NULL, name TEXT NOT NULL, sort_order INTEGER, created_at TEXT, last_edited_at TEXT); INSERT INTO filesystem_items VALUES ('a', NULL, 'image', 'Old scan', 0, '2025-01-01', '2025-01-01'); INSERT INTO filesystem_items VALUES ('b', NULL, 'figurePanel', 'Old figure', 0, '2025-01-01', '2025-01-02')")
  a.pragma('user_version = 3')
  a.close()
  const damaged = path.join(root, "project (Lab User's conflicted copy 2026-12-14).sqlite")
  const good = fs.readFileSync(projectDbPath(other))
  const broken = Buffer.from(good)
  for (let i = 100; i < broken.length; i += 7) broken[i] = (broken[i] + 91) & 0xff
  fs.writeFileSync(damaged, broken)
  const newer = path.join(root, 'project-DESKTOP-ABC123.sqlite')
  fs.copyFileSync(projectDbPath(other), newer)
  setUserVersion(newer, SCHEMA_VERSION + 1)

  const copies = [fresh, older, ancient, damaged, newer]
  const before = new Map(copies.map((f) => [f, { sha: sha(f), mtime: fs.statSync(f).mtimeMs }]))
  const liveBefore = sha(projectDbPath(root))
  const report = buildSplitReport(root)
  for (const f of copies) {
    assert(sha(f) === before.get(f)!.sha && fs.statSync(f).mtimeMs === before.get(f)!.mtime, `reading leaves the copy's bytes and time unchanged: ${path.basename(f)}`)
    for (const extra of ['-journal', '-wal', '-shm']) assert(!fs.existsSync(`${f}${extra}`), `reading made no ${extra} for ${path.basename(f)}`)
  }
  assert(sha(projectDbPath(root)) === liveBefore, 'reading leaves project.sqlite unchanged')
  const by = new Map(report.versions.map((v) => [v.fileName, v]))
  const inUse = report.versions[0]
  assert(inUse.inUse && inUse.fileName === 'project.sqlite' && inUse.readable && inUse.made === 'same', 'project.sqlite first, in use')
  assert(inUse.images === 2 && inUse.crops === 2 && inUse.figures === 1, `in-use counts: ${splitCountsText(inUse)}`)
  assert(JSON.stringify(inUse.newest) === JSON.stringify(['Here figure 1', 'Here blot 2.png', 'Here blot 1.png']), `in-use newest: ${inUse.newest.join(', ')}`)
  assert(!inUse.canUse, 'project.sqlite offers no `Use … instead`')
  const f = by.get('project-LAPTOP.sqlite')!
  assert(f.readable && f.made === 'same' && f.images === 1 && f.crops === 1 && f.figures === 3 && f.canUse, `fresh copy: ${splitCountsText(f)} ${f.made}`)
  assert(JSON.stringify(f.newest) === JSON.stringify(['There figure 3', 'There figure 2', 'There figure 1']), `fresh copy newest: ${f.newest.join(', ')}`)
  assert(splitCountsText(f) === '1 image, 1 crop, 3 figures', 'the counts sentence')
  const o = by.get('project (1).sqlite')!
  assert(o.readable && o.made === 'older' && o.images === 1 && o.crops === 1 && o.figures === 3 && o.canUse, `older copy: ${splitCountsText(o)} ${o.made}`)
  const an = by.get('project 2.sqlite')!
  assert(an.readable && an.made === 'older' && an.images === 1 && an.figures === 1 && an.crops === null && splitCountsText(an) === '1 image, 1 figure', `very old copy: the crop count is left out (${splitCountsText(an)})`)
  assert(JSON.stringify(an.newest) === JSON.stringify(['Old figure', 'Old scan']), 'very old copy newest')
  const d = by.get("project (Lab User's conflicted copy 2026-12-14).sqlite")!
  assert(!d.readable && !d.canUse && d.images === null, 'damaged copy: cannot be read, not offered')
  const n = by.get('project-DESKTOP-ABC123.sqlite')!
  assert(n.readable && n.made === 'newer' && !n.canUse, 'newer copy: marked, not offered')
  // a copy with a journal beside it is not read (it may still be syncing)
  fs.writeFileSync(`${fresh}-journal`, 'x')
  assert(!readSplitVersion(root, 'project-LAPTOP.sqlite', false).readable, 'a copy with a -journal beside it cannot be read')
  fs.rmSync(`${fresh}-journal`)

  // SD-4: newer refused, nothing changed
  const liveSha = sha(projectDbPath(root))
  const refused = swapCopyIn(root, 'project-DESKTOP-ABC123.sqlite')
  assert(refused !== null && refused.startsWith('The versions could not be swapped: ') && refused.endsWith('. Nothing was changed.'), `newer copy refused: ${refused}`)
  assert(sha(projectDbPath(root)) === liveSha && sha(newer) === before.get(newer)!.sha, 'newer refused: both files as they were')
  assert(swapCopyIn(root, "project (Lab User's conflicted copy 2026-12-14).sqlite") !== null, 'a damaged copy is refused')
  // a forced failure of the second rename: the first is undone
  let calls = 0
  setSplitRenameForTest((from, to) => {
    calls++
    if (calls === 2) throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' })
    fs.renameSync(from, to)
  })
  const freshSha = sha(fresh)
  const failed = swapCopyIn(root, 'project-LAPTOP.sqlite')
  setSplitRenameForTest(null)
  assert(failed !== null && failed.includes('Nothing was changed.') && calls === 2, `forced rename failure reported: ${failed}`)
  assert(sha(projectDbPath(root)) === liveSha && sha(fresh) === freshSha, 'forced rename failure: both names as they were')
  assert(!fs.readdirSync(root).some((x) => x.startsWith('project (replaced')), 'forced rename failure: no kept file left behind')
  // a failure of the first rename
  setSplitRenameForTest(() => {
    throw Object.assign(new Error('EPERM'), { code: 'EPERM' })
  })
  const failedFirst = swapCopyIn(root, 'project-LAPTOP.sqlite')
  setSplitRenameForTest(null)
  assert(failedFirst !== null && sha(projectDbPath(root)) === liveSha && sha(fresh) === freshSha, 'a failed first rename changes nothing')
  // the swap itself
  const keptName = replacedName(new Date())
  assert(swapCopyIn(root, 'project-LAPTOP.sqlite', keptName) === null, 'the swap succeeds')
  assert(sha(projectDbPath(root)) === freshSha && sha(path.join(root, keptName)) === liveSha && !fs.existsSync(fresh), 'swapped: the copy is project.sqlite, the old one is kept')
  assert(listSplitCopies(root).some((c) => c.name === keptName), 'the kept file is flagged next time')
  // an older copy swapped in opens through the normal upgrade path
  assert(swapCopyIn(root, 'project (1).sqlite') === null, 'the older copy swaps in (the kept name gets ` (2)` when the first is taken)')
  assert(fs.readdirSync(root).filter((x) => KEPT_NAME_PATTERN.test(x)).length === 2, 'two kept files, both named')
  const up = openOrCreateProjectDatabase(root)
  assert(Number(up.pragma('user_version', { simple: true })) === SCHEMA_VERSION, 'the older copy is upgraded on open')
  up.close()
}

async function dismissAndHold(): Promise<void> {
  const root = path.join(TMP, 'Held library')
  await makeLibrary(root, 'Held', 1, 1)
  const copy = path.join(root, 'project-DESKTOP-ABC123.sqlite')
  fs.copyFileSync(projectDbPath(root), copy)
  assert((await undismissedCopies(root)).length === 1, 'one copy to show')
  await dismissCopies(root, ['project-DESKTOP-ABC123.sqlite'])
  assert((await undismissedCopies(root)).length === 0 && !(await holdForSplit(root)), "don't show again: the same copy is not shown")
  const t = new Date(Date.now() - 3600_000)
  fs.utimesSync(copy, t, t)
  assert((await undismissedCopies(root)).length === 1, 'a copy with another modified time is shown again')
  await dismissCopies(root, ['project-DESKTOP-ABC123.sqlite'])
  assert((await undismissedCopies(root)).length === 0, 'dismissed again')
  fs.appendFileSync(copy, Buffer.alloc(4096))
  fs.utimesSync(copy, t, t)
  assert((await undismissedCopies(root)).length === 1, 'a copy with another size is shown again')
  await dismissCopies(root, ['project-DESKTOP-ABC123.sqlite'])
  fs.copyFileSync(projectDbPath(root), path.join(root, 'project (1).sqlite'))
  assert((await undismissedCopies(root)).map((c) => c.name).join() === 'project (1).sqlite', 'a new copy is shown')

  // the chooser path: openLibrary holds it, the status carries the report, Cancel lets it go
  const held = await openLibrary(root)
  assert(!held.ok && held.split === true && !isProjectOpen(), 'openLibrary holds a library with a copy (nothing opens)')
  const status = await fetchLibraryStatus()
  assert(status.split?.libraryPath === root && status.split.versions.length === 3 && !status.isOpen, 'the status carries the report (every copy, dismissed ones too)')
  const cancelled = await resolveSplit({ kind: 'cancel' })
  assert(cancelled.ok && !cancelled.status.split && !isProjectOpen() && heldSplit() === null, 'Cancel: nothing open, back to the chooser')
  // Open with project.sqlite + don't show again
  await openLibrary(root)
  const liveSha = sha(projectDbPath(root))
  const opened = await resolveSplit({ kind: 'open', dontShowAgain: true })
  assert(opened.ok && isProjectOpen() && getProjectRoot() === root && sha(path.join(root, 'project (1).sqlite')) !== '', 'Open with project.sqlite opens it')
  closeProject()
  assert(!(await holdForSplit(root)), 'after the tick, the next open does not ask')
  // Use … instead from the held dialog
  const other = path.join(TMP, 'other2')
  await makeLibrary(other, 'Other', 2, 2)
  fs.copyFileSync(projectDbPath(other), path.join(root, 'project-LAPTOP-2.sqlite'))
  const copySha = sha(path.join(root, 'project-LAPTOP-2.sqlite'))
  assert(await holdForSplit(root), 'a new copy holds it again')
  const used = await resolveSplit({ kind: 'use', fileName: 'project-LAPTOP-2.sqlite', dontShowAgain: false })
  assert(used.ok && isProjectOpen() && used.status.isOpen && !used.status.split, `Use … instead opens the library: ${used.error ?? ''}`)
  closeProject()
  assert(sha(projectDbPath(root)) !== liveSha, 'the copy is now project.sqlite')
  const kept = fs.readdirSync(root).filter((x) => KEPT_NAME_PATTERN.test(x))
  assert(kept.length === 1 && sha(path.join(root, kept[0])) === liveSha, 'the old project.sqlite is kept under the replaced name')
  void copySha
}

async function whileOpen(): Promise<void> {
  const root = path.join(TMP, 'Open library')
  await makeLibrary(root, 'Open', 1, 0)
  watchSplitCopies(root)
  process.env['BS_SPLIT_CHECK_MIN_MS'] = '0'
  assert((await newSplitCopiesOnFocus(root)).length === 0, 'no copy: nothing on focus')
  fs.copyFileSync(projectDbPath(root), path.join(root, 'project-DESKTOP-ABC123.sqlite'))
  fs.writeFileSync(path.join(root, 'project-notes.sqlite'), 'text only')
  const fresh = await newSplitCopiesOnFocus(root)
  assert(fresh.length === 1 && fresh[0] === 'project-DESKTOP-ABC123.sqlite', `a copy created while open is named on focus: ${fresh.join()}`)
  assert((await newSplitCopiesOnFocus(root)).length === 0, 'named once')
  process.env['BS_SPLIT_CHECK_MIN_MS'] = '60000'
  await newSplitCopiesOnFocus(root).catch(() => [])
  fs.copyFileSync(projectDbPath(root), path.join(root, 'project (1).sqlite'))
  assert((await newSplitCopiesOnFocus(root)).length === 0, 'within the minute: no listing')
  delete process.env['BS_SPLIT_CHECK_MIN_MS']
}

// Prompt 259 (Q-1): a copy's integrity check is remembered (size + modified time + result, in userData, never in the library): an unchanged copy is not checked
// again, a changed one is; a damaged copy stays unreadable from the remembered result. Q-2: the banner and dialog name the sync app generically.
async function rememberedChecks(): Promise<void> {
  const root = path.join(TMP, 'Q1 library')
  await makeLibrary(root, 'Q1', 1, 1)
  const copy = path.join(root, 'project-Q1-PC.sqlite')
  fs.copyFileSync(projectDbPath(root), copy)
  const runs0 = splitIntegrityChecksRun()
  assert(readSplitVersion(root, 'project-Q1-PC.sqlite', false).readable, 'Q-1: the copy is readable')
  assert(splitIntegrityChecksRun() === runs0 + 1, 'Q-1: the first read runs the integrity check')
  const cacheFile = path.join(app.getPath('userData'), 'split-check-cache.json')
  const cache = JSON.parse(fs.readFileSync(cacheFile, 'utf8')) as Record<string, { size: number; mtimeMs: number; ok: boolean }>
  const entry = cache[path.resolve(copy)]
  assert(entry?.ok === true && entry.size === fs.statSync(copy).size, 'Q-1: size, modified time and result remembered in the app folder')
  assert(!fs.readdirSync(root).some((n) => n.includes('split-check')), 'Q-1: nothing written into the library folder')
  assert(buildSplitReport(root).versions[1]?.readable === true && splitIntegrityChecksRun() === runs0 + 1, 'Q-1: an unchanged copy is not checked again (the dialog built again)')
  const later = new Date(Date.now() + 5_000)
  fs.utimesSync(copy, later, later)
  assert(readSplitVersion(root, 'project-Q1-PC.sqlite', false).readable && splitIntegrityChecksRun() === runs0 + 2, 'Q-1: a copy whose modified time changed is checked again')
  const sizeBefore = fs.statSync(copy).size
  const db = new Database(copy)
  db.exec('CREATE TABLE grown (x BLOB); INSERT INTO grown VALUES (randomblob(100000))')
  db.close()
  fs.utimesSync(copy, later, later) // same time, another size
  assert(fs.statSync(copy).size !== sizeBefore, 'Q-1: the copy grew')
  assert(readSplitVersion(root, 'project-Q1-PC.sqlite', false).readable && splitIntegrityChecksRun() === runs0 + 3, 'Q-1: a copy whose size changed is checked again')
  // a remembered failed check keeps the copy unreadable without checking again
  const st = fs.statSync(copy)
  fs.writeFileSync(cacheFile, JSON.stringify({ [path.resolve(copy)]: { size: st.size, mtimeMs: Math.round(st.mtimeMs), ok: false } }))
  assert(!readSplitVersion(root, 'project-Q1-PC.sqlite', false).readable && splitIntegrityChecksRun() === runs0 + 3, 'Q-1: a remembered failed check: cannot be read, not checked again')
  fs.writeFileSync(cacheFile, '{ broken')
  assert(readSplitVersion(root, 'project-Q1-PC.sqlite', false).readable && splitIntegrityChecksRun() === runs0 + 4, 'Q-1: an unreadable cache only means the check runs again')

  // Q-2: generic sync app naming in the banner and dialog; the intro already named any sync app
  assert(splitBannerText('project (1).sqlite') === 'A sync app (for example OneDrive) kept a second version of this library: project (1).sqlite.', 'Q-2: the banner')
  assert(SPLIT_UNDER_ROWS.includes('let a sync app (for example OneDrive) finish syncing'), 'Q-2: the text under the rows')
  assert(SPLIT_INTRO.startsWith('OneDrive or another sync app kept'), 'Q-2: the intro already names a sync app generically: unchanged')
  for (const t of [splitBannerText('x'), SPLIT_UNDER_ROWS]) assert(!/OneDrive(?! or another)/.test(t.replace(/\(for example OneDrive\)/g, '')), `Q-2: OneDrive is never named alone: ${t}`)
  setSplitRenameForTest(() => {
    throw Object.assign(new Error('busy'), { code: 'EBUSY' })
  })
  const busy = swapCopyIn(root, 'project-Q1-PC.sqlite')
  setSplitRenameForTest(null)
  assert(busy === 'The versions could not be swapped: a file is in use by another program: a sync app (for example OneDrive) may still be syncing it. Nothing was changed.', `Q-2: the swap failure reason: ${busy}`)
}

app.whenReady().then(async () => {
  try {
    await names()
    await reading()
    await dismissAndHold()
    await whileOpen()
    await rememberedChecks()
    console.log(`verify-library-split-detect: all ${checks} checks passed`)
    closeProject()
    fs.rmSync(TMP, { recursive: true, force: true })
    app.exit(0)
  } catch (error) {
    console.error(error)
    closeProject()
    app.exit(1)
  }
})
