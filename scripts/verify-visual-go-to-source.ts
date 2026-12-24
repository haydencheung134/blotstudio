// Prompt 194 (GS-1, GS-2) - in the REAL built app: right-click a crop's frame on the image canvas, choose `Go to source` while the image's entry sits in a CLOSED folder, and the
// navigator opens that folder, scrolls the entry into view inside its own box, and highlights it (the highlight class is present, then gone after about 2 s). Synthetic library in a temp
// folder. Needs `npm run build` first.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-visual-go-to-source.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { createFolder, listActiveItems, moveItem, renameItem } from '../src/main/db/filesystemRepository'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

const IMAGE_NAME = 'Phospho-ERK 20 min'
const FOLDER_NAME = 'Gels May'
// BS194_SHOTS=<folder>: also save the picture the report judges (not part of the checks)
const SHOTS = process.env['BS194_SHOTS'] ?? ''

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-194-gs2-'))
prepareRealApp(path.join(root, 'ud-normal'))

// the entry's row, and its folder's row, by name (rows are plain DOM rows in the navigator)
const ROW = (name: string): string =>
  `(() => { const r = [...document.querySelectorAll('.bs-tree-row')].find((x) => ((x.querySelector('.bs-tree-name') || x.querySelector('.bs-tree-cell--name') || {}).textContent || '').startsWith(${JSON.stringify(name)})); return r || null })()`

// the navigator's visible box and the row's box, both in window pixels
const BOXES = (name: string): string => `(() => {
  const box = document.querySelector('.bs-fstree-scroll')
  const row = (${ROW(name)})
  if (!box || !row) return null
  const b = box.getBoundingClientRect()
  const r = row.getBoundingClientRect()
  return { boxTop: b.top, boxBottom: b.bottom, rowTop: r.top, rowBottom: r.bottom, revealed: row.classList.contains('bs-tree-row--revealed'), selected: row.classList.contains('bs-tree-row--selected') }
})()`

// a real right click on a point of the window, then the menu entry by its text
async function rightClickAt(a: RealApp, x: number, y: number): Promise<void> {
  a.win.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(x), y: Math.round(y) })
  a.win.webContents.sendInputEvent({ type: 'mouseDown', x: Math.round(x), y: Math.round(y), button: 'right', clickCount: 1 })
  a.win.webContents.sendInputEvent({ type: 'mouseUp', x: Math.round(x), y: Math.round(y), button: 'right', clickCount: 1 })
  await a.sleep(400)
}

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  const fixture = await buildFixture(root)
  // the setup happens on the closed library: a folder that holds the source image, and that folder is closed when the app starts
  const db = openOrCreateProjectDatabase(fixture.library)
  try {
    const folder = createFolder(db, null)
    renameItem(db, folder.id, FOLDER_NAME)
    const item = listActiveItems(db).find((i) => i.type === 'image' && i.name.startsWith(IMAGE_NAME))
    if (!item) throw new Error(`no image named ${IMAGE_NAME} in the fixture`)
    moveItem(db, item.id, folder.id)
  } finally {
    db.close()
  }

  const a = await launchRealApp(root)
  await a.size(1280, 800)
  check(await a.waitFor(`document.querySelectorAll('.bs-tree-row').length > 0`), 'the navigator lists the library')
  check(await a.js<boolean>(`(${ROW(IMAGE_NAME)}) === null`), 'precondition: the entry is hidden (its folder is closed)')

  // open the folder, open the image in it, then close the folder again: the canvas keeps the image, the navigator hides it
  await a.js(`(() => { const r = ${ROW(FOLDER_NAME)}; r.querySelector('.bs-tree-toggle').click() })()`)
  await a.sleep(400)
  await a.js(`(() => { (${ROW(IMAGE_NAME)}).click() })()`)
  await a.sleep(1500)
  check(await a.waitFor(`document.querySelector('.bs-image-canvas')`), 'the image is open on the canvas')
  await a.js(`(() => { (${ROW(FOLDER_NAME)}).querySelector('.bs-tree-toggle').click() })()`)
  await a.sleep(500)
  check(await a.js<boolean>(`(${ROW(IMAGE_NAME)}) === null`), 'precondition: the folder is closed again, the image is still open')

  // right-click inside the crop's frame: the crop covers the middle of the image
  const at = await a.centerOf('.bs-image-canvas')
  check(at !== null, 'the canvas has a centre to click')
  if (!at) return
  await rightClickAt(a, at.x, at.y)
  const offered = await a.js<string[]>(`[...document.querySelectorAll('.bs-context-menu-item')].map((e) => (e.textContent || '').trim())`)
  check(offered.includes('Go to source'), `a right click on the crop frame offers Go to source (menu: ${offered.join(' | ')})`)
  await a.js(`(() => { const e = [...document.querySelectorAll('.bs-context-menu-item')].find((x) => (x.textContent || '').trim() === 'Go to source'); if (e) e.click() })()`)

  // the highlight is given two frames later; the folder opens and the row is scrolled into the navigator's box
  check(await a.waitFor(`(${ROW(IMAGE_NAME)}) !== null`, 4000), 'Go to source opens the closed folder: the entry is in the navigator')
  await a.sleep(500)
  if (SHOTS !== '') await a.shot(path.join(SHOTS, '10-go-to-source-highlight.png'))
  const g = await a.js<{ boxTop: number; boxBottom: number; rowTop: number; rowBottom: number; revealed: boolean; selected: boolean } | null>(BOXES(IMAGE_NAME))
  check(g !== null, 'the entry row and the navigator box are both in the page')
  if (g) {
    check(g.rowTop >= g.boxTop - 1 && g.rowBottom <= g.boxBottom + 1, `the entry row is inside the navigator box (row ${Math.round(g.rowTop)}-${Math.round(g.rowBottom)}, box ${Math.round(g.boxTop)}-${Math.round(g.boxBottom)})`)
    check(g.revealed, 'the entry carries the temporary highlight class')
    check(g.selected, 'the entry is the selected row')
  }
  check(await a.js<boolean>(`(${ROW(FOLDER_NAME)}) !== null && (${ROW(IMAGE_NAME)}) !== null`), 'the folder stays open after the reveal')
  await a.sleep(3000)
  const later = await a.js<{ revealed: boolean } | null>(BOXES(IMAGE_NAME))
  check(later !== null && !later.revealed, 'the highlight is gone after 3 s')
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-visual-go-to-source: all checks passed' : `verify-visual-go-to-source: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
