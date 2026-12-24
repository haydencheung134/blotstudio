// Prompt 257 (spec Rev 319 OC-1..OC-3) in the REAL built app, on a SYNTHETIC library in a temp folder (never a user's), at 1280 x 800 and a non-maximised 1100 x 750,
// light and dark: a fresh open-note from computer `OTHER-PC` -> `This library is open on another computer` with its texts (`Cancel` the standout, focused);
// `Cancel` leaves the library closed (the chooser); chosen again, `Open anyway` opens it, writes this computer's note and shows `Also open on OTHER-PC`; the note
// going stale hides the banner on the next focus check (a stale note at open never asking is checked by verify-open-note-db: one app run cannot open the library
// twice without a relaunch); quitting (the app's before-quit) leaves this computer's released note (Prompt 259, Y-1). Every view: text 12 px or larger, 4.5:1, nothing cut off; one standout.
// Pictures go to qa-shots/257/ (BS257_SHOTS overrides) with index.md. Needs `npm run build` first.
//   npm run verify -- --lane 257 --only visual-open-elsewhere --timeout 300
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, drawnTextProblems, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'
import { completeTokens, resolveTheme, THEME_TOKEN_NAMES } from '../src/shared/themes'
import { OPEN_ELSEWHERE_RISK, OPEN_ELSEWHERE_TITLE, alsoOpenOnText, openNoteFileName, type OpenNote } from '../src/shared/libraryOpenNote'

const SHOTS = process.env['BS257_SHOTS'] ?? path.resolve('qa-shots/257')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-257-visual-'))
prepareRealApp(path.join(root, 'ud-normal'))
process.env['BS_OPEN_NOTE_COMPUTER'] = 'THIS-PC'
process.env['BS_OPEN_NOTE_CHECK_MIN_MS'] = '0' // the banner's focus check every time (the app keeps its once-a-minute limit otherwise)
const OWN = openNoteFileName('THIS-PC')

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string, detail = ''): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${!cond && detail ? `: ${detail}` : ''}`)
  if (!cond) failures++
}
const shots: string[] = []

function writeOther(lib: string, heartbeatAgoMs: number): string {
  const hb = new Date(Date.now() - heartbeatAgoMs).toISOString()
  const note: OpenNote = { format: 1, computer: 'OTHER-PC', openedAt: new Date(Date.now() - 2 * 3_600_000).toISOString(), appVersion: '0.3.1', heartbeatAt: hb, saves: 3, lastSaveAt: hb, fingerprint: null }
  const file = path.join(lib, openNoteFileName('OTHER-PC'))
  fs.writeFileSync(file, JSON.stringify(note), 'utf8')
  return file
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

const dialogText = `(document.querySelector('.bs-open-elsewhere')?.textContent || '')`

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  const fixture = await buildFixture(root)
  const lib = fixture.library
  const other = writeOther(lib, 60_000 + 5_000)

  const a = await launchRealApp(root, { held: true })
  check(await a.waitFor(`document.querySelector('.bs-open-elsewhere')`), 'the warning shows at open, before the library is used')
  check(await a.js<boolean>(`${dialogText}.includes(${JSON.stringify(OPEN_ELSEWHERE_TITLE)})`), 'title')
  check(await a.js<boolean>(`/OTHER-PC has had it open since .+ \\(last active 1 min ago\\)\\./.test(${dialogText})`), 'who and since when, last active 1 min ago', await a.js<string>(dialogText))
  check(await a.js<boolean>(`${dialogText}.includes(${JSON.stringify(OPEN_ELSEWHERE_RISK)})`), 'the risk sentence')
  check((await a.js<number>(`document.querySelectorAll('.bs-open-elsewhere .bs-split-btn--primary').length`)) === 1, 'one standout')
  check(await a.js<boolean>(`(document.activeElement?.textContent || '').trim() === 'Cancel' && document.activeElement.classList.contains('bs-split-btn--primary')`), 'Cancel is the standout and has the focus')
  check(await a.js<boolean>(`[...document.querySelectorAll('.bs-open-elsewhere button')].map((b) => b.textContent.trim()).join('|') === 'Open anyway|Cancel'`), 'the buttons: Open anyway, Cancel')
  check(!fs.existsSync(path.join(lib, OWN)), 'no note of this computer while the warning shows')
  await looks(a, '.bs-open-elsewhere', 'warning', 'the warning at open: OTHER-PC has the library open')

  // Esc = Cancel: back to the chooser, the library closed
  await a.js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`)
  check(await a.waitFor(`document.querySelector('.bs-library-chooser') && !document.querySelector('.bs-open-elsewhere')`), 'Esc / Cancel: back to the library chooser')
  const s1 = await a.js<{ isOpen: boolean }>('window.api.library.getStatus()')
  check(!s1.isOpen && !fs.existsSync(path.join(lib, OWN)), 'Cancel leaves the library closed, no note written')

  // chosen again: the warning again; this time `Cancel` by click
  check(await a.clickEl(`e => (e.textContent || '').includes(${JSON.stringify(path.basename(lib))})`, '.bs-library-chooser-row'), 'the library chosen again')
  check(await a.waitFor(`document.querySelector('.bs-open-elsewhere')`), 'the warning again')
  check(await a.clickEl(`b => (b.textContent || '').trim() === 'Cancel'`, '.bs-open-elsewhere button'), 'Cancel clicked')
  check(await a.waitFor(`document.querySelector('.bs-library-chooser') && !document.querySelector('.bs-open-elsewhere')`), 'Cancel: the chooser')

  // chosen again, `Open anyway`
  writeOther(lib, 20_000)
  check(await a.clickEl(`e => (e.textContent || '').includes(${JSON.stringify(path.basename(lib))})`, '.bs-library-chooser-row'), 'the library chosen a third time')
  check(await a.waitFor(`document.querySelector('.bs-open-elsewhere')`), 'the warning again (fresh note)')
  check(await a.js<boolean>(`${dialogText}.includes('last active just now')`), 'under a minute: last active just now')
  check(await a.clickEl(`b => (b.textContent || '').trim() === 'Open anyway'`, '.bs-open-elsewhere button'), 'Open anyway clicked')
  check(await a.waitFor(`!document.querySelector('.bs-open-elsewhere') && document.querySelector('.bs-topbar, header')`, 20000), 'the library opens')
  check((await a.libraryPath()) === lib, 'the library is open')
  const own = path.join(lib, OWN)
  check(fs.existsSync(own), 'this computer\'s note is written')
  if (fs.existsSync(own)) {
    const n = JSON.parse(fs.readFileSync(own, 'utf8')) as OpenNote
    check(n.computer === 'THIS-PC' && n.fingerprint === null && n.saves === 0, 'the note names this computer, no fingerprint while held', JSON.stringify(n))
  }
  check(fs.existsSync(other), 'the other computer\'s note is left alone')
  check(await a.waitFor(`document.querySelector('.bs-open-elsewhere-banner')`), 'the banner shows')
  check(await a.js<boolean>(`(document.querySelector('.bs-open-elsewhere-banner')?.textContent || '').includes(${JSON.stringify(alsoOpenOnText('OTHER-PC'))})`), 'the banner says Also open on OTHER-PC')
  const bannerBg = await a.js<string>(`getComputedStyle(document.querySelector('.bs-open-elsewhere-banner')).backgroundColor`)
  const orange = await a.js<string>(`(() => { const d = document.createElement('div'); d.style.background = 'var(--bs-temporary)'; document.body.appendChild(d); const c = getComputedStyle(d).backgroundColor; d.remove(); return c })()`)
  check(bannerBg !== orange, 'the banner is not the orange of `temporary`', `${bannerBg} vs ${orange}`)
  await looks(a, '.bs-open-elsewhere-banner', 'banner', 'the banner while the library is also open on OTHER-PC')

  // the other note goes stale: the next focus check hides the banner
  writeOther(lib, 3 * 60_000 + 30_000)
  await a.js(`window.dispatchEvent(new Event('focus'))`)
  check(await a.waitFor(`!document.querySelector('.bs-open-elsewhere-banner')`), 'a stale note: the banner goes on the next focus check')
  writeOther(lib, 5_000)
  await a.js(`window.dispatchEvent(new Event('focus'))`)
  check(await a.waitFor(`document.querySelector('.bs-open-elsewhere-banner')`), 'fresh again: the banner is back')

  // quit: this computer's final note (with the fingerprint) stays in the folder (the app's own before-quit; Prompt 259, Y-1: it was removed before)
  app.emit('before-quit', { preventDefault: () => undefined })
  check(fs.existsSync(own) && (JSON.parse(fs.readFileSync(own, 'utf8')) as OpenNote).fingerprint !== null, 'quit leaves this computer\'s released note (with the fingerprint)')
  check(fs.existsSync(other), 'quit leaves the other computer\'s note')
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
    fs.writeFileSync(
      path.join(SHOTS, 'index.md'),
      `# Prompt 257 - open on another computer (OC-1..OC-3)\n\nMade by scripts/verify-visual-open-elsewhere.ts on a synthetic library (a temp folder), at 1280 x 800 and a non-maximised 1100 x 750, light and dark.\n\n${shots.join('\n')}\n`
    )
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-visual-open-elsewhere: all checks passed' : `verify-visual-open-elsewhere: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
