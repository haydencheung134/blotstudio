// Prompt 195 (KB-2, KB-3, UI-42) - the REAL built app on a synthetic library in a temp folder: Alt+1 with no image shows its toast; with an image it turns Quantify on
// (the button's state, its tooltip ends `(Alt+1)`), a second Alt+1 keeps it on, and a drawn region is selected. Alt+2 copies the one selected region to the next lane
// (a new row whose x is the old x plus its width, the same y, width and height; one Undo removes the last copy); with several selected it toasts. At open the save indicator
// says when the library was last changed (Prompt 327, FR-11), then `Saved just now` after the draw, then `Saved N s ago` (10 s steps) once time has passed (UI-42, live).
// BS195_SHOTS=<folder>: also save the pictures the report judges (not part of the checks). Synthetic key events (dispatched in the page): the real key chord is not sent.
// Needs `npm run build` first.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-visual-quantify-keys.js
import { app } from 'electron'
import Database from 'better-sqlite3'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { projectDbPath } from '../src/main/db/connection'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, drawnTextProblems, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

const IMAGE_NAME = 'Phospho-ERK 20 min'
const SHOTS = process.env['BS195_SHOTS'] ?? ''
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-195-keys-'))
prepareRealApp(path.join(root, 'ud-normal'))

const ROW = (name: string): string =>
  `[...document.querySelectorAll('.bs-tree-row')].find((x) => ((x.querySelector('.bs-tree-name') || x.querySelector('.bs-tree-cell--name') || {}).textContent || '').startsWith(${JSON.stringify(name)}))`
const TOAST = `(document.querySelector('.bs-toast-host') ? document.querySelector('.bs-toast-host').innerText : '')`
const INDICATOR = `(document.querySelector('.bs-save-indicator') ? document.querySelector('.bs-save-indicator').textContent : null)`

// a synthetic key event, dispatched on the window: Alt+<digit> (`Digit1` / `Digit2`) or Ctrl+<letter>
const altKey = (digit: '1' | '2'): string => `window.dispatchEvent(new KeyboardEvent('keydown', { key: '${digit}', code: 'Digit${digit}', altKey: true, bubbles: true }))`
const ctrlKey = (letter: string): string => `window.dispatchEvent(new KeyboardEvent('keydown', { key: '${letter}', code: 'Key${letter.toUpperCase()}', ctrlKey: true, bubbles: true }))`

async function shotWindow(a: RealApp, name: string): Promise<void> {
  if (SHOTS) await a.shot(path.join(SHOTS, name))
}

// a region's geometry: a rectangle (x, y, width, height) or a 2-Line Area (two points and a half width)
interface Geo {
  x?: number
  y?: number
  width?: number
  height?: number
  leftPoint?: { x: number; y: number }
  rightPoint?: { x: number; y: number }
  halfWidth?: number
}
// the axis-aligned bounds of a region's drawn outline (a 2-Line Area: its four corners, the line's own normal)
function boundsOf(g: Geo): { minX: number; maxX: number; minY: number; maxY: number } {
  if (g.leftPoint && g.rightPoint) {
    const dx = g.rightPoint.x - g.leftPoint.x
    const dy = g.rightPoint.y - g.leftPoint.y
    const len = Math.hypot(dx, dy) || 1
    const h = g.halfWidth ?? 0
    const nx = (-dy / len) * h
    const ny = (dx / len) * h
    const corners = [
      [g.leftPoint.x + nx, g.leftPoint.y + ny],
      [g.leftPoint.x - nx, g.leftPoint.y - ny],
      [g.rightPoint.x + nx, g.rightPoint.y + ny],
      [g.rightPoint.x - nx, g.rightPoint.y - ny]
    ]
    return { minX: Math.min(...corners.map((c) => c[0])), maxX: Math.max(...corners.map((c) => c[0])), minY: Math.min(...corners.map((c) => c[1])), maxY: Math.max(...corners.map((c) => c[1])) }
  }
  const x = g.x ?? 0
  const y = g.y ?? 0
  return { minX: x, maxX: x + (g.width ?? 0), minY: y, maxY: y + (g.height ?? 0) }
}

function regionRows(db: Database.Database, imageId: string): Array<{ id: string; tool: string; geometry: Geo }> {
  const rows = db.prepare('SELECT id, tool, geometry_json FROM quantification_regions WHERE image_id = ? ORDER BY created_at, id').all(imageId) as Array<{ id: string; tool: string; geometry_json: string }>
  return rows.map((r) => ({ id: r.id, tool: r.tool, geometry: JSON.parse(r.geometry_json) }))
}

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  const buildStart = Date.now()
  const fixture = await buildFixture(root)
  const ro = new Database(projectDbPath(fixture.library), { readonly: true, fileMustExist: true })
  const imageId = (ro.prepare('SELECT DISTINCT image_id AS id FROM quantification_regions').get() as { id: string }).id
  ro.close()
  const readDb = (): Database.Database => new Database(projectDbPath(fixture.library), { readonly: true, fileMustExist: true })
  const rowsNow = (): ReturnType<typeof regionRows> => {
    const db = readDb()
    try {
      return regionRows(db, imageId)
    } finally {
      db.close()
    }
  }

  const a = await launchRealApp(root)
  await a.size(1280, 800)
  check(await a.waitFor(`document.querySelector('.bs-tree-row')`), 'the navigator lists the library')
  // Prompt 327 (FR-11): right at open the indicator says when the library was last changed (the time of its database files, here written by the fixture a moment ago);
  // before Prompt 327 it was empty until the session's first save
  const atOpen = await a.js<string | null>(INDICATOR)
  const lastChange = await a.js<number | null>('window.api.library.getStatus().then((s) => s.lastSavedAt ?? null)')
  check(lastChange !== null && lastChange >= buildStart - 2000 && lastChange <= Date.now() + 2000, `the library's status gives its last change, after the fixture was begun (${lastChange === null ? 'none' : new Date(lastChange).toISOString()})`)
  check(/^Saved (just now|[1-5]0 s ago|\d+ min ago)$/.test(atOpen ?? ''), `before the first save of the session the save indicator says when the library was last changed (${atOpen})`)
  // the words must come from the write below, not from the open: the time at open is over 10 s old by then, so it no longer reads `just now`
  check(await a.waitFor(`${INDICATOR} !== 'Saved just now' && ${INDICATOR} !== ''`, 15000), 'without a save the time at open goes on ageing (no longer "just now")')

  // no image open: Alt+1 says so
  await a.js(altKey('1'))
  await a.sleep(400)
  check((await a.js<string>(TOAST)).includes('Open an image first: Alt+1 starts Quantify on it'), 'no image open: Alt+1 shows the toast `Open an image first: Alt+1 starts Quantify on it`')
  check((await a.js<boolean>(`Boolean(document.querySelector('.bs-crop-toolbar-btn--quantify-on'))`)) === false, 'no image open: Quantify stays off')

  // open the image, then Alt+1
  await a.js(`(() => { (${ROW(IMAGE_NAME)}).click() })()`)
  check(await a.waitFor(`document.querySelector('.bs-crop-overlay-canvas') && document.querySelector('.bs-crop-overlay-canvas').offsetParent`), 'the image is open on the canvas')
  await a.sleep(600)
  await a.js(altKey('1'))
  await a.sleep(500)
  const quantOn = await a.js<{ pressed: boolean; on: boolean; tip: string }>(`(() => { const b = document.querySelector('.bs-crop-toolbar-btn--quantify'); return { pressed: b.getAttribute('aria-pressed') === 'true', on: !!document.querySelector('.bs-crop-toolbar-btn--quantify-on'), tip: b.getAttribute('title') || '' } })()`)
  check(quantOn.pressed && quantOn.on, 'Alt+1 with an image open: Quantify is on, exactly as the button shows it')
  check(quantOn.tip.endsWith('(Alt+1)'), `the Quantify button's tooltip ends (Alt+1) ("${quantOn.tip}")`)
  const regionPicker = await a.js<{ armed: boolean; text: string }>(`(() => { const p = document.querySelector('.bs-tool-picker--active'); return { armed: !!p, text: p ? p.textContent.trim() : '' } })()`)
  check(regionPicker.armed && regionPicker.text.startsWith('Region:'), `Alt+1: the Region tool is armed (${regionPicker.text})`)
  check(await a.js<boolean>(`[...document.querySelectorAll('[title]')].some((e) => e.getAttribute('title') === 'Alt+2: copy the selected region to the next lane')`), 'the Region picker tooltip names Alt+2')
  await a.js(altKey('1'))
  await a.sleep(400)
  check(await a.js<boolean>(`Boolean(document.querySelector('.bs-crop-toolbar-btn--quantify-on'))`), 'Alt+1 pressed again: Quantify stays on (it never toggles off)')
  await shotWindow(a, 'quant-after-alt1.png')

  // draw one region with the armed tool (real mouse events on the canvas overlay)
  const before = rowsNow().length
  const known = new Set(rowsNow().map((r) => r.id))
  const box = await a.js<{ left: number; top: number; width: number; height: number }>(`(() => { const r = document.querySelector('.bs-crop-overlay-canvas').getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height } })()`)
  const at = (fx: number, fy: number): { x: number; y: number } => ({ x: Math.round(box.left + box.width * fx), y: Math.round(box.top + box.height * fy) })
  const p0 = at(0.3, 0.35)
  const p1 = at(0.42, 0.6)
  a.win.webContents.sendInputEvent({ type: 'mouseMove', x: p0.x, y: p0.y })
  a.win.webContents.sendInputEvent({ type: 'mouseDown', x: p0.x, y: p0.y, button: 'left', clickCount: 1 })
  for (let i = 1; i <= 4; i++) {
    const m = { x: Math.round(p0.x + ((p1.x - p0.x) * i) / 4), y: Math.round(p0.y + ((p1.y - p0.y) * i) / 4) }
    a.win.webContents.sendInputEvent({ type: 'mouseMove', x: m.x, y: m.y })
    await a.sleep(60)
  }
  a.win.webContents.sendInputEvent({ type: 'mouseUp', x: p1.x, y: p1.y, button: 'left', clickCount: 1 })
  await a.sleep(1500)
  // a 2-Line Area takes a second gesture for its width: a click at a point off the line (KB-2: the first Region default is 2-Line Area)
  const q = at(0.46, 0.47)
  const q2 = at(0.5, 0.5)
  a.win.webContents.sendInputEvent({ type: 'mouseMove', x: q.x, y: q.y })
  await a.sleep(200)
  a.win.webContents.sendInputEvent({ type: 'mouseDown', x: q.x, y: q.y, button: 'left', clickCount: 1 })
  for (let i = 1; i <= 3; i++) {
    a.win.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(q.x + ((q2.x - q.x) * i) / 3), y: Math.round(q.y + ((q2.y - q.y) * i) / 3) })
    await a.sleep(60)
  }
  a.win.webContents.sendInputEvent({ type: 'mouseUp', x: q2.x, y: q2.y, button: 'left', clickCount: 1 })
  await a.sleep(1500)
  const afterDraw = rowsNow()
  check(afterDraw.length === before + 1, `a region drawn with the armed tool is stored (${before} -> ${afterDraw.length}; armed "${regionPicker.text}"; cursor ${await a.js<string>(`document.querySelector('.bs-crop-overlay-canvas') ? getComputedStyle(document.querySelector('.bs-crop-overlay-canvas')).cursor : 'none'`)})`)
  const drawn = afterDraw.filter((r) => !known.has(r.id))
  check(drawn.length === 1 && drawn[0].tool === 'twoLineRect', `the drawn region is a 2-Line Area (the Region default, KB-2 amended; drawn ${drawn.map((r) => r.tool).join(',') || 'nothing'})`)
  const indicatorAfterDraw = await a.js<string | null>(INDICATOR)
  check(indicatorAfterDraw === 'Saved just now', `the save indicator reads "Saved just now" after the write (${indicatorAfterDraw})`)
  const tipAfterDraw = await a.js<string>(`(document.querySelector('.bs-save-indicator').getAttribute('title') || '')`)
  check(tipAfterDraw.startsWith('Every change is saved the moment you make it. Last save: '), 'the save indicator tooltip gives the agreed sentence and the last save')
  // Prompt 202: the indicator is drawn 128 px wide, its words at 12 px or larger, 4.5:1 or better, and not cut off
  const ind = await drawnTextProblems(a, '.bs-save-indicator')
  const indWidth = await a.js<number>(`document.querySelector('.bs-save-indicator').getBoundingClientRect().width`)
  check(ind.length === 0 && Math.round(indWidth) === 128, `the save indicator is drawn 128 px wide with readable text (${Math.round(indWidth)} px${ind.length ? '; ' + ind.join('; ') : ''})`)
  await shotWindow(a, 'quant-indicator-just-saved.png')

  // Alt+2: the selected region is copied to the next lane, shifted by its own width; repeat walks on
  const src = drawn[0]
  await a.js(altKey('2'))
  await a.sleep(900)
  const afterFirst = rowsNow()
  const copy1 = afterFirst.find((r) => !known.has(r.id) && r.id !== src.id)
  check(afterFirst.length === before + 2 && copy1 !== undefined, `Alt+2: one copy is made (${before + 1} -> ${afterFirst.length})`)
  const sb = boundsOf(src.geometry)
  const w = sb.maxX - sb.minX
  const c1 = copy1 ? boundsOf(copy1.geometry) : null
  check(c1 !== null && Math.abs(c1.minX - (sb.minX + w)) < 1 && Math.abs(c1.minY - sb.minY) < 1 && Math.abs(c1.maxX - c1.minX - w) < 1, `Alt+2: the copy sits directly to the right (left ${sb.minX.toFixed(1)} -> ${c1?.minX.toFixed(1)}, width ${w.toFixed(1)})`)
  await a.js(altKey('2'))
  await a.sleep(900)
  const afterSecond = rowsNow()
  const copy2 = afterSecond.find((r) => !known.has(r.id) && r.id !== src.id && r.id !== copy1?.id)
  const c2 = copy2 ? boundsOf(copy2.geometry) : null
  check(afterSecond.length === before + 3 && c2 !== null && c1 !== null && Math.abs(c2.minX - (c1.minX + w)) < 1, 'Alt+2 again: the next copy walks on one lane further')
  await shotWindow(a, 'quant-after-alt2-twice.png')
  // Prompt 202: a third press (the picture of three presses); it may be refused at the right edge for a 2-Line Area
  await a.js(altKey('2'))
  await a.sleep(900)
  if (SHOTS) await shotWindow(a, 'quant-after-alt2-three-times.png')

  // several selected: a toast, nothing made (the count is taken here: a third copy may already be refused at the image's right edge)
  const beforeSeveral = rowsNow().length
  await a.js(ctrlKey('a'))
  await a.sleep(400)
  await a.js(altKey('2'))
  await a.sleep(600)
  check((await a.js<string>(TOAST)).includes('Select one region first: Alt+2 copies it to the next lane'), 'several regions selected: Alt+2 toasts `Select one region first: Alt+2 copies it to the next lane`')
  check(rowsNow().length === beforeSeveral, `several regions selected: Alt+2 makes nothing (${beforeSeveral} before, ${rowsNow().length} now)`)

  // one Undo removes the last copy (Undo button; Ctrl+Z is the same command)
  await a.clickEl(`b => b.getAttribute('aria-label') === 'Undo'`, '.bs-topbar [aria-label="Undo"]')
  await a.sleep(900)
  check(rowsNow().length === beforeSeveral - 1, `one Undo removes one copy (${beforeSeveral} -> ${rowsNow().length})`)

  // UI-42 live: the wording counts up after a while
  await a.sleep(11000)
  const later = await a.js<string | null>(INDICATOR)
  const m = later?.match(/^Saved (\d+) s ago$/)
  check(m !== null && m !== undefined && Number(m[1]) >= 10, `after about 11 s the indicator counts up (${later})`)
  await a.sleep(400)
  if (SHOTS) await a.shot(path.join(SHOTS, 'quant-indicator-counting.png'), { x: 0, y: 0, width: 1280, height: 48 })
  // Prompt 202: past a minute the words change to minutes (under an hour, `Saved N min ago`; redrawn every 15 s)
  await a.sleep(70000)
  const minutes = await a.js<string | null>(INDICATOR)
  check(minutes === 'Saved 1 min ago', `after about 80 s the indicator reads "Saved 1 min ago" (${minutes})`)
  if (SHOTS) await a.shot(path.join(SHOTS, 'quant-indicator-minutes.png'), { x: 0, y: 0, width: 1280, height: 48 })
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-visual-quantify-keys: all checks passed' : `verify-visual-quantify-keys: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
