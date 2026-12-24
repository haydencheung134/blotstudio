// Prompt 267 (MO-1, MO-2) - multi row / column / cell operations in My Figures, the REAL built app on a synthetic library, the riskiest pairs:
//   1. Ctrl-picked rows (not side by side) -> right-click -> `Delete row`: both go, one Undo brings both back;
//   2. Ctrl-picked columns -> Bold: every cell of both columns, no other cell, one Undo;
//   3. a dragged block of cells -> `Borders ▾` > All: every edge of the block, no other cell, one Undo;
//   4. three rows side by side dragged by a grip below the last row: they move as one block, stay selected where they landed, one Undo;
//      a grip drag of Ctrl-picked rows that are not side by side is refused with the reason and moves nothing.
// Needs `npm run build` first (level 0 does it).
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

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-multi-ops-visual-'))
prepareRealApp(path.join(root, 'ud-normal'))

const FIGURE = 'Multi ops'

function buildFigure(library: string): string {
  const db = openOrCreateProjectDatabase(library)
  try {
    const id = createBlankPanel(db, { parentId: null, title: FIGURE, numLanes: 3, notes: '', tagNames: [] }).id
    db.prepare('UPDATE figure_cells SET column_span = 1, row_span = 1, cell_group_id = NULL WHERE cell_group_id IN (SELECT id FROM cell_groups WHERE panel_id = ?)').run(id)
    db.prepare('DELETE FROM cell_groups WHERE panel_id = ?').run(id)
    const c = getPanelWithContents(db, id)!
    c.rows.forEach((row, r) => {
      for (const cell of c.cells.filter((x) => x.row_id === row.id)) db.prepare("UPDATE figure_cells SET content_type = 'text', text_value = ? WHERE id = ?").run(`${'ABCDEFGH'[r]}${cell.column_start + 1}`, cell.id)
    })
    return id
  } finally {
    db.close()
  }
}

interface Cell {
  r: number
  c: number
  text: string
  bold: boolean
  borders: number
}
interface Stored {
  rows: string[]
  cells: Cell[]
}
async function stored(a: RealApp, panelId: string): Promise<Stored> {
  return a.js<Stored>(`window.api.figurePanels.get(${JSON.stringify(panelId)}).then((c) => {
    const index = new Map(c.rows.map((r, i) => [r.id, i]))
    const cells = c.cells.map((x) => {
      const s = JSON.parse(x.style_json || '{}')
      const b = s.borders || {}
      return { r: index.get(x.row_id), c: x.column_start, text: x.text_value || '', bold: s.fontWeight === 'bold', borders: ['top', 'left', 'bottom', 'right'].filter((e) => b[e] && b[e].lengthPct > 0).length }
    }).sort((p, q) => p.r - q.r || p.c - q.c)
    return { rows: c.rows.map((r) => (cells.find((x) => x.r === index.get(r.id) && x.c === 0) || { text: '' }).text), cells }
  })`)
}

interface Canvas {
  left: number
  top: number
  cols: number[]
  rows: number[]
  strip: number
  selRows: string
  selCols: string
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
async function drag(a: RealApp, from: [number, number], to: [number, number], modifiers: Mod[] = []): Promise<void> {
  const wc = a.win.webContents
  wc.sendInputEvent({ type: 'mouseDown', x: Math.round(from[0]), y: Math.round(from[1]), button: 'left', clickCount: 1, modifiers })
  await a.sleep(80)
  for (let i = 1; i <= 6; i++) {
    const x = from[0] + ((to[0] - from[0]) * i) / 6
    const y = from[1] + ((to[1] - from[1]) * i) / 6
    wc.sendInputEvent({ type: 'mouseMove', x: Math.round(x), y: Math.round(y), modifiers: [...modifiers, 'leftButtonDown'] })
    await a.sleep(60)
  }
  wc.sendInputEvent({ type: 'mouseUp', x: Math.round(to[0]), y: Math.round(to[1]), button: 'left', clickCount: 1, modifiers })
  await a.sleep(700)
}
const colHeader = (g: Canvas, c: number): [number, number] => [g.left + g.cols[c], g.top + g.strip]
const rowHeader = (g: Canvas, r: number): [number, number] => [g.left + g.strip, g.top + g.rows[r]]
// the row grip band: 8 of the strip offset's 28 CSS px (ROW_GRIP_CENTER_X / (grip band + half the axis strip))
const rowGrip = (g: Canvas, r: number): [number, number] => [g.left + (g.strip * 8) / 28, g.top + g.rows[r]]
const cellAt = (g: Canvas, r: number, c: number): [number, number] => [g.left + g.cols[c], g.top + g.rows[r]]
const menuOpen = (a: RealApp): Promise<boolean> => a.js<boolean>(`Boolean(document.querySelector('.bs-context-menu-item'))`)
async function rightClick(a: RealApp, x: number, y: number): Promise<void> {
  await press(a, x, y, 'right')
  if (await menuOpen(a)) return
  await a.js(`(() => { const c = document.querySelector('.bs-figure-grid-canvas'); c.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: ${x}, clientY: ${y}, button: 2 })) })()`)
  await a.sleep(250)
}
async function openFigure(a: RealApp, name: string): Promise<boolean> {
  const ok = await a.js<boolean>(`(() => { const rows = [...document.querySelectorAll('.bs-tree-cell--name')].filter((e) => (e.textContent || '').trim() === ${JSON.stringify(name)}); if (!rows[0]) return false; rows[0].click(); return true })()`)
  await a.sleep(1800)
  return ok
}
async function undo(a: RealApp): Promise<void> {
  await a.clickEl(`b => (b.getAttribute('aria-label') || '') === 'Undo'`)
  await a.sleep(700)
}
const same = (p: unknown, q: unknown): boolean => JSON.stringify(p) === JSON.stringify(q)
const toastHas = (text: string): string => `[...document.querySelectorAll('.bs-toast')].some((e) => (e.textContent || '').includes(${JSON.stringify(text)}))`

async function checks(a: RealApp, panelId: string): Promise<void> {
  check(await openFigure(a, FIGURE), `the figure "${FIGURE}" opens`)
  const start = await stored(a, panelId)
  let g = await canvas(a)
  check(g.rows.length === 5 && g.cols.length === 5, `the grid shows 5 rows x 5 columns (${g.rows.length} x ${g.cols.length})`)

  // 1. Ctrl rows B and D -> Delete row
  await press(a, ...rowHeader(g, 1), 'left')
  await press(a, ...rowHeader(g, 3), 'left', ['control'])
  await rightClick(a, ...rowHeader(g, 3))
  g = await canvas(a)
  check(g.selRows === '1,3', `the right-click keeps both Ctrl-picked rows (${g.selRows || 'none'})`)
  await a.clickEl(`b => (b.textContent || '').trim() === 'Delete row'`, '.bs-context-menu-item')
  await a.sleep(700)
  let now = await stored(a, panelId)
  check(same(now.rows, ['A1', 'C1', 'E1']), `Delete row deletes both picked rows (${now.rows.join(' ')})`)
  await undo(a)
  check(same(await stored(a, panelId), start), 'one Undo brings both rows back exactly')

  // 2. Ctrl columns 2 and 4 -> Bold
  g = await canvas(a)
  await press(a, ...colHeader(g, 1), 'left')
  await press(a, ...colHeader(g, 3), 'left', ['control'])
  g = await canvas(a)
  check(g.selCols === '1,3', `Ctrl+click selects columns 2 and 4 (${g.selCols || 'none'})`)
  await a.clickEl(`b => (b.title || '') === 'Bold (Ctrl/Cmd+B)'`)
  await a.sleep(700)
  now = await stored(a, panelId)
  const boldWrong = now.cells.filter((x) => x.bold !== (x.c === 1 || x.c === 3))
  check(boldWrong.length === 0, `Bold on every cell of both columns and no other (${boldWrong.length} wrong)`)
  await undo(a)
  check(same(await stored(a, panelId), start), 'one Undo takes Bold off both columns')

  // 2b. Prompt 270 (B-13): the toolbar `+ Column` adds one column per selected column (two Ctrl-picked columns -> two new ones, one undo step); `+ Row` with whole columns selected adds one
  const colCount = (x: Stored): number => Math.max(...x.cells.map((c) => c.c)) + 1
  g = await canvas(a)
  await press(a, ...colHeader(g, 1), 'left')
  await press(a, ...colHeader(g, 3), 'left', ['control'])
  await a.clickEl(`b => b.getAttribute('aria-label') === 'Add column'`)
  await a.sleep(800)
  now = await stored(a, panelId)
  check(colCount(now) === colCount(start) + 2, `B-13: + Column with two columns selected adds two (${colCount(start)} -> ${colCount(now)})`)
  await undo(a)
  check(same(await stored(a, panelId), start), 'B-13: one Undo takes both new columns away')
  g = await canvas(a)
  await press(a, ...colHeader(g, 1), 'left')
  await press(a, ...colHeader(g, 3), 'left', ['control'])
  await a.clickEl(`b => b.getAttribute('aria-label') === 'Add row'`)
  await a.sleep(800)
  now = await stored(a, panelId)
  check(now.rows.length === start.rows.length + 1, `B-13: + Row with whole columns selected adds one (${start.rows.length} -> ${now.rows.length})`)
  await undo(a)
  check(same(await stored(a, panelId), start), 'B-13: one Undo takes the new row away')
  g = await canvas(a)
  await press(a, ...rowHeader(g, 1), 'left')
  await press(a, ...rowHeader(g, 3), 'left', ['control'])
  await a.clickEl(`b => b.getAttribute('aria-label') === 'Add row'`)
  await a.sleep(800)
  now = await stored(a, panelId)
  check(now.rows.length === start.rows.length + 2, `B-13: + Row with two rows selected adds two (${start.rows.length} -> ${now.rows.length})`)
  await undo(a)
  check(same(await stored(a, panelId), start), 'B-13: one Undo takes both new rows away')

  // 3. a dragged block B2:C3 -> Borders > All
  g = await canvas(a)
  await drag(a, cellAt(g, 1, 1), cellAt(g, 2, 2))
  check(await a.clickEl(`b => b.getAttribute('aria-label') === 'Borders'`), 'the Borders button is enabled for the block')
  await a.sleep(400)
  check(await a.clickEl(`b => (b.getAttribute('aria-label') || '') === 'All'`, '.bs-figure-grid-borders-preset-btn'), 'the All preset is offered')
  await a.sleep(700)
  now = await stored(a, panelId)
  const inBlock = (x: Cell): boolean => x.r >= 1 && x.r <= 2 && x.c >= 1 && x.c <= 2
  const bordersWrong = now.cells.filter((x) => (inBlock(x) ? x.borders !== 4 : x.borders !== 0))
  check(bordersWrong.length === 0, `All borders on the 4 cells of the block and on no other cell (${bordersWrong.map((x) => `${x.r}:${x.c}=${x.borders}`).join(' ') || 'none wrong'})`)
  await undo(a)
  check(same(await stored(a, panelId), start), 'one Undo takes every border of the block off')
  a.win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
  a.win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
  await a.sleep(300)

  // 4. rows B-D (side by side) dragged by the grip of row B to below row E
  g = await canvas(a)
  await press(a, ...rowHeader(g, 1), 'left')
  await press(a, ...rowHeader(g, 3), 'left', ['shift'])
  g = await canvas(a)
  check(g.selRows === '1,2,3', `Shift+click selects rows B-D (${g.selRows || 'none'})`)
  const below = g.top + g.rows[4] + (g.rows[4] - g.rows[3]) * 0.45
  // Prompt 287: the icon toolbar is shorter, so Fit draws this grid larger (176 % at 1280 x 800); the grip press right after the Shift+click lost the drag until the
  // selection's redraw settled. Wait for it, as a person's hand would.
  await a.sleep(300)
  await drag(a, rowGrip(g, 1), [g.left + (g.strip * 8) / 28, below])
  now = await stored(a, panelId)
  check(same(now.rows, ['A1', 'E1', 'B1', 'C1', 'D1']), `the three rows moved as one block (${now.rows.join(' ')})`)
  g = await canvas(a)
  check(g.selRows === '2,3,4', `the moved rows stay selected where they landed (${g.selRows || 'none'})`)
  await undo(a)
  check(same((await stored(a, panelId)).rows, start.rows), 'one Undo puts the three rows back')

  // ... and Ctrl-picked rows that are not side by side: refused with the reason, nothing moves
  g = await canvas(a)
  await press(a, ...rowHeader(g, 1), 'left')
  await press(a, ...rowHeader(g, 3), 'left', ['control'])
  g = await canvas(a)
  await drag(a, rowGrip(g, 1), [g.left + (g.strip * 8) / 28, below])
  check(await a.js<boolean>(toastHas('Only rows side by side can be moved together.')), 'a grip drag of rows apart says why it does nothing')
  check(same((await stored(a, panelId)).rows, start.rows), 'and no row moved')
}

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    log.push(`  FAIL ${problem}`)
    failures++
    return
  }
  const fixture = await buildFixture(root)
  const panelId = buildFigure(fixture.library)
  const a = await launchRealApp(root)
  const errors: string[] = []
  a.win.webContents.on('console-message', (_e, level, message) => {
    if (level >= 3) errors.push(message)
  })
  await a.clickEl(`b => (b.textContent || '').trim() === 'My Figures'`)
  await a.sleep(800)
  if (a.win.isMaximized()) a.win.unmaximize()
  await a.size(1280, 800)
  await checks(a, panelId)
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
  console.log(failures === 0 ? 'verify-visual-multi-ops: all checks passed' : `verify-visual-multi-ops: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
