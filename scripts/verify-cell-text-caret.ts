// Prompt 285 (K-9), rules changed by Prompt 288 (C-1..C-4) - editing text in a figure cell and in the entry bar. The REAL built app on a synthetic library; a figure
// whose first row has three empty cells aligned left / top, centre / middle and right / bottom (a tall row so the vertical alignment shows). For each cell:
//   1. selected, not editing: NO `Type cell text…` and no idle caret in the cell (P288 C-4: the placeholder is only the entry bar's);
//   2. typing `H` in the cell, then Enter: the drawn text (the canvas's own layout, read from the canvas's data attribute) starts at the typed glyph's anchor and
//      line top, within 1 px; the glyph's ink (a capture of the window) is in the same place while typing and once drawn, within 1 px (K-9's no-jump rule, kept).
// The entry bar (P288 C-1..C-3): its height is the same at startup, after selecting an empty cell and after typing 200 characters into it; it keeps its
// `Type cell text…` placeholder; in it the visible text's left edge is the field's left padding (6 px or more) and its top the padding top, whatever the cell's
// alignment; the native caret (measured with a mirror of the textarea) stands at the end of the visible typed text within 1 px, short and after 200 characters.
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

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-cell-caret-'))
prepareRealApp(path.join(root, 'ud-normal'))
const SHOTS = process.env['BS_CARET_SHOTS'] ?? ''

const FIGURE = 'Caret figure'
const ALIGNS: ReadonlyArray<{ h: 'left' | 'center' | 'right'; v: 'top' | 'middle' | 'bottom' }> = [
  { h: 'left', v: 'top' },
  { h: 'center', v: 'middle' },
  { h: 'right', v: 'bottom' }
]

function buildFigure(library: string): string {
  const db = openOrCreateProjectDatabase(library)
  try {
    const id = createBlankPanel(db, { parentId: null, title: FIGURE, numLanes: 3, notes: '', tagNames: [] }).id
    db.prepare('UPDATE figure_cells SET column_span = 1, row_span = 1, cell_group_id = NULL WHERE cell_group_id IN (SELECT id FROM cell_groups WHERE panel_id = ?)').run(id)
    db.prepare('DELETE FROM cell_groups WHERE panel_id = ?').run(id)
    const c = getPanelWithContents(db, id)!
    const first = c.rows[0]
    db.prepare('UPDATE figure_rows SET height_override = 90 WHERE id = ?').run(first.id)
    for (const cell of c.cells.filter((x) => x.row_id === first.id)) {
      const a = ALIGNS[cell.column_start - 1]
      if (!a) continue
      db.prepare("UPDATE figure_cells SET content_type = 'empty', text_value = NULL, style_json = ? WHERE id = ?").run(JSON.stringify({ textAlign: a.h, verticalAlign: a.v, fontSize: 16 }), cell.id)
    }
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
async function click(a: RealApp, x: number, y: number): Promise<void> {
  const wc = a.win.webContents
  wc.sendInputEvent({ type: 'mouseDown', x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 })
  wc.sendInputEvent({ type: 'mouseUp', x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 })
  await a.sleep(300)
}
async function key(a: RealApp, keyCode: string): Promise<void> {
  a.win.webContents.sendInputEvent({ type: 'keyDown', keyCode })
  if (keyCode.length === 1) a.win.webContents.sendInputEvent({ type: 'char', keyCode })
  a.win.webContents.sendInputEvent({ type: 'keyUp', keyCode })
  await a.sleep(300)
}
async function openFigure(a: RealApp, name: string): Promise<boolean> {
  const ok = await a.js<boolean>(`(() => { const rows = [...document.querySelectorAll('.bs-tree-cell--name')].filter((e) => (e.textContent || '').trim() === ${JSON.stringify(name)}); if (!rows[0]) return false; rows[0].click(); return true })()`)
  await a.sleep(1800)
  return ok
}

interface Box {
  left: number
  right: number
  top: number
  bottom: number
}
// the anchor of a box for a horizontal alignment: its left edge, centre or right edge
const anchor = (b: Box, h: string): number => (h === 'left' ? b.left : h === 'right' ? b.right : (b.left + b.right) / 2)
const BOX = `(r) => r ? ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom }) : null`

// P288 C-4: anything in the figure that still shows the placeholder or an idle caret (the textarea's placeholder attribute is not text, so the entry bar does not count)
async function inCellInvite(a: RealApp): Promise<{ invite: boolean; text: boolean }> {
  return a.js(`(() => ({ invite: !!document.querySelector('.bs-figure-grid-cell-invite, .bs-figure-grid-cell-invite__caret'), text: (document.body.innerText || '').includes('Type cell text') }))()`)
}
// the typed text's box: the overlay's preview layer draws the visible glyphs (the textarea's own glyphs are transparent under it)
async function typedBox(a: RealApp): Promise<Box | null> {
  return a.js(`(() => { const box = ${BOX}
    const p = document.querySelector('.bs-figure-grid-script-preview--cell'); if (!p) return null
    const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT); let n; const rects = []
    while ((n = w.nextNode())) { if (!n.textContent || n.parentElement.closest('.bs-figure-grid-script-preview-ghost')) continue; const r = document.createRange(); r.selectNodeContents(n); rects.push(r.getBoundingClientRect()) }
    if (!rects.length) return null
    return box({ left: Math.min(...rects.map((r) => r.left)), right: Math.max(...rects.map((r) => r.right)), top: Math.min(...rects.map((r) => r.top)), bottom: Math.max(...rects.map((r) => r.bottom)) })
  })()`)
}
// the drawn text's layout box (canvas logical px -> client px), as drawCellText lays it out; published by the canvas for tests
async function drawnBox(a: RealApp, col: number): Promise<Box | null> {
  return a.js(`(() => { const c = document.querySelector('.bs-figure-grid-canvas'); const raw = c.dataset.textBoxes; if (!raw) return null
    const list = JSON.parse(raw); const b = c.getBoundingClientRect(); const hit = list.find((t) => t.row === 0 && t.col === ${col}); if (!hit) return null
    return { left: b.left + hit.left, right: b.left + hit.right, top: b.top + hit.top, bottom: b.top + hit.bottom }
  })()`)
}
interface Bar {
  height: number
  placeholder: string
  padLeft: number
  padTop: number
  fieldLeft: number
  fieldTop: number
  text: Box | null
  textEnd: number | null
  caretX: number | null
  scrollLeft: number
}
// the entry bar: its box and padding, the visible text (the preview layer over it, or the textarea's own glyphs when there is no preview) and the native caret.
// The caret is measured with a mirror div that copies the textarea's computed text styles: the text before the caret, then a marker; the marker's left edge,
// less the textarea's scroll, is where a native caret stands.
async function entryBar(a: RealApp): Promise<Bar> {
  return a.js(`(() => { const box = ${BOX}
    const t = document.querySelector('.bs-figure-grid-entrybar'); const r = t.getBoundingClientRect(); const cs = getComputedStyle(t)
    const padLeft = parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth); const padTop = parseFloat(cs.paddingTop) + parseFloat(cs.borderTopWidth)
    let text = null; let textEnd = null
    const p = document.querySelector('.bs-figure-grid-script-preview--entrybar')
    if (p && t.value) {
      const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT); let n; const rects = []; let last = null
      while ((n = w.nextNode())) { if (!n.textContent || n.parentElement.closest('.bs-figure-grid-script-preview-ghost')) continue; const rg = document.createRange(); rg.selectNodeContents(n); rects.push(rg.getBoundingClientRect()); last = n }
      if (rects.length) {
        text = box({ left: Math.min(...rects.map((q) => q.left)), right: Math.max(...rects.map((q) => q.right)), top: Math.min(...rects.map((q) => q.top)), bottom: Math.max(...rects.map((q) => q.bottom)) })
        const end = document.createRange(); end.setStart(last, last.textContent.length); end.setEnd(last, last.textContent.length); textEnd = end.getBoundingClientRect().left
      }
    }
    let caretX = null
    if (document.activeElement === t) {
      const m = document.createElement('div'); const ms = m.style
      for (const k of ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing', 'lineHeight', 'paddingLeft', 'paddingTop', 'paddingRight', 'paddingBottom', 'borderLeftWidth', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'boxSizing', 'textAlign', 'tabSize']) ms[k] = cs[k]
      ms.borderStyle = 'solid'; ms.borderColor = 'transparent'; ms.position = 'fixed'; ms.left = r.left + 'px'; ms.top = r.top + 'px'; ms.width = r.width + 'px'; ms.whiteSpace = t.getAttribute('wrap') === 'off' ? 'pre' : 'pre-wrap'; ms.visibility = 'hidden'; ms.overflow = 'hidden'
      m.textContent = t.value.slice(0, t.selectionEnd); const mk = document.createElement('span'); mk.textContent = '|'; m.appendChild(mk); document.body.appendChild(m)
      caretX = mk.getBoundingClientRect().left - t.scrollLeft; m.remove()
    }
    return { height: r.height, placeholder: t.placeholder, padLeft, padTop, fieldLeft: r.left, fieldTop: r.top, text, textEnd, caretX, scrollLeft: t.scrollLeft }
  })()`)
}
// the dark ink of a client rectangle (the cell text is black on the white page): its bounding box in client px, from a capture of the window
async function inkBox(a: RealApp, r: Box): Promise<Box | null> {
  const x0 = Math.floor(r.left)
  const y0 = Math.floor(r.top)
  const w = Math.max(1, Math.ceil(r.right) - x0)
  const h = Math.max(1, Math.ceil(r.bottom) - y0)
  const img = await a.win.webContents.capturePage({ x: x0, y: y0, width: w, height: h })
  const size = img.getSize()
  const bgra = img.toBitmap()
  let out: Box | null = null
  for (let y = 0; y < size.height; y++) {
    for (let x = 0; x < size.width; x++) {
      const o = (y * size.width + x) * 4
      if (bgra[o] < 100 && bgra[o + 1] < 100 && bgra[o + 2] < 100) {
        const px = x0 + (x * w) / size.width
        const py = y0 + (y * h) / size.height
        out = out ? { left: Math.min(out.left, px), top: Math.min(out.top, py), right: Math.max(out.right, px), bottom: Math.max(out.bottom, py) } : { left: px, top: py, right: px, bottom: py }
      }
    }
  }
  return out
}
const near = (p: number, q: number, tol = 1): boolean => Math.abs(p - q) <= tol
const f = (n: number | undefined): string => (n === undefined ? '-' : n.toFixed(1))

async function checks(a: RealApp): Promise<void> {
  check(await openFigure(a, FIGURE), `the figure "${FIGURE}" opens`)
  const startup = await entryBar(a)
  for (let i = 0; i < ALIGNS.length; i++) {
    const al = ALIGNS[i]
    const name = `${al.h} / ${al.v}`
    const g = await canvas(a)
    await click(a, g.left + g.cols[i + 1], g.top + g.rows[0])
    await a.sleep(300)
    if (SHOTS) await a.shot(path.join(SHOTS, `selected-${al.h}.png`))
    const inv = await inCellInvite(a)
    check(!inv.invite && !inv.text, `${name}: the selected empty cell shows no \`Type cell text…\` and no idle caret (invite ${inv.invite}, text ${inv.text})`)
    if (i === 0) {
      const eb = await entryBar(a)
      check(eb.placeholder === 'Type cell text…', `the entry bar keeps its placeholder ("${eb.placeholder}")`)
      check(near(eb.height, startup.height, 0.5), `selecting a cell keeps the entry bar's startup height (${f(startup.height)} -> ${f(eb.height)} px)`)
    }
    await key(a, 'H')
    await a.sleep(300)
    if (SHOTS) await a.shot(path.join(SHOTS, `typed-${al.h}.png`))
    const typed = await typedBox(a)
    // the glyph's ink only (the caret stands after it at the line's end, so stop 2 px short of the glyph box's right edge)
    const typedInk = typed ? await inkBox(a, { left: typed.left - 2, right: typed.right - 2, top: typed.top - 4, bottom: typed.bottom + 4 }) : null
    await key(a, 'Return')
    await a.sleep(900)
    const drawn = await drawnBox(a, i + 1)
    const drawnInk = typed ? await inkBox(a, { left: typed.left - 2, right: typed.right - 2, top: typed.top - 4, bottom: typed.bottom + 4 }) : null
    if (SHOTS) await a.shot(path.join(SHOTS, `drawn-${al.h}.png`))
    if (!typed || !drawn) {
      check(false, `${name}: every box was measured (typed ${Boolean(typed)}, drawn ${Boolean(drawn)})`)
      continue
    }
    const typedAnchor = anchor(typed, al.h)
    const drawnAnchor = anchor(drawn, al.h)
    log.push(`       ${name}: typed anchor ${f(typedAnchor)} top ${f(typed.top)}; drawn anchor ${f(drawnAnchor)} top ${f(drawn.top)}`)
    check(near(drawnAnchor, typedAnchor) && near(drawn.top, typed.top), `${name}: after Enter the text is drawn where it was typed (${f(drawnAnchor)},${f(drawn.top)} / ${f(typedAnchor)},${f(typed.top)})`)
    check(typedInk !== null && drawnInk !== null && near(typedInk.left, drawnInk.left) && near(typedInk.top, drawnInk.top) && near(typedInk.bottom, drawnInk.bottom),
      `${name}: the glyph's ink is in the same place while typing and once drawn (typed ${f(typedInk?.left)},${f(typedInk?.top)}-${f(typedInk?.bottom)}; drawn ${f(drawnInk?.left)},${f(drawnInk?.top)}-${f(drawnInk?.bottom)})`)
  }

  // the entry bar: select the centre / middle cell (it holds `H` now; a centred cell would show any alignment leak into the bar) and type into the bar after it
  const g = await canvas(a)
  await click(a, g.left + g.cols[2], g.top + g.rows[0])
  await a.sleep(300)
  const bar0 = await a.js<{ x: number; y: number }>(`(() => { const b = document.querySelector('.bs-figure-grid-entrybar').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 } })()`)
  await click(a, bar0.x, bar0.y)
  await a.js(`(() => { const t = document.querySelector('.bs-figure-grid-entrybar'); t.setSelectionRange(t.value.length, t.value.length) })()`)
  for (const ch of 'FDFDDF') await key(a, ch)
  await a.sleep(300)
  if (SHOTS) await a.shot(path.join(SHOTS, 'entrybar-short.png'))
  const short = await entryBar(a)
  log.push(`       entry bar, short: height ${f(startup.height)} -> ${f(short.height)}; field left ${f(short.fieldLeft)} + padding ${f(short.padLeft)}; text left ${f(short.text?.left)} top ${f(short.text?.top)}; text end ${f(short.textEnd ?? undefined)}; caret ${f(short.caretX ?? undefined)}`)
  check(short.text !== null && near(short.text.left, short.fieldLeft + short.padLeft), `in the bar the text's left edge is the field's left padding (${f(short.text?.left)} / ${f(short.fieldLeft + short.padLeft)})`)
  check(short.padLeft >= 6, `the bar's left padding is at least 6 px (${f(short.padLeft)})`)
  check(short.text !== null && short.text.top >= short.fieldTop + short.padTop - 3 && short.text.top <= short.fieldTop + short.padTop + 3, `in the bar the text sits at the top padding (${f(short.text?.top)} / ${f(short.fieldTop + short.padTop)})`)
  check(short.caretX !== null && short.textEnd !== null && near(short.caretX, short.textEnd), `in the bar the caret is at the end of the typed text (${f(short.caretX ?? undefined)} / ${f(short.textEnd ?? undefined)})`)
  check(near(short.height, startup.height, 0.5), `typing keeps the bar's height (${f(short.height)})`)
  a.win.webContents.insertText('x'.repeat(193))
  await a.sleep(600)
  if (SHOTS) await a.shot(path.join(SHOTS, 'entrybar-long.png'))
  const long = await entryBar(a)
  const len = await a.js<number>(`document.querySelector('.bs-figure-grid-entrybar').value.length`)
  log.push(`       entry bar, ${len} characters: height ${f(long.height)}; scroll ${f(long.scrollLeft)}; text end ${f(long.textEnd ?? undefined)}; caret ${f(long.caretX ?? undefined)}`)
  check(len === 200, `200 characters typed (${len})`)
  check(near(long.height, startup.height, 0.5), `after 200 characters the bar keeps its startup height (${f(startup.height)} -> ${f(long.height)} px)`)
  check(long.caretX !== null && long.textEnd !== null && near(long.caretX, long.textEnd), `after 200 characters the caret is at the end of the visible text (${f(long.caretX ?? undefined)} / ${f(long.textEnd ?? undefined)})`)
  await key(a, 'Escape')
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
  console.log(failures === 0 ? 'verify-cell-text-caret: all checks passed' : `verify-cell-text-caret: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
