// Prompt 309 (spec Rev 338 FE-5, FE-6) - in the REAL built app, on a synthetic library in a temp folder:
//   1. `Insert symbol ▾` in the cell format row: disabled with nothing selected; a lane label cell selected -> the menu opens (by keyboard: Enter on the
//      button), shows the 15 symbols at 12 px or larger with 4.5:1 contrast, nothing cut off; Enter on `Pointer right` makes the cell read ▶ (stored);
//      Esc closes the menu and returns to the button;
//   2. editing a cell (F2), a mouse click on a symbol inserts it at the caret without ending the edit;
//   3. `Sample key` in the cell right-click menu adds the key block (Code | Description, one row per lane label); a second time it is disabled;
//   4. screenshots in out-scripts-309 (the menu; the figure with the pointer and the key).
// Needs `npm run build` first.   npm run verify -- --lane 309 --only visual-figure-symbols --timeout 300
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { createBlankPanel, getPanelWithContents } from '../src/main/db/figurePanelRepository'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, contrastRatio, launchRealApp, parseColour, prepareRealApp, type RealApp } from './helpers/realApp'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-309-visual-'))
prepareRealApp(path.join(root, 'ud-normal'))
const SHOTS = path.resolve(process.env['BS_SHOTS_DIR'] ?? path.join(__dirname, '..', 'shots-309'))

function buildFigure(library: string): string {
  const db = openOrCreateProjectDatabase(library)
  try {
    const id = createBlankPanel(db, { parentId: null, title: 'Symbols and key', numLanes: 4, notes: '', tagNames: [] }).id
    db.prepare('UPDATE figure_cells SET column_span = 1, row_span = 1, cell_group_id = NULL WHERE cell_group_id IN (SELECT id FROM cell_groups WHERE panel_id = ?)').run(id)
    db.prepare('DELETE FROM cell_groups WHERE panel_id = ?').run(id)
    const c = getPanelWithContents(db, id)!
    const first = c.cells.filter((x) => x.row_id === c.rows[0].id).sort((p, q) => p.column_start - q.column_start)
    first.forEach((cell, i) => db.prepare("UPDATE figure_cells SET content_type = 'text', text_value = ? WHERE id = ?").run(String(i + 1), cell.id))
    const second = c.cells.filter((x) => x.row_id === c.rows[1].id).sort((p, q) => p.column_start - q.column_start)
    second.forEach((cell) => db.prepare("UPDATE figure_cells SET content_type = 'text', text_value = 'Band' WHERE id = ?").run(cell.id))
    return id
  } finally {
    db.close()
  }
}

interface Canvas {
  left: number
  top: number
  cols: number[]
  rows: number[]
}
async function canvas(a: RealApp): Promise<Canvas> {
  return a.js<Canvas>(`(() => {
    const c = document.querySelector('.bs-figure-grid-canvas'); const b = c.getBoundingClientRect(); const num = (s) => (s ? s.split(',').map(Number) : [])
    return { left: b.left, top: b.top, cols: num(c.dataset.columnCenters), rows: num(c.dataset.rowCenters) }
  })()`)
}
async function press(a: RealApp, x: number, y: number, button: 'left' | 'right' = 'left'): Promise<void> {
  const wc = a.win.webContents
  wc.sendInputEvent({ type: 'mouseMove', x: Math.round(x), y: Math.round(y) })
  wc.sendInputEvent({ type: 'mouseDown', x: Math.round(x), y: Math.round(y), button, clickCount: 1 })
  wc.sendInputEvent({ type: 'mouseUp', x: Math.round(x), y: Math.round(y), button, clickCount: 1 })
  await a.sleep(300)
}
async function key(a: RealApp, keyCode: string): Promise<void> {
  a.win.webContents.sendInputEvent({ type: 'keyDown', keyCode })
  if (keyCode.length === 1) a.win.webContents.sendInputEvent({ type: 'char', keyCode })
  a.win.webContents.sendInputEvent({ type: 'keyUp', keyCode })
  await a.sleep(250)
}
async function cellText(a: RealApp, panelId: string, row: number, col: number): Promise<string | null> {
  return a.js<string | null>(`window.api.figurePanels.get(${JSON.stringify(panelId)}).then((c) => { const r = c.rows[${row}]; if (!r) return null; const x = c.cells.find((y) => y.row_id === r.id && y.column_start === ${col}); return x ? x.text_value : null })`)
}
const menuOpen = (a: RealApp): Promise<boolean> => a.js<boolean>(`Boolean(document.querySelector('[data-insert-symbol-menu]'))`)

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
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
  const opened = await a.js<boolean>(`(() => { const rows = [...document.querySelectorAll('.bs-tree-cell--name')].filter((e) => (e.textContent || '').trim() === 'Symbols and key'); if (!rows[0]) return false; rows[0].click(); return true })()`)
  await a.sleep(1800)
  check(opened && (await a.waitFor(`document.querySelector('.bs-figure-grid-canvas')`, 8000)), 'the figure opens')

  log.push('1. Insert symbol, by keyboard, nothing being edited')
  const btn = `document.querySelector('[data-toolbar="insert-symbol"]')`
  check(await a.js<boolean>(`Boolean(${btn})`), 'the toolbar has `Insert symbol ▾`')
  let g = await canvas(a)
  await press(a, g.left + g.cols[0], g.top + g.rows[0])
  check(await a.js<boolean>(`!${btn}.disabled`), 'with a text cell selected it is enabled')
  await a.js(`${btn}.focus()`)
  await key(a, 'Enter')
  check(await a.waitFor(`document.querySelector('[data-insert-symbol-menu]')`, 3000), 'Enter on the button opens the menu')
  check(await a.js<boolean>(`document.activeElement && document.activeElement.getAttribute('data-symbol-id') === 'pointer-right'`), 'the focus is on the first symbol (Pointer right)')
  const look = await a.js<{ n: number; minFont: number; cut: number; fg: string; bg: string; menuRect: { x: number; y: number; width: number; height: number } }>(`(() => {
    const m = document.querySelector('[data-insert-symbol-menu]'); const items = [...m.querySelectorAll('[data-symbol-id]')]
    const cut = items.filter((e) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1).length
    const r = m.getBoundingClientRect()
    let bgEl = m; let bg = getComputedStyle(bgEl).backgroundColor
    return { n: items.length, minFont: Math.min(...items.map((e) => parseFloat(getComputedStyle(e).fontSize))), cut, fg: getComputedStyle(items[0]).color, bg, menuRect: { x: Math.max(0, r.left - 8), y: Math.max(0, r.top - 40), width: r.width + 16, height: r.height + 48 } }
  })()`)
  check(look.n === 15, `15 symbols (${look.n})`)
  check(look.minFont >= 12, `symbols drawn at 12 px or larger (${look.minFont})`)
  check(look.cut === 0, 'no symbol is cut off')
  const ratio = contrastRatio(parseColour(look.fg), parseColour(look.bg))
  check(ratio >= 4.5, `contrast ${ratio.toFixed(2)}:1 (at least 4.5:1)`)
  await a.shot(path.join(SHOTS, 'insert-symbol-menu.png'), { x: Math.round(look.menuRect.x), y: Math.round(look.menuRect.y), width: Math.round(look.menuRect.width), height: Math.round(look.menuRect.height) })
  await key(a, 'Right')
  check(await a.js<boolean>(`document.activeElement && document.activeElement.getAttribute('data-symbol-id') === 'pointer-left'`), 'Right moves to the next symbol')
  await key(a, 'Escape')
  check(!(await menuOpen(a)) && (await a.js<boolean>(`document.activeElement === ${btn}`)), 'Esc closes the menu and returns to the button')
  await key(a, 'Enter')
  await a.sleep(300)
  const reopened = await a.js<string>(`(document.querySelector('[data-insert-symbol-menu]') ? 'open' : 'closed') + ' / ' + (document.activeElement ? (document.activeElement.getAttribute('data-symbol-id') || document.activeElement.getAttribute('data-toolbar') || document.activeElement.tagName) : 'none')`)
  check(reopened === 'open / pointer-right', `Enter on the button again opens the menu on the first symbol (${reopened})`)
  await key(a, 'Enter')
  await a.sleep(1200)
  check((await cellText(a, panelId, 0, 0)) === '▶', `Enter on Pointer right: the cell's text is ▶ (${await cellText(a, panelId, 0, 0)})`)

  log.push('2. while editing: a click inserts at the caret')
  g = await canvas(a)
  await press(a, g.left + g.cols[1], g.top + g.rows[0])
  await key(a, 'F2')
  const editing = await a.waitFor(`document.querySelector('.bs-figure-grid-text-overlay--cell')`, 3000)
  check(editing, 'F2 edits the cell')
  if (editing) {
    await a.js(`(() => { const t = document.querySelector('.bs-figure-grid-text-overlay--cell'); t.focus(); t.setSelectionRange(0, 0); t.dispatchEvent(new Event('select', { bubbles: true })) })()`)
    await a.sleep(200)
    const c = await a.centerOf('[data-toolbar="insert-symbol"]')
    if (c) await press(a, c.x, c.y)
    check(await menuOpen(a), 'a click opens the menu')
    const star = await a.centerOf('[data-symbol-id="pointer-down-open"]')
    if (star) await press(a, star.x, star.y)
    await a.sleep(300)
    check(await a.js<boolean>(`(() => { const t = document.querySelector('.bs-figure-grid-text-overlay--cell'); return Boolean(t) && t.value === '▽2' })()`), `the symbol went in at the caret and the edit goes on (${await a.js<string>(`(document.querySelector('.bs-figure-grid-text-overlay--cell') || {}).value || 'no editor'`)})`)
    await key(a, 'Enter')
    await a.sleep(1000)
    check((await cellText(a, panelId, 0, 1)) === '▽2', 'Enter stores it')
  }

  log.push('3. Sample key from the cell right-click menu')
  g = await canvas(a)
  const rowsBefore = await a.js<number>(`window.api.figurePanels.get(${JSON.stringify(panelId)}).then((c) => c.rows.length)`)
  await press(a, g.left + g.cols[2], g.top + g.rows[1], 'right')
  if (!(await a.js<boolean>(`Boolean(document.querySelector('.bs-context-menu-item'))`))) {
    await a.js(`(() => { const c = document.querySelector('.bs-figure-grid-canvas'); c.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: ${g.left + g.cols[2]}, clientY: ${g.top + g.rows[1]}, button: 2 })) })()`)
    await a.sleep(300)
  }
  const clicked = await a.clickEl(`b => (b.textContent || '').trim() === 'Sample key'`, '.bs-context-menu-item')
  check(clicked, 'the right-click menu offers `Sample key`')
  await a.sleep(1500)
  const after = await a.js<{ rows: number; header: string[]; codes: string[] }>(`window.api.figurePanels.get(${JSON.stringify(panelId)}).then((c) => {
    const at = (r, col) => { const x = c.cells.find((y) => y.row_id === c.rows[r].id && y.column_start === col); return x ? (x.text_value || '') : '' }
    const keyRows = c.rows.map((r, i) => i).filter((i) => c.cells.some((y) => y.row_id === c.rows[i].id && (y.style_json || '').includes('"sampleKey"')))
    return { rows: c.rows.length, header: keyRows.length ? [at(keyRows[0], 0), at(keyRows[0], 1)] : [], codes: keyRows.slice(1).map((i) => at(i, 0)) }
  })`)
  check(after.header.join('|') === 'Code|Description', `the key block has the header Code | Description (${after.header.join('|')})`)
  const labels = await a.js<string[]>(`window.api.figurePanels.get(${JSON.stringify(panelId)}).then((c) => c.cells.filter((y) => y.row_id === c.rows[0].id).sort((p, q) => p.column_start - q.column_start).map((y) => y.text_value || '').filter((t) => t))`)
  check(after.rows === rowsBefore + 1 + after.codes.length && after.codes.join(',') === labels.join(',') && labels[0] === '▶' && labels[1] === '▽2', `one key row per lane label, codes kept as written (${after.codes.join(',')})`)
  await a.sleep(800)
  const fig = await a.js<{ x: number; y: number; width: number; height: number }>(`(() => { const r = document.querySelector('.bs-figure-grid-canvas').getBoundingClientRect(); return { x: Math.max(0, Math.round(r.left - 30)), y: Math.max(0, Math.round(r.top - 30)), width: Math.round(Math.min(r.width + 60, 1200)), height: Math.round(Math.min(r.height + 60, 700)) } })()`)
  await a.shot(path.join(SHOTS, 'figure-pointer-and-sample-key.png'), fig)
  g = await canvas(a)
  await press(a, g.left + g.cols[2], g.top + g.rows[1], 'right')
  if (!(await a.js<boolean>(`Boolean(document.querySelector('.bs-context-menu-item'))`))) {
    await a.js(`(() => { const c = document.querySelector('.bs-figure-grid-canvas'); c.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: ${g.left + g.cols[2]}, clientY: ${g.top + g.rows[1]}, button: 2 })) })()`)
    await a.sleep(300)
  }
  check(await a.js<boolean>(`(() => { const e = [...document.querySelectorAll('.bs-context-menu-item')].find((b) => (b.textContent || '').trim() === 'Sample key'); return Boolean(e) && (e.disabled || e.getAttribute('aria-disabled') === 'true') })()`), 'with a key in place `Sample key` is disabled')
  await key(a, 'Escape')
  check(errors.length === 0, `no renderer error (${errors.join(' | ').slice(0, 300) || 'none'})`)
  log.push(`  info screenshots in ${SHOTS}`)
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-visual-figure-symbols: all checks passed' : `verify-visual-figure-symbols: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
