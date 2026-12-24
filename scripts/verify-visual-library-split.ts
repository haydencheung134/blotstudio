// Prompt 245 (spec Rev 314 SD-2, SD-4, SD-6) in the REAL built app, on a SYNTHETIC library in a temp folder (never a user's), at 1280 x 800 and a non-maximised
// 1100 x 750, light and dark: the split dialog at open with two versions, with three (one damaged), the `Use … instead` confirm, Cancel back to the chooser, the
// banner when a copy appears while the library is open (on window focus), its Details, and the swap from there (the library closes, swaps and opens again).
// Every view: text 12 px or larger, 4.5:1, nothing cut off, inside the window; one standout (the primary button) per view.
// Pictures go to qa-shots/245/ (BS245_SHOTS overrides) with index.md. Needs `npm run build` first.
//   npm run verify -- --lane 245 --only visual-library-split --timeout 300
import { app } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, drawnTextProblems, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'
import { openOrCreateProjectDatabase, projectDbPath } from '../src/main/db/connection'
import { createBlankPanel } from '../src/main/db/figurePanelRepository'
import { completeTokens, resolveTheme, THEME_TOKEN_NAMES } from '../src/shared/themes'
import { KEPT_NAME_PATTERN, SPLIT_TITLE, SPLIT_UNDER_ROWS, SPLIT_UNREADABLE, splitBannerText } from '../src/shared/librarySplit'

const SHOTS = process.env['BS245_SHOTS'] ?? path.resolve('qa-shots/245')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-245-visual-'))
prepareRealApp(path.join(root, 'ud-normal'))
process.env['BS_SPLIT_CHECK_MIN_MS'] = '0' // the focus check every time (the app keeps its once-a-minute limit otherwise)

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string, detail = ''): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${!cond && detail ? `: ${detail}` : ''}`)
  if (!cond) failures++
}
const shots: string[] = []
const sha = (file: string): string => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')

async function sizeTo(a: RealApp, w: number, h: number): Promise<void> {
  if (a.win.isMaximized()) a.win.unmaximize()
  await a.size(w, h)
}
async function setTheme(a: RealApp, id: string): Promise<void> {
  const theme = resolveTheme(id, false)
  const tokens = completeTokens(theme)
  const entries = THEME_TOKEN_NAMES.map((name) => [`--bs-${name}`, tokens[name]])
  await a.js(`(() => { const root = document.documentElement; for (const [k, v] of ${JSON.stringify(entries)}) root.style.setProperty(k, v); root.style.colorScheme = ${JSON.stringify(theme.type)}; root.dataset.theme = ${JSON.stringify(theme.id)} })()`)
  await a.sleep(300)
}

// the view's rules, then pictures at both sizes in light and dark
async function looks(a: RealApp, selector: string, name: string, caption: string): Promise<void> {
  for (const [w, h] of [[1280, 800], [1100, 750]] as const) {
    for (const theme of ['lightModern', 'darkModern']) {
      await sizeTo(a, w, h)
      await setTheme(a, theme)
      const problems = await drawnTextProblems(a, selector)
      check(problems.length === 0, `${name} ${w}x${h} ${theme}: 12 px, 4.5:1, nothing cut off, inside the window`, problems.slice(0, 4).join('; '))
      const file = `${name}-${w}x${h}-${theme === 'lightModern' ? 'light' : 'dark'}.png`
      await a.shot(path.join(SHOTS, file))
      shots.push(`- \`${file}\`: ${caption} (${w} x ${h}, ${theme === 'lightModern' ? 'light' : 'dark'})`)
    }
  }
  await setTheme(a, 'lightModern')
  await sizeTo(a, 1280, 800)
}

const primaryCount = (scope: string): string => `document.querySelectorAll(${JSON.stringify(`${scope} .bs-split-btn--primary`)}).length`
const dialogText = `(document.querySelector('.bs-split-dialog')?.textContent || '')`

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  const fixture = await buildFixture(root)
  const lib = fixture.library
  // the other computer's version: the same library with two more figures (made on a copy, then put beside project.sqlite as OneDrive does)
  const otherDir = path.join(root, 'other computer')
  fs.mkdirSync(otherDir, { recursive: true })
  fs.copyFileSync(projectDbPath(lib), projectDbPath(otherDir))
  const odb = openOrCreateProjectDatabase(otherDir, { backup: false })
  createBlankPanel(odb, { parentId: null, title: 'Figure 4 - made on the laptop', numLanes: 4, notes: '', tagNames: [] })
  createBlankPanel(odb, { parentId: null, title: 'Figure 5 - laptop, second try', numLanes: 4, notes: '', tagNames: [] })
  odb.close()
  const laptop = path.join(lib, 'project-LAPTOP-2.sqlite')
  fs.copyFileSync(projectDbPath(otherDir), laptop)
  const laptopSha = sha(laptop)

  const a = await launchRealApp(root, { held: true })
  check(await a.waitFor(`document.querySelector('.bs-split-dialog')`), 'the dialog shows at open, before the library is used')
  check(await a.js<boolean>(`${dialogText}.includes(${JSON.stringify(SPLIT_TITLE)})`), 'title')
  check(await a.js<boolean>(`${dialogText}.includes(${JSON.stringify(SPLIT_UNDER_ROWS)}) && ${dialogText}.includes('let a sync app (for example OneDrive) finish syncing')`), 'Q-2 (Prompt 259): the text under the rows names a sync app generically')
  check((await a.js<number>(`document.querySelectorAll('.bs-split-row').length`)) === 2, 'two versions: two rows')
  check(await a.js<boolean>(`${dialogText}.includes('In use') && ${dialogText}.includes('Figure 5 - laptop, second try') && /4 figures/.test(${dialogText})`), 'the copy row names its newest figure and counts')
  check((await a.js<number>(primaryCount('.bs-split-dialog'))) === 1, 'one standout: Open with project.sqlite')
  await looks(a, '.bs-split-dialog', 'dialog-two', 'the dialog at open with two versions')

  // Cancel goes back to the chooser; a damaged copy is added and the library chosen again: three rows
  check(await a.clickEl(`b => (b.textContent || '').trim() === 'Cancel'`, '.bs-split-dialog button'), 'Cancel clicked')
  check(await a.waitFor(`document.querySelector('.bs-library-chooser') && !document.querySelector('.bs-split-dialog')`), 'Cancel: back to the library chooser')
  const damaged = Buffer.from(fs.readFileSync(projectDbPath(lib)))
  for (let i = 100; i < damaged.length; i += 5) damaged[i] = (damaged[i] + 77) & 0xff
  fs.writeFileSync(path.join(lib, 'project (1).sqlite'), damaged)
  check(await a.clickEl(`e => (e.textContent || '').includes(${JSON.stringify(path.basename(lib))})`, '.bs-library-chooser-row'), 'the library chosen again')
  check(await a.waitFor(`document.querySelectorAll('.bs-split-row').length === 3`), 'three versions: three rows')
  check(await a.js<boolean>(`${dialogText}.includes(${JSON.stringify(SPLIT_UNREADABLE)})`), 'the damaged copy says it cannot be read')
  check((await a.js<number>(`document.querySelectorAll('.bs-split-use').length`)) === 1, '`Use … instead` only on the readable copy')
  await looks(a, '.bs-split-dialog', 'dialog-three-damaged', 'three versions, one damaged (no `Use … instead` on it)')

  // the confirm
  check(await a.clickEl(`b => (b.textContent || '').startsWith('Use project-LAPTOP-2.sqlite instead')`, '.bs-split-dialog button'), '`Use … instead` clicked')
  check(await a.waitFor(`document.querySelector('.bs-split-confirm')`), 'the confirm shows')
  check(await a.js<boolean>(`/project\\.sqlite will be kept as "project \\(replaced \\d{4}-\\d{2}-\\d{2} \\d{4}\\)\\.sqlite", and "project-LAPTOP-2\\.sqlite" becomes project\\.sqlite\\. Nothing is deleted\\./.test(document.querySelector('.bs-split-confirm').textContent)`), 'the confirm sentence')
  check((await a.js<number>(primaryCount('.bs-split-confirm'))) === 1, 'the confirm has one standout')
  await looks(a, '.bs-split-confirm', 'confirm', 'the `Use … instead` confirm')
  check(await a.clickEl(`b => (b.textContent || '').trim() === 'Cancel'`, '.bs-split-confirm button'), 'the confirm cancelled')
  check(sha(laptop) === laptopSha, 'the copy is unchanged after the dialog read it')

  // Open with project.sqlite
  check(await a.clickEl(`b => (b.textContent || '').trim() === 'Open with project.sqlite'`, '.bs-split-dialog button'), 'Open with project.sqlite clicked')
  check(await a.waitFor(`!document.querySelector('.bs-split-dialog') && document.querySelector('.bs-topbar, header')`, 20000), 'the library opens')
  check((await a.libraryPath()) === lib, 'the library is open')
  await a.sleep(1500)

  // SD-6: a copy appears while open; on focus the banner names it
  fs.copyFileSync(projectDbPath(otherDir), path.join(lib, 'project 2.sqlite'))
  await a.js(`window.dispatchEvent(new Event('focus'))`)
  check(await a.waitFor(`document.querySelector('.bs-split-banner')`), 'the banner shows on focus')
  check(await a.js<boolean>(`(document.querySelector('.bs-split-banner').textContent || '').includes(${JSON.stringify(splitBannerText('project 2.sqlite'))})`), 'the banner names the copy')
  check(await a.js<boolean>(`(document.querySelector('.bs-split-banner').textContent || '').startsWith('A sync app (for example OneDrive) kept a second version of this library')`), 'Q-2 (Prompt 259): the banner names a sync app generically')
  const bannerBg = await a.js<string>(`getComputedStyle(document.querySelector('.bs-split-banner')).backgroundColor`)
  const orange = await a.js<string>(`(() => { const d = document.createElement('div'); d.style.background = 'var(--bs-temporary)'; document.body.appendChild(d); const c = getComputedStyle(d).backgroundColor; d.remove(); return c })()`)
  check(bannerBg !== orange, 'the banner is not the orange of `temporary`', `${bannerBg} vs ${orange}`)
  await looks(a, '.bs-split-banner', 'banner', 'the banner when a copy appears while the library is open')
  // × closes it; it is not don't-show-again (a later Details shows the same dialog)
  check(await a.clickEl(`b => b.getAttribute('aria-label') === 'Close'`, '.bs-split-banner button'), '× clicked')
  check(await a.waitFor(`!document.querySelector('.bs-split-banner')`), 'the banner closes')
  fs.copyFileSync(projectDbPath(otherDir), path.join(lib, 'project-DESKTOP-ABC123.sqlite'))
  await a.js(`window.dispatchEvent(new Event('focus'))`)
  check(await a.waitFor(`document.querySelector('.bs-split-banner')`), 'another new copy: the banner again')
  check(await a.clickEl(`b => (b.textContent || '').trim() === 'Details'`, '.bs-split-banner button'), 'Details clicked')
  check(await a.waitFor(`document.querySelectorAll('.bs-split-row').length === 5`), 'Details: the same dialog, every version (5)')
  await looks(a, '.bs-split-dialog', 'details-while-open', 'Details from the banner while the library is open')

  // the swap from Details: the library closes, the files swap, the library opens again
  const liveSha = sha(projectDbPath(lib))
  check(await a.clickEl(`b => (b.textContent || '').startsWith('Use project-LAPTOP-2.sqlite instead')`, '.bs-split-dialog button'), '`Use … instead` from Details')
  check(await a.clickEl(`b => (b.textContent || '').startsWith('Use project-LAPTOP-2.sqlite')`, '.bs-split-confirm button'), 'the confirm accepted')
  const reopened = await a.waitFor(`document.querySelector('.bs-topbar, header') && !document.querySelector('.bs-split-dialog')`, 30000)
  await a.sleep(2500)
  check(reopened && (await a.libraryPath()) === lib, 'the library opens again after the swap')
  check(sha(projectDbPath(lib)) === laptopSha || !fs.existsSync(laptop), 'project.sqlite is now the laptop version')
  const kept = fs.readdirSync(lib).filter((x) => KEPT_NAME_PATTERN.test(x))
  check(kept.length === 1 && sha(path.join(lib, kept[0])) === liveSha, 'the old project.sqlite is kept under the replaced name', kept.join())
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
      `# Prompt 245 - split detection at open (SD-2, SD-4, SD-6)\n\nMade by scripts/verify-visual-library-split.ts on a synthetic library (a temp folder), at 1280 x 800 and a non-maximised 1100 x 750, light and dark.\n\n${shots.join('\n')}\n`
    )
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-visual-library-split: all checks passed' : `verify-visual-library-split: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
