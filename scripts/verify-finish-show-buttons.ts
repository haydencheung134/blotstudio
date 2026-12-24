// Prompt 307 (spec Rev 338 FP-1) - the REAL built app on a synthetic library (qaFixture):
//   1. `Save to library` has the sentence `The figure goes to Figures and its passport to passports in your library folder.` in its tooltip;
//   2. after it, the toast says `Saved to the library` and has `Show figure`, `Show passport` and `Save a copy elsewhere`;
//   3. `Show figure` asks File Explorer to show the saved file selected (a file that exists, inside the library); `Show passport` opens the figure's passport
//      folder (a folder that exists, inside the library's passports, with its passport.json). The shell is replaced in main by a recorder, so no window opens;
//   4. `Save as` (its dialog answered in main with a temp file) has `Show figure` and `Show passport` too.
// Needs `npm run build` first.
//   npm run verify -- --lane 307 --only finish-show-buttons --timeout 300
import { app, ipcMain, shell } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'
import { SAVE_TO_LIBRARY_NOTE, SAVED_TO_LIBRARY, SHOW_FIGURE_LABEL, SHOW_PASSPORT_LABEL } from '../src/renderer/src/components/figures/finishMenu'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-307-show-'))
prepareRealApp(path.join(root, 'ud-normal'))

// the shell in main: recorded, never run
const shown: string[] = []
const opened: string[] = []
const s = shell as unknown as { showItemInFolder: (p: string) => void; openPath: (p: string) => Promise<string> }
s.showItemInFolder = (p: string) => void shown.push(p)
s.openPath = async (p: string) => {
  opened.push(p)
  return ''
}

const toastText = (text: string): string => `[...document.querySelectorAll('.bs-toast')].find((e) => (e.textContent || '').includes(${JSON.stringify(text)}))`
const inside = (parent: string, child: string): boolean => {
  const rel = path.relative(parent.toLowerCase(), child.toLowerCase())
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)
}

async function openMenu(a: RealApp): Promise<boolean> {
  for (let i = 0; i < 4; i++) {
    if (await a.js<boolean>(`Boolean(document.querySelector('.bs-figure-grid-export-menu [data-finish-entry]'))`)) return true
    await a.clickEl(`b => (b.textContent || '').trim() === '▾'`, '.bs-figure-grid-finish-wrap button')
    if (await a.waitFor(`Boolean(document.querySelector('.bs-figure-grid-export-menu [data-finish-entry]'))`, 1500)) return true
  }
  return false
}

async function saveToLibrary(a: RealApp): Promise<string[]> {
  await a.js(`(() => { for (const b of document.querySelectorAll('.bs-toast-dismiss')) b.click() })()`)
  await openMenu(a)
  await a.js(`document.querySelector('.bs-figure-grid-export-menu [data-finish-entry="saveLibrary"]').click()`)
  const ok = await a.waitFor(`Boolean(${toastText(SAVED_TO_LIBRARY)})`, 30000)
  check(ok, `the toast says "${SAVED_TO_LIBRARY}"`)
  return ok ? a.js<string[]>(`[...${toastText(SAVED_TO_LIBRARY)}.querySelectorAll('.bs-toast-action')].map((b) => (b.textContent || '').trim())`) : []
}

const clickAction = (label: string, inToast: string): string =>
  `(() => { const b = [...${toastText(inToast)}.querySelectorAll('.bs-toast-action')].find((x) => (x.textContent || '').trim() === ${JSON.stringify(label)}); if (!b) return false; b.click(); return true })()`

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  check(shell.showItemInFolder === s.showItemInFolder, 'the shell is recorded in this test (no File Explorer window opens)')
  const fixture = await buildFixture(root)
  const library = fixture.library
  const a = await launchRealApp(root)
  await a.clickEl(`b => (b.textContent || '').trim() === 'My Figures'`)
  await a.sleep(700)
  await a.js(`(() => { const rows = [...document.querySelectorAll('.bs-tree-cell--name')].filter((e) => (e.textContent || '').trim().startsWith('Figure 3')); rows[0].click() })()`)
  await a.sleep(3000)

  log.push('1. the sentence on Save to library')
  check(await openMenu(a), 'the Finish menu is open')
  const title = await a.js<string>(`document.querySelector('.bs-figure-grid-export-menu [data-finish-entry="saveLibrary"]')?.title || ''`)
  check(title.includes(SAVE_TO_LIBRARY_NOTE), `Save to library's tooltip: "${title}"`)

  log.push('2-3. the toast and Show figure')
  const labels = await saveToLibrary(a)
  check(JSON.stringify(labels) === JSON.stringify([SHOW_FIGURE_LABEL, SHOW_PASSPORT_LABEL, 'Save a copy elsewhere']), `its buttons: ${labels.join(' | ')}`)
  const message = await a.js<string>(`(${toastText(SAVED_TO_LIBRARY)}?.querySelector('span')?.textContent) || ''`)
  check(message.startsWith(`${SAVED_TO_LIBRARY}: Exports/`) && message.includes('passport in passports/'), `the toast says where the figure and its passport went: "${message}"`)
  check(await a.js<boolean>(clickAction(SHOW_FIGURE_LABEL, SAVED_TO_LIBRARY)), 'Show figure was pressed')
  for (let i = 0; i < 40 && shown.length === 0; i++) await a.sleep(100)
  const file = shown[0] ?? ''
  check(file !== '' && fs.existsSync(file) && fs.statSync(file).isFile() && inside(path.join(library, 'Exports'), file), `Show figure shows the saved file selected (${file})`)
  check(opened.length === 0, 'Show figure opened nothing')

  log.push('3. Show passport')
  await saveToLibrary(a)
  check(await a.js<boolean>(clickAction(SHOW_PASSPORT_LABEL, SAVED_TO_LIBRARY)), 'Show passport was pressed')
  for (let i = 0; i < 40 && opened.length === 0; i++) await a.sleep(100)
  const folder = opened[0] ?? ''
  check(folder !== '' && fs.existsSync(folder) && fs.statSync(folder).isDirectory() && inside(path.join(library, 'passports'), folder) && fs.existsSync(path.join(folder, 'passport.json')), `Show passport opens the figure's passport folder (${folder})`)

  log.push('4. Save as')
  const target = path.join(root, 'elsewhere', 'Figure 3.png')
  fs.mkdirSync(path.dirname(target), { recursive: true })
  ipcMain.removeHandler('export:showSaveDialog')
  ipcMain.handle('export:showSaveDialog', () => target)
  await a.js(`(() => { for (const b of document.querySelectorAll('.bs-toast-dismiss')) b.click() })()`)
  await openMenu(a)
  await a.js(`document.querySelector('.bs-figure-grid-export-menu [data-finish-entry="saveElsewhere"]').click()`)
  check(await a.waitFor(`Boolean(${toastText('Saved to ')})`, 30000), 'Save as: the toast follows')
  const asLabels = await a.js<string[]>(`[...${toastText('Saved to ')}.querySelectorAll('.bs-toast-action')].map((b) => (b.textContent || '').trim())`)
  check(JSON.stringify(asLabels) === JSON.stringify([SHOW_FIGURE_LABEL, SHOW_PASSPORT_LABEL]) && fs.existsSync(target), `Save as: the file is written and its toast has ${asLabels.join(' | ')}`)
  shown.length = 0
  check(await a.js<boolean>(clickAction(SHOW_FIGURE_LABEL, 'Saved to ')), 'Save as: Show figure was pressed')
  for (let i = 0; i < 40 && shown.length === 0; i++) await a.sleep(100)
  check(shown[0] === target, `Save as: Show figure shows the chosen file (${shown[0] ?? 'nothing'})`)
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-finish-show-buttons: all checks passed' : `verify-finish-show-buttons: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
