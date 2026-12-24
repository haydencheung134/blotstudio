// Prompt 258 (spec Rev 319 OC-4..OC-8, OC-10) in the REAL built app, on a SYNTHETIC library in a temp folder (never a user's), with short test times
// (BS_AUTO_RELEASE_IDLE_MS and friends). The library starts with the setting Off; set to 5 min (the test time 2.5 s), with no edits it is released: the paused card
// with its two texts (the one standout, not orange; 12 px, 4.5:1, nothing cut off at 1280 x 800 and 1100 x 750, light and dark), no database handle open
// (project.sqlite can be renamed), this computer's released note stays with its fingerprint (Prompt 259, Y-1). A click re-takes: the same tab and the same
// selection are shown, the note is written again (held). Y-2: clicks, key presses and wheel scrolling each keep it held past the idle time; mouse moves alone do not. Minimised for the test time: released again; restored and a key pressed: re-taken. Then a second "computer" (PC2) writes a newer
// project.sqlite (a figure renamed) and its released note while this window is paused: the click shows `Waiting for OneDrive…` with `PC2 saved at …` while the
// local file does not match, goes on by itself when the newer file arrives, the page reloads with `Library reloaded: it was changed on another computer.` and
// the tree shows the new name. Pictures in qa-shots/258/ (BS258_SHOTS overrides) with index.md. Needs `npm run build` first.
//   npm run verify -- --lane 258 --only visual-auto-release --timeout 300
import { app } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, drawnTextProblems, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'
import { completeTokens, resolveTheme, THEME_TOKEN_NAMES } from '../src/shared/themes'
import { PAUSED_HINT, PAUSED_TITLE, RELOADED_TOAST, SYNC_WAIT_OPEN_ANYWAY, SYNC_WAIT_TITLE } from '../src/shared/autoRelease'
import { openNoteFileName, type OpenNote } from '../src/shared/libraryOpenNote'

const SHOTS = process.env['BS258_SHOTS'] ?? path.resolve('qa-shots/258')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-258-visual-'))
process.env['BS_AUTO_RELEASE'] = 'on' // this test asks for auto-release (realApp.ts sets Off otherwise)
process.env['BS_AUTO_RELEASE_IDLE_MS'] = '2500'
process.env['BS_AUTO_RELEASE_TICK_MS'] = '100'
process.env['BS_AUTO_RELEASE_MINIMISED_MS'] = '1000'
process.env['BS_SYNC_WAIT_CHECK_MS'] = '500'
process.env['BS_OPEN_NOTE_COMPUTER'] = 'THIS-PC'
prepareRealApp(path.join(root, 'ud-normal'))
const OWN = openNoteFileName('THIS-PC')

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string, detail = ''): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${!cond && detail ? `: ${detail}` : ''}`)
  if (!cond) failures++
}
const shots: string[] = []

function setSetting(minutes: number): void {
  const file = path.join(root, 'ud-normal', 'settings.json')
  const s = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) as Record<string, unknown>
  fs.writeFileSync(file, JSON.stringify({ ...s, releaseWhenIdleMinutes: minutes }))
}

function canRename(file: string): boolean {
  try {
    fs.renameSync(file, `${file}.moved`)
    fs.renameSync(`${file}.moved`, file)
    return true
  } catch {
    return false
  }
}

function sha256(file: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

async function setTheme(a: RealApp, id: string): Promise<void> {
  const theme = resolveTheme(id, false)
  const tokens = completeTokens(theme)
  const entries = THEME_TOKEN_NAMES.map((name) => [`--bs-${name}`, tokens[name]])
  await a.js(`(() => { const root = document.documentElement; for (const [k, v] of ${JSON.stringify(entries)}) root.style.setProperty(k, v); root.style.colorScheme = ${JSON.stringify(theme.type)}; root.dataset.theme = ${JSON.stringify(theme.id)} })()`)
  await a.sleep(300)
}

async function looks(a: RealApp, selector: string, name: string, caption: string): Promise<void> {
  for (const [w, h] of [[1280, 800], [1100, 750]] as const) {
    for (const theme of ['lightModern', 'darkModern']) {
      if (a.win.isMaximized()) a.win.unmaximize()
      await a.size(w, h)
      await setTheme(a, theme)
      const problems = await drawnTextProblems(a, selector)
      check(problems.length === 0, `${name} ${w}x${h} ${theme}: 12 px, 4.5:1, nothing cut off, inside the window`, problems.slice(0, 4).join('; '))
      const file = `${name}-${w}x${h}-${theme === 'lightModern' ? 'light' : 'dark'}.png`
      await a.shot(path.join(SHOTS, file))
      shots.push(`- \`${file}\`: ${caption} (${w} x ${h}, ${theme === 'lightModern' ? 'light' : 'dark'})`)
    }
  }
  await setTheme(a, 'lightModern')
  await a.size(1280, 800)
}

async function clickMiddle(a: RealApp): Promise<void> {
  const [w, h] = a.win.getContentSize()
  const x = Math.round(w / 2)
  const y = Math.round(h * 0.8)
  a.win.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 })
  a.win.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 })
  await a.sleep(300)
}

const cardShown = `document.querySelector('.bs-idle-pill')?.dataset.pausedStep === 'card'`
const noOverlay = `!document.querySelector('.bs-paused-overlay') && !document.querySelector('.bs-idle-pill')`
const selection = `JSON.stringify({ tab: [...document.querySelectorAll('.bs-topbar-tab--active')].map((e) => e.textContent.trim()), figure: document.querySelector('.bs-figure-grid-title-input')?.value ?? null, scroll: [...document.querySelectorAll('*')].filter((e) => e.scrollTop > 0).length })`

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  const fixture = await buildFixture(root)
  const lib = fixture.library
  const dbFile = path.join(lib, 'project.sqlite')
  setSetting(0) // Off while the test gets ready
  const a = await launchRealApp(root)
  check(fs.existsSync(path.join(lib, OWN)), 'this computer\'s note is written at open')

  // the figure the test keeps on screen
  check(await a.clickEl(`b => (b.textContent || '').trim() === 'My Figures'`), 'My Figures')
  await a.sleep(700)
  await a.js(`(() => { const rows = [...document.querySelectorAll('.bs-tree-cell--name')].filter((e) => (e.textContent || '').trim().startsWith('Figure 3')); rows[0]?.click() })()`)
  await a.sleep(2500)
  const before = await a.js<string>(selection)
  check(before.includes('My Figures') && before.includes('Figure 3 - For the reviewer'), 'My Figures with Figure 3 open', before)
  await a.sleep(3000)
  check(await a.js<boolean>(noOverlay), 'Off: no release after the idle time')

  // 1. idle -> paused
  setSetting(5)
  check(await a.waitFor(cardShown, 12000), 'idle (5 min = the test 2.5 s): the paused card shows')
  const cardText = await a.js<string>(`document.querySelector('.bs-idle-pill')?.textContent || ''`)
  check(cardText.includes('Library idle: released'), 'the small pill says `Library idle: released` (its tooltip carries the paused text)', cardText)
  check(canRename(dbFile), 'no database handle open: project.sqlite can be renamed')
  const note1 = path.join(lib, OWN)
  await a.sleep(1500)
  check(fs.existsSync(note1) && (JSON.parse(fs.readFileSync(note1, 'utf8')) as OpenNote).fingerprint?.sha256 === sha256(dbFile), 'Y-1: this computer\'s released note stays, with the fingerprint of project.sqlite')
  const st = await a.js<{ isOpen: boolean; currentPath: string | null }>('window.api.library.getStatus()')
  check(st.isOpen && st.currentPath === lib, 'the window keeps the library (the views stay)')
  const cardBg = await a.js<string>(`getComputedStyle(document.querySelector('.bs-idle-pill')).backgroundColor`)
  const orange = await a.js<string>(`(() => { const d = document.createElement('div'); d.style.background = 'var(--bs-temporary)'; document.body.appendChild(d); const c = getComputedStyle(d).backgroundColor; d.remove(); return c })()`)
  check(cardBg !== orange, 'the card is not the orange of `temporary`', `${cardBg} vs ${orange}`)
  check((await a.js<number>(`document.querySelectorAll('.bs-paused-overlay').length`)) === 0, 'the pill blocks nothing: no overlay over the work area')
  await looks(a, '.bs-idle-pill', 'paused', 'the idle pill next to the library button')

  // 2. a click re-takes: the same tab and selection
  await clickMiddle(a)
  check(await a.waitFor(noOverlay, 8000), 'a click re-takes: the card goes')
  check((await a.js<string>(selection)) === before, 'the same tab and selection are shown', `${before} -> ${await a.js<string>(selection)}`)
  check(await waitFile(note1, true, 3000) && (JSON.parse(fs.readFileSync(note1, 'utf8')) as OpenNote).fingerprint === null, 'the take overwrites the released note with a held note')

  // Y-2: a click, a key press and a wheel scroll each restart the idle clock (2.5 s): sent every 800 ms for 6 s, the library stays held; mouse moves alone do not
  const [cw, ch] = a.win.getContentSize()
  const spot = { x: Math.round(cw / 2), y: ch - 6 } // the status bar strip at the bottom: nothing there reacts to a click
  const inputs: Array<[string, () => void]> = [
    ['a click', () => {
      a.win.webContents.sendInputEvent({ type: 'mouseDown', ...spot, button: 'left', clickCount: 1 })
      a.win.webContents.sendInputEvent({ type: 'mouseUp', ...spot, button: 'left', clickCount: 1 })
    }],
    ['a key press', () => {
      a.win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Shift' })
      a.win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Shift' })
    }],
    ['scrolling', () => a.win.webContents.sendInputEvent({ type: 'mouseWheel', ...spot, deltaX: 0, deltaY: -1 })]
  ]
  for (const [name, send] of inputs) {
    let paused = false
    for (let t = 0; t < 6000; t += 800) {
      send()
      await a.sleep(800)
      if (await a.js<boolean>(`!!document.querySelector('.bs-paused-overlay') || !!document.querySelector('.bs-idle-pill')`)) paused = true
    }
    check(!paused, `Y-2: ${name} every 0.8 s keeps the library held past the 2.5 s idle time`)
    if (paused) {
      await clickMiddle(a)
      await a.waitFor(noOverlay, 8000)
    }
  }
  let movedPaused = false
  for (let t = 0; t < 8000 && !movedPaused; t += 300) {
    a.win.webContents.sendInputEvent({ type: 'mouseMove', x: spot.x - 100 + (t % 200), y: Math.round(ch / 2) })
    await a.sleep(300)
    movedPaused = await a.js<boolean>(cardShown)
  }
  check(movedPaused, 'Y-2: mouse moves alone do not: idle -> paused')
  await clickMiddle(a)
  check(await a.waitFor(noOverlay, 8000), 'a click re-takes')

  // 3. minimised for the test time: released; restored, a key re-takes
  process.env['BS_AUTO_RELEASE_IDLE_MS'] = '600000' // the app reads it at each look: only the minimised trigger can release now
  await a.sleep(300)
  a.win.minimize()
  const minimisedPaused = await a.waitFor(cardShown, 8000)
  a.win.restore()
  a.win.focus()
  await a.sleep(500)
  check(minimisedPaused, 'minimised for the test time (1 s): released (the card shows)')
  process.env['BS_AUTO_RELEASE_IDLE_MS'] = '2500'
  a.win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Space' })
  a.win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Space' })
  check(await a.waitFor(noOverlay, 8000), 'a key press re-takes')

  // 4. while paused, PC2 saves a newer version (a figure renamed) and releases: wait for OneDrive, then reload
  check(await a.waitFor(cardShown, 12000), 'idle again: paused')
  const other = path.join(root, 'pc2-project.sqlite')
  fs.copyFileSync(dbFile, other)
  const db = new Database(other)
  db.prepare('UPDATE filesystem_items SET name = ? WHERE id = ?').run('Figure 3 - Changed elsewhere', fixture.figures.review)
  db.close()
  const savedAt = new Date().toISOString()
  const pc2: OpenNote = { format: 1, computer: 'PC2', openedAt: savedAt, appVersion: '0.3.1', heartbeatAt: savedAt, saves: 1, lastSaveAt: savedAt, fingerprint: { size: fs.statSync(other).size, sha256: sha256(other) } }
  fs.writeFileSync(path.join(lib, openNoteFileName('PC2')), JSON.stringify(pc2))
  const past = new Date(Date.now() - 60_000)
  fs.utimesSync(dbFile, past, past) // this computer's copy is older than PC2's save
  await clickMiddle(a)
  check(await a.waitFor(`document.querySelector('.bs-paused-overlay')?.dataset.pausedStep === 'waiting'`, 8000), 'the click: `Waiting for OneDrive…` (the local file is not PC2\'s version)')
  const waitText = await a.js<string>(`document.querySelector('.bs-sync-wait')?.textContent || ''`)
  check(waitText.includes(SYNC_WAIT_TITLE) && /PC2 saved at .+\./.test(waitText), 'the wait names PC2 and its save time', waitText)
  check(await a.js<boolean>(`[...document.querySelectorAll('.bs-sync-wait button')].map((b) => b.textContent.trim()).join('|') === ${JSON.stringify(`${SYNC_WAIT_OPEN_ANYWAY}|Cancel`)}`), 'the buttons: Open this copy anyway, Cancel')
  check((await a.js<number>(`document.querySelectorAll('.bs-sync-wait .bs-split-btn--primary').length`)) === 1, 'one standout')
  await looks(a, '.bs-sync-wait', 'waiting', 'waiting for OneDrive to bring PC2\'s newer version')
  await a.sleep(1500)
  check(await a.js<boolean>(`document.querySelector('.bs-paused-overlay')?.dataset.pausedStep === 'waiting'`), 'still waiting while the file does not match')
  fs.copyFileSync(other, dbFile) // OneDrive brings PC2's version
  check(await a.waitFor(`(document.body.textContent || '').includes(${JSON.stringify(RELOADED_TOAST)})`, 20000), 'it goes on by itself; the page reloads with `Library reloaded: it was changed on another computer.`')
  check(await a.waitFor(noOverlay, 3000), 'no card after the reload')
  check(await a.waitFor(`[...document.querySelectorAll('.bs-tree-cell--name')].some((e) => (e.textContent || '').includes('Figure 3 - Changed elsewhere'))`, 15000), 'the views show the new data (the figure renamed on PC2)')
  check(await a.js<boolean>(`[...document.querySelectorAll('.bs-topbar-tab--active')].some((e) => e.textContent.trim() === 'My Figures')`), 'the same tab after the reload', await a.js<string>(selection))
  check(fs.existsSync(path.join(lib, OWN)), 'this computer\'s note is written again')
  app.emit('before-quit', { preventDefault: () => undefined })
  await a.sleep(500)
  check(fs.existsSync(path.join(lib, OWN)) && (JSON.parse(fs.readFileSync(path.join(lib, OWN), 'utf8')) as OpenNote).fingerprint !== null, 'Y-1: at quit the final note (with the fingerprint) stays in the folder')
}

async function waitFile(file: string, present: boolean, ms: number): Promise<boolean> {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    if (fs.existsSync(file) === present) return true
    await new Promise((r) => setTimeout(r, 100))
  }
  return fs.existsSync(file) === present
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  if (shots.length > 0) {
    fs.mkdirSync(SHOTS, { recursive: true })
    fs.writeFileSync(path.join(SHOTS, 'index.md'), `# Prompt 258 - auto-release (OC-4..OC-8)\n\nMade by scripts/verify-visual-auto-release.ts on a synthetic library (a temp folder), at 1280 x 800 and a non-maximised 1100 x 750, light and dark.\n\n${shots.join('\n')}\n`)
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-visual-auto-release: all checks passed' : `verify-visual-auto-release: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
