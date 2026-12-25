// Prompt 282 (K-1, K-3, spec Rev 330) - the title bar in the REAL built app on a synthetic library:
//   1. the order: the Library button, the saved text, Undo, Redo (left to right, nothing between them), then Recycle Bin, Clipboard, Cite, `?`;
//   2. no `Tutorial` text button; `?` opens the tour picker (`Start the tutorial?` with `Start all`), so the tutorial start is reached from it;
//   3. at 1280 px the saved text reads `Saved …`; below 1280 px (1100, 1000) it is hidden; nothing in the bar is cut off.
// Prompt 320 (TB2-2, TB2-4, spec Rev 343): the order is now the contract's - My library, the save status, a divider, Undo, Redo, a divider, Search, Clipboard,
// Recycle Bin, Settings, `Cite` (a word), `?` (TOPBAR_RIGHT_ORDER) - and the save status hides below 1280 px instead of shortening below 1100 px.
// Needs `npm run build` first (level 0 does it).
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, launchRealApp, prepareRealApp } from './helpers/realApp'
import { TUTORIAL_START_ALL } from '../src/shared/tutorialSteps'
import { TOPBAR_RIGHT_ORDER } from '../src/shared/tabLabels'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-282-topbar-'))
prepareRealApp(path.join(root, 'ud-normal'))

interface Bar {
  order: string[]
  tutorialText: number
  overflow: boolean
  saveText: string
  saveShown: string
  saveWidth: number
}
const BAR = `(() => {
  const actions = document.querySelector('.bs-topbar-actions')
  const name = (e) => {
    if (e.matches('.bs-save-indicator')) return 'saved'
    if (e.matches('.bs-topbar-divider')) return 'divider'
    if (e.querySelector && e.querySelector('[data-tutorial="library-switch"]') || e.getAttribute('data-tutorial') === 'library-switch') return 'library'
    if (e.getAttribute('data-history-split')) return e.getAttribute('data-history-split')
    return e.getAttribute('aria-label') || (e.textContent || '').trim() || e.className
  }
  const kids = [...actions.children].filter((e) => e.offsetParent && e.getBoundingClientRect().width > 0 && getComputedStyle(e).display !== 'none').sort((p, q) => p.getBoundingClientRect().left - q.getBoundingClientRect().left)
  const bar = document.querySelector('.bs-topbar')
  const ind = document.querySelector('.bs-save-indicator')
  const shown = ind ? [...ind.childNodes].filter((n) => n.nodeType === 3 || (n.offsetParent !== null && getComputedStyle(n).display !== 'none')).map((n) => n.textContent).join('') : ''
  const last = Math.max(...kids.map((e) => e.getBoundingClientRect().right))
  return { order: kids.map(name), tutorialText: [...document.querySelectorAll('.bs-topbar button')].filter((b) => (b.textContent || '').trim() === 'Tutorial').length,
    overflow: bar.scrollWidth > bar.clientWidth + 1 || last > window.innerWidth, saveText: ind ? ind.textContent : '', saveShown: shown, saveWidth: ind ? ind.getBoundingClientRect().width : 0 }
})()`

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  await buildFixture(root)
  const a = await launchRealApp(root)
  // one save through the app's own save path, so the indicator has its words: Undo of the fixture's last step (the indicator shows nothing before the first save)
  check(await a.clickEl(`(b) => b.getAttribute('aria-label') === 'Undo'`, '.bs-topbar button'), 'the Undo button is pressed (one save)')
  await a.sleep(1200)
  let bar = await a.js<Bar>(BAR)
  const want = [...TOPBAR_RIGHT_ORDER] as string[]
  check(bar.order.join('|') === want.join('|'), `TB2-2: the right group in the contract's order (${bar.order.join(' | ')})`)
  check(bar.order.indexOf('Help') === bar.order.length - 1, 'K-1: `?` is last')
  check(bar.tutorialText === 0, 'K-3: no `Tutorial` text button in the title bar')
  check(/^Saved /.test(bar.saveText) && bar.saveShown.startsWith('Saved '), `1280 px: the saved text reads in full (${bar.saveShown || 'empty'})`)
  check(!bar.overflow, '1280 px: nothing in the bar is cut off')

  // TB2-4: below 1280 px the save status hides (the library name has been shrinking first)
  for (const w of [1100, 1000]) {
    await a.size(w, 750)
    bar = await a.js<Bar>(BAR)
    check(bar.order.join('|') === want.filter((n) => n !== 'saved').join('|'), `${w} px: the save status is hidden, the rest keeps its order (${bar.order.join(' | ')})`)
    check(!bar.overflow, `${w} px: nothing in the bar is cut off`)
  }
  await a.size(1280, 800)

  // K-3: `?` reaches the tutorial start
  const pressed = await a.clickEl(`(b) => b.getAttribute('aria-label') === 'Help'`, '.bs-topbar button')
  const picker = await a.waitFor(`(() => { const d = document.querySelector('.bs-delete-crop-modal'); return Boolean(d) && /Start the tutorial/.test(d.textContent || '') && [...d.querySelectorAll('button')].some((b) => b.textContent === ${JSON.stringify(TUTORIAL_START_ALL)}) })()`, 6000)
  check(pressed && picker, 'K-3: `?` opens the tour picker with its start actions')
  await a.clickEl(`(b) => (b.textContent || '').trim() === 'Cancel'`, '.bs-delete-crop-modal button')
  a.win.destroy()
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-topbar-order: all checks passed' : `verify-topbar-order: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
