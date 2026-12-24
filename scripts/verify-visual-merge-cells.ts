// Prompt 222 (MG-1, MG-4) - the REAL built app on a synthetic library:
//   1. a figure built by the user's own order (merge, copy, paste, split, paste on a row with a merged cell): a click on every cell never blanks the window and
//      logs no renderer error;
//   2. figures whose STORED cells break the grid's rules (a hole, two cells on one slot, a span with no merge, a covered cell with content, a span past the
//      edge, a merge whose main cell points elsewhere): they open, every cell can be clicked, the window never goes blank (repaired in memory for drawing);
//   3. the merged-cell warning: a paste that would cut a merge opens the warning naming the cells, `Split these cells` is its primary (filled, contrast
//      >= 4.5) button and does the paste in one undo step; `Cancel` leaves the figure unchanged;
//   4. the error boundary: a render error (forced through a test-only flag) shows the message in the grid area and the main log has it;
//   all at 1280 x 800 and at an unmaximised 1100 x 750. Pictures go to qa-shots/222/ when BS_QA_SHOTS is set.
//   Parts 1-2 run here; parts 3-4 (and the pictures) run as `visual-merge-warning` (the same file, BS_MERGE_PART=warning), so each stays well under the
//   runner's time limit.
// Needs `npm run build` first (level 0 does it).
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { createBlankPanel, getPanelWithContents, mergeCells, pasteRange, splitCells } from '../src/main/db/figurePanelRepository'
import { buildCellClipboard } from '../src/shared/figureLayout'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, contrastRatio, launchRealApp, parseColour, prepareRealApp, type RealApp } from './helpers/realApp'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-222-visual-'))
prepareRealApp(path.join(root, 'ud-normal'))
const shots = process.env.BS_QA_SHOTS ? path.resolve('qa-shots/222') : null
const part = process.env.BS_MERGE_PART === 'warning' ? 'warning' : 'clicks'
const testName = part === 'warning' ? 'verify-visual-merge-warning' : 'verify-visual-merge-cells'

type Db = ReturnType<typeof openOrCreateProjectDatabase>

function plainFigure(db: Db, title: string): string {
  const id = createBlankPanel(db, { parentId: null, title, numLanes: 3, notes: '', tagNames: [] }).id
  db.prepare('UPDATE figure_cells SET column_span = 1, cell_group_id = NULL WHERE cell_group_id IN (SELECT id FROM cell_groups WHERE panel_id = ?)').run(id)
  db.prepare('DELETE FROM cell_groups WHERE panel_id = ?').run(id)
  const c = getPanelWithContents(db, id)!
  c.rows.forEach((row, r) => {
    for (const cell of c.cells.filter((x) => x.row_id === row.id)) db.prepare("UPDATE figure_cells SET content_type = 'text', text_value = ? WHERE id = ?").run(`${'ABCDE'[r]}${cell.column_start + 1}`, cell.id)
  })
  return id
}

function cellId(db: Db, panelId: string, r: number, c: number): string {
  const contents = getPanelWithContents(db, panelId)!
  return contents.cells.find((x) => x.row_id === contents.rows[r].id && x.column_start === c)!.id
}

const BROKEN = ['Broken hole', 'Broken twin', 'Broken span', 'Broken covered text', 'Broken edge', 'Broken main']

function buildFigures(library: string): { warning: string; pictures: string } {
  const db = openOrCreateProjectDatabase(library)
  try {
    // 1. the user's order on row 2
    const u = plainFigure(db, 'Merged row order')
    mergeCells(db, u, [cellId(db, u, 1, 1), cellId(db, u, 1, 2), cellId(db, u, 1, 3)])
    let c = getPanelWithContents(db, u)!
    const clip = buildCellClipboard({ r0: 1, r1: 1, c0: 0, c1: 4 }, c.rows, c.cells, new Map(c.groups.map((g) => [g.id, g])))
    pasteRange(db, u, 2, 0, clip)
    c = getPanelWithContents(db, u)!
    const g = c.groups.find((x) => c.cells.find((y) => y.id === x.primary_cell_id)?.row_id === c.rows[1].id)!
    splitCells(db, g.id)
    pasteRange(db, u, 1, 0, clip)
    pasteRange(db, u, 3, 0, clip)
    // 2. stored data that breaks the rules (written raw, the way an old bug could have left it)
    db.pragma('foreign_keys = OFF')
    const hole = plainFigure(db, BROKEN[0])
    db.prepare('DELETE FROM figure_cells WHERE id = ?').run(cellId(db, hole, 1, 2))
    const twin = plainFigure(db, BROKEN[1])
    const twinRow = getPanelWithContents(db, twin)!.rows[1].id
    db.prepare(`INSERT INTO figure_cells (id, row_id, column_start, column_span, content_type, text_value, style_json) VALUES (?,?,2,1,'text','twin','{"wrap":false}')`).run(crypto.randomUUID(), twinRow)
    const span = plainFigure(db, BROKEN[2])
    db.prepare('UPDATE figure_cells SET column_span = 3 WHERE id = ?').run(cellId(db, span, 1, 1))
    const covered = plainFigure(db, BROKEN[3])
    mergeCells(db, covered, [cellId(db, covered, 1, 1), cellId(db, covered, 1, 2)])
    db.prepare("UPDATE figure_cells SET content_type = 'text', text_value = 'hidden' WHERE id = ?").run(cellId(db, covered, 1, 2))
    const edge = plainFigure(db, BROKEN[4])
    db.prepare('UPDATE figure_cells SET column_span = 9, row_span = 4 WHERE id = ?').run(cellId(db, edge, 3, 3))
    const main = plainFigure(db, BROKEN[5])
    mergeCells(db, main, [cellId(db, main, 1, 1), cellId(db, main, 1, 2)])
    db.prepare('UPDATE figure_cells SET cell_group_id = NULL WHERE id = ?').run(cellId(db, main, 1, 1))
    db.pragma('foreign_keys = ON')
    // 3. the warning: row 2 holds a merge over columns 2-4; a 1 x 2 copy pasted at column 3 cuts it
    const w = plainFigure(db, 'Merge warning')
    mergeCells(db, w, [cellId(db, w, 1, 1), cellId(db, w, 1, 2), cellId(db, w, 1, 3)])
    // 4. pictures: row 2 merged over columns 2-4, rows 3-4 merged over column 5 and 6 (a 2 x 2)
    const pic = plainFigure(db, 'Merge pictures')
    mergeCells(db, pic, [cellId(db, pic, 1, 1), cellId(db, pic, 1, 2), cellId(db, pic, 1, 3)])
    return { warning: w, pictures: pic }
  } finally {
    db.close()
  }
}

interface GridState {
  grid: boolean
  bodyText: number
  boundary: boolean
}
const STATE = `(() => ({ grid: Boolean(document.querySelector('.bs-figure-grid-canvas')), bodyText: (document.body.innerText || '').length, boundary: Boolean(document.querySelector('.bs-figure-grid-error')) }))()`

async function openFigure(a: RealApp, name: string): Promise<boolean> {
  const ok = await a.js<boolean>(`(() => { const rows = [...document.querySelectorAll('.bs-tree-cell--name')].filter((e) => (e.textContent || '').trim() === ${JSON.stringify(name)}); if (!rows[0]) return false; rows[0].click(); return true })()`)
  await a.sleep(1800)
  return ok
}

async function clickGrid(a: RealApp, stepX = 26, stepY = 16): Promise<{ clicks: number; blank: boolean }> {
  const box = await a.js<{ x: number; y: number; w: number; h: number } | null>(
    `(() => { const c = document.querySelector('.bs-figure-grid-canvas'); if (!c) return null; const b = c.getBoundingClientRect(); return { x: b.left, y: b.top, w: Math.min(b.width, window.innerWidth - b.left - 4), h: Math.min(b.height, window.innerHeight - b.top - 4) } })()`
  )
  if (!box) return { clicks: 0, blank: true }
  let clicks = 0
  // the first 22 px hold the row / column strips (a press there inserts or selects whole rows and columns): the cells start below and right of them
  for (let y = box.y + 22; y < box.y + box.h - 2; y += stepY) {
    for (let x = box.x + 22; x < box.x + box.w - 2; x += stepX) {
      const wc = a.win.webContents
      wc.sendInputEvent({ type: 'mouseDown', x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 })
      wc.sendInputEvent({ type: 'mouseUp', x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 })
      clicks++
      await a.sleep(20) // every click is drawn before the next (a click on a bad slot must get its own render)
      if (clicks % 20 === 0) {
        const s = await a.js<GridState>(STATE)
        if (!s.grid || s.bodyText < 20) return { clicks, blank: true }
      }
    }
  }
  await a.sleep(300)
  const s = await a.js<GridState>(STATE)
  return { clicks, blank: !s.grid || s.bodyText < 20 }
}

interface Grid {
  groups: number
  texts: string[]
}
async function gridOf(a: RealApp, panelId: string): Promise<Grid> {
  return a.js<Grid>(`window.api.figurePanels.get(${JSON.stringify(panelId)}).then((c) => ({ groups: c.groups.length, texts: c.cells.filter((x) => x.text_value).map((x) => x.text_value).sort() }))`)
}

function key(a: RealApp, keyCode: string, modifiers: Array<'control' | 'shift'> = []): void {
  a.win.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers })
  a.win.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers })
}
async function clickAt(a: RealApp, x: number, y: number, modifiers: Array<'shift'> = []): Promise<void> {
  a.win.webContents.sendInputEvent({ type: 'mouseDown', x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1, modifiers })
  a.win.webContents.sendInputEvent({ type: 'mouseUp', x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1, modifiers })
  await a.sleep(250)
}
// The merged cell's box on screen (the tutorial's read-only seam); the lanes are equal, so a lane is a third of it and a row is its height.
async function mergedBox(a: RealApp): Promise<{ left: number; top: number; width: number; height: number } | null> {
  return a.js(`window.__BS_TUTORIAL_AREA_BOX ? window.__BS_TUTORIAL_AREA_BOX('merged-cell') : null`)
}

interface Dialog {
  text: string
  buttons: Array<{ label: string; bg: string; color: string; l: number; r: number; t: number; b: number; fontSize: number; focused: boolean }>
  box: { l: number; r: number; t: number; b: number } | null
  win: { w: number; h: number }
}
const DIALOG = `(() => {
  const d = document.querySelector('.bs-merge-blocked-modal')
  const win = { w: window.innerWidth, h: window.innerHeight }
  if (!d) return { text: '', buttons: [], box: null, win }
  const b = d.getBoundingClientRect()
  const buttons = [...d.querySelectorAll('button')].map((e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return { label: (e.textContent || '').trim(), bg: s.backgroundColor, color: s.color, l: r.left, r: r.right, t: r.top, b: r.bottom, fontSize: parseFloat(s.fontSize), focused: document.activeElement === e } })
  return { text: (d.textContent || '').trim(), buttons, box: { l: b.left, r: b.right, t: b.top, b: b.bottom }, win }
})()`

async function warningChecks(a: RealApp, size: string, panelId: string): Promise<void> {
  check(await openFigure(a, 'Merge warning'), `${size}: the figure "Merge warning" opens`)
  const m = await mergedBox(a)
  check(m !== null, `${size}: the merged cell is on screen`)
  if (!m) return
  const lane = m.width / 3
  const below = m.top + m.height * 1.5
  // copy row 3, columns 2-3 (a 1 x 2 range of plain cells)
  await clickAt(a, m.left + lane * 0.5, below)
  await clickAt(a, m.left + lane * 1.5, below, ['shift'])
  key(a, 'C', ['control'])
  await a.sleep(300)
  const before = await gridOf(a, panelId)
  // paste on the merged cell of row 2 (columns 2-4): the 1 x 2 range would cut it
  await clickAt(a, m.left + lane * 1.5, m.top + m.height / 2)
  key(a, 'V', ['control'])
  check(await a.waitFor(`document.querySelector('.bs-merge-blocked-modal')`, 5000), `${size}: Ctrl+V onto the merge opens the merged-cell warning`)
  const d = await a.js<Dialog>(DIALOG)
  check(d.text.includes('row B, columns 1-3'), `${size}: the warning names the cells (${d.text.slice(0, 160)})`)
  const split = d.buttons.find((x) => x.label === 'Split these cells')
  const cancel = d.buttons.find((x) => x.label === 'Cancel')
  check(split !== undefined && cancel !== undefined, `${size}: the warning offers Split these cells and Cancel (${d.buttons.map((x) => x.label).join(' | ')})`)
  if (split && cancel && d.box) {
    const bg = parseColour(split.bg)
    const ratio = contrastRatio(parseColour(split.color), bg)
    check(bg[3] > 0.9 && ratio >= 4.5, `${size}: Split these cells is the filled primary button (background ${split.bg}, text contrast ${ratio.toFixed(2)})`)
    const cancelBg = parseColour(cancel.bg)
    check(!(cancelBg[0] === bg[0] && cancelBg[1] === bg[1] && cancelBg[2] === bg[2]), `${size}: Cancel is not filled like it (one standout)`)
    check(split.focused, `${size}: Split these cells has the focus (Enter splits)`)
    check(d.buttons.every((x) => x.l >= d.box!.l && x.r <= d.box!.r && x.r <= d.win.w && x.b <= d.win.h && x.fontSize >= 12), `${size}: both buttons are whole, inside the dialog and the window, text 12 px or larger`)
  }
  if (shots) await a.shot(path.join(shots, `warning-${size}.png`))
  // Cancel: nothing changes
  await a.clickEl(`b => (b.textContent || '').trim() === 'Cancel'`, '.bs-merge-blocked-modal button')
  const afterCancel = await gridOf(a, panelId)
  check(afterCancel.groups === before.groups && JSON.stringify(afterCancel.texts) === JSON.stringify(before.texts), `${size}: Cancel leaves the figure unchanged`)
  // again, and Split these cells: the merge is split and the range pasted
  await clickAt(a, m.left + lane * 1.5, m.top + m.height / 2)
  key(a, 'V', ['control'])
  await a.waitFor(`document.querySelector('.bs-merge-blocked-modal')`, 5000)
  await a.clickEl(`b => (b.textContent || '').trim() === 'Split these cells'`, '.bs-merge-blocked-modal button')
  await a.sleep(600)
  const afterSplit = await gridOf(a, panelId)
  check(afterSplit.groups === before.groups - 1 && JSON.stringify(afterSplit.texts) !== JSON.stringify(before.texts), `${size}: Split these cells split the merge and pasted (merges ${before.groups} -> ${afterSplit.groups})`)
  if (shots) await a.shot(path.join(shots, `warning-after-split-${size}.png`))
  // one undo step
  await a.clickEl(`b => (b.getAttribute('aria-label') || '') === 'Undo'`)
  await a.sleep(600)
  const afterUndo = await gridOf(a, panelId)
  check(afterUndo.groups === before.groups && JSON.stringify(afterUndo.texts) === JSON.stringify(before.texts), `${size}: one Undo restores the merge and the cells`)
}

async function pictures(a: RealApp, panelId: string): Promise<void> {
  if (!shots) return
  check(await openFigure(a, 'Merge pictures'), 'pictures: the figure opens')
  const grid = async (name: string): Promise<void> => {
    await a.sleep(500)
    const box = await a.js<{ x: number; y: number; width: number; height: number } | null>(`(() => { const c = document.querySelector('.bs-figure-grid-canvas'); if (!c) return null; const b = c.getBoundingClientRect(); return { x: Math.max(0, Math.floor(b.left)), y: Math.max(0, Math.floor(b.top)), width: Math.floor(Math.min(b.width, window.innerWidth - b.left)), height: Math.floor(Math.min(b.height, window.innerHeight - b.top)) } })()`)
    await a.shot(path.join(shots, `${name}.png`), box ?? undefined)
  }
  const api = (call: string): Promise<unknown> => a.js(`window.api.figurePanels.${call}`)
  await grid('1-merge-before')
  await api(`deleteColumn(${JSON.stringify(panelId)}, 1)`) // the merge's main-cell column
  await openFigure(a, 'Merge warning')
  await openFigure(a, 'Merge pictures')
  await grid('2-after-delete-column-through-merge')
  await api(`insertColumn(${JSON.stringify(panelId)}, 2)`) // inside the (now 2-wide) merge
  await openFigure(a, 'Merge warning')
  await openFigure(a, 'Merge pictures')
  await grid('3-after-insert-column-inside-merge')
  await api(`pasteRange(${JSON.stringify(panelId)}, 3, 0, { width: 5, height: 1, cells: [{ relativeRow: 0, relativeColumn: 0, columnSpan: 1, rowSpan: 1, contentType: 'text', textValue: 'P1', cropAnnotationId: null, cropFrameJson: null, frameHeightPx: null, styleJson: '{"wrap":false}', bracketValue: null, cellShapeType: null, cellShapeColor: null }, { relativeRow: 0, relativeColumn: 1, columnSpan: 3, rowSpan: 1, contentType: 'text', textValue: 'pasted merge', cropAnnotationId: null, cropFrameJson: null, frameHeightPx: null, styleJson: '{"wrap":false,"textAlign":"center"}', bracketValue: null, cellShapeType: null, cellShapeColor: null }, { relativeRow: 0, relativeColumn: 4, columnSpan: 1, rowSpan: 1, contentType: 'text', textValue: 'P5', cropAnnotationId: null, cropFrameJson: null, frameHeightPx: null, styleJson: '{"wrap":false}', bracketValue: null, cellShapeType: null, cellShapeColor: null }] })`)
  await openFigure(a, 'Merge warning')
  await openFigure(a, 'Merge pictures')
  await grid('4-after-range-paste-with-merge')
}

async function boundaryChecks(a: RealApp, size: string, errors: string[]): Promise<void> {
  check(await openFigure(a, 'Merged row order'), `${size}: boundary: a figure is open`)
  const before = errors.length
  await a.js(`window.__BS_FORCE_GRID_ERROR__ = true`)
  await openFigure(a, 'Merge warning') // the grid draws again with the flag set
  check(await a.waitFor(`document.querySelector('.bs-figure-grid-error')`, 5000), `${size}: a forced render error shows the message in the grid area`)
  const msg = await a.js<{ text: string; color: string; bg: string; fontSize: number; inside: boolean; topBar: boolean; list: boolean } | null>(`(() => {
    const e = document.querySelector('.bs-figure-grid-error'); if (!e) return null
    const s = getComputedStyle(e); const r = e.getBoundingClientRect()
    let bgEl = e; let bg = 'rgba(0, 0, 0, 0)'
    while (bgEl) { const c = getComputedStyle(bgEl).backgroundColor; if (c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent') { bg = c; break } bgEl = bgEl.parentElement }
    return { text: (e.textContent || '').trim(), color: s.color, bg, fontSize: parseFloat(s.fontSize), inside: r.left >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight && e.scrollWidth <= e.clientWidth,
      topBar: Boolean(document.querySelector('[aria-label="Undo"]')), list: Boolean(document.querySelector('.bs-tree-cell--name')) }
  })()`)
  check(msg !== null && msg.text === 'This part of the figure could not be drawn. Undo, or delete the row.', `${size}: the message reads as written (${msg?.text})`)
  if (msg) {
    check(msg.topBar && msg.list, `${size}: the rest of the window stays (top bar with Undo, the figure list): not a blank window`)
    check(msg.inside && msg.fontSize >= 12, `${size}: the message is inside the window, not cut off, ${msg.fontSize} px`)
    const ratio = contrastRatio(parseColour(msg.color), parseColour(msg.bg))
    check(ratio >= 4.5, `${size}: the message reads (contrast ${ratio.toFixed(2)})`)
  }
  check(errors.slice(before).some((e) => e.includes('[figure grid] could not be drawn')), `${size}: the error is written to the main log`)
  if (shots) await a.shot(path.join(shots, `error-boundary-${size}.png`))
  await a.js(`window.__BS_FORCE_GRID_ERROR__ = false`)
  await openFigure(a, 'Merged row order')
  check(await a.waitFor(`document.querySelector('.bs-figure-grid-canvas') && !document.querySelector('.bs-figure-grid-error')`, 5000), `${size}: opening a figure draws the grid again`)
  errors.splice(before)
}

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  const fixture = await buildFixture(root)
  const ids = buildFigures(fixture.library)
  // 2026-12-17: a slot no cell covers ("Broken hole") is now mended in the stored figure when it opens (figurePanels:get), and the MAIN
  // process logs it, so the renderer's draw repair has nothing left to say about it. The mend can run before the figure is opened here (My
  // Figures may load it first), so its main-log line is looked for in the whole run.
  const mainMended: string[] = []
  const mainWarn = console.warn
  console.warn = (...args: unknown[]) => {
    const message = args.map(String).join(' ')
    if (message.includes('[figure grid]') && message.includes('mended')) mainMended.push(message)
    mainWarn(...args)
  }
  const a = await launchRealApp(root)
  const errors: string[] = []
  const warnings: string[] = []
  a.win.webContents.on('console-message', (_e, level, message) => {
    if (level >= 3) errors.push(message)
    else if (level === 2 && message.includes('[figure grid]')) warnings.push(message)
  })
  await a.js(`window.__errs = []; window.addEventListener('error', (e) => window.__errs.push(String(e.error && e.error.stack || e.message)))`)
  await a.clickEl(`b => (b.textContent || '').trim() === 'My Figures'`)
  await a.sleep(800)
  if (shots) fs.mkdirSync(shots, { recursive: true })
  for (const [w, h] of [[1280, 800], [1100, 750]] as const) {
    if (a.win.isMaximized()) a.win.unmaximize()
    await a.size(w, h)
    const size = `${w}x${h}`
    const inner = await a.js<{ w: number; h: number }>('({ w: window.innerWidth, h: window.innerHeight })')
    log.push(`${size} (window ${inner.w} x ${inner.h}, maximised: ${a.win.isMaximized()})`)
    if (part === 'warning') {
      await warningChecks(a, size, ids.warning)
      await boundaryChecks(a, size, errors)
      continue
    }
    for (const name of ['Merged row order', ...BROKEN]) {
      const before = errors.length
      const warned = warnings.length
      check(await openFigure(a, name), `${size}: the figure "${name}" is in the list and opens`)
      const r = await clickGrid(a)
      check(!r.blank, `${size}: "${name}": ${r.clicks} clicks over every cell, the window never went blank`)
      check(errors.length === before, `${size}: "${name}": no renderer error (${errors.slice(before).join(' | ').slice(0, 300) || 'none'})`)
      if (w === 1280) {
        const isBroken = BROKEN.includes(name)
        const named = warnings.length > warned || (name === 'Broken hole' && mainMended.some((m) => m.includes('row 2, column 3 (empty cell added)')))
        check(isBroken ? named : warnings.length === warned, `${size}: "${name}": ${isBroken ? 'the main log names the broken cells' : 'nothing to repair is logged'} (${warnings.slice(warned).join(' | ').slice(0, 200) || 'none'})`)
      }
      if (r.blank) {
        log.push(String(await a.js(`(window.__errs || []).join('\\n---\\n')`)).slice(0, 3000))
        return
      }
    }
  }
  await a.size(1280, 800)
  if (part === 'warning') await pictures(a, ids.pictures)
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? `${testName}: all checks passed` : `${testName}: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
