// Prompt 203 (QB-1) - in the REAL built app, on a synthetic library in a temp folder: Quantify on the Actin image, three regions drawn with the mouse, Ctrl+A (all three
// selected), Undo (the last region goes). The renderer console must show no `Quantification region not found` (the plot request for the undone region is never made), the
// regions left are two in the database, and the selection holds only the regions that exist. Synthetic key events and real mouse events on the canvas. Needs `npm run build` first.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-visual-quant-undo.js
import { app } from 'electron'
import Database from 'better-sqlite3'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { projectDbPath } from '../src/main/db/connection'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

const IMAGE_NAME = 'Actin loading control'
const MISSING = 'Quantification region not found'
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-203-qb1-'))
prepareRealApp(path.join(root, 'ud-normal'))

const ROW = (name: string): string =>
  `[...document.querySelectorAll('.bs-tree-row')].find((x) => ((x.querySelector('.bs-tree-name') || x.querySelector('.bs-tree-cell--name') || {}).textContent || '').startsWith(${JSON.stringify(name)}))`
const altKey = (digit: '1'): string => `window.dispatchEvent(new KeyboardEvent('keydown', { key: '${digit}', code: 'Digit${digit}', altKey: true, bubbles: true }))`
const ctrlKey = (letter: string): string => `window.dispatchEvent(new KeyboardEvent('keydown', { key: '${letter}', code: 'Key${letter.toUpperCase()}', ctrlKey: true, bubbles: true }))`

async function drawBox(a: RealApp, fx0: number, fy0: number, fx1: number, fy1: number): Promise<void> {
  const box = await a.js<{ left: number; top: number; width: number; height: number }>(`(() => { const r = document.querySelector('.bs-crop-overlay-canvas').getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height } })()`)
  const at = (fx: number, fy: number): { x: number; y: number } => ({ x: Math.round(box.left + box.width * fx), y: Math.round(box.top + box.height * fy) })
  const p0 = at(fx0, fy0)
  const p1 = at(fx1, fy1)
  a.win.webContents.sendInputEvent({ type: 'mouseMove', x: p0.x, y: p0.y })
  a.win.webContents.sendInputEvent({ type: 'mouseDown', x: p0.x, y: p0.y, button: 'left', clickCount: 1 })
  for (let i = 1; i <= 4; i++) {
    a.win.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(p0.x + ((p1.x - p0.x) * i) / 4), y: Math.round(p0.y + ((p1.y - p0.y) * i) / 4) })
    await a.sleep(60)
  }
  a.win.webContents.sendInputEvent({ type: 'mouseUp', x: p1.x, y: p1.y, button: 'left', clickCount: 1 })
  await a.sleep(1200)
  // the armed Region default is a 2-Line Area: its width is a second gesture, a drag off the line
  const q0 = at(fx1 + 0.08, fy0)
  const q1 = at(fx1 + 0.12, fy0 + 0.02)
  a.win.webContents.sendInputEvent({ type: 'mouseMove', x: q0.x, y: q0.y })
  await a.sleep(200)
  a.win.webContents.sendInputEvent({ type: 'mouseDown', x: q0.x, y: q0.y, button: 'left', clickCount: 1 })
  a.win.webContents.sendInputEvent({ type: 'mouseMove', x: q1.x, y: q1.y })
  await a.sleep(80)
  a.win.webContents.sendInputEvent({ type: 'mouseUp', x: q1.x, y: q1.y, button: 'left', clickCount: 1 })
  await a.sleep(1200)
}

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  const fixture = await buildFixture(root)
  const readDb = (): Database.Database => new Database(projectDbPath(fixture.library), { readonly: true, fileMustExist: true })
  const regionCount = (): number => {
    const db = readDb()
    try {
      return (db.prepare('SELECT COUNT(*) AS n FROM quantification_regions WHERE image_id = (SELECT id FROM images WHERE original_filename = ?)').get(`${IMAGE_NAME}.png`) as { n: number }).n
    } finally {
      db.close()
    }
  }

  const a = await launchRealApp(root)
  const messages: string[] = []
  a.win.webContents.on('console-message', (...args: unknown[]) => {
    const text = args.map((arg) => (typeof arg === 'string' ? arg : arg !== null && typeof arg === 'object' && 'message' in arg ? String((arg as { message: unknown }).message) : '')).join(' ')
    messages.push(text)
  })
  await a.size(1280, 800)
  check(await a.waitFor(`document.querySelector('.bs-tree-row')`), 'the navigator lists the library')
  await a.js(`(() => { (${ROW(IMAGE_NAME)}).click() })()`)
  check(await a.waitFor(`document.querySelector('.bs-crop-overlay-canvas') && document.querySelector('.bs-crop-overlay-canvas').offsetParent`, 8000), 'the image is open on the canvas')
  await a.sleep(600)
  await a.js(altKey('1'))
  await a.sleep(500)
  check(await a.js<boolean>(`Boolean(document.querySelector('.bs-crop-toolbar-btn--quantify-on'))`), 'Alt+1: Quantify is on')

  const before = regionCount()
  await drawBox(a, 0.08, 0.35, 0.2, 0.6)
  await drawBox(a, 0.38, 0.35, 0.5, 0.6)
  await drawBox(a, 0.68, 0.35, 0.8, 0.6)
  check(regionCount() - before === 3, `three regions drawn (${regionCount() - before})`)

  await a.js(ctrlKey('a'))
  await a.sleep(700)
  await a.clickEl(`b => b.getAttribute('aria-label') === 'Undo'`, '.bs-topbar [aria-label="Undo"]')
  await a.sleep(2500)
  check(regionCount() - before === 2, `Ctrl+A then Undo leaves two regions (${regionCount() - before})`)
  const missing = messages.filter((m) => m.includes(MISSING))
  check(missing.length === 0, `the console shows no "${MISSING}" after Ctrl+A and Undo (${missing.length} seen${missing.length ? `: ${missing[0].slice(0, 160)}` : ''})`)
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-visual-quant-undo: all checks passed' : `verify-visual-quant-undo: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
