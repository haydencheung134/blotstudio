// Prompt 289 (wave 288, R-1, R-3, R-4) - the `Rotate text` list and icon. The REAL built app on a synthetic library, one figure:
//   1. the toolbar's `Rotate text` button shows the new icon (an A turned 45 degrees anticlockwise, its underline turned with it) and it renders (non-zero size);
//   2. its list, top to bottom: `Angle` (the stepper), the quick angles 0° / 90° / 270° right under it with NO divider between, a divider, the heading `Anchor text`,
//      `Position of text` (Start / Mid / End), `To position in cell` (the 3x3 picker), `Reset anchor`, `Allow overlap`; every control has a tooltip;
//   3. a quick angle still writes the stored values: 90° -> 90, 270° -> -90.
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

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-rotate-menu-'))
prepareRealApp(path.join(root, 'ud-normal'))

const FIGURE = 'Rotate figure'
const SHOTS = process.env['BS_ROTATE_SHOTS'] ?? '' // a folder: a screenshot of the open list
let library = ''
let cellId = ''

function buildFigure(lib: string): void {
  const db = openOrCreateProjectDatabase(lib)
  try {
    const id = createBlankPanel(db, { parentId: null, title: FIGURE, numLanes: 3, notes: '', tagNames: [] }).id
    db.prepare('UPDATE figure_cells SET column_span = 1, row_span = 1, cell_group_id = NULL WHERE cell_group_id IN (SELECT id FROM cell_groups WHERE panel_id = ?)').run(id)
    db.prepare('DELETE FROM cell_groups WHERE panel_id = ?').run(id)
    const c = getPanelWithContents(db, id)!
    const cell = c.cells.find((x) => x.row_id === c.rows[0].id && x.column_start === 1)!
    db.prepare("UPDATE figure_cells SET content_type = 'text', text_value = 'Label', style_json = '{}' WHERE id = ?").run(cell.id)
    cellId = cell.id
  } finally {
    db.close()
  }
}

function storedAngle(): unknown {
  const db = openOrCreateProjectDatabase(library)
  try {
    const row = db.prepare('SELECT style_json FROM figure_cells WHERE id = ?').get(cellId) as { style_json: string } | undefined
    return row ? (JSON.parse(row.style_json || '{}') as { angle?: unknown }).angle : undefined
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

async function checks(a: RealApp): Promise<void> {
  const opened = await a.js<boolean>(`(() => { const rows = [...document.querySelectorAll('.bs-tree-cell--name')].filter((e) => (e.textContent || '').trim() === ${JSON.stringify(FIGURE)}); if (!rows[0]) return false; rows[0].click(); return true })()`)
  await a.sleep(1800)
  check(opened, `the figure "${FIGURE}" opens`)

  // 1. the icon
  const icon = await a.js<{ found: boolean; turned: boolean; paths: number; w: number; h: number }>(`(() => {
    const b = document.querySelector('.bs-figure-grid-toolbar button[aria-label="Rotate text"]')
    const svg = b ? b.querySelector('svg') : null
    if (!svg) return { found: false, turned: false, paths: 0, w: 0, h: 0 }
    const g = svg.querySelector('g[transform*="rotate(-45"]')
    const r = svg.getBoundingClientRect()
    return { found: true, turned: !!g, paths: g ? g.querySelectorAll('path').length : 0, w: r.width, h: r.height }
  })()`)
  check(icon.found && icon.turned && icon.paths === 2 && icon.w >= 16 && icon.h >= 16, `the Rotate text icon is the A and underline turned -45 degrees, and renders (${JSON.stringify(icon)})`)

  // select the text cell, then open the list
  const g = await a.js<{ left: number; top: number; cols: number[]; rows: number[] }>(`(() => {
    const c = document.querySelector('.bs-figure-grid-canvas'); const b = c.getBoundingClientRect(); const num = (s) => (s ? s.split(',').map(Number) : [])
    return { left: b.left, top: b.top, cols: num(c.dataset.columnCenters), rows: num(c.dataset.rowCenters) }
  })()`)
  await click(a, g.left + g.cols[1], g.top + g.rows[0])
  await a.js(`document.activeElement && document.activeElement.blur && document.activeElement.blur()`)
  await a.js(`document.querySelector('.bs-figure-grid-toolbar button[aria-label="Rotate text"]').click()`)
  await a.sleep(500)

  // 2. the order
  const menu = await a.js<{ open: boolean; order: string[]; angleHeading: boolean; untitled: string[]; quick: string[]; small: string[] }>(`(() => {
    const m = document.querySelector('.bs-figure-grid-angle-menu')
    if (!m) return { open: false, order: [], angleHeading: false, untitled: [], quick: [], small: [] }
    const order = []
    const sel = '.bs-figure-grid-cellsize-label, .bs-figure-grid-angle-divider, [role="radiogroup"][aria-label="Text angle"], .bs-figure-grid-angle-heading, .bs-figure-grid-angle-reset, label.bs-figure-grid-borders-radio'
    for (const el of m.querySelectorAll(sel)) {
      if (el.classList.contains('bs-figure-grid-angle-divider')) order.push('divider')
      else if (el.getAttribute('aria-label') === 'Text angle') order.push('quick ' + [...el.querySelectorAll('button')].map((b) => (b.textContent || '').trim()).join(' '))
      else order.push((el.textContent || '').trim())
    }
    const angleHeading = [...m.querySelectorAll('span, div, label')].some((e) => e.children.length === 0 && (e.textContent || '').trim() === 'Angle') && ![...m.querySelectorAll('span, div, label')].some((e) => e.children.length === 0 && (e.textContent || '').trim() === 'Other angle')
    const untitled = [...m.querySelectorAll('button, input')].filter((c) => !c.closest('[title]') || (c.closest('[title]').getAttribute('title') || '').trim() === '').map((c) => c.getAttribute('aria-label') || (c.textContent || '').trim() || c.tagName)
    const rb = m.querySelector('.bs-figure-grid-angle-reset')
    const lum = (c) => { const v = c.map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4) }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2] }
    const rgb = (s) => (s.match(/[\\d.]+/g) || []).slice(0, 3).map(Number)
    const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }
    let bgEl = rb ? rb.parentElement : null
    let bg = [255, 255, 255]
    while (bgEl) { const c = getComputedStyle(bgEl).backgroundColor; const n = rgb(c); if (c && !/rgba\\(.*, 0\\)/.test(c) && c !== 'transparent' && n.length === 3) { bg = n; break } bgEl = bgEl.parentElement }
    const rcs = rb ? getComputedStyle(rb) : null
    window.__resetBtn = rb ? { tag: rb.tagName, border: parseFloat(rcs.borderTopWidth), borderRatio: ratio(rgb(rcs.borderTopColor), bg), textRatio: ratio(rgb(rcs.color), bg), h: rb.getBoundingClientRect().height, bs: rb.className.includes('bs-btn') && !rb.className.includes('bs-btn--quiet') } : null
    const small = [...m.querySelectorAll('span, button, label, div')].filter((e) => e.children.length === 0 && (e.textContent || '').trim() && parseFloat(getComputedStyle(e).fontSize) < 12).map((e) => (e.textContent || '').trim())
    const quick = [...m.querySelectorAll('[aria-label="Text angle"] button')].map((b) => b.title)
    return { open: true, order, angleHeading, untitled, quick, small }
  })()`)
  const reset = await a.js<{ tag: string; border: number; borderRatio: number; textRatio: number; h: number; bs: boolean } | null>('window.__resetBtn')
  check(reset !== null && reset.tag === 'BUTTON' && reset.bs && reset.border >= 1, `Reset anchor is an outlined secondary button (${JSON.stringify(reset)})`)
  check(reset !== null && reset.borderRatio >= 3 && reset.textRatio >= 4.5, `Reset anchor border contrast >= 3:1 and text >= 4.5:1 (${reset?.borderRatio.toFixed(2)} / ${reset?.textRatio.toFixed(2)})`)
  const expected = ['Angle', 'quick 0° 90° 270°', 'divider', 'Anchor text', 'Position of text', 'To position in cell', 'Reset anchor', 'Allow overlap']
  check(menu.open && JSON.stringify(menu.order) === JSON.stringify(expected), `the list order is ${expected.join(' | ')} (got ${menu.order.join(' | ')})`)
  check(menu.open && menu.angleHeading, 'the row word is `Angle` (not `Other angle`)')
  check(menu.open && menu.untitled.length === 0, `every control has a tooltip (${menu.untitled.join(', ') || 'all have one'})`)
  check(menu.quick.length === 3 && menu.quick.every((t) => t.length > 0), `the quick angles keep their tooltips (${menu.quick.join(' / ')})`)
  check(menu.small.length === 0, `no text under 12 px in the list (${menu.small.join(', ') || 'none'})`)
  if (SHOTS) await a.shot(path.join(SHOTS, 'rotate-menu.png'))

  // 3. the quick angles write 90 and -90
  await a.js(`[...document.querySelectorAll('.bs-figure-grid-angle-menu [aria-label="Text angle"] button')].find((b) => (b.textContent || '').trim() === '90°').click()`)
  await a.sleep(900)
  const ninety = storedAngle()
  await a.js(`[...document.querySelectorAll('.bs-figure-grid-angle-menu [aria-label="Text angle"] button')].find((b) => (b.textContent || '').trim() === '270°').click()`)
  await a.sleep(900)
  const twoSeventy = storedAngle()
  check(ninety === 90 && twoSeventy === -90, `90° stores 90 and 270° stores -90 (got ${String(ninety)} / ${String(twoSeventy)})`)

  // H-2: the Cell size rows show icon, word, stepper in three columns
  await a.js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
  await a.sleep(300)
  await a.js(`document.querySelector('.bs-figure-grid-toolbar button[aria-label="Cell size"]').click()`)
  await a.sleep(600)
  const rows = await a.js<Array<{ word: string; iconX: number; wordX: number; stepX: number; iconW: number; wordRightOfIcon: boolean }>>(`(() => {
    return [...document.querySelectorAll('.bs-figure-grid-cellsize-row--words')].map((r) => {
      const ic = r.querySelector('.bs-figure-grid-icon-label'); const w = r.querySelector('.bs-figure-grid-cellsize-word'); const st = r.querySelector('input')
      const ir = ic.getBoundingClientRect(); const wr = w.getBoundingClientRect(); const sr = st.getBoundingClientRect()
      return { word: (w.textContent || '').trim(), iconX: ir.left, wordX: wr.left, stepX: sr.left, iconW: ir.width, wordRightOfIcon: wr.left >= ir.right - 0.5 }
    })
  })()`)
  check(JSON.stringify(rows.map((r) => r.word)) === JSON.stringify(['Width', 'Height', 'Row spacing', 'Column spacing']), `Cell size shows the words ${rows.map((r) => r.word).join(' / ')}`)
  const span = (k: 'iconX' | 'wordX' | 'stepX'): number => Math.max(...rows.map((r) => r[k])) - Math.min(...rows.map((r) => r[k]))
  check(rows.length === 4 && rows.every((r) => r.wordRightOfIcon && r.iconW >= 16), 'each word sits right of its 16 px icon')
  check(rows.length === 4 && span('iconX') <= 1 && span('wordX') <= 1 && span('stepX') <= 1, `icons, words and steppers each line up within 1 px (${span('iconX').toFixed(1)} / ${span('wordX').toFixed(1)} / ${span('stepX').toFixed(1)})`)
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
  console.log(failures === 0 ? 'verify-rotate-text-menu: all checks passed' : `verify-rotate-text-menu: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
