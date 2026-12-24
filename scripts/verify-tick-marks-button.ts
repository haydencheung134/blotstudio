// Prompt 287 (K-14, I-7) - Tick marks are their own figure toolbar button, out of Borders. The REAL built app on a synthetic library, one figure:
//   1. the toolbar has a `Tick marks` button (accessible name, native title, the picked icon) that is NOT inside the Borders unit; with no cell selected it is greyed with
//      its reason as the tooltip;
//   2. a cell selected: the button opens its own list with one toggle per side and the length; `Tick mark, bottom side` sets a tick on that edge (the toggle reads pressed
//      and the cell's stored style has `borders.bottom.tick`);
//   3. `Borders` (an icon button now) no longer lists tick marks, and still has its presets, thickness and bracket.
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

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-tick-button-'))
prepareRealApp(path.join(root, 'ud-normal'))

const FIGURE = 'Tick figure'
const SHOTS = process.env['BS_TICK_SHOTS'] ?? '' // a folder: screenshots of the toolbar with the Tick marks and Rotate text lists open
let library = ''
let cellId = ''

function buildFigure(lib: string): void {
  const db = openOrCreateProjectDatabase(lib)
  try {
    const id = createBlankPanel(db, { parentId: null, title: FIGURE, numLanes: 3, notes: '', tagNames: [] }).id
    db.prepare('UPDATE figure_cells SET column_span = 1, row_span = 1, cell_group_id = NULL WHERE cell_group_id IN (SELECT id FROM cell_groups WHERE panel_id = ?)').run(id)
    db.prepare('DELETE FROM cell_groups WHERE panel_id = ?').run(id)
    const c = getPanelWithContents(db, id)!
    const first = c.rows[0]
    const cell = c.cells.find((x) => x.row_id === first.id && x.column_start === 1)! // the canvas's column centre 1 (centre 0 is the row strip)
    db.prepare("UPDATE figure_cells SET content_type = 'text', text_value = 'A', style_json = '{}' WHERE id = ?").run(cell.id)
    cellId = cell.id
  } finally {
    db.close()
  }
}

function storedTick(): unknown {
  const db = openOrCreateProjectDatabase(library)
  try {
    const row = db.prepare('SELECT style_json FROM figure_cells WHERE id = ?').get(cellId) as { style_json: string } | undefined
    const style = row ? (JSON.parse(row.style_json || '{}') as { borders?: { bottom?: { tick?: unknown } } }) : {}
    return style.borders?.bottom?.tick
  } finally {
    db.close()
  }
}

async function click(a: RealApp, x: number, y: number): Promise<void> {
  const wc = a.win.webContents
  wc.sendInputEvent({ type: 'mouseDown', x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 })
  wc.sendInputEvent({ type: 'mouseUp', x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 })
  await a.sleep(300)
}

interface TickButton { found: boolean; name: string; title: string; disabled: boolean; hasIcon: boolean; insideBorders: boolean; afterBorders: boolean }
async function tickButton(a: RealApp): Promise<TickButton> {
  return a.js<TickButton>(`(() => {
    const b = document.querySelector('.bs-figure-grid-toolbar button[aria-label="Tick marks"]')
    const borders = document.querySelector('.bs-figure-grid-toolbar button[aria-label="Borders"]')
    if (!b) return { found: false, name: '', title: '', disabled: false, hasIcon: false, insideBorders: false, afterBorders: false }
    const bordersWrap = borders ? borders.closest('.bs-figure-grid-borders-wrap') : null
    return { found: true, name: b.getAttribute('aria-label') || '', title: b.title, disabled: b.disabled, hasIcon: !!b.querySelector('svg'),
      insideBorders: !!bordersWrap && bordersWrap.contains(b), afterBorders: !!borders && !!(borders.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) }
  })()`)
}

async function checks(a: RealApp): Promise<void> {
  const opened = await a.js<boolean>(`(() => { const rows = [...document.querySelectorAll('.bs-tree-cell--name')].filter((e) => (e.textContent || '').trim() === ${JSON.stringify(FIGURE)}); if (!rows[0]) return false; rows[0].click(); return true })()`)
  await a.sleep(1800)
  check(opened, `the figure "${FIGURE}" opens`)

  // 1. the button, outside Borders, greyed with its reason while nothing is selected
  const idle = await tickButton(a)
  check(idle.found && idle.name === 'Tick marks' && idle.hasIcon, `the toolbar has an icon button named Tick marks (${JSON.stringify(idle)})`)
  check(idle.found && !idle.insideBorders && idle.afterBorders, 'Tick marks is its own button, after Borders and not inside the Borders unit')
  check(idle.disabled && /select one or more cells/i.test(idle.title), `with no cell selected it is greyed and says why ("${idle.title}")`)

  // 2. select the text cell, open Tick marks, tick the bottom side
  const g = await a.js<{ left: number; top: number; cols: number[]; rows: number[] }>(`(() => {
    const c = document.querySelector('.bs-figure-grid-canvas'); const b = c.getBoundingClientRect(); const num = (s) => (s ? s.split(',').map(Number) : [])
    return { left: b.left, top: b.top, cols: num(c.dataset.columnCenters), rows: num(c.dataset.rowCenters) }
  })()`)
  await click(a, g.left + g.cols[1], g.top + g.rows[0])
  await a.js(`document.activeElement && document.activeElement.blur && document.activeElement.blur()`)
  const live = await tickButton(a)
  check(live.found && !live.disabled && live.title === 'Tick marks', `with a cell selected it is live, its tooltip the same words (${JSON.stringify(live)})`)
  await a.js(`document.querySelector('.bs-figure-grid-toolbar button[aria-label="Tick marks"]').click()`)
  await a.sleep(400)
  const list = await a.js<{ sides: string[]; length: boolean }>(`(() => ({
    sides: [...document.querySelectorAll('.bs-figure-grid-tick-menu .bs-figure-grid-tick-btn')].map((b) => b.getAttribute('aria-label') || ''),
    length: !!document.querySelector('.bs-figure-grid-tick-menu [aria-label="Tick mark length"]')
  }))()`)
  check(list.sides.length === 4 && list.length, `its list has the four side toggles and the length (${list.sides.join(' | ')}, length ${list.length})`)
  const pressedBefore = await a.js<string | null>(`(() => { const b = document.querySelector('.bs-figure-grid-tick-menu button[aria-label="Tick mark, bottom side"]'); return b ? b.getAttribute('aria-pressed') : null })()`)
  await a.js(`document.querySelector('.bs-figure-grid-tick-menu button[aria-label="Tick mark, bottom side"]').click()`)
  await a.sleep(900)
  const pressedAfter = await a.js<string | null>(`(() => { const b = document.querySelector('.bs-figure-grid-tick-menu button[aria-label="Tick mark, bottom side"]'); return b ? b.getAttribute('aria-pressed') : null })()`)
  check(pressedBefore === 'false' && pressedAfter === 'true', `Tick mark, bottom side turns on (aria-pressed ${pressedBefore} -> ${pressedAfter})`)
  if (SHOTS) {
    await a.shot(path.join(SHOTS, 'tick-menu.png'))
    await a.js(`document.querySelector('.bs-figure-grid-toolbar button[aria-label="Rotate text"]').click()`)
    await a.sleep(400)
    await a.shot(path.join(SHOTS, 'rotate-menu.png'))
    await a.js(`document.querySelector('.bs-figure-grid-toolbar button[aria-label="Rotate text"]').click()`)
    await a.sleep(300)
  }
  const tick = storedTick()
  check(typeof tick === 'object' && tick !== null && typeof (tick as { lengthPx?: unknown }).lengthPx === 'number', `the cell's stored style has a bottom tick (${JSON.stringify(tick)})`)

  // 3. Borders no longer lists tick marks
  await a.js(`document.querySelector('.bs-figure-grid-toolbar button[aria-label="Tick marks"]').click()`)
  await a.sleep(300)
  await a.js(`document.querySelector('.bs-figure-grid-toolbar button[aria-label="Borders"]').click()`)
  await a.sleep(400)
  const borders = await a.js<{ open: boolean; ticks: number; tickWords: boolean; presets: number; thickness: boolean; bracket: boolean }>(`(() => {
    const m = document.querySelector('.bs-figure-grid-borders-menu:not(.bs-figure-grid-tick-menu)')
    if (!m) return { open: false, ticks: 0, tickWords: false, presets: 0, thickness: false, bracket: false }
    return { open: true, ticks: m.querySelectorAll('.bs-figure-grid-tick-btn').length, tickWords: /tick/i.test(m.textContent || '') || !!m.querySelector('[aria-label*="Tick" i]'),
      presets: m.querySelectorAll('.bs-figure-grid-borders-presets button').length, thickness: !!m.querySelector('[aria-label="Border thickness"]'), bracket: !!m.querySelector('[aria-label="Bracket value"]') }
  })()`)
  check(borders.open && borders.ticks === 0 && !borders.tickWords, `Borders opens and lists no tick marks (${JSON.stringify(borders)})`)
  check(borders.presets === 8 && borders.thickness && borders.bracket, 'Borders keeps the rest: the 8 presets, thickness and bracket')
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
  console.log(failures === 0 ? 'verify-tick-marks-button: all checks passed' : `verify-tick-marks-button: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
