// Prompt 282 (K-1, K-3, spec Rev 330) - the title bar in the REAL built app on a synthetic library:
//   1. the order: the Library button, the saved text, Undo, Redo (left to right, nothing between them), then Recycle Bin, Clipboard, Cite, `?`;
//   2. no `Tutorial` text button; `?` opens the tour picker (`Start the tutorial?` with `Start all`), so the tutorial start is reached from it;
//   3. at 1280 and 1100 px the saved text reads `Saved …`; below 1100 px (1000) it shortens to the time (no `Saved ` word); nothing in the bar is cut off.
// Needs `npm run build` first (level 0 does it).
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, launchRealApp, prepareRealApp } from './helpers/realApp'
import { TUTORIAL_START_ALL } from '../src/shared/tutorialSteps'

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
    if (e.querySelector && e.querySelector('[data-tutorial="library-switch"]') || e.getAttribute('data-tutorial') === 'library-switch') return 'library'
    if (e.getAttribute('data-history-split')) return e.getAttribute('data-history-split')
    return e.getAttribute('aria-label') || (e.textContent || '').trim() || e.className
  }
  const kids = [...actions.children].filter((e) => e.offsetParent && e.getBoundingClientRect().width > 0).sort((p, q) => p.getBoundingClientRect().left - q.getBoundingClientRect().left)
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
  const at = (n: string): number => bar.order.indexOf(n)
  check(at('library') >= 0 && at('saved') === at('library') + 1 && at('undo') === at('saved') + 1 && at('redo') === at('undo') + 1, `K-1: Library, saved text, Undo, Redo in a row (${bar.order.join(' | ')})`)
  check(at('Recycle Bin') > at('redo') && at('Help') === bar.order.length - 1, 'K-1: the right-hand group (Recycle Bin ... `?`) follows Redo; `?` is last')
  check(bar.tutorialText === 0, 'K-3: no `Tutorial` text button in the title bar')
  check(/^Saved /.test(bar.saveText) && bar.saveShown.startsWith('Saved '), `1280 px: the saved text reads in full (${bar.saveShown || 'empty'})`)
  check(!bar.overflow, '1280 px: nothing in the bar is cut off')

  await a.size(1100, 750)
  bar = await a.js<Bar>(BAR)
  check(bar.saveShown.startsWith('Saved ') && !bar.overflow, `1100 px: the saved text still reads in full and nothing is cut off (${bar.saveShown || 'empty'})`)
  // below 1100 px the title bar's narrow rules apply (the same container width as the review pill's, Prompt 186)
  await a.size(1000, 750)
  bar = await a.js<Bar>(BAR)
  check(/^Saved /.test(bar.saveText) && !bar.saveShown.startsWith('Saved') && bar.saveShown.length > 0, `1000 px: the saved text shortens to the time (${bar.saveShown || 'empty'}, ${Math.round(bar.saveWidth)} px)`)
  check(!bar.overflow, `1000 px: nothing in the bar is cut off (${bar.order.join(' | ')})`)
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
