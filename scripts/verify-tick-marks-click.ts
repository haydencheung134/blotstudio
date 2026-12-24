// Prompt 288 (G-4) - the Tick marks toolbar button with real mouse input (P287's test used element.click(), which never sends a pointerdown, so it missed the bug).
// The REAL built app on a synthetic library, one figure with text cells in column 1 of rows 1 and 2:
//   1. one cell selected: hovering Tick marks opens its list; a real click on the button (its middle, and its bottom edge, where the list's hover bridge lies)
//      keeps the cell selected and the button live; a real click on `Tick mark, left side` writes a left tick to that cell in ONE undo step (one history command);
//   2. the same for two cells selected (Ctrl+click): the left tick goes to both, in one undo step;
//   3. Borders, Rotate text and Cell size: a real click on the button and a real click inside the open list keep the selection.
// The selection is read from the canvas's `data-selected-cell-count`. Needs `npm run build` first (level 0 does it).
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

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-tick-click-'))
prepareRealApp(path.join(root, 'ud-normal'))

const FIGURE = 'Tick click figure'
let library = ''
const cellIds: string[] = []

function buildFigure(lib: string): void {
  const db = openOrCreateProjectDatabase(lib)
  try {
    const id = createBlankPanel(db, { parentId: null, title: FIGURE, numLanes: 3, notes: '', tagNames: [] }).id
    db.prepare('UPDATE figure_cells SET column_span = 1, row_span = 1, cell_group_id = NULL WHERE cell_group_id IN (SELECT id FROM cell_groups WHERE panel_id = ?)').run(id)
    db.prepare('DELETE FROM cell_groups WHERE panel_id = ?').run(id)
    const c = getPanelWithContents(db, id)!
    for (const [i, row] of c.rows.slice(0, 2).entries()) {
      const cell = c.cells.find((x) => x.row_id === row.id && x.column_start === 1)!
      db.prepare("UPDATE figure_cells SET content_type = 'text', text_value = ?, style_json = '{}' WHERE id = ?").run(i === 0 ? 'A' : 'B', cell.id)
      cellIds.push(cell.id)
    }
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
const leftTick = (cellId: string): unknown =>
  withDb((db) => {
    const row = db.prepare('SELECT style_json FROM figure_cells WHERE id = ?').get(cellId) as { style_json: string } | undefined
    const style = row ? (JSON.parse(row.style_json || '{}') as { borders?: { left?: { tick?: unknown } } }) : {}
    return style.borders?.left?.tick ?? null
  })
const lastHistoryId = (): number => withDb((db) => (db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM history').get() as { n: number }).n)
const commandsSince = (base: number): number => withDb((db) => (db.prepare('SELECT COUNT(DISTINCT command_seq) AS n FROM history WHERE id > ?').get(base) as { n: number }).n)

async function mouse(a: RealApp, x: number, y: number, modifiers: Array<'control'> = []): Promise<void> {
  const wc = a.win.webContents
  wc.sendInputEvent({ type: 'mouseMove', x: Math.round(x), y: Math.round(y), modifiers })
  await a.sleep(60)
  wc.sendInputEvent({ type: 'mouseDown', x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1, modifiers })
  wc.sendInputEvent({ type: 'mouseUp', x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1, modifiers })
  await a.sleep(350)
}
const selectedCount = (a: RealApp): Promise<number> => a.js<number>(`Number(document.querySelector('.bs-figure-grid-canvas').dataset.selectedCellCount || 0)`)
interface Rect { x: number; y: number; bottom: number; found: boolean; disabled: boolean }
const rectOf = (a: RealApp, selector: string): Promise<Rect> =>
  a.js<Rect>(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return { x: 0, y: 0, bottom: 0, found: false, disabled: false }
    const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, bottom: b.bottom, found: true, disabled: !!e.disabled } })()`)
const BTN = (name: string): string => `.bs-figure-grid-toolbar button[aria-label="${name}"]`
const tickListOpen = (a: RealApp): Promise<boolean> => a.js<boolean>(`!!document.querySelector('.bs-figure-grid-tick-menu')`)

async function selectCells(a: RealApp, rowsToSelect: number[]): Promise<void> {
  // start from no selection, so the first click selects rather than starting an edit of an already-selected cell
  await a.js(`(() => { const c = document.querySelector('.bs-figure-grid-canvas'); c.focus(); c.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })()`)
  await a.sleep(200)
  await a.js(`document.activeElement && document.activeElement.blur && document.activeElement.blur()`)
  const g = await a.js<{ left: number; top: number; cols: number[]; rows: number[] }>(`(() => {
    const c = document.querySelector('.bs-figure-grid-canvas'); const b = c.getBoundingClientRect(); const num = (s) => (s ? s.split(',').map(Number) : [])
    return { left: b.left, top: b.top, cols: num(c.dataset.columnCenters), rows: num(c.dataset.rowCenters) }
  })()`)
  for (const [i, r] of rowsToSelect.entries()) await mouse(a, g.left + g.cols[1], g.top + g.rows[r], i === 0 ? [] : ['control'])
  // park the pointer away from the toolbar so no list is hover-opened yet
  await a.hover(5, 790)
  await a.sleep(300)
}

async function tickCase(a: RealApp, label: string, rowsToSelect: number[]): Promise<void> {
  await selectCells(a, rowsToSelect)
  const n = rowsToSelect.length
  check((await selectedCount(a)) === n, `${label}: ${n} cell(s) selected`)
  const btn = await rectOf(a, BTN('Tick marks'))
  check(btn.found && !btn.disabled, `${label}: the Tick marks button is live`)
  // hover previews the list
  await a.hover(btn.x, btn.y)
  await a.sleep(300)
  check(await tickListOpen(a), `${label}: hovering Tick marks previews its list`)
  // a real click on the button's bottom edge (the open list's hover bridge lies over it) and in its middle: the selection stays, the button stays live
  await mouse(a, btn.x, btn.bottom - 3)
  const afterEdge = await rectOf(a, BTN('Tick marks'))
  check((await selectedCount(a)) === n && !afterEdge.disabled, `${label}: a click on the button's bottom edge keeps the selection (${await selectedCount(a)} selected, button ${afterEdge.disabled ? 'greyed' : 'live'})`)
  await mouse(a, btn.x, btn.y)
  await a.hover(btn.x, btn.y)
  const pinnedOpen = await tickListOpen(a)
  if (!pinnedOpen) {
    // the edge click may have pinned it already and the middle click unpinned it: one more click pins it again
    await mouse(a, btn.x, btn.y)
  }
  check(await tickListOpen(a), `${label}: after a click the list is open`)
  const afterClick = await rectOf(a, BTN('Tick marks'))
  check((await selectedCount(a)) === n && !afterClick.disabled, `${label}: a click on the button keeps the selection and the button live`)
  // a real click on `Tick mark, left side`
  const toggle = await rectOf(a, '.bs-figure-grid-tick-menu button[aria-label="Tick mark, left side"]')
  check(toggle.found, `${label}: the list shows \`Tick mark, left side\``)
  const base = lastHistoryId()
  if (toggle.found) {
    await a.hover(toggle.x, toggle.y)
    await mouse(a, toggle.x, toggle.y)
    await a.sleep(700)
  }
  check((await selectedCount(a)) === n, `${label}: the selection stays after the toggle (${await selectedCount(a)} selected)`)
  const ticks = rowsToSelect.map((r) => leftTick(cellIds[r]))
  check(ticks.every((t) => typeof t === 'object' && t !== null), `${label}: the left tick is written to every selected cell (${JSON.stringify(ticks)})`)
  const steps = commandsSince(base)
  check(steps === 1, `${label}: one undo step (${steps} history commands)`)
  const pressed = await a.js<string | null>(`(() => { const b = document.querySelector('.bs-figure-grid-tick-menu button[aria-label="Tick mark, left side"]'); return b ? b.getAttribute('aria-pressed') : null })()`)
  check(pressed === 'true', `${label}: the toggle reads pressed (${pressed})`)
  a.win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
  a.win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
  await a.hover(5, 790)
  await a.sleep(400)
}

// Borders, Rotate text, Cell size: a real click on the button and a real click inside the list keep the selection
async function otherUnit(a: RealApp, name: string): Promise<void> {
  await selectCells(a, [0])
  const btn = await rectOf(a, BTN(name))
  check(btn.found && !btn.disabled, `${name}: the button is live with a cell selected`)
  await a.hover(btn.x, btn.y)
  await mouse(a, btn.x, btn.bottom - 3)
  await mouse(a, btn.x, btn.y)
  await a.hover(btn.x, btn.y)
  let pop = await rectOf(a, '.bs-figure-grid-toolbar-popover')
  if (!pop.found) {
    await mouse(a, btn.x, btn.y)
    pop = await rectOf(a, '.bs-figure-grid-toolbar-popover')
  }
  check((await selectedCount(a)) === 1, `${name}: clicks on the button keep the selection (${await selectedCount(a)} selected)`)
  check(pop.found, `${name}: its list is open`)
  if (pop.found) {
    // a neutral point inside the list: its top-left padding corner
    const corner = await a.js<{ x: number; y: number }>(`(() => { const b = document.querySelector('.bs-figure-grid-toolbar-popover').getBoundingClientRect(); return { x: b.left + 3, y: b.top + 3 } })()`)
    await a.hover(corner.x, corner.y)
    await mouse(a, corner.x, corner.y)
    check((await selectedCount(a)) === 1, `${name}: a click inside its list keeps the selection (${await selectedCount(a)} selected)`)
  }
  a.win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
  a.win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
  await a.hover(5, 790)
  await a.sleep(400)
}

async function checks(a: RealApp): Promise<void> {
  const opened = await a.js<boolean>(`(() => { const rows = [...document.querySelectorAll('.bs-tree-cell--name')].filter((e) => (e.textContent || '').trim() === ${JSON.stringify(FIGURE)}); if (!rows[0]) return false; rows[0].click(); return true })()`)
  await a.sleep(1800)
  check(opened, `the figure "${FIGURE}" opens`)
  check(cellIds.length === 2, 'the figure has two text cells in column 1')
  await tickCase(a, 'one cell', [0])
  // undo nothing: the second case selects both; row 1 already has its tick, so the toggle (on for every target unless all have one) adds row 2's
  await tickCase(a, 'two cells', [0, 1])
  for (const name of ['Borders', 'Rotate text', 'Cell size']) await otherUnit(a, name)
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
  await a.clickEl(`b => (b.textContent || '').trim() === 'My Figures'`)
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
  console.log(failures === 0 ? 'verify-tick-marks-click: all checks passed' : `verify-tick-marks-click: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
