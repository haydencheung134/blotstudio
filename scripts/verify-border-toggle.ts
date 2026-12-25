// Prompt 295 (B-3) - the `Borders ▾` presets show and toggle the painted edges. The REAL built app on a synthetic library, one figure with text
// cells in column 1 of rows 1 and 2:
//   1. row 1 selected, `Top` applied: in the open menu Top reads pressed (aria-pressed true) and Bottom not; the pressed look stands at least 3:1 from
//      an unpressed button (its outline against the menu); None is never pressed;
//   2. clicking the pressed Top removes the top edge (lengthPct 0) and nothing else, in ONE undo step named `Change border`; Top is unpressed;
//      one Undo puts the edge back;
//   3. Left applied to row 1, then rows 1 and 2 selected (only one has a left border): Left reads mixed; Outside applied: Outside reads pressed.
//   Prompt 324 (BD-1): Width % and Height % have a horizontal / vertical double-arrow icon before the word (the word is the tooltip); a picture in shots-324.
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

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-295-border-toggle-'))
prepareRealApp(path.join(root, 'ud-normal'))

const FIGURE = 'Border toggle figure'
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
type Edges = Record<'top' | 'left' | 'bottom' | 'right', number>
const edgesOf = (cellId: string): Edges =>
  withDb((db) => {
    const row = db.prepare('SELECT style_json FROM figure_cells WHERE id = ?').get(cellId) as { style_json: string } | undefined
    const b = (row ? (JSON.parse(row.style_json || '{}') as { borders?: Record<string, { lengthPct?: number }> }) : {}).borders ?? {}
    return { top: b.top?.lengthPct ?? 0, left: b.left?.lengthPct ?? 0, bottom: b.bottom?.lengthPct ?? 0, right: b.right?.lengthPct ?? 0 }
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
const BORDERS = '.bs-figure-grid-toolbar button[aria-label="Borders"]'
const menuOpen = (a: RealApp): Promise<boolean> => a.js<boolean>(`!!document.querySelector('.bs-figure-grid-borders-presets')`)

async function selectCells(a: RealApp, rowsToSelect: number[]): Promise<void> {
  await a.js(`(() => { const c = document.querySelector('.bs-figure-grid-canvas'); c.focus(); c.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })()`)
  await a.sleep(200)
  await a.js(`document.activeElement && document.activeElement.blur && document.activeElement.blur()`)
  const g = await a.js<{ left: number; top: number; cols: number[]; rows: number[] }>(`(() => {
    const c = document.querySelector('.bs-figure-grid-canvas'); const b = c.getBoundingClientRect(); const num = (s) => (s ? s.split(',').map(Number) : [])
    return { left: b.left, top: b.top, cols: num(c.dataset.columnCenters), rows: num(c.dataset.rowCenters) }
  })()`)
  for (const [i, r] of rowsToSelect.entries()) await mouse(a, g.left + g.cols[1], g.top + g.rows[r], i === 0 ? [] : ['control'])
  await a.hover(5, 790)
  await a.sleep(300)
}

async function openBorders(a: RealApp): Promise<void> {
  // the button toggles a pinned menu: a menu closed by Escape may still be pinned, so the first click can unpin it
  for (let i = 0; i < 2 && !(await menuOpen(a)); i++) {
    await a.js(`document.querySelector(${JSON.stringify(BORDERS)}).click()`)
    await a.sleep(400)
  }
}
const pressed = (a: RealApp, key: string): Promise<string | null> =>
  a.js<string | null>(`(() => { const b = document.querySelector('.bs-figure-grid-borders-presets [data-border-preset="${key}"]'); return b ? b.getAttribute('aria-pressed') : 'absent' })()`)
async function clickPreset(a: RealApp, key: string): Promise<void> {
  await a.js(`document.querySelector('.bs-figure-grid-borders-presets [data-border-preset="${key}"]').click()`)
  await a.sleep(900)
}

// WCAG contrast of two CSS colours (rgb / rgba over the given background)
function contrastScript(): string {
  return `(() => {
    const parse = (s) => { const m = s.match(/[\\d.]+/g) || ['0', '0', '0', '0']; return { r: +m[0], g: +m[1], b: +m[2], a: m.length > 3 ? +m[3] : 1 } }
    const over = (c, bg) => ({ r: c.r * c.a + bg.r * (1 - c.a), g: c.g * c.a + bg.g * (1 - c.a), b: c.b * c.a + bg.b * (1 - c.a), a: 1 })
    const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4) }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b) }
    const ratio = (x, y) => { const a = lum(x), b = lum(y); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) }
    let el = document.querySelector('.bs-figure-grid-borders-menu'); let bg = { r: 255, g: 255, b: 255, a: 1 }
    while (el) { const c = parse(getComputedStyle(el).backgroundColor); if (c.a > 0) { bg = over(c, { r: 255, g: 255, b: 255, a: 1 }); break } el = el.parentElement }
    const on = document.querySelector('.bs-figure-grid-borders-presets [data-border-preset][aria-pressed="true"]')
    const off = document.querySelector('.bs-figure-grid-borders-presets [data-border-preset][aria-pressed="false"]')
    if (!on || !off) return { ratio: 0, on: '', off: '' }
    const onBorder = over(parse(getComputedStyle(on).borderTopColor), bg)
    const offBorder = over(parse(getComputedStyle(off).borderTopColor), bg)
    return { ratio: ratio(onBorder, offBorder), on: getComputedStyle(on).borderTopColor, off: getComputedStyle(off).borderTopColor }
  })()`
}

async function checks(a: RealApp): Promise<void> {
  const opened = await a.js<boolean>(`(() => { const rows = [...document.querySelectorAll('.bs-tree-cell--name')].filter((e) => (e.textContent || '').trim() === ${JSON.stringify(FIGURE)}); if (!rows[0]) return false; rows[0].click(); return true })()`)
  await a.sleep(1800)
  check(opened, `the figure "${FIGURE}" opens`)

  // 1. Top applied: pressed; Bottom not; None never pressed
  await selectCells(a, [0])
  check((await selectedCount(a)) === 1, 'row 1 selected')
  await openBorders(a)
  check(await menuOpen(a), 'Borders ▾ opens')
  // Prompt 324 (spec Rev 343 BD-1): Width % and Height % carry an icon (a horizontal / vertical double arrow) before their word, the word as tooltip; the steppers keep their names
  const bd = await a.js<Array<{ name: string; word: string; title: string; icon: string; left: boolean; size: number; stepper: string }>>(`[...document.querySelectorAll('.bs-figure-grid-borders-menu [data-border-length-icon]')].map((l) => {
    const svg = l.querySelector('svg'); const st = l.parentElement.querySelector('[aria-label^="Border length"]'); const sr = svg ? svg.getBoundingClientRect() : null
    return { name: l.getAttribute('data-border-length-icon'), word: (l.textContent || '').trim(), title: l.getAttribute('title') || '', icon: svg ? svg.querySelector('path').getAttribute('d') : '', left: Boolean(sr) && sr.right <= l.getBoundingClientRect().left + 20 && sr.width === 16, size: sr ? sr.width : 0, stepper: st ? st.getAttribute('aria-label') : '' } })`)
  check(bd.map((b) => `${b.name}:${b.word}:${b.title}`).join() === 'borderWidth:Width %:Width %,borderHeight:Height %:Height %', `BD-1: Width % and Height % have their icon, word and tooltip (${bd.map((b) => `${b.name}:${b.word}:${b.title}`).join()})`)
  check(bd.length === 2 && bd.every((b) => b.left && b.size === 16) && /^M2 8h12/.test(bd[0].icon) && /^M8 2v12/.test(bd[1].icon), `BD-1: a 16 px horizontal and a vertical double arrow, left of the word (${bd.map((b) => `${b.size}px ${b.icon.slice(0, 8)}`).join(', ')})`)
  check(bd.map((b) => b.stepper).join(' | ') === 'Border length, percent of cell width (top/bottom edges) | Border length, percent of cell height (left/right edges)', 'BD-1: the steppers keep their accessible names')
  await a.shot(path.join(process.env['BS_SHOTS_DIR'] ?? path.join(__dirname, '..', 'shots-324'), 'borders-icons.png'), await a.js<{ x: number; y: number; width: number; height: number }>(`(() => { const r = document.querySelector('.bs-figure-grid-borders-menu').getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) } })()`))
  check((await pressed(a, 'top')) === 'false', `before: Top unpressed (${await pressed(a, 'top')})`)
  await clickPreset(a, 'top')
  check(edgesOf(cellIds[0]).top === 100, `Top paints the top edge (${JSON.stringify(edgesOf(cellIds[0]))})`)
  check(await menuOpen(a), 'the menu stays open')
  check((await pressed(a, 'top')) === 'true' && (await pressed(a, 'bottom')) === 'false', `Top pressed, Bottom not (${await pressed(a, 'top')} / ${await pressed(a, 'bottom')})`)
  check((await pressed(a, 'none')) === null, `None is a plain action, no pressed state (${await pressed(a, 'none')})`)
  const contrast = await a.js<{ ratio: number; on: string; off: string }>(contrastScript())
  check(contrast.ratio >= 3, `the pressed look stands at least 3:1 from unpressed (outline ${contrast.on} vs ${contrast.off}: ${contrast.ratio.toFixed(2)}:1)`)

  // 2. click the pressed Top: the top edge goes, nothing else; one undo step `Change border`; one Undo restores it
  const base = lastHistoryId()
  await clickPreset(a, 'top')
  const after = edgesOf(cellIds[0])
  check(after.top === 0 && after.left === 0 && after.bottom === 0 && after.right === 0, `clicking pressed Top removes the top edge only (${JSON.stringify(after)})`)
  check(commandsSince(base) === 1, `one undo step (${commandsSince(base)} history commands)`)
  const list = await a.js<{ undo: Array<{ name: string }> }>(`window.api.history.list()`)
  check(list.undo[0]?.name === 'Change border', `the step is named \`Change border\` (${list.undo[0]?.name})`)
  check((await pressed(a, 'top')) === 'false', `Top is unpressed again (${await pressed(a, 'top')})`)
  await clickPreset(a, 'top')
  check(edgesOf(cellIds[0]).top === 100 && (await pressed(a, 'top')) === 'true', 'clicking it again puts the top edge back (pressed)')
  await clickPreset(a, 'top')
  check(edgesOf(cellIds[0]).top === 0, 'and off again')
  await a.js(`document.querySelector('[data-history-split="undo"] .bs-btn--split-main').click()`)
  await a.sleep(1200)
  check(edgesOf(cellIds[0]).top === 100, `one Undo restores the top edge (${JSON.stringify(edgesOf(cellIds[0]))})`)
  await openBorders(a)
  check((await pressed(a, 'top')) === 'true', `after Undo, Top reads pressed (${await pressed(a, 'top')})`)

  // 3. mixed and Outside
  await clickPreset(a, 'left')
  check(edgesOf(cellIds[0]).left === 100 && edgesOf(cellIds[1]).left === 0, 'row 1 has a left border, row 2 not')
  await selectCells(a, [0, 1])
  check((await selectedCount(a)) === 2, 'rows 1 and 2 selected')
  await openBorders(a)
  check((await pressed(a, 'left')) === 'mixed', `Left reads mixed (${await pressed(a, 'left')})`)
  check((await pressed(a, 'outside')) === 'mixed', `Outside reads mixed too (${await pressed(a, 'outside')})`)
  await clickPreset(a, 'left')
  check(edgesOf(cellIds[0]).left === 100 && edgesOf(cellIds[1]).left === 100 && (await pressed(a, 'left')) === 'true', 'clicking mixed Left applies it to both (pressed)')
  await clickPreset(a, 'outside')
  const e0 = edgesOf(cellIds[0])
  const e1 = edgesOf(cellIds[1])
  check(e0.top === 100 && e0.left === 100 && e0.right === 100 && e1.bottom === 100 && e1.left === 100 && e1.right === 100, `Outside paints the selection's outline (${JSON.stringify([e0, e1])})`)
  check((await pressed(a, 'outside')) === 'true', `Outside pressed after applying Outside (${await pressed(a, 'outside')})`)
  check((await pressed(a, 'inside')) === 'false', `Inside not pressed (${await pressed(a, 'inside')})`)
  check((await pressed(a, 'all')) === 'mixed', `All mixed (outline painted, the inside seam not) (${await pressed(a, 'all')})`)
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
  console.log(failures === 0 ? 'verify-border-toggle: all checks passed' : `verify-border-toggle: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
