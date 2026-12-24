// Prompt 280 (spec Rev 328 MOT-4..MOT-8) - motion where it explains a change, in the REAL built app, on a synthetic library in a temp folder:
//   1. full motion: a right-click menu and `Finish ▾` open from their trigger (transform-origin at the pointer, clamped into the menu), play `bs-menu-in` and take a
//      press in their first frame; closing leaves an inert, attribute-free ghost that fades out (bs-fade-out) and is gone within 250 ms;
//   2. timings: a menu, a dialog (Settings) and a toast opened and closed 10 times each: the median time from the click to clickable (the first frame) and to rest;
//   3. `Copy table` (Quantify) reads `Copied` at the same width, and `Copy table` again after 1.5 s (the clipboard is a stand-in: the user's clipboard is untouched);
//   4. `+ Row` flashes the new row (a veil over its band, bs-fade-out over 600 ms, takes no press); Delete on a crop cell, then Undo, flashes that cell;
//   5. Motion Off: the same menu, dialog, `+ Row` and Undo draw no animation, no ghost and no veil.
// Needs `npm run build` first.   npm run verify -- --lane 280 --only verify-motion-in-place --timeout 300
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, launchRealApp, prepareRealApp, showSettingsPage, type RealApp } from './helpers/realApp'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string, detail = ''): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${!cond && detail ? `: ${detail}` : ''}`)
  if (!cond) failures++
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-280-motion-'))
prepareRealApp(path.join(root, 'ud-normal'))

const tab = (a: RealApp, name: string): Promise<boolean> => a.clickEl(`b => (b.textContent || '').trim() === ${JSON.stringify(name)}`, '.bs-topbar-tab')
const ROW = (name: string): string =>
  `[...document.querySelectorAll('.bs-tree-row')].find((x) => ((x.querySelector('.bs-tree-name') || x.querySelector('.bs-tree-cell--name') || {}).textContent || '').startsWith(${JSON.stringify(name)}))`

// page helpers: a frame, a right-click on the first tree row, a Finish ▾ press with its pointer, and a recorder of flash veils and ghosts as they are added
const HELPERS = `
  window.__frame = () => new Promise((r) => requestAnimationFrame(() => r()))
  window.__rightClickRow = () => { const row = document.querySelector('.bs-tree-row'); if (!row) return null; const r = row.getBoundingClientRect(); const x = r.left + 20, y = r.top + 5
    row.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: x, clientY: y, button: 2 })); row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 2 })); return { x, y } }
  window.__live = (sel) => [...document.querySelectorAll(sel)].find((e) => !e.closest('.bs-motion-ghost')) || null
  window.__rec = []
  new MutationObserver((list) => { for (const m of list) for (const n of m.addedNodes) { if (!(n instanceof HTMLElement)) continue
    if (n.classList.contains('bs-motion-flash-veil')) { const r = n.getBoundingClientRect(); const s = getComputedStyle(n); window.__rec.push({ kind: 'veil', at: performance.now(), left: r.left, top: r.top, width: r.width, height: r.height, anim: s.animationName, dur: s.animationDuration, pe: s.pointerEvents }) }
    if (n.classList.contains('bs-motion-ghost')) window.__rec.push({ kind: 'ghost', at: performance.now(), cls: n.className }) } }).observe(document.body, { childList: true, subtree: true })
  true`

interface MenuLook { found: boolean; origin: string; expected: string; computed: string; anims: string[]; hit: boolean }
// the menu in the frame after the press: its origin, its animation, and whether its first entry takes a press at once
const MENU_LOOK = (sel: string, px: string, py: string): string => `(async () => {
  await window.__frame()
  const m = window.__live(${JSON.stringify(sel)})
  if (!m) return { found: false, origin: '', expected: '', computed: '', anims: [], hit: false }
  const r = m.getBoundingClientRect()
  const ex = Math.round(Math.max(0, Math.min(m.offsetWidth, ${px} - r.left))), ey = Math.round(Math.max(0, Math.min(m.offsetHeight, ${py} - r.top)))
  const item = m.querySelector('button:not(:disabled), [role="menuitem"]')
  const ir = item ? item.getBoundingClientRect() : null
  const at = ir ? document.elementFromPoint(ir.left + ir.width / 2, ir.top + ir.height / 2) : null
  return { found: true, origin: m.dataset.motionOrigin || '', expected: ex + ' ' + ey, computed: getComputedStyle(m).transformOrigin, anims: m.getAnimations().map((x) => x.animationName), hit: Boolean(item && at && (at === item || item.contains(at))) }
})()`

async function closeMenu(a: RealApp): Promise<{ ghost: boolean; stripped: boolean; inert: boolean; anim: string; liveGone: boolean; goneLater: boolean }> {
  return a.js(`(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await window.__frame()
    const g = document.querySelector('.bs-motion-ghost')
    const all = g ? [g, ...g.querySelectorAll('*')] : []
    const out = { ghost: Boolean(g), stripped: all.every((e) => !e.getAttributeNames().some((n) => n === 'role' || n === 'id' || n.startsWith('data-'))), inert: Boolean(g && g.hasAttribute('inert') && getComputedStyle(g).pointerEvents === 'none'),
      anim: g ? getComputedStyle(g).animationName : '', liveGone: !window.__live('.bs-context-menu'), goneLater: false }
    await new Promise((r) => setTimeout(r, 250))
    out.goneLater = !document.querySelector('.bs-motion-ghost')
    return out
  })()`)
}

const median = (xs: number[]): number => {
  const s = [...xs].sort((p, q) => p - q)
  return s.length === 0 ? NaN : s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2
}

interface Timing { clickable: number[]; frames: number[]; rest: number[]; closeRest: number[] }
// in the page: open, measure the first frame (clickable) and rest (no animation left), close, measure until no ghost is left. 10 rounds.
const TIMING = (kind: 'menu' | 'dialog' | 'toast'): string => `(async () => {
  const out = { clickable: [], frames: [], rest: [], closeRest: [] }
  const settle = async (el, t0) => { while (el.isConnected && el.getAnimations({ subtree: true }).some((x) => x.playState === 'running')) await window.__frame(); return performance.now() - t0 }
  for (let i = 0; i < 10; i++) {
    let el = null, target = null
    const t0 = performance.now()
    if (${JSON.stringify(kind)} === 'menu') window.__rightClickRow()
    if (${JSON.stringify(kind)} === 'dialog') document.querySelector('button[aria-label="Settings"]').click()
    if (${JSON.stringify(kind)} === 'toast') { const host = document.querySelector('.bs-toast-host'); const t = document.createElement('div'); t.className = 'bs-toast'; t.innerHTML = '<span>Timing</span><button type="button" class="bs-btn bs-btn--quiet bs-btn--sm">Undo</button>'; host.appendChild(t) }
    let frames = 0, appeared = -1
    for (;;) {
      await window.__frame(); frames++
      el = ${JSON.stringify(kind)} === 'menu' ? window.__live('.bs-context-menu') : ${JSON.stringify(kind)} === 'dialog' ? window.__live('.bs-settings-modal') : window.__live('.bs-toast')
      if (el && appeared < 0) appeared = frames
      target = el && el.querySelector('button')
      if (target) { const r = target.getBoundingClientRect(); const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); if (at === target || target.contains(at)) break }
      if (frames > 30) break
    }
    out.frames.push(appeared < 0 ? 99 : frames - appeared); out.clickable.push(performance.now() - t0)
    out.rest.push(el ? await settle(el, t0) : NaN)
    const t1 = performance.now()
    if (${JSON.stringify(kind)} === 'menu') window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    if (${JSON.stringify(kind)} === 'dialog') document.querySelector('.bs-modal-overlay').click()
    if (${JSON.stringify(kind)} === 'toast') el && el.remove()
    await window.__frame()
    while (document.querySelector('.bs-motion-ghost')) await window.__frame()
    out.closeRest.push(performance.now() - t1)
    await new Promise((r) => setTimeout(r, 120))
  }
  return out
})()`

async function chooseMotion(a: RealApp, label: string): Promise<boolean> {
  const opened = await showSettingsPage(a, 'Appearance')
  const ok = opened && (await a.clickEl(`(l) => (l.textContent || '').trim() === ${JSON.stringify(label)}`, '[data-settings-row="motion"] label'))
  await a.js(`document.querySelector('.bs-modal-overlay')?.click()`)
  await a.sleep(400)
  return ok
}

async function openFigure(a: RealApp, title: string): Promise<boolean> {
  await tab(a, 'My Figures')
  await a.sleep(800)
  await a.js(`(() => { const r = [...document.querySelectorAll('.bs-panel-list-row')].find((x) => (x.textContent || '').includes(${JSON.stringify(title)})); if (!r) return false; r.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); r.click(); r.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); return true })()`)
  return a.waitFor(`document.querySelector('.bs-figure-grid-canvas') && document.querySelector('.bs-figure-grid-canvas').dataset.rowCenters`, 8000)
}

interface CellAt { x: number; y: number }
// the canvas position of the chart figure's crop cell (from the figure's own data and the canvas's header centres)
async function cropCellCenter(a: RealApp, panelId: string): Promise<CellAt | null> {
  return a.js(`(async () => {
    const c = await window.api.figurePanels.get(${JSON.stringify(panelId)})
    if (!c) return null
    const rows = [...c.rows].sort((p, q) => p.row_order - q.row_order)
    const cells = c.cells || Object.values(c.cellsByRow || {}).flat()
    const crop = cells.find((x) => x.content_type === 'crop')
    if (!crop) return null
    const rowIndex = rows.findIndex((r) => r.id === crop.row_id)
    const canvas = document.querySelector('.bs-figure-grid-canvas')
    const box = canvas.getBoundingClientRect()
    const cols = canvas.dataset.columnCenters.split(',').map(Number), rws = canvas.dataset.rowCenters.split(',').map(Number)
    if (rowIndex < 0 || cols[crop.column_start] === undefined) return null
    return { x: box.left + cols[crop.column_start], y: box.top + rws[rowIndex] }
  })()`)
}

async function press(a: RealApp, x: number, y: number): Promise<void> {
  const wc = a.win.webContents
  wc.sendInputEvent({ type: 'mouseDown', x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 })
  wc.sendInputEvent({ type: 'mouseUp', x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 })
  await a.sleep(300)
}
async function key(a: RealApp, keyCode: string): Promise<void> {
  a.win.webContents.sendInputEvent({ type: 'keyDown', keyCode })
  a.win.webContents.sendInputEvent({ type: 'keyUp', keyCode })
  await a.sleep(500)
}

interface Rec { kind: string; at: number; left: number; top: number; width: number; height: number; anim: string; dur: string; pe: string }
const takeRec = (a: RealApp): Promise<Rec[]> => a.js<Rec[]>(`(() => { const r = window.__rec; window.__rec = []; return r })()`)

async function addRowAndUndo(a: RealApp, panelId: string, motion: 'full' | 'off'): Promise<void> {
  await takeRec(a)
  const before = await a.js<string>(`document.querySelector('.bs-figure-grid-canvas').dataset.rowCenters`)
  check(await a.clickEl(`b => b.getAttribute('aria-label') === 'Add row'`, '.bs-figure-grid-toolbar-btn') /* Prompt 287 (I-19): + Row is an icon button named Add row */, `${motion}: + Row can be pressed`)
  await a.sleep(700)
  const after = await a.js<string>(`document.querySelector('.bs-figure-grid-canvas').dataset.rowCenters`)
  const centres = after.split(',').map(Number)
  check(centres.length === before.split(',').length + 1, `${motion}: + Row added a row (${before.split(',').length} -> ${centres.length})`)
  const canvasBox = await a.js<{ left: number; top: number }>(`(() => { const r = document.querySelector('.bs-figure-grid-canvas').getBoundingClientRect(); return { left: r.left, top: r.top } })()`)
  let veils = (await takeRec(a)).filter((r) => r.kind === 'veil')
  if (motion === 'full') {
    const lastY = canvasBox.top + centres[centres.length - 1]
    const v = veils.find((r) => r.top <= lastY && lastY <= r.top + r.height)
    check(veils.length >= 1 && v !== undefined, `full: the new row flashes (a veil over its band; ${veils.length} veil(s))`, JSON.stringify(veils.slice(0, 2)))
    if (v) check(v.anim === 'bs-fade-out' && v.dur === '0.6s' && v.pe === 'none', `full: the veil fades out over 600 ms and takes no press (${v.anim} ${v.dur} ${v.pe})`)
    check(await a.js<boolean>(`!document.querySelector('.bs-motion-flash-veil')`), 'full: the veil is gone after the fade (700 ms)')
  } else check(veils.length === 0, `off: + Row draws no veil (${veils.length})`)
  // Delete on the crop cell, then Undo: the cell that the undo changes flashes
  const cell = await cropCellCenter(a, panelId)
  check(cell !== null, `${motion}: the figure's crop cell is found on the canvas`)
  if (!cell) return
  await press(a, cell.x, cell.y)
  await key(a, 'Delete')
  const cleared = await a.js<boolean>(`window.api.figurePanels.get(${JSON.stringify(panelId)}).then((c) => !c.cells.some((x) => x.content_type === 'crop'))`)
  const dbgAt = await a.js<string>(`(() => { const e = document.elementFromPoint(${cell.x}, ${cell.y}); const f = document.activeElement; return (e ? e.className : 'none') + ' / focus ' + (f ? f.tagName + '.' + f.className : 'none') })()`)
  check(cleared, `${motion}: Delete cleared the crop cell`, dbgAt)
  await takeRec(a)
  check(await a.clickEl(`b => b.getAttribute('aria-label') === 'Undo'`, '.bs-topbar [aria-label="Undo"]'), `${motion}: Undo can be pressed`)
  await a.sleep(500)
  veils = (await takeRec(a)).filter((r) => r.kind === 'veil')
  if (motion === 'full') {
    const hit = veils.find((r) => r.left <= cell.x && cell.x <= r.left + r.width && r.top <= cell.y && cell.y <= r.top + r.height)
    check(hit !== undefined, `full: after Undo the restored crop cell flashes (${veils.length} veil(s))`, JSON.stringify(veils.slice(0, 3)))
  } else check(veils.length === 0, `off: Undo draws no veil (${veils.length})`)
}

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  const fixture = await buildFixture(root)
  const a = await launchRealApp(root)
  if (a.win.isMaximized()) a.win.unmaximize()
  await a.size(1280, 800)
  const dbg = a.win.webContents.debugger
  if (!dbg.isAttached()) dbg.attach('1.3')
  await dbg.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] })
  await a.js(HELPERS)
  check((await a.js<string>(`document.documentElement.dataset.motion`)) === 'full', 'Follow Windows, no OS preference: full motion')

  log.push('1. menus from their trigger, clickable at once, closing with a fade')
  await tab(a, 'Import and Label')
  check(await a.waitFor(`document.querySelector('.bs-tree-row')`), 'the image browser lists the library')
  const p = await a.js<{ x: number; y: number } | null>(`window.__rightClickRow()`)
  const ctx = await a.js<MenuLook>(MENU_LOOK('.bs-context-menu', String(p?.x ?? 0), String(p?.y ?? 0)))
  check(ctx.found, 'a right-click menu opens')
  check(ctx.origin !== '' && ctx.origin === ctx.expected && ctx.computed === ctx.origin.split(' ').map((n) => `${n}px`).join(' '), `the right-click menu grows from the pointer (origin ${ctx.origin}, expected ${ctx.expected}, computed ${ctx.computed})`)
  check(ctx.anims.includes('bs-menu-in'), `it plays bs-menu-in (${ctx.anims.join(', ') || 'none'})`)
  check(ctx.hit, 'its first entry takes a press in the first frame (nothing waits for the animation)')
  const closed = await closeMenu(a)
  check(closed.liveGone && closed.ghost && closed.anim === 'bs-fade-out', `Escape: the menu is gone at once and a fading ghost is left (${JSON.stringify(closed)})`)
  check(closed.stripped && closed.inert, 'the ghost has no role, id or data attributes and takes no press')
  check(closed.goneLater, 'the ghost is gone within 250 ms')

  check(await openFigure(a, 'Figure 2 - Quantification'), 'the chart figure opens in My Figures')
  // End-295 fix: the toolbar can still be settling just after the figure opens (on a loaded machine the Finish arrow moved 8 px after the press, so the menu,
  // right-aligned to it, moved too and its origin no longer matched); wait until the arrow stands still before pressing it
  const ARROW_X = `(() => { const b = document.querySelector('.bs-figure-grid-finish-arrow'); return b ? Math.round(b.getBoundingClientRect().x * 10) / 10 : -1 })()`
  const firstX = await a.js<number>(ARROW_X)
  let lastX = firstX
  for (let i = 0; i < 20; i++) {
    await a.sleep(150)
    const x = await a.js<number>(ARROW_X)
    if (x === lastX && i > 0) break
    lastX = x
  }
  if (lastX !== firstX) log.push(`  note: the Finish arrow moved after the figure opened (${firstX} -> ${lastX})`)
  const arrow = await a.js<{ x: number; y: number } | null>(`(() => { const b = document.querySelector('.bs-figure-grid-finish-arrow'); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
  if (arrow) {
    a.win.webContents.sendInputEvent({ type: 'mouseDown', x: Math.round(arrow.x), y: Math.round(arrow.y), button: 'left', clickCount: 1 })
    a.win.webContents.sendInputEvent({ type: 'mouseUp', x: Math.round(arrow.x), y: Math.round(arrow.y), button: 'left', clickCount: 1 })
  }
  await a.sleep(60)
  // Prompt 284: the pointer the app saw is the rounded point sendInputEvent was given, so the expected origin is worked out from that same point (the unrounded
  // centre was half a pixel off once the menu's width changed, K-12)
  const fin = await a.js<MenuLook>(MENU_LOOK('.bs-figure-grid-toolbar-popover', String(Math.round(arrow?.x ?? 0)), String(Math.round(arrow?.y ?? 0))))
  check(fin.found && fin.origin === fin.expected && fin.origin !== '0 0', `Finish ▾ grows from its arrow (origin ${fin.origin}, expected ${fin.expected})`)
  // a pinned Finish ▾ closes by its arrow again
  if (arrow) await press(a, arrow.x, arrow.y)
  check(!(await a.js<boolean>(`Boolean(window.__live('.bs-figure-grid-toolbar-popover'))`)), 'Finish ▾ closes again from its arrow')
  await a.hover(8, 790) // the pointer leaves the arrow (a hover would open the menu again)

  log.push('2. timings (10 rounds each)')
  await tab(a, 'Import and Label')
  for (const kind of ['menu', 'dialog', 'toast'] as const) {
    const t = await a.js<Timing>(TIMING(kind))
    const sameFrame = t.frames.every((f) => f === 0)
    log.push(`  timing ${kind}: click -> clickable median ${median(t.clickable).toFixed(1)} ms (frames from appearing to clickable ${t.frames.join(',')}), -> rest median ${median(t.rest).toFixed(1)} ms, close -> rest median ${median(t.closeRest).toFixed(1)} ms`)
    check(sameFrame, `${kind}: clickable in the frame it first appears, in all 10 rounds (${t.frames.join(',')})`)
    const restLimit = kind === 'menu' ? 120 : 160
    check(median(t.rest) <= restLimit + 50, `${kind}: at rest within its duration (${restLimit} ms) plus a few frames (median ${median(t.rest).toFixed(1)} ms)`)
  }

  log.push('3. Copy confirms in place')
  await a.js(`(() => { (${ROW('Phospho-ERK 20 min')}).click() })()`)
  check(await a.waitFor(`document.querySelector('.bs-crop-overlay-canvas') && document.querySelector('.bs-crop-overlay-canvas').offsetParent`, 8000), 'the Phospho image is open')
  await a.js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', code: 'Digit1', altKey: true, bubbles: true }))`)
  const enabled = await a.waitFor(`document.querySelector('.bs-quant-table-strip__copy-all') && !document.querySelector('.bs-quant-table-strip__copy-all').disabled`, 8000)
  check(enabled, 'Quantify shows the table with `Copy table`')
  if (enabled) {
    await a.js(`(() => { window.__copiedText = null; Object.defineProperty(navigator, 'clipboard', { value: { writeText: (t) => { window.__copiedText = t; return Promise.resolve() } }, configurable: true }); return true })()`)
    const r = await a.js<{ before: string; after: string; w0: number; w1: number; copied: boolean }>(`(async () => {
      const b = document.querySelector('.bs-quant-table-strip__copy-all')
      const before = b.textContent.trim(), w0 = b.getBoundingClientRect().width
      b.click()
      await new Promise((r) => setTimeout(r, 120))
      return { before, after: b.textContent.trim(), w0, w1: b.getBoundingClientRect().width, copied: typeof window.__copiedText === 'string' && window.__copiedText.length > 0 }
    })()`)
    check(r.before === 'Copy table' && r.after === 'Copied' && r.copied, `Copy table reads Copied after the copy (${r.before} -> ${r.after}, copied ${r.copied})`)
    check(Math.abs(r.w0 - r.w1) < 0.5, `the button keeps its width (${r.w0.toFixed(1)} -> ${r.w1.toFixed(1)} px)`)
    await a.sleep(1600)
    check((await a.js<string>(`document.querySelector('.bs-quant-table-strip__copy-all').textContent.trim()`)) === 'Copy table', 'after 1.5 s it reads Copy table again')
  }
  await a.js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', code: 'Digit1', altKey: true, bubbles: true }))`)
  await a.sleep(400)

  log.push('4. added and undone items flash')
  check(await openFigure(a, 'Figure 2 - Quantification'), 'the chart figure is open')
  await addRowAndUndo(a, fixture.figures.chart, 'full')

  log.push('5. Motion Off: none of it animates')
  check(await chooseMotion(a, 'Off'), 'Motion Off can be chosen')
  check((await a.js<string>(`document.documentElement.dataset.motion`)) === 'off', 'Off is applied')
  await tab(a, 'Import and Label')
  await a.js(`window.__rec = []`)
  const pOff = await a.js<{ x: number; y: number } | null>(`window.__rightClickRow()`)
  const ctxOff = await a.js<MenuLook>(MENU_LOOK('.bs-context-menu', String(pOff?.x ?? 0), String(pOff?.y ?? 0)))
  check(ctxOff.found && ctxOff.anims.length === 0 && ctxOff.hit, `Off: the menu opens with no animation and takes a press at once (${ctxOff.anims.join(', ') || 'none'})`)
  const closedOff = await closeMenu(a)
  check(closedOff.liveGone && !closedOff.ghost, `Off: closing leaves no ghost (${JSON.stringify(closedOff)})`)
  const dlg = await a.js<{ anims: string[] }>(`(async () => { document.querySelector('button[aria-label="Settings"]').click(); await window.__frame(); await window.__frame(); const o = document.querySelector('.bs-modal-overlay'); const out = { anims: o ? o.getAnimations({ subtree: true }).map((x) => x.animationName) : ['(no dialog)'] }; o && o.click(); await window.__frame(); return out })()`)
  check(dlg.anims.length === 0, `Off: Settings opens with no animation (${dlg.anims.join(', ') || 'none'})`)
  check(await a.js<boolean>(`!document.querySelector('.bs-motion-ghost')`), 'Off: closing the dialog leaves no ghost')
  check(await openFigure(a, 'Figure 2 - Quantification'), 'the chart figure is open again')
  await addRowAndUndo(a, fixture.figures.chart, 'off')
  check(await chooseMotion(a, 'Follow Windows'), 'Motion back to Follow Windows')
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-motion-in-place: all checks passed' : `verify-motion-in-place: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
