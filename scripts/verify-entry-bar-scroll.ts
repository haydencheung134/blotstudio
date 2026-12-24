// Prompt 292 (N-1) - a multi-line cell text scrolls vertically in the 32 px entry bar. The REAL built app on a synthetic library; a figure whose first row
// holds a 3-line text cell, a 10-line text cell (bold, coloured, so the styled text layer draws it) and an empty cell. Checks:
//   - the bar is 32 px high for 1, 3 and 10 lines; no scrollbar (overflow hidden);
//   - the wheel over the bar moves one line per notch down / up; while the bar can still scroll the wheel is taken (the figure behind does not scroll),
//     at the first / last line it passes on (not prevented);
//   - ArrowDown, Ctrl+End, Ctrl+Home, Shift+Enter (a new line) and pasting several lines bring the caret's line into view;
//   - for every visible line the styled layer's text top and the textarea's own line top agree within 1 px, both at the field's top padding, and the native
//     caret (a mirror of the textarea) sits on that line's text;
//   - selecting another cell shows its first line.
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

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-entry-scroll-'))
prepareRealApp(path.join(root, 'ud-normal'))
const SHOTS = process.env['BS_ENTRY_SCROLL_SHOTS'] ?? ''

const FIGURE = 'Scroll figure'
const THREE = ['Alpha', 'Bravo', 'Charlie'].join('\n')
const TEN = Array.from({ length: 10 }, (_, i) => `Line ${i + 1} text`).join('\n')

function buildFigure(library: string): void {
  const db = openOrCreateProjectDatabase(library)
  try {
    const id = createBlankPanel(db, { parentId: null, title: FIGURE, numLanes: 3, notes: '', tagNames: [] }).id
    db.prepare('UPDATE figure_cells SET column_span = 1, row_span = 1, cell_group_id = NULL WHERE cell_group_id IN (SELECT id FROM cell_groups WHERE panel_id = ?)').run(id)
    db.prepare('DELETE FROM cell_groups WHERE panel_id = ?').run(id)
    const c = getPanelWithContents(db, id)!
    const first = c.rows[0]
    db.prepare('UPDATE figure_rows SET height_override = 200 WHERE id = ?').run(first.id)
    for (const cell of c.cells.filter((x) => x.row_id === first.id)) {
      if (cell.column_start === 1) db.prepare("UPDATE figure_cells SET content_type = 'text', text_value = ?, style_json = ? WHERE id = ?").run(THREE, JSON.stringify({ fontSize: 12 }), cell.id)
      if (cell.column_start === 2) db.prepare("UPDATE figure_cells SET content_type = 'text', text_value = ?, style_json = ? WHERE id = ?").run(TEN, JSON.stringify({ fontSize: 10, fontWeight: 'bold', color: '#b00020' }), cell.id)
      if (cell.column_start === 3) db.prepare("UPDATE figure_cells SET content_type = 'text', text_value = ?, style_json = ? WHERE id = ?").run('One line', JSON.stringify({ fontSize: 12 }), cell.id)
    }
  } finally {
    db.close()
  }
}

async function cellPoint(a: RealApp, col: number): Promise<{ x: number; y: number }> {
  return a.js(`(() => { const c = document.querySelector('.bs-figure-grid-canvas'); const b = c.getBoundingClientRect(); const cols = c.dataset.columnCenters.split(',').map(Number); const rows = c.dataset.rowCenters.split(',').map(Number)
    return { x: b.left + cols[${col}], y: b.top + rows[0] } })()`)
}
async function click(a: RealApp, x: number, y: number): Promise<void> {
  const wc = a.win.webContents
  wc.sendInputEvent({ type: 'mouseDown', x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 })
  wc.sendInputEvent({ type: 'mouseUp', x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 })
  await a.sleep(350)
}
async function selectCell(a: RealApp, col: number): Promise<void> {
  const p = await cellPoint(a, col)
  await click(a, p.x, p.y)
}
type Mod = 'control' | 'shift'
async function key(a: RealApp, keyCode: string, modifiers: Mod[] = []): Promise<void> {
  a.win.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers })
  if ((keyCode.length === 1 && modifiers.length === 0) || keyCode === 'Return') a.win.webContents.sendInputEvent({ type: 'char', keyCode: keyCode === 'Return' ? '\r' : keyCode, modifiers })
  a.win.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers })
  await a.sleep(250)
}
async function barCentre(a: RealApp): Promise<{ x: number; y: number }> {
  return a.js(`(() => { const b = document.querySelector('.bs-figure-grid-entrybar').getBoundingClientRect(); return { x: b.left + 40, y: b.top + b.height / 2 } })()`)
}
// one wheel notch over the bar; `down` scrolls the content down (later lines). Returns whether the event reached the window already prevented.
async function wheel(a: RealApp, down: boolean): Promise<boolean> {
  const p = await barCentre(a)
  await a.js(`(() => { window.__bsWheelPrevented = null; if (!window.__bsWheelSpy) { window.__bsWheelSpy = true; window.addEventListener('wheel', (e) => { window.__bsWheelPrevented = e.defaultPrevented }, { passive: true }) } })()`)
  const wc = a.win.webContents
  wc.sendInputEvent({ type: 'mouseMove', x: Math.round(p.x), y: Math.round(p.y) })
  wc.sendInputEvent({ type: 'mouseWheel', x: Math.round(p.x), y: Math.round(p.y), deltaX: 0, deltaY: down ? -100 : 100, wheelTicksX: 0, wheelTicksY: down ? -1 : 1, canScroll: true } as Electron.MouseWheelInputEvent)
  await a.sleep(350)
  // the window's spy runs after the textarea's listener: null means the event never reached the window (stopped), true means prevented
  return a.js<boolean>(`window.__bsWheelPrevented !== false`)
}

interface Bar {
  height: number
  overflowY: string
  lines: number
  scrollTop: number
  visibleLine: number
  padTop: number
  fieldTop: number
  previewTop: number | null
  textareaLineTop: number
  restTextTop: number
  lineHeight: number
  caretTop: number | null
  caretLine: number
  caretX: number | null
  caretTextX: number | null
  gridScroll: number
  pageScroll: number
}
// The bar: its box, scroll and the line whose top sits at the padding. previewTop: the styled layer's text top for that line (a Range over its text);
// textareaLineTop: where the textarea lays that line out (padding top + line * line height - scrollTop); the caret from a mirror div (the text before the caret,
// then a marker, less the textarea's scroll), and the styled layer's x at the caret's offset on its line.
async function bar(a: RealApp): Promise<Bar> {
  return a.js(`(() => {
    const t = document.querySelector('.bs-figure-grid-entrybar'); const r = t.getBoundingClientRect(); const cs = getComputedStyle(t)
    const padTop = parseFloat(cs.paddingTop) + parseFloat(cs.borderTopWidth); const lh = parseFloat(cs.lineHeight)
    const visibleLine = Math.round(t.scrollTop / lh)
    const p = document.querySelector('.bs-figure-grid-script-preview--entrybar')
    let previewTop = null; let caretTextX = null
    const lineEls = p ? [...p.querySelectorAll('.bs-figure-grid-script-preview-line')] : []
    const lineTextTop = (el) => { const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) { if (n.textContent && n.textContent !== '\\n' && !n.parentElement.closest('.bs-figure-grid-script-preview-ghost')) { const rg = document.createRange(); rg.selectNodeContents(n); return rg.getBoundingClientRect().top } } return null }
    if (lineEls[visibleLine]) previewTop = lineTextTop(lineEls[visibleLine])
    const value = t.value; const caret = t.selectionEnd; const caretLine = value.slice(0, caret).split('\\n').length - 1
    const lineStart = value.lastIndexOf('\\n', caret - 1) + 1; let col = caret - lineStart
    if (lineEls[caretLine]) {
      const w = document.createTreeWalker(lineEls[caretLine], NodeFilter.SHOW_TEXT); let n
      while ((n = w.nextNode())) { if (n.parentElement.closest('.bs-figure-grid-script-preview-ghost')) continue; const len = n.textContent === '\\n' ? 0 : n.textContent.length
        if (col <= len) { const rg = document.createRange(); rg.setStart(n, col); rg.setEnd(n, col); caretTextX = rg.getBoundingClientRect().left; break } col -= len }
    }
    // a mirror of the textarea: the text before an offset, then a marker; the marker's box less the textarea's scroll is where the textarea draws that offset
    const mirror = (offset) => {
      const m = document.createElement('div'); const ms = m.style
      for (const k of ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing', 'lineHeight', 'paddingLeft', 'paddingTop', 'paddingRight', 'paddingBottom', 'borderLeftWidth', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'boxSizing', 'textAlign', 'tabSize']) ms[k] = cs[k]
      ms.borderStyle = 'solid'; ms.borderColor = 'transparent'; ms.position = 'fixed'; ms.left = r.left + 'px'; ms.top = r.top + 'px'; ms.width = r.width + 'px'; ms.whiteSpace = 'pre'; ms.visibility = 'hidden'; ms.overflow = 'hidden'
      m.textContent = value.slice(0, offset); const mk = document.createElement('span'); mk.textContent = 'H'; m.appendChild(mk); document.body.appendChild(m)
      const mr = mk.getBoundingClientRect(); m.remove(); return { top: mr.top - t.scrollTop, left: mr.left - t.scrollLeft }
    }
    const lineStarts = [0]; for (let i = 0; i < value.length; i++) if (value[i] === '\\n') lineStarts.push(i + 1)
    const textareaTextTop = mirror(lineStarts[Math.min(visibleLine, lineStarts.length - 1)]).top
    const restTextTop = textareaTextTop + t.scrollTop - visibleLine * lh
    let caretTop = null; let caretX = null
    if (document.activeElement === t) { const c = mirror(caret); caretTop = c.top; caretX = c.left }
    const grid = document.querySelector('.bs-figure-grid-scroll') || document.querySelector('.bs-figure-grid-canvas').parentElement
    return { height: r.height, overflowY: cs.overflowY, lines: value.split('\\n').length, scrollTop: t.scrollTop, visibleLine, padTop, fieldTop: r.top, previewTop,
      textareaLineTop: textareaTextTop, restTextTop, lineHeight: lh, caretTop, caretLine, caretX, caretTextX, gridScroll: grid ? grid.scrollTop : 0, pageScroll: document.scrollingElement ? document.scrollingElement.scrollTop : 0 }
  })()`)
}
const near = (p: number | null, q: number | null, tol = 1): boolean => p !== null && q !== null && Math.abs(p - q) <= tol
const f = (n: number | null | undefined): string => (n === null || n === undefined ? '-' : n.toFixed(1))
const offsets: string[] = []

// the styled layer and the textarea agree on the visible line; with focus, the caret is on that line's text
function aligned(b: Bar, label: string, withCaret: boolean): void {
  // the line in view stands where line 1 stands at rest (a whole-line scroll: the line's top at the field's top padding)
  const atRest = b.restTextTop
  offsets.push(`${label}: line ${b.visibleLine + 1} of ${b.lines}, scroll ${f(b.scrollTop)}, layer text top ${f(b.previewTop)}, textarea text top ${f(b.textareaLineTop)}, offset ${f(b.previewTop === null ? null : b.previewTop - b.textareaLineTop)}`)
  check(Math.abs(b.scrollTop - b.visibleLine * b.lineHeight) <= 0.5 && near(b.textareaLineTop, atRest, 0.5), `${label}: line ${b.visibleLine + 1} is scrolled exactly into the field (scroll ${f(b.scrollTop)}, text top ${f(b.textareaLineTop)} / line 1 at rest ${f(atRest)}; field top ${f(b.fieldTop)} + padding ${f(b.padTop)})`)
  check(near(b.previewTop, b.textareaLineTop), `${label}: the styled layer's line ${b.visibleLine + 1} and the textarea's agree (${f(b.previewTop)} / ${f(b.textareaLineTop)})`)
  if (withCaret) {
    check(b.caretLine === b.visibleLine, `${label}: the caret's line is the one in view (caret line ${b.caretLine + 1}, in view ${b.visibleLine + 1})`)
    check(near(b.caretTop, b.textareaLineTop) && near(b.caretX, b.caretTextX), `${label}: the caret sits at the text (caret ${f(b.caretX)},${f(b.caretTop)} / text ${f(b.caretTextX)},${f(b.textareaLineTop)})`)
  }
}

async function checks(a: RealApp): Promise<void> {
  const opened = await a.js<boolean>(`(() => { const rows = [...document.querySelectorAll('.bs-tree-cell--name')].filter((e) => (e.textContent || '').trim() === ${JSON.stringify(FIGURE)}); if (!rows[0]) return false; rows[0].click(); return true })()`)
  await a.sleep(1800)
  check(opened, `the figure "${FIGURE}" opens`)

  // 1 line, 3 lines, 10 lines: 32 px, no scrollbar
  await selectCell(a, 3)
  const one = await bar(a)
  await selectCell(a, 1)
  const three = await bar(a)
  await selectCell(a, 2)
  const ten = await bar(a)
  log.push(`       bar height: 1 line ${f(one.height)}, 3 lines ${f(three.height)}, 10 lines ${f(ten.height)} px`)
  check(one.lines === 1 && three.lines === 3 && ten.lines === 10, `the three cells hold 1, 3 and 10 lines (${one.lines}, ${three.lines}, ${ten.lines})`)
  check([one, three, ten].every((b) => near(b.height, 32, 0.5)), `the bar is 32 px high for 1, 3 and 10 lines (${f(one.height)}, ${f(three.height)}, ${f(ten.height)})`)
  check([one, three, ten].every((b) => b.overflowY === 'hidden'), `the bar draws no scrollbar (overflow-y ${ten.overflowY})`)
  check(ten.visibleLine === 0, `a newly selected cell shows its first line (line ${ten.visibleLine + 1})`)
  aligned(ten, '10 lines, at rest', false)

  // the wheel, 10 lines (not editing): down three notches, then up one; the figure behind does not scroll while the bar can
  const before = await bar(a)
  const taken: boolean[] = []
  for (let i = 0; i < 3; i++) taken.push(await wheel(a, true))
  const down3 = await bar(a)
  check(down3.visibleLine === 3, `three wheel notches down show line 4 (line ${down3.visibleLine + 1})`)
  check(taken.every(Boolean) && down3.gridScroll === before.gridScroll && down3.pageScroll === before.pageScroll, `the bar takes the wheel while it can scroll (taken ${taken.join(',')}; figure scroll ${before.gridScroll} -> ${down3.gridScroll})`)
  aligned(down3, '10 lines, wheel down 3', false)
  await wheel(a, false)
  const up1 = await bar(a)
  check(up1.visibleLine === 2, `one wheel notch up shows line 3 (line ${up1.visibleLine + 1})`)
  aligned(up1, '10 lines, wheel up 1', false)
  for (let i = 0; i < 8; i++) await wheel(a, true)
  const last = await bar(a)
  check(last.visibleLine === 9, `the wheel reaches line 10 (line ${last.visibleLine + 1})`)
  aligned(last, '10 lines, wheel to the end', false)
  const passedOn = !(await wheel(a, true))
  check(passedOn && (await bar(a)).visibleLine === 9, `at the last line the wheel passes on (not taken: ${passedOn})`)
  if (SHOTS) await a.shot(path.join(SHOTS, 'ten-line-10.png'))

  // selecting another cell resets to its first line, and back
  await selectCell(a, 1)
  const threeAgain = await bar(a)
  check(threeAgain.visibleLine === 0 && threeAgain.scrollTop === 0, `selecting another cell shows its first line (line ${threeAgain.visibleLine + 1}, scroll ${threeAgain.scrollTop})`)
  for (let i = 0; i < 2; i++) await wheel(a, true)
  check((await bar(a)).visibleLine === 2, `3 lines: the wheel reaches line 3`)
  aligned(await bar(a), '3 lines, wheel to line 3', false)
  const firstPass = await wheel(a, true)
  check(!firstPass, `3 lines: at the last line the wheel passes on`)
  await selectCell(a, 2)
  const tenAgain = await bar(a)
  check(tenAgain.visibleLine === 0, `selecting the 10-line cell again shows its first line (line ${tenAgain.visibleLine + 1})`)
  const atTop = !(await wheel(a, false))
  check(atTop && (await bar(a)).visibleLine === 0, `at the first line the wheel up passes on (not taken: ${atTop})`)

  // caret movement, 10 lines: focus the bar (caret on line 1), ArrowDown, Ctrl+End, Ctrl+Home, End
  const c = await barCentre(a)
  await click(a, c.x, c.y)
  await key(a, 'Home', ['control'])
  aligned(await bar(a), '10 lines, Ctrl+Home', true)
  await key(a, 'Down')
  const arrow = await bar(a)
  check(arrow.visibleLine === 1, `ArrowDown brings line 2 into view (line ${arrow.visibleLine + 1})`)
  aligned(arrow, '10 lines, ArrowDown', true)
  await key(a, 'Down')
  aligned(await bar(a), '10 lines, ArrowDown twice', true)
  await key(a, 'End', ['control'])
  const end = await bar(a)
  check(end.visibleLine === 9, `Ctrl+End brings line 10 into view (line ${end.visibleLine + 1})`)
  aligned(end, '10 lines, Ctrl+End', true)
  if (SHOTS) await a.shot(path.join(SHOTS, 'ten-ctrl-end.png'))
  await key(a, 'Up')
  aligned(await bar(a), '10 lines, ArrowUp from the end', true)
  await key(a, 'Home', ['control'])
  const home = await bar(a)
  check(home.visibleLine === 0, `Ctrl+Home brings line 1 back (line ${home.visibleLine + 1})`)
  // wheel away from the caret, then typing brings the caret's line back
  for (let i = 0; i < 4; i++) await wheel(a, true)
  check((await bar(a)).visibleLine === 4, `with the caret on line 1 the wheel still scrolls (line ${(await bar(a)).visibleLine + 1})`)
  await key(a, 'Z')
  const typed = await bar(a)
  check(typed.visibleLine === 0, `typing brings the caret's line back into view (line ${typed.visibleLine + 1})`)
  aligned(typed, '10 lines, typed on line 1', true)
  await key(a, 'Escape')
  await a.sleep(300)

  // 3 lines: Shift+Enter (a new line) and pasting several lines at the end
  await selectCell(a, 1)
  const c3 = await barCentre(a)
  await click(a, c3.x, c3.y)
  await key(a, 'End', ['control'])
  aligned(await bar(a), '3 lines, Ctrl+End', true)
  await key(a, 'Return', ['shift'])
  const newLine = await bar(a)
  check(newLine.lines === 4 && newLine.visibleLine === 3, `Shift+Enter starts line 4 and shows it (${newLine.lines} lines, line ${newLine.visibleLine + 1} in view)`)
  a.win.webContents.insertText('pasted one\npasted two\npasted three')
  await a.sleep(400)
  const pasted = await bar(a)
  check(pasted.lines === 6 && pasted.visibleLine === 5, `pasting three lines shows the caret's last line (${pasted.lines} lines, line ${pasted.visibleLine + 1} in view)`)
  aligned(pasted, '3 lines + paste, line 6', true)
  check(near(pasted.height, 32, 0.5), `the bar stays 32 px after the paste (${f(pasted.height)})`)
  if (SHOTS) await a.shot(path.join(SHOTS, 'three-pasted.png'))
  await key(a, 'Escape')
  await a.sleep(300)
}

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    log.push(`  FAIL ${problem}`)
    failures++
    return
  }
  const fixture = await buildFixture(root)
  buildFigure(fixture.library)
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
  for (const o of offsets) log.push(`       ${o}`)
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
  console.log(failures === 0 ? 'verify-entry-bar-scroll: all checks passed' : `verify-entry-bar-scroll: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
