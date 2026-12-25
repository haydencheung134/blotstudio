// Prompt 308 (spec Rev 338 FE-2): `Drag to resize` in the Cell size menu. The REAL built app on a synthetic library, one figure:
//   1. off by default: no resize cursor on a border, the toggle reads unpressed; turning it on presses it;
//   2. a column's right border: the resize cursor there (not inside a cell); a drag shows `Width <n>` beside the pointer and changes the column live,
//      the release stores the new width (whole px) in column_widths_json in ONE undo step; one Undo puts the old width back;
//   3. a row's bottom border: the same with `Height <n>` and figure_rows.height_override;
//   4. while on, a click inside a cell still selects it and resizes nothing;
//   5. Esc turns it off (unpressed, no resize cursor); a drag on a border then resizes nothing.
// Prompt 326 (FR-1): after each release, 80 animation frames are sampled; none may show a size more than 1 px from the dragged one (no flash back).
// Needs `npm run build` first.   npm run verify -- --lane 308 --only drag-resize --timeout 300
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { createBlankPanel, getPanelWithContents } from '../src/main/db/figurePanelRepository'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-308-drag-resize-'))
prepareRealApp(path.join(root, 'ud-normal'))

const FIGURE = 'Drag resize figure'
let library = ''
let panelId = ''

function buildFigure(lib: string): void {
  const db = openOrCreateProjectDatabase(lib)
  try {
    panelId = createBlankPanel(db, { parentId: null, title: FIGURE, numLanes: 3, notes: '', tagNames: [] }).id
    db.prepare('UPDATE figure_cells SET column_span = 1, row_span = 1, cell_group_id = NULL WHERE cell_group_id IN (SELECT id FROM cell_groups WHERE panel_id = ?)').run(panelId)
    db.prepare('DELETE FROM cell_groups WHERE panel_id = ?').run(panelId)
    const c = getPanelWithContents(db, panelId)!
    for (const cell of c.cells) db.prepare("UPDATE figure_cells SET content_type = 'text', text_value = 'A', style_json = '{}' WHERE id = ?").run(cell.id)
  } finally {
    db.close()
  }
}

function withDb<T>(fn: (db: ReturnType<typeof openOrCreateProjectDatabase>) => T): T {
  const db = openOrCreateProjectDatabase(library)
  try {
    return fn(db)
  } finally {
    db.close()
  }
}
const widthsNow = (): number[] => withDb((db) => JSON.parse((db.prepare('SELECT column_widths_json AS w FROM figure_panels WHERE id = ?').get(panelId) as { w: string }).w) as number[])
const rowOverrides = (): Array<number | null> =>
  withDb((db) => (db.prepare('SELECT height_override AS h FROM figure_rows WHERE panel_id = ? ORDER BY row_order').all(panelId) as Array<{ h: number | null }>).map((r) => r.h))
// the app's own Undo list (an undone step's history rows stay in the table until a new write replaces them, so the list is the honest count)
let appRef: RealApp | null = null
let undoBase = 0
const undoCount = async (): Promise<number> => (await appRef!.js<{ undo: Array<{ seq: number }> }>(`window.api.history.list()`)).undo[0]?.seq ?? 0 // the newest step's number
const lastSeq = async (): Promise<number> => (undoBase = await undoCount())
const commandsSince = async (_base: number): Promise<number> => (await undoCount()) - undoBase

interface Geo {
  left: number
  top: number
  colEdges: number[]
  rowEdges: number[]
  colCenters: number[]
  rowCenters: number[]
  scale: number
  mode: string
}
const geo = (a: RealApp): Promise<Geo> =>
  a.js<Geo>(`(() => {
    const c = document.querySelector('.bs-figure-grid-canvas'); const b = c.getBoundingClientRect(); const num = (s) => (s ? s.split(',').map(Number) : [])
    return { left: b.left, top: b.top, colEdges: num(c.dataset.columnEdges), rowEdges: num(c.dataset.rowEdges), colCenters: num(c.dataset.columnCenters), rowCenters: num(c.dataset.rowCenters), scale: Number(c.dataset.renderScale), mode: c.dataset.dragResize }
  })()`)
const cursor = (a: RealApp): Promise<string> => a.js<string>(`getComputedStyle(document.querySelector('.bs-figure-grid-canvas')).cursor`)
const labelText = (a: RealApp): Promise<string | null> => a.js<string | null>(`(() => { const l = document.querySelector('[data-resize-label]'); return l ? (l.textContent || '').trim() : null })()`)

async function move(a: RealApp, x: number, y: number, down = false): Promise<void> {
  a.win.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(x), y: Math.round(y), modifiers: down ? ['leftButtonDown'] : [] })
  await a.sleep(80)
}
async function press(a: RealApp, x: number, y: number): Promise<void> {
  await move(a, x, y)
  a.win.webContents.sendInputEvent({ type: 'mouseDown', x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 })
  await a.sleep(120)
}
async function release(a: RealApp, x: number, y: number): Promise<void> {
  a.win.webContents.sendInputEvent({ type: 'mouseUp', x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 })
  await a.sleep(1200)
}
// Prompt 326 (FR-1, V-1): from just before the release, the dragged column's width / row's height (from the layout's own edges) and the canvas box are sampled on
// every animation frame (80 frames); after the release no frame may differ from the dragged size by more than 1 px (the old size used to flash back for a frame or two).
interface Sample {
  size: number
  w: number
  h: number
}
const startSampling = (a: RealApp, kind: 'column' | 'row', index: number): Promise<void> =>
  a.js(`(() => {
    const out = []; window.__bsResizeSamples = out
    const read = () => { const c = document.querySelector('.bs-figure-grid-canvas'); if (!c) return null; const b = c.getBoundingClientRect(); const e = (${JSON.stringify(kind)} === 'column' ? c.dataset.columnEdges : c.dataset.rowEdges || '').split(',').map(Number)
      const i = ${index}; return { size: e[i] - (i > 0 ? e[i - 1] : 0), w: b.width, h: b.height } }
    const tick = () => { const s = read(); if (s) out.push(s); if (out.length < 80) requestAnimationFrame(tick) }
    requestAnimationFrame(tick)
  })()`)
const samples = (a: RealApp): Promise<Sample[]> => a.js<Sample[]>(`window.__bsResizeSamples || []`)
function checkNoFlash(list: Sample[], live: Sample, what: string): void {
  const bad = list.filter((s) => Math.abs(s.size - live.size) > 1 || Math.abs(s.w - live.w) > 1 || Math.abs(s.h - live.h) > 1)
  check(list.length >= 30 && bad.length === 0, `no flash after the release: ${list.length} frames sampled, ${bad.length} differ from the dragged ${what} by more than 1 px${bad[0] ? ` (first: ${JSON.stringify(bad[0])}, dragged ${JSON.stringify(live)})` : ''}`)
}
// a drag in steps, reading the label and the live edge half-way; with `sample`, every frame after the release is recorded
async function drag(a: RealApp, x0: number, y0: number, dx: number, dy: number, sample?: { kind: 'column' | 'row'; index: number }): Promise<{ label: string | null; live: Geo; frames: Sample[]; liveSample: Sample | null }> {
  await press(a, x0, y0)
  for (let i = 1; i <= 6; i++) await move(a, x0 + (dx * i) / 6, y0 + (dy * i) / 6, true)
  await a.sleep(250)
  const label = await labelText(a)
  const live = await geo(a)
  let liveSample: Sample | null = null
  if (sample) {
    await startSampling(a, sample.kind, sample.index)
    await a.sleep(60)
    liveSample = (await samples(a))[0] ?? null
    await a.js(`window.__bsResizeSamples.length = 0`)
  }
  await release(a, x0 + dx, y0 + dy)
  const frames = sample ? await samples(a) : []
  return { label, live, frames, liveSample }
}

const CELL_SIZE = '.bs-figure-grid-toolbar button[aria-label="Cell size"]'
const TOGGLE = '[data-cellsize-action="drag-resize"]'
async function openCellSize(a: RealApp): Promise<void> {
  for (let i = 0; i < 2 && !(await a.js<boolean>(`!!document.querySelector(${JSON.stringify(TOGGLE)})`)); i++) {
    await a.js(`document.querySelector(${JSON.stringify(CELL_SIZE)}).click()`)
    await a.sleep(400)
  }
}
const togglePressed = (a: RealApp): Promise<string | null> => a.js<string | null>(`(() => { const b = document.querySelector(${JSON.stringify(TOGGLE)}); return b ? b.getAttribute('aria-pressed') : 'absent' })()`)
async function closeMenus(a: RealApp): Promise<void> {
  await a.hover(5, 790)
  await a.sleep(500)
}

async function checks(a: RealApp): Promise<void> {
  appRef = a
  const opened = await a.js<boolean>(`(() => { const rows = [...document.querySelectorAll('.bs-tree-cell--name')].filter((e) => (e.textContent || '').trim() === ${JSON.stringify(FIGURE)}); if (!rows[0]) return false; rows[0].click(); return true })()`)
  await a.sleep(1800)
  check(opened, `the figure "${FIGURE}" opens`)

  // 1. off by default
  let g = await geo(a)
  check(g.mode === 'off', `Drag to resize is off by default (${g.mode})`)
  await move(a, g.left + g.colEdges[1], g.top + g.rowCenters[1])
  check((await cursor(a)) !== 'col-resize', `off: no resize cursor on a border (${await cursor(a)})`)
  await openCellSize(a)
  check((await togglePressed(a)) === 'false', `the toggle reads unpressed (${await togglePressed(a)})`)
  check((await a.js<string>(`(document.querySelector(${JSON.stringify(TOGGLE)}).textContent || '').trim()`)) === 'Drag to resize', 'the entry reads `Drag to resize`')
  await a.js(`document.querySelector(${JSON.stringify(TOGGLE)}).click()`)
  await a.sleep(400)
  check((await togglePressed(a)) === 'true', `clicking it presses it (${await togglePressed(a)})`)
  await closeMenus(a)
  g = await geo(a)
  check(g.mode === 'on', 'the grid is in resize mode')

  // 2. a column border
  const w0 = widthsNow()
  const ex = g.left + g.colEdges[1]
  const ey = g.top + g.rowCenters[1]
  await move(a, ex, ey)
  check((await cursor(a)) === 'col-resize', `on: the column border shows the resize cursor (${await cursor(a)})`)
  await move(a, g.left + g.colCenters[1], ey)
  check((await cursor(a)) !== 'col-resize' && (await cursor(a)) !== 'row-resize', `inside a cell: no resize cursor (${await cursor(a)})`)
  let base = await lastSeq()
  const dx = 40
  const col = await drag(a, ex, ey, dx, 0, { kind: 'column', index: 1 })
  const expectW = Math.round(w0[1] + dx / g.scale)
  check(col.label === `Width ${expectW}` || col.label === `Width ${expectW - 1}` || col.label === `Width ${expectW + 1}`, `the label beside the pointer reads \`Width ${expectW}\` (${col.label})`)
  check(col.live.colEdges[1] > g.colEdges[1] + dx * 0.6, `the column grows live during the drag (edge ${g.colEdges[1]} -> ${col.live.colEdges[1]})`)
  if (col.liveSample) checkNoFlash(col.frames, col.liveSample, 'column width')
  else check(false, 'the column drag was sampled')
  const w1 = widthsNow()
  check(Number.isInteger(w1[1]) && Math.abs(w1[1] - expectW) <= 1 && w1.every((w, i) => i === 1 || w === w0[i]), `the release stores column 2's width in whole px (${w0[1]} -> ${w1[1]}), the others unchanged`)
  check((await commandsSince(base)) === 1, `one undo step for the drag (${(await commandsSince(base))})`)
  check((await labelText(a)) === null, 'the label goes after the release')
  const list = await a.js<{ undo: Array<{ name: string }> }>(`window.api.history.list()`)
  log.push(`  info the step is named \`${list.undo[0]?.name}\``)
  await a.js(`document.querySelector('[data-history-split="undo"] .bs-btn--split-main').click()`)
  await a.sleep(1200)
  check(widthsNow()[1] === w0[1], `one Undo puts the width back (${widthsNow()[1]})`)

  // 3. a row border
  g = await geo(a)
  const r0 = rowOverrides()
  const rx = g.left + g.colCenters[2]
  const ry = g.top + g.rowEdges[0]
  await move(a, rx, ry)
  check((await cursor(a)) === 'row-resize', `the row border shows the row resize cursor (${await cursor(a)})`)
  base = await lastSeq()
  const dy = 30
  const row = await drag(a, rx, ry, 0, dy, { kind: 'row', index: 0 })
  check(/^Height \d+$/.test(row.label ?? ''), `the label reads \`Height <n>\` (${row.label})`)
  check(row.live.rowEdges[0] > g.rowEdges[0] + dy * 0.6, `the row grows live (edge ${g.rowEdges[0]} -> ${row.live.rowEdges[0]})`)
  if (row.liveSample) checkNoFlash(row.frames, row.liveSample, 'row height')
  else check(false, 'the row drag was sampled')
  const r1 = rowOverrides()
  check(r1[0] !== null && Number.isInteger(r1[0]) && `Height ${r1[0]}` === row.label && r1.slice(1).every((h, i) => h === r0[i + 1]), `the release stores row 1's height_override (${r0[0]} -> ${r1[0]}), the other rows unchanged`)
  check((await commandsSince(base)) === 1, `one undo step for the drag (${(await commandsSince(base))})`)
  await a.js(`document.querySelector('[data-history-split="undo"] .bs-btn--split-main').click()`)
  await a.sleep(1200)
  check(rowOverrides()[0] === r0[0], `one Undo puts the row height back (${rowOverrides()[0]})`)

  // 4. a click inside a cell still selects
  g = await geo(a)
  base = await lastSeq()
  await press(a, g.left + g.colCenters[2], g.top + g.rowCenters[1])
  await release(a, g.left + g.colCenters[2], g.top + g.rowCenters[1])
  const selected = await a.js<number>(`Number(document.querySelector('.bs-figure-grid-canvas').dataset.selectedCellCount || 0)`)
  check(selected === 1 && (await commandsSince(base)) === 0, `a click inside a cell selects it (${selected} selected) and writes nothing`)

  // 5. Esc turns it off
  await a.js(`document.querySelector('.bs-figure-grid-canvas').focus()`)
  a.win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
  a.win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
  await a.sleep(400)
  g = await geo(a)
  check(g.mode === 'off', `Esc turns Drag to resize off (${g.mode})`)
  await move(a, g.left + g.colEdges[1], g.top + g.rowCenters[1])
  check((await cursor(a)) !== 'col-resize', `no resize cursor once off (${await cursor(a)})`)
  const wOff = widthsNow()
  base = await lastSeq()
  await drag(a, g.left + g.colEdges[1], g.top + g.rowCenters[1], 40, 0)
  check(JSON.stringify(widthsNow()) === JSON.stringify(wOff) && (await commandsSince(base)) === 0 && (await labelText(a)) === null, 'off: a drag on a border resizes nothing')
  await openCellSize(a)
  check((await togglePressed(a)) === 'false', `the toggle reads unpressed again (${await togglePressed(a)})`)
}

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    log.push(`  FAIL ${problem}`)
    failures++
    return
  }
  const fixture = await buildFixture(root)
  library = fixture.library
  buildFigure(library)
  const a = await launchRealApp(root)
  const errors: string[] = []
  a.win.webContents.on('console-message', (_e, level, message) => {
    if (level >= 3) errors.push(message)
  })
  await a.clickEl(`b => (b.textContent || '').trim() === 'Assemble'`)
  await a.sleep(800)
  if (a.win.isMaximized()) a.win.unmaximize()
  await a.size(1280, 800)
  await checks(a)
  check(errors.length === 0, `no renderer error (${errors.join(' | ').slice(0, 300) || 'none'})`)
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-drag-resize: all checks passed' : `verify-drag-resize: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
