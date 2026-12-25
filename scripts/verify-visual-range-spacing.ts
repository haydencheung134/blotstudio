// Prompt 308 (spec Rev 338 FE-3): range spacing in the REAL built app, with screenshots (out-scripts-308/shots-308):
//   1. one cell selected: the Cell size menu reads `Row spacing` / `Column spacing` (the whole figure, as before); `Reset spacing` is disabled;
//   2. two neighbouring columns selected: `Column spacing (selected columns)`; + on its stepper widens only the gap between them (column_spacings_json),
//      the canvas shows the wider gap; the word and its scope are not cut off, 12 px or larger, and contrast at least 4.5:1;
//   3. two neighbouring rows selected: `Row spacing (selected rows)`; + writes the spacing_override of the upper row only;
//   4. `Reset spacing` (now enabled) clears both in one step; the figure is back to its old geometry.
// Needs `npm run build` first.   npm run verify -- --lane 308 --only visual-range-spacing --timeout 300
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { applyCellStylePatches, createBlankPanel, getPanelWithContents } from '../src/main/db/figurePanelRepository'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, contrastRatio, launchRealApp, parseColour, prepareRealApp, type RealApp } from './helpers/realApp'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-308-visual-range-spacing-'))
prepareRealApp(path.join(root, 'ud-normal'))
const SHOTS = path.resolve(process.env['BS_SHOTS_DIR'] ?? path.join(__dirname, '..', 'shots-308'))

const FIGURE = 'Range spacing figure'
let library = ''
let panelId = ''

function buildFigure(lib: string): void {
  const db = openOrCreateProjectDatabase(lib)
  try {
    panelId = createBlankPanel(db, { parentId: null, title: FIGURE, numLanes: 3, notes: '', tagNames: [] }).id
    db.prepare('UPDATE figure_cells SET column_span = 1, row_span = 1, cell_group_id = NULL WHERE cell_group_id IN (SELECT id FROM cell_groups WHERE panel_id = ?)').run(panelId)
    db.prepare('DELETE FROM cell_groups WHERE panel_id = ?').run(panelId)
    const c = getPanelWithContents(db, panelId)!
    for (const cell of c.cells) db.prepare("UPDATE figure_cells SET content_type = 'text', text_value = ? WHERE id = ?").run(String.fromCharCode(65 + cell.column_start), cell.id)
    const full = { lengthPct: 100, dashed: false, color: '#000000', thickness: 1 }
    applyCellStylePatches(db, c.cells.map((cell) => ({ cellId: cell.id, patchJson: JSON.stringify({ borders: { top: full, left: full, bottom: full, right: full } }) })))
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
const gapsJson = (): string | null => withDb((db) => (db.prepare('SELECT column_spacings_json AS j FROM figure_panels WHERE id = ?').get(panelId) as { j: string | null }).j)
const rowSpacings = (): Array<number | null> =>
  withDb((db) => (db.prepare('SELECT spacing_override AS s FROM figure_rows WHERE panel_id = ? ORDER BY row_order').all(panelId) as Array<{ s: number | null }>).map((r) => r.s))

interface Geo {
  left: number
  top: number
  width: number
  height: number
  colCenters: number[]
  rowCenters: number[]
  colEdges: number[]
}
const geo = (a: RealApp): Promise<Geo> =>
  a.js<Geo>(`(() => {
    const c = document.querySelector('.bs-figure-grid-canvas'); const b = c.getBoundingClientRect(); const num = (s) => (s ? s.split(',').map(Number) : [])
    return { left: b.left, top: b.top, width: b.width, height: b.height, colCenters: num(c.dataset.columnCenters), rowCenters: num(c.dataset.rowCenters), colEdges: num(c.dataset.columnEdges) }
  })()`)

async function click(a: RealApp, x: number, y: number, modifiers: Array<'shift'> = []): Promise<void> {
  const wc = a.win.webContents
  wc.sendInputEvent({ type: 'mouseMove', x: Math.round(x), y: Math.round(y), modifiers })
  await a.sleep(60)
  wc.sendInputEvent({ type: 'mouseDown', x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1, modifiers })
  wc.sendInputEvent({ type: 'mouseUp', x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1, modifiers })
  await a.sleep(350)
}
async function selectRange(a: RealApp, from: [number, number], to: [number, number]): Promise<void> {
  await a.js(`(() => { const c = document.querySelector('.bs-figure-grid-canvas'); c.focus(); c.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })()`)
  await a.sleep(200)
  const g = await geo(a)
  await click(a, g.left + g.colCenters[from[1]], g.top + g.rowCenters[from[0]])
  if (from[0] !== to[0] || from[1] !== to[1]) await click(a, g.left + g.colCenters[to[1]], g.top + g.rowCenters[to[0]], ['shift'])
  await a.hover(5, 790)
  await a.sleep(400)
}
const CELL_SIZE = '.bs-figure-grid-toolbar button[aria-label="Cell size"]'
async function openCellSize(a: RealApp): Promise<void> {
  for (let i = 0; i < 2 && !(await a.js<boolean>(`!!document.querySelector('.bs-figure-grid-cellsize-menu')`)); i++) {
    await a.js(`document.querySelector(${JSON.stringify(CELL_SIZE)}).click()`)
    await a.sleep(400)
  }
}
async function closeCellSize(a: RealApp): Promise<void> {
  for (let i = 0; i < 2 && (await a.js<boolean>(`!!document.querySelector('.bs-figure-grid-cellsize-menu')`)); i++) {
    await a.js(`document.querySelector(${JSON.stringify(CELL_SIZE)}).click()`)
    await a.sleep(400)
  }
}
const words = (a: RealApp): Promise<{ row: string; column: string }> =>
  a.js(`(() => {
    const t = (k) => { const e = document.querySelector('.bs-figure-grid-cellsize-word[data-word-label="' + k + '"]'); return e ? (e.textContent || '').replace(/\\s+/g, ' ').trim() : '' }
    return { row: t('rowSpacing'), column: t('columnSpacing') }
  })()`)
const resetDisabled = (a: RealApp): Promise<boolean | null> => a.js(`(() => { const b = document.querySelector('[data-cellsize-action="reset-spacing"]'); return b ? b.disabled : null })()`)
async function plus(a: RealApp, label: string, times: number): Promise<void> {
  for (let i = 0; i < times; i++) {
    const ok = await a.js<boolean>(`(() => {
      const input = document.querySelector('.bs-figure-grid-cellsize-menu input[aria-label=${JSON.stringify(label)}]')
      if (!input) return false
      const row = input.closest('.bs-figure-grid-cellsize-row'); const btns = [...row.querySelectorAll('button')].filter((b) => /increase|\\+/i.test((b.getAttribute('aria-label') || '') + (b.textContent || '')))
      if (!btns[0]) return false
      btns[0].click(); return true
    })()`)
    if (!ok) throw new Error(`no + button on the ${label} stepper`)
    await a.sleep(500)
  }
}
async function menuShot(a: RealApp, name: string): Promise<void> {
  const r = await a.js<{ x: number; y: number; width: number; height: number }>(`(() => {
    const m = document.querySelector('.bs-figure-grid-cellsize-menu').getBoundingClientRect(); const c = document.querySelector('.bs-figure-grid-canvas').getBoundingClientRect()
    const x = Math.max(0, Math.min(m.left, c.left) - 8); const y = Math.max(0, Math.min(m.top, c.top) - 8)
    return { x: Math.round(x), y: Math.round(y), width: Math.round(Math.max(m.right, c.right) + 8 - x), height: Math.round(Math.max(m.bottom, c.bottom) + 8 - y) }
  })()`)
  await a.shot(path.join(SHOTS, name), r)
}

async function checks(a: RealApp): Promise<void> {
  const opened = await a.js<boolean>(`(() => { const rows = [...document.querySelectorAll('.bs-tree-cell--name')].filter((e) => (e.textContent || '').trim() === ${JSON.stringify(FIGURE)}); if (!rows[0]) return false; rows[0].click(); return true })()`)
  await a.sleep(1800)
  check(opened, `the figure "${FIGURE}" opens`)
  fs.mkdirSync(SHOTS, { recursive: true })

  // 1. one cell: the whole figure as before
  await selectRange(a, [1, 1], [1, 1])
  await openCellSize(a)
  let w = await words(a)
  check(w.row === 'Row spacing' && w.column === 'Column spacing', `one cell: \`${w.row}\` / \`${w.column}\``)
  check((await resetDisabled(a)) === true, '`Reset spacing` is disabled while nothing has a range spacing')
  await closeCellSize(a)

  // 2. two neighbouring columns (2 and 3 of row 2)
  const before = await geo(a)
  await selectRange(a, [1, 1], [1, 2])
  await openCellSize(a)
  w = await words(a)
  check(w.column === 'Column spacing (selected columns)' && w.row === 'Row spacing', `columns 2-3: \`${w.column}\`; rows stay \`${w.row}\``)
  await plus(a, 'Column spacing (selected columns)', 5)
  const gaps = JSON.parse(gapsJson() ?? 'null') as Array<number | null> | null
  check(Array.isArray(gaps) && gaps[1] === 10 && gaps.every((v, i) => i === 1 || v === null), `only the gap between columns 2 and 3 is stored (${gapsJson()})`)
  await a.sleep(500)
  const after = await geo(a)
  const gapBefore = before.colCenters[2] - before.colEdges[1]
  const gapAfter = after.colCenters[2] - after.colEdges[1]
  const otherBefore = before.colCenters[1] - before.colEdges[0]
  const otherAfter = after.colCenters[1] - after.colEdges[0]
  check(gapAfter > gapBefore + 5 && Math.abs(otherAfter - otherBefore) < 0.6, `the canvas shows the wider gap between columns 2 and 3 only (${gapBefore.toFixed(1)} -> ${gapAfter.toFixed(1)} px; columns 1-2 ${otherBefore.toFixed(1)} -> ${otherAfter.toFixed(1)})`)
  const look = await a.js<{ cut: boolean; size: number; fg: string; bg: string }>(`(() => {
    const e = document.querySelector('.bs-figure-grid-cellsize-word[data-word-label="columnSpacing"]'); const s = e.querySelector('.bs-figure-grid-cellsize-scope')
    const menu = document.querySelector('.bs-figure-grid-cellsize-menu'); const mr = menu.getBoundingClientRect(); const sr = s.getBoundingClientRect()
    const step = e.parentElement.querySelector('input').getBoundingClientRect()
    let bgEl = s; let bg = 'rgba(0, 0, 0, 0)'
    while (bgEl) { const c = getComputedStyle(bgEl).backgroundColor; if (!/rgba\\(.*, 0\\)$/.test(c) && c !== 'transparent') { bg = c; break } bgEl = bgEl.parentElement }
    return { cut: e.scrollWidth > e.clientWidth + 1 || sr.right > mr.right || sr.right > step.left - 1, size: parseFloat(getComputedStyle(s).fontSize), fg: getComputedStyle(s).color, bg }
  })()`)
  check(!look.cut, 'the word and `(selected columns)` are not cut off and do not run into the stepper')
  check(look.size >= 12, `the scope text is ${look.size} px (12 px or larger)`)
  const ratio = contrastRatio(parseColour(look.fg), parseColour(look.bg))
  check(ratio >= 4.5, `the scope text contrast is ${ratio.toFixed(2)}:1 (at least 4.5:1)`)
  await menuShot(a, 'range-spacing-columns.png')
  await closeCellSize(a)

  // 3. two neighbouring rows (rows 1 and 2 of column 2)
  await selectRange(a, [0, 1], [1, 1])
  await openCellSize(a)
  w = await words(a)
  check(w.row === 'Row spacing (selected rows)' && w.column === 'Column spacing', `rows 1-2: \`${w.row}\`; columns stay \`${w.column}\``)
  await plus(a, 'Row spacing (selected rows)', 4)
  const rs = rowSpacings()
  check(rs[0] === 8 && rs.slice(1).every((v) => v === null), `only the gap after row 1 is stored (${JSON.stringify(rs)})`)
  check((await resetDisabled(a)) === false, '`Reset spacing` is enabled now')
  await a.sleep(400)
  await menuShot(a, 'range-spacing-rows.png')

  // 4. Reset spacing
  await a.js(`document.querySelector('[data-cellsize-action="reset-spacing"]').click()`)
  await a.sleep(1200)
  check(gapsJson() === null && rowSpacings().every((v) => v === null), '`Reset spacing` clears the column gaps (NULL) and the row override')
  const back = await geo(a)
  check(Math.abs(back.width - before.width) < 0.6 && Math.abs(back.height - before.height) < 0.6, `the figure is back to its old size (${before.width.toFixed(1)} x ${before.height.toFixed(1)} -> ${back.width.toFixed(1)} x ${back.height.toFixed(1)})`)
  const list = await a.js<{ undo: Array<{ name: string }> }>(`window.api.history.list()`)
  check(list.undo[0]?.name === 'Change row spacing' || list.undo[0]?.name === 'Change spacing', `the reset is one undo step (\`${list.undo[0]?.name}\`)`)
  // FE-1 in the real menu: the Bracket entry's icon (16 px, the selection's painted sides: all four here)
  await closeCellSize(a)
  await selectRange(a, [1, 1], [1, 1])
  for (let i = 0; i < 2 && !(await a.js<boolean>(`!!document.querySelector('.bs-figure-grid-borders-menu')`)); i++) {
    await a.js(`document.querySelector('.bs-figure-grid-toolbar button[aria-label="Borders"]').click()`)
    await a.sleep(400)
  }
  const icon = await a.js<{ w: number; h: number; edges: string; sign: string } | null>(`(() => {
    const i = document.querySelector('.bs-figure-grid-borders-menu [data-bracket-row] svg[data-bracket-icon]'); if (!i) return null
    const r = i.getBoundingClientRect(); return { w: r.width, h: r.height, edges: i.dataset.bracketIcon, sign: i.dataset.bracketSign }
  })()`)
  check(icon !== null && icon.w === 16 && icon.h === 16 && icon.edges === 'top,left,bottom,right' && icon.sign === 'in', `the Bracket entry shows a 16 px icon of the selection's sides (${JSON.stringify(icon)})`)
  const menuRect = await a.js<{ x: number; y: number; width: number; height: number }>(`(() => { const r = document.querySelector('.bs-figure-grid-borders-menu').getBoundingClientRect(); return { x: Math.round(r.left) - 6, y: Math.round(r.top) - 6, width: Math.round(r.width) + 12, height: Math.round(r.height) + 12 } })()`)
  await a.shot(path.join(SHOTS, 'borders-bracket-icon.png'), menuRect)
  log.push(`  info screenshots in ${SHOTS}`)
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
  console.log(failures === 0 ? 'verify-visual-range-spacing: all checks passed' : `verify-visual-range-spacing: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
