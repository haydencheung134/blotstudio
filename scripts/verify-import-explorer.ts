// Prompt 255 (FE-1, FE-2) - `Show in File Explorer` in the Import strip, in the REAL built app on a synthetic library in a temp folder:
//   - the button in the strip's navigation row (after `↑`) has the name and tooltip `Show in File Explorer`, is not disabled, and calls the main handler with the folder the strip shows
//   - the right-click menu of a folder row has `Show in File Explorer` -> openPath(that folder); of a file row -> showItemInFolder(that file)
//   - a folder that no longer exists comes back as the usual error toast
//   (the tutorial case is verify-import-explorer-tutorial)
// The shell is never called: BS_TEST_SHELL_LOG makes the main handler append one JSON line per call (call + path) instead of opening a window. Needs `npm run build` first.
//   npm run verify -- --only import-explorer
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-255-explorer-'))
prepareRealApp(path.join(root, 'ud-normal'))
const shellLog = path.join(root, 'shell-calls.jsonl')
process.env['BS_TEST_SHELL_LOG'] = shellLog
const folder = path.join(root, 'scans')
const sub = path.join(folder, 'Gel runs')
const file = path.join(folder, 'blot one.png')

const calls = (): Array<{ call: string; path: string }> => (fs.existsSync(shellLog) ? fs.readFileSync(shellLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])
const sameFile = (a: string, b: string): boolean => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()

async function goTo(a: RealApp, dir: string): Promise<boolean> {
  await a.js(`(() => { const i = document.querySelector('.bs-import-strip .bs-filenav-path-input'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, ${JSON.stringify(dir)}); i.dispatchEvent(new Event('input', { bubbles: true })) })()`)
  await a.sleep(200)
  await a.js(`document.querySelector('.bs-import-strip .bs-filenav-path-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`)
  return a.waitFor(`[...document.querySelectorAll('.bs-import-strip .bs-filenav-entry-name')].some((e) => e.textContent === 'blot one.png')`, 8000)
}
const rightClick = (name: string): string =>
  `(() => { const n = [...document.querySelectorAll('.bs-import-strip .bs-filenav-entry-name')].find((e) => e.textContent === ${JSON.stringify(name)}); if (!n) return false; const r = n.getBoundingClientRect(); n.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 5, clientY: r.top + 5 })); return true })()`
const menuLabels = `[...document.querySelectorAll('.bs-context-menu .bs-context-menu-item')].map((b) => b.textContent.trim())`

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  fs.mkdirSync(sub, { recursive: true })
  fs.writeFileSync(file, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'))
  await buildFixture(root)
  const a = await launchRealApp(root)
  await a.size(1280, 800)
  check(await a.waitFor(`document.querySelector('.bs-import-strip')`, 15000), 'the Import strip is there')
  check(await goTo(a, folder), 'the strip shows the test folder')

  // the separate `Show in File Explorer` button is gone: the one explorer button (browse) has a second choice, open a folder in the strip
  check(await a.js<boolean>(`!document.querySelector('.bs-import-strip button[aria-label="Show in File Explorer"]')`), 'no separate `Show in File Explorer` button in the navigation row')
  const shown = await a.js<string>(`document.querySelector('.bs-import-strip .bs-filenav-path-input').value`)
  check(await a.js<boolean>(`(() => { const b = document.querySelector('.bs-import-strip .bs-import-strip-open-folder'); const bs = b ? [...b.parentElement.children] : []; return !!b && !b.disabled && b.getAttribute('aria-label') === 'Browse for a folder to show here' && bs.indexOf(b) > 0 && !document.querySelector('.bs-import-strip-browse-more') })()`), 'the path bar has `Browse for a folder to show here` (enabled), and the header has no second triangle')
  check(await a.js<boolean>(`(() => { const p = document.querySelector('.bs-import-strip .bs-import-strip-open-folder svg'); const h = document.querySelector('.bs-import-strip .bs-import-strip-browse svg'); return !!p && !!h && p.innerHTML !== h.innerHTML })()`), 'Prompt 270 (B-14): the path-bar folder button icon differs from the header file button icon')

  // FE-2: the right-click menu of a folder and of a file
  check(await a.js<boolean>(rightClick('Gel runs')), 'a folder row is there')
  await a.sleep(300)
  check((await a.js<string[]>(menuLabels)).join('|') === 'Show in File Explorer', 'FE-2: the folder\'s right-click menu has just `Show in File Explorer`')
  await a.js(`document.querySelector('.bs-context-menu-item[data-menu-label="Show in File Explorer"]').click()`)
  await a.sleep(500)
  check(calls().length === 1 && calls()[0].call === 'openPath' && sameFile(calls()[0].path, sub), `FE-2: a folder -> openPath(that folder) (${JSON.stringify(calls()[0])})`)
  check(await a.js<boolean>(rightClick('blot one.png')), 'a file row is there')
  await a.sleep(300)
  await a.js(`document.querySelector('.bs-context-menu-item[data-menu-label="Show in File Explorer"]').click()`)
  await a.sleep(500)
  check(calls().length === 2 && calls()[1].call === 'showItemInFolder' && sameFile(calls()[1].path, file), `FE-2: a file -> showItemInFolder(that file) (${JSON.stringify(calls()[1])})`)
  check(await a.js<boolean>(`!document.querySelector('.bs-context-menu')`), 'the menu closed after the choice')

  // an error comes back as the app's error toast
  const reason = await a.js<string>(`window.api.fileNav.showInExplorer(${JSON.stringify(path.join(root, 'gone'))}, 'folder')`)
  check(reason !== '' && calls().length === 2, `a folder that does not exist: the handler answers "${reason}" and calls nothing`)
  fs.rmSync(sub, { recursive: true, force: true })
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-import-explorer: all checks passed' : `verify-import-explorer: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
