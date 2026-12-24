// User request 2026-12-17 - My Figures grid, the REAL built app on a synthetic library:
//   1. columns select exactly like rows: Ctrl+click two column headers, right-click one of them: both stay selected (it used to collapse to the clicked
//      column unless the two were side by side), and `Delete column` deletes both in ONE undo step; the same from a cell's menu; rows still do the same;
//   2. a header click acts on the clicked column only, as on rows (a plain click inside a selected range selects that column; Ctrl+click inside it
//      takes that one column out; a Shift-drag back over the range shrinks it);
//   3. the time from a press on `+ Column` to the new column on screen, with the IPC calls made for it (figurePanels:get once per edit, not once per table).
// Needs `npm run build` first (level 0 does it).
import { app, ipcMain } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { createBlankPanel, getPanelWithContents, insertCropIntoCell } from '../src/main/db/figurePanelRepository'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-colsel-visual-'))
prepareRealApp(path.join(root, 'ud-normal'))

// every IPC handler the app registers is timed and counted (wrapped before the built main process loads)
const ipcStats = new Map<string, { calls: number; ms: number }>()
const realHandle = ipcMain.handle.bind(ipcMain)
ipcMain.handle = ((channel: string, listener: (...args: unknown[]) => unknown) =>
  realHandle(channel, async (...args: unknown[]) => {
    const t0 = performance.now()
    try {
      return await listener(...args)
    } finally {
      const s = ipcStats.get(channel) ?? { calls: 0, ms: 0 }
      s.calls++
      s.ms += performance.now() - t0
      ipcStats.set(channel, s)
    }
  })) as typeof ipcMain.handle

type Db = ReturnType<typeof openOrCreateProjectDatabase>

function plainFigure(db: Db, title: string, numLanes: number): string {
  const id = createBlankPanel(db, { parentId: null, title, numLanes, notes: '', tagNames: [] }).id
  db.prepare('UPDATE figure_cells SET column_span = 1, row_span = 1, cell_group_id = NULL WHERE cell_group_id IN (SELECT id FROM cell_groups WHERE panel_id = ?)').run(id)
  db.prepare('DELETE FROM cell_groups WHERE panel_id = ?').run(id)
  const c = getPanelWithContents(db, id)!
  c.rows.forEach((row, r) => {
    for (const cell of c.cells.filter((x) => x.row_id === row.id)) db.prepare("UPDATE figure_cells SET content_type = 'text', text_value = ? WHERE id = ?").run(`${'ABCDEFGH'[r]}${cell.column_start + 1}`, cell.id)
  })
  return id
}

function buildFigures(library: string): { select: string; timing: string } {
  const db = openOrCreateProjectDatabase(library)
  try {
    const select = plainFigure(db, 'Column select', 3)
    // a larger figure for the timing: 12 lanes, a crop in every lane of the second row
    // ... and 40 more like it in the list, the size of a real library (the list's rows used to load every figure on every edit)
    const crops = (db.prepare('SELECT id FROM annotations ORDER BY created_at').all() as Array<{ id: string }>).map((x) => x.id)
    const withCrops = (title: string): string => {
      const id = createBlankPanel(db, { parentId: null, title, numLanes: 12, notes: '', tagNames: [] }).id
      const c = getPanelWithContents(db, id)!
      const widths = JSON.parse(c.panel.column_widths_json) as number[]
      const row = c.rows[1]
      c.cells
        .filter((x) => x.row_id === row.id && x.column_span === 1 && !x.cell_group_id)
        .forEach((cell, i) => insertCropIntoCell(db, cell.id, crops[i % crops.length], widths[cell.column_start]))
      return id
    }
    for (let i = 1; i <= 40; i++) withCrops(`Library figure ${String(i).padStart(2, '0')}`)
    const timing = withCrops('A timing figure') // made last and named to sort first: the list draws only the rows in view
    return { select, timing }
  } finally {
    db.close()
  }
}

interface Grid {
  columns: number
  firstRow: string[]
}
async function gridOf(a: RealApp, panelId: string): Promise<Grid> {
  return a.js<Grid>(`window.api.figurePanels.get(${JSON.stringify(panelId)}).then((c) => {
    const first = c.rows[0].id
    return { columns: JSON.parse(c.panel.column_widths_json).length, firstRow: c.cells.filter((x) => x.row_id === first).sort((p, q) => p.column_start - q.column_start).map((x) => x.text_value || '') }
  })`)
}

interface Canvas {
  left: number
  top: number
  cols: number[]
  rows: number[]
  strip: number
  selCols: string
  selRows: string
}
async function canvas(a: RealApp): Promise<Canvas> {
  return a.js<Canvas>(`(() => {
    const c = document.querySelector('.bs-figure-grid-canvas'); const b = c.getBoundingClientRect(); const num = (s) => (s ? s.split(',').map(Number) : [])
    return { left: b.left, top: b.top, cols: num(c.dataset.columnCenters), rows: num(c.dataset.rowCenters), strip: Number(c.dataset.stripOffset), selCols: c.dataset.selectedColumns, selRows: c.dataset.selectedRows }
  })()`)
}

type Mod = 'control' | 'shift'
async function press(a: RealApp, x: number, y: number, button: 'left' | 'right', modifiers: Mod[] = []): Promise<void> {
  const wc = a.win.webContents
  wc.sendInputEvent({ type: 'mouseDown', x: Math.round(x), y: Math.round(y), button, clickCount: 1, modifiers })
  wc.sendInputEvent({ type: 'mouseUp', x: Math.round(x), y: Math.round(y), button, clickCount: 1, modifiers })
  await a.sleep(250)
}
const colHeader = (g: Canvas, c: number): [number, number] => [g.left + g.cols[c], g.top + g.strip]
const rowHeader = (g: Canvas, r: number): [number, number] => [g.left + g.strip, g.top + g.rows[r]]
const menuOpen = (a: RealApp): Promise<boolean> => a.js<boolean>(`Boolean(document.querySelector('.bs-context-menu-item'))`)
async function rightClick(a: RealApp, x: number, y: number): Promise<void> {
  await press(a, x, y, 'right')
  if (await menuOpen(a)) return
  // fallback: the same event the OS raises on a right press
  await a.js(`(() => { const c = document.querySelector('.bs-figure-grid-canvas'); c.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: ${x}, clientY: ${y}, button: 2 })) })()`)
  await a.sleep(250)
}
async function closeMenu(a: RealApp): Promise<void> {
  a.win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
  a.win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
  await a.sleep(250)
}
async function openFigure(a: RealApp, name: string): Promise<boolean> {
  const ok = await a.js<boolean>(`(() => { const rows = [...document.querySelectorAll('.bs-tree-cell--name')].filter((e) => (e.textContent || '').trim() === ${JSON.stringify(name)}); if (!rows[0]) return false; rows[0].click(); return true })()`)
  await a.sleep(1800)
  return ok
}
const undo = (a: RealApp): Promise<boolean> => a.clickEl(`b => (b.getAttribute('aria-label') || '') === 'Undo'`)

async function selectionChecks(a: RealApp, panelId: string): Promise<void> {
  check(await openFigure(a, 'Column select'), 'the figure "Column select" opens')
  const start = await gridOf(a, panelId)
  let g = await canvas(a)
  check(g.cols.length === start.columns && g.cols.length >= 5, `the grid shows ${g.cols.length} columns (stored ${start.columns})`)

  // 1. Ctrl+click columns 2 and 4 (not side by side), right-click column 4: both stay selected
  await press(a, ...colHeader(g, 1), 'left')
  await press(a, ...colHeader(g, 3), 'left', ['control'])
  g = await canvas(a)
  check(g.selCols === '1,3', `Ctrl+click on two column headers selects both (${g.selCols})`)
  await rightClick(a, ...colHeader(g, 3))
  check(await menuOpen(a), 'right-click on a column header opens its menu')
  g = await canvas(a)
  check(g.selCols === '1,3', `the right-click keeps both columns selected (${g.selCols || 'none'})`)
  await a.clickEl(`b => (b.textContent || '').trim() === 'Delete column'`, '.bs-context-menu-item')
  await a.sleep(600)
  const afterDelete = await gridOf(a, panelId)
  const expected = start.firstRow.filter((_, i) => i !== 1 && i !== 3)
  check(afterDelete.columns === start.columns - 2 && JSON.stringify(afterDelete.firstRow) === JSON.stringify(expected), `Delete column deletes both selected columns (${start.firstRow.join(' ')} -> ${afterDelete.firstRow.join(' ')})`)
  await undo(a)
  await a.sleep(600)
  const afterUndo = await gridOf(a, panelId)
  check(JSON.stringify(afterUndo) === JSON.stringify(start), 'one Undo brings both columns back')

  // the same from a cell's menu (a cell inside a selected column)
  g = await canvas(a)
  await press(a, ...colHeader(g, 1), 'left')
  await press(a, ...colHeader(g, 3), 'left', ['control'])
  g = await canvas(a)
  await rightClick(a, g.left + g.cols[3], g.top + g.rows[1])
  g = await canvas(a)
  check(g.selCols === '1,3', `right-click on a cell of a selected column keeps both columns (${g.selCols || 'none'})`)
  await a.clickEl(`b => (b.textContent || '').trim() === 'Delete column'`, '.bs-context-menu-item')
  await a.sleep(600)
  check((await gridOf(a, panelId)).columns === start.columns - 2, "a cell menu's Delete column deletes both selected columns")
  await undo(a)
  await a.sleep(600)
  check(JSON.stringify(await gridOf(a, panelId)) === JSON.stringify(start), 'one Undo brings them back')

  // rows: the same gesture (unchanged behaviour, the model the columns now follow)
  g = await canvas(a)
  await press(a, ...rowHeader(g, 1), 'left')
  await press(a, ...rowHeader(g, 3), 'left', ['control'])
  await rightClick(a, ...rowHeader(g, 3))
  g = await canvas(a)
  check(g.selRows === '1,3', `rows: the right-click keeps both rows selected (${g.selRows || 'none'})`)
  await closeMenu(a)

  // 2. left-click inside a selected range: the clicked column / row only, on both axes
  for (const axis of ['column', 'row'] as const) {
    const at = (gg: Canvas, i: number): [number, number] => (axis === 'column' ? colHeader(gg, i) : rowHeader(gg, i))
    const sel = (gg: Canvas): string => (axis === 'column' ? gg.selCols : gg.selRows)
    g = await canvas(a)
    await press(a, ...at(g, 1), 'left')
    await press(a, ...at(g, 3), 'left', ['shift'])
    g = await canvas(a)
    check(sel(g) === '1,2,3', `${axis}s: Shift+click selects the range (${sel(g)})`)
    await press(a, ...at(g, 2), 'left')
    g = await canvas(a)
    check(sel(g) === '2', `${axis}s: a plain click inside the range selects that ${axis} only (${sel(g)})`)
    await press(a, ...at(g, 1), 'left')
    await press(a, ...at(g, 3), 'left', ['shift'])
    await press(a, ...at(g, 2), 'left', ['control'])
    g = await canvas(a)
    check(sel(g) === '1,3', `${axis}s: Ctrl+click inside the range takes that one ${axis} out (${sel(g)})`)
    // Shift-drag out to 4 and back to 2: the range follows the pointer
    await press(a, ...at(g, 1), 'left')
    const wc = a.win.webContents
    const [x1, y1] = at(g, 1)
    const [x4, y4] = at(g, Math.min(4, (axis === 'column' ? g.cols : g.rows).length - 1))
    const [x2, y2] = at(g, 2)
    wc.sendInputEvent({ type: 'mouseDown', x: Math.round(x1), y: Math.round(y1), button: 'left', clickCount: 1, modifiers: ['shift'] })
    wc.sendInputEvent({ type: 'mouseMove', x: Math.round(x4), y: Math.round(y4), modifiers: ['shift', 'leftButtonDown'] })
    await a.sleep(150)
    wc.sendInputEvent({ type: 'mouseMove', x: Math.round(x2), y: Math.round(y2), modifiers: ['shift', 'leftButtonDown'] })
    await a.sleep(150)
    wc.sendInputEvent({ type: 'mouseUp', x: Math.round(x2), y: Math.round(y2), button: 'left', clickCount: 1, modifiers: ['shift'] })
    await a.sleep(250)
    g = await canvas(a)
    check(sel(g) === '1,2', `${axis}s: a Shift-drag out and back shrinks the range to the pointer (${sel(g)})`)
  }
}

async function timingChecks(a: RealApp): Promise<void> {
  check(await openFigure(a, 'A timing figure'), 'the figure "A timing figure" opens')
  const times: number[] = []
  const gets: number[] = []
  const getMs: number[] = []
  const insertMs: number[] = []
  for (let i = 0; i < 4; i++) {
    ipcStats.clear()
    // the time from the press to the frame that shows one more column
    const ms = await a.js<number>(`new Promise((resolve) => {
      const c = document.querySelector('.bs-figure-grid-canvas'); const n = (c.dataset.columnCenters || '').split(',').length
      const btn = [...document.querySelectorAll('button')].find((b) => b.title === 'Add column')
      const t0 = performance.now()
      const obs = new MutationObserver(() => { if ((c.dataset.columnCenters || '').split(',').length > n) { obs.disconnect(); requestAnimationFrame(() => resolve(performance.now() - t0)) } })
      obs.observe(c, { attributes: true })
      btn.click()
      setTimeout(() => { obs.disconnect(); resolve(-1) }, 15000)
    })`)
    await a.sleep(1500) // every refresh the edit starts has run
    times.push(ms)
    const g = ipcStats.get('figurePanels:get') ?? { calls: 0, ms: 0 }
    gets.push(g.calls)
    getMs.push(g.calls ? g.ms / g.calls : 0)
    insertMs.push(ipcStats.get('figurePanels:insertColumn')?.ms ?? 0)
    const others = [...ipcStats.entries()].filter(([k]) => k !== 'figurePanels:get' && k !== 'figurePanels:insertColumn').map(([k, v]) => `${k} x${v.calls} ${v.ms.toFixed(0)} ms`)
    log.push(`  press ${i + 1}: column on screen after ${ms.toFixed(0)} ms; insertColumn ${insertMs[i].toFixed(0)} ms; figurePanels:get x${g.calls} (${getMs[i].toFixed(0)} ms each); other IPC: ${others.join(', ') || 'none'}`)
  }
  // the column strip's + (a press on a column boundary): it waits the double-click time (500 ms, P180) before it inserts, by design
  const stripTimes: number[] = []
  for (let i = 0; i < 2; i++) {
    const g = await canvas(a)
    const x = g.left + (g.cols[2] + g.cols[3]) / 2
    const y = g.top + g.strip
    await a.hover(x, y)
    await a.js(`(() => {
      const c = document.querySelector('.bs-figure-grid-canvas'); const n = (c.dataset.columnCenters || '').split(',').length
      window.__bsStripMs = null
      const t0 = performance.now()
      const obs = new MutationObserver(() => { if ((c.dataset.columnCenters || '').split(',').length > n) { obs.disconnect(); requestAnimationFrame(() => { window.__bsStripMs = performance.now() - t0 }) } })
      obs.observe(c, { attributes: true })
    })()`)
    await press(a, x, y, 'left')
    await a.waitFor('window.__bsStripMs !== null', 10000)
    const ms = await a.js<number | null>('window.__bsStripMs')
    stripTimes.push(ms ?? -1)
    await a.sleep(1200)
  }
  log.push(`  column strip +: column on screen after ${stripTimes.map((t) => t.toFixed(0)).join(', ')} ms (500 ms of it is the double-click wait)`)
  check(stripTimes.every((t) => t > 0 && t < 1000), 'the column strip + shows the new column within a second')
  const median = [...times].sort((p, q) => p - q)[Math.floor(times.length / 2)]
  check(times.every((t) => t > 0), `every + Column press showed the new column (median ${median.toFixed(0)} ms)`)
  check(gets.every((n) => n === 1), `one figurePanels:get per edit (${gets.join(', ')})`)
}

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    log.push(`  FAIL ${problem}`)
    failures++
    return
  }
  const fixture = await buildFixture(root)
  const ids = buildFigures(fixture.library)
  const a = await launchRealApp(root)
  const errors: string[] = []
  a.win.webContents.on('console-message', (_e, level, message) => {
    if (level >= 3) errors.push(message)
  })
  await a.clickEl(`b => (b.textContent || '').trim() === 'My Figures'`)
  await a.sleep(800)
  if (a.win.isMaximized()) a.win.unmaximize()
  await a.size(1280, 800)
  await selectionChecks(a, ids.select)
  await timingChecks(a)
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
  console.log(failures === 0 ? 'verify-visual-column-select: all checks passed' : `verify-visual-column-select: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
