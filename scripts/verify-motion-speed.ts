// Prompt 338 (spec Rev 354 AS-2..AS-6) - the four motions that explain a change, at Slow, in the REAL built app on a synthetic library in a temp folder:
//   1. changing tab: the new page comes from the side its tab is on, over the old one (inert); a real click on the moving page works; quick repeats leave nothing behind and go
//      on from where the pages are;
//   2. a menu closed at Relaxed and at Slow, open or still opening, leaves no ghost behind, and one closed while opening fades from the opacity it had;
//   3. a crop drawn and saved flies from the image to the Crop section, while a click works at once; none when the section is closed, for a paste, for Undo / Redo or for a crop
//      made by a script; the next one replaces it;
//   4. Auto contrast: the numbers are set at once, the handles glide; a press on a handle during the glide takes it at its real place;
//   5. exporting: the line, then the tick and `Exported` for 1.5 s, only when the file is there; nothing after a cancelled or a failed export; the button keeps its width;
//   6. Reduced and Off: no movement at all, `Exported` still shows; the exported PNG is the same at Slow and at Off.
// Needs `npm run build` first.   npm run verify -- --lane 338 --only motion-speed --timeout 300        BS_SHOTS=<folder> writes screenshots of the setting and the motions
import { app, dialog } from 'electron'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, launchRealApp, prepareRealApp, showSettingsPage, type RealApp } from './helpers/realApp'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-338-speed-'))
process.env['BS_ANIMATION_SPEED'] = 'slow'
prepareRealApp(path.join(root, 'ud-normal'))

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string, detail = ''): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${!cond && detail ? `: ${detail}` : ''}`)
  if (!cond) failures++
}
const SHOTS = process.env['BS_SHOTS']
const shot = async (a: RealApp, name: string): Promise<void> => {
  if (!SHOTS) return
  fs.mkdirSync(SHOTS, { recursive: true })
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), (await a.win.webContents.capturePage()).toPNG())
}

const LEFTOVER = `[...document.querySelectorAll('.bs-motion-ghost, .bs-crop-fly, .bs-export-outline, [data-tab-slide], [inert]')].map((e) => String(e.className.baseVal ?? e.className))`
const leftover = (a: RealApp): Promise<string[]> => a.js<string[]>(LEFTOVER)
const clickTab = (a: RealApp, id: string): Promise<boolean> => a.js<boolean>(`(() => { document.querySelector('.bs-topbar-tab[data-tab="${id}"]').click(); return true })()`)
function mouse(a: RealApp, type: 'mouseDown' | 'mouseUp' | 'mouseMove', x: number, y: number): void {
  a.win.webContents.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), ...(type === 'mouseMove' ? {} : { button: 'left' as const, clickCount: 1 }) })
}
async function press(a: RealApp, x: number, y: number): Promise<void> {
  mouse(a, 'mouseMove', x, y)
  mouse(a, 'mouseDown', x, y)
  mouse(a, 'mouseUp', x, y)
}
async function setSetting(a: RealApp, row: 'motion' | 'animation-speed', label: string): Promise<void> {
  await showSettingsPage(a, 'Appearance')
  check(await a.clickEl(`(l) => (l.textContent || '').trim() === ${JSON.stringify(label)}`, `[data-settings-row="${row}"] label`), `${row}: ${label} chosen`)
  await a.js(`document.querySelector('.bs-modal-overlay')?.click()`)
  await a.sleep(500)
}

interface Page { slide: string; left: number; opacity: number; display: string; inert: boolean }
const page = (a: RealApp, id: string): Promise<Page> =>
  a.js<Page>(`(() => { const e = document.querySelector('[data-tab-page="${id}"]'); const s = getComputedStyle(e); return { slide: e.dataset.tabSlide || '', left: e.getBoundingClientRect().left, opacity: Number(s.opacity), display: s.display, inert: e.hasAttribute('inert') } })()`)

async function tabs(a: RealApp): Promise<void> {
  log.push('1. changing tab at Slow')
  await clickTab(a, 'uploadAndLabel')
  await a.sleep(1500)
  await a.js(`document.querySelector('.bs-topbar-tab[data-tab="myFigures"]').click()`)
  const now = await page(a, 'myFigures')
  const old = await page(a, 'uploadAndLabel')
  check(now.slide === 'in' && now.left > 100 && now.display === 'flex', `Assemble is open and comes from the right (${JSON.stringify(now)})`)
  check(old.slide === 'out' && old.inert && old.display === 'flex', `Prepare is still drawn under it, inert (${JSON.stringify(old)})`)
  await a.sleep(150)
  await shot(a, 'tab-moving')
  // a real click on something of the new page while it moves
  const at = await a.js<{ x: number; y: number; moving: boolean } | null>(`(() => { const e = document.querySelector('.bs-panel-list-row'); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + 40, y: r.top + r.height / 2, moving: document.querySelector('[data-tab-slide="in"]') !== null } })()`)
  if (at) await press(a, at.x, at.y)
  await a.sleep(80)
  const picked = await a.js<{ selected: boolean; moving: boolean }>(`({ selected: document.querySelector('.bs-panel-list-row--selected, .bs-panel-list-row--open') !== null, moving: document.querySelector('[data-tab-slide="in"]') !== null })`)
  check(at !== null && at.moving && picked.selected && picked.moving, `a click on a row of the moving page selects it before the movement ends (${JSON.stringify(picked)})`)
  // back in the middle: both go on from where they are
  const mid = await page(a, 'uploadAndLabel')
  await clickTab(a, 'uploadAndLabel')
  const back = await page(a, 'uploadAndLabel')
  check(back.slide === 'in' && Math.abs(back.left - mid.left) < 60 && Math.abs(back.opacity - mid.opacity) < 0.2 && !back.inert, `going back at once goes on from there (left ${mid.left.toFixed(0)} -> ${back.left.toFixed(0)}, opacity ${mid.opacity.toFixed(2)} -> ${back.opacity.toFixed(2)})`)
  for (const id of ['gallery', 'myFigures', 'gallery', 'uploadAndLabel', 'gallery', 'uploadAndLabel']) {
    await clickTab(a, id)
    await a.sleep(60)
  }
  const last = await page(a, 'uploadAndLabel')
  check(last.slide === 'in' && last.display === 'flex', 'after six quick changes Prepare is the open page')
  await a.sleep(1500)
  const done = await Promise.all(['uploadAndLabel', 'myFigures', 'gallery'].map((id) => page(a, id)))
  check(done.map((p) => p.display).join() === 'flex,none,none' && done[0].left === 0 && done[0].opacity === 1 && (await leftover(a)).length === 0, `nothing is left behind (${JSON.stringify(done)})`, (await leftover(a)).join())
  await clickTab(a, 'gallery')
  await a.sleep(1500)
  await clickTab(a, 'uploadAndLabel')
  check((await page(a, 'uploadAndLabel')).left < -100, 'from Gallery, Prepare comes from the left')
  await a.sleep(1500)
}

const RIGHT_CLICK = `(() => { const row = document.querySelector('.bs-tree-row'); const r = row.getBoundingClientRect(); row.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: r.left + 20, clientY: r.top + 5, button: 2 })); row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 20, clientY: r.top + 5, button: 2 })) })()`
const ESCAPE = `window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`
async function ghosts(a: RealApp, speed: string, exitMs: number): Promise<void> {
  const r = await a.js<{ early: number; from: number; full: number; ghost: boolean; gone: boolean; live: boolean }>(`(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms))
    const frame = () => new Promise((r) => requestAnimationFrame(r))
    const open = async () => { ${RIGHT_CLICK}; const t0 = performance.now(); while (!document.querySelector('.bs-context-menu:not(.bs-motion-ghost)') && performance.now() - t0 < 1500) await frame() }
    await open()
    await wait(50)
    const early = Number(getComputedStyle(document.querySelector('.bs-context-menu')).opacity)
    ${ESCAPE}
    await frame()
    const g = document.querySelector('.bs-motion-ghost')
    const from = g ? Number(getComputedStyle(g).opacity) : -1
    await wait(${exitMs + 200})
    const goneEarly = !document.querySelector('.bs-motion-ghost')
    await open()
    await wait(900)
    const full = Number(getComputedStyle(document.querySelector('.bs-context-menu')).opacity)
    ${ESCAPE}
    await frame()
    const ghost = document.querySelector('.bs-motion-ghost') !== null
    const live = document.querySelector('.bs-context-menu:not(.bs-motion-ghost)') !== null
    await wait(${exitMs + 200})
    return { early, from, full, ghost, live, gone: goneEarly && !document.querySelector('.bs-motion-ghost, .bs-context-menu') }
  })()`)
  check(r.early < 0.95 && r.from > 0 && Math.abs(r.from - r.early) < 0.3 && r.from < 0.98, `${speed}: a menu closed while it opens fades from the opacity it had (${r.early.toFixed(2)} -> ${r.from.toFixed(2)})`)
  check(r.full === 1 && r.ghost && !r.live && r.gone, `${speed}: a closed menu fades out and leaves no ghost behind (${JSON.stringify(r)})`)
}

const flying = (a: RealApp): Promise<number> => a.js<number>(`document.querySelectorAll('.bs-crop-fly').length`)
const cropCount = (a: RealApp): Promise<number> => a.js<number>(`window.api.cropBrowser.list(0, 500, [], '').then((r) => r.total)`)
async function chooseRectangle(a: RealApp): Promise<void> {
  await a.js(`document.querySelector('[data-tutorial="crop-tool"] .bs-tool-picker__more').click()`)
  await a.sleep(200)
  check(await a.clickEl(`(b) => (b.textContent || '').includes('Rectangle')`, '.bs-tool-picker__list button, .bs-tool-picker__list [role^="menuitem"]'), 'Crop > Rectangle chosen')
}
async function drawCrop(a: RealApp, from: [number, number], to: [number, number]): Promise<void> {
  const box = await a.js<{ x: number; y: number; w: number; h: number }>(`(() => { const r = document.querySelector('.bs-image-canvas').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height } })()`)
  const at = (p: [number, number]): [number, number] => [box.x + p[0] * box.w, box.y + p[1] * box.h]
  // a frame between the events, as a hand gives them
  mouse(a, 'mouseMove', ...at(from))
  await a.sleep(30)
  mouse(a, 'mouseDown', ...at(from))
  await a.sleep(30)
  mouse(a, 'mouseMove', ...at([(from[0] + to[0]) / 2, (from[1] + to[1]) / 2]))
  await a.sleep(30)
  mouse(a, 'mouseMove', ...at(to))
  await a.sleep(30)
  mouse(a, 'mouseUp', ...at(to))
}
async function crops(a: RealApp): Promise<void> {
  log.push('3. saving a crop at Slow')
  await a.js(`[...document.querySelectorAll('.bs-tree-row')].find((r) => (r.textContent || '').includes('Actin loading')).click()`)
  check(await a.waitFor(`document.querySelector('.bs-image-canvas') && document.querySelector('.bs-image-canvas').width > 100 && document.querySelector('.bs-display-histogram')`, 8000), 'the image is open')
  await a.sleep(800)
  const before = await cropCount(a)
  await chooseRectangle(a)
  await drawCrop(a, [0.1, 0.05], [0.5, 0.2])
  const flew = await a.waitFor(`document.querySelector('.bs-crop-fly')`, 3000)
  if (!flew) await shot(a, 'crop-no-flight')
  check(flew, 'the saved crop flies')
  check((await cropCount(a)) === before + 1, 'it is in the library while its picture still flies')
  const path0 = await a.js<{ first: { l: number; t: number; w: number }; target: { l: number; t: number; b: number; r: number }; pe: string; drawn: boolean }>(`(async () => {
    const f = document.querySelector('.bs-crop-fly'); const r = f.getBoundingClientRect(); const c = f.querySelector('canvas'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
    const t = document.querySelector('[data-crop-section]').closest('.bs-crop-card-section').getBoundingClientRect()
    return { first: { l: r.left, t: r.top, w: r.width }, target: { l: t.left, t: t.top, b: t.bottom, r: t.right }, pe: getComputedStyle(f).pointerEvents, drawn: d.some((v, i) => i % 4 === 3 && v === 255) }
  })()`)
  check(path0.pe === 'none' && path0.drawn, 'the picture shows the crop and takes no press')
  // a click during the flight: the Notes field takes the focus and the typing
  const typed = await a.js<{ flies: boolean; focused: boolean }>(`(() => { const n = document.querySelector('.bs-crop-card-notes'); n.focus(); return { flies: document.querySelector('.bs-crop-fly') !== null, focused: document.activeElement === n } })()`)
  await a.win.webContents.insertText('typed in flight')
  const note = await a.js<{ text: string; flies: boolean }>(`({ text: document.querySelector('.bs-crop-card-notes').value, flies: document.querySelector('.bs-crop-fly') !== null })`)
  check(typed.focused && typed.flies && note.text === 'typed in flight' && note.flies, `the crop's own fields work during the flight (${JSON.stringify(note)})`)
  await a.sleep(550)
  await shot(a, 'crop-flying')
  const end = await a.js<{ l: number; t: number; b: number; r: number } | null>(`(async () => { let last = null; for (;;) { const f = document.querySelector('.bs-crop-fly'); if (!f) return last; const r = f.getBoundingClientRect(); last = { l: r.left, t: r.top, b: r.bottom, r: r.right }; await new Promise((q) => requestAnimationFrame(q)) } })()`)
  check(end !== null && end.l >= path0.target.l - 4 && end.r <= path0.target.r + 4 && Math.abs(end.t - path0.target.t) < 6, `it lands at the top of the Crop section (${JSON.stringify(end)} in ${JSON.stringify(path0.target)})`)
  // two in a row: one picture at a time, none left
  await chooseRectangle(a)
  await drawCrop(a, [0.05, 0.82], [0.3, 0.95])
  await a.waitFor(`document.querySelector('.bs-crop-fly')`, 3000)
  await chooseRectangle(a)
  await drawCrop(a, [0.35, 0.82], [0.6, 0.95])
  await a.sleep(400)
  check((await cropCount(a)) === before + 3 && (await flying(a)) === 1, `a crop drawn during a flight is saved and replaces it (${await cropCount(a)} crops, ${await flying(a)} flying)`)
  await a.sleep(2200)
  check((await leftover(a)).length === 0, 'nothing is left behind', (await leftover(a)).join())
  // not by the user's drawing: Undo / Redo, paste, a script
  await a.js(`window.__flew = 0; new MutationObserver((l) => { for (const m of l) for (const n of m.addedNodes) if (n instanceof HTMLElement && n.classList.contains('bs-crop-fly')) window.__flew++ }).observe(document.body, { childList: true }); true`)
  await a.clickEl(`(b) => b.getAttribute('aria-label') === 'Undo'`, '.bs-topbar [aria-label="Undo"]')
  await a.clickEl(`(b) => b.getAttribute('aria-label') === 'Redo'`, '.bs-topbar [aria-label="Redo"]')
  await a.js(`window.api.cropBrowser.list(0, 1, [], '').then(async (r) => { const image = await window.api.cropBrowser.locateSourceImage(r.items[0].annotationId); return window.api.annotations.create({ imageId: image, targetImageIds: [image], tool: 'rectangle', geometry: { x: 5, y: 5, width: 60, height: 30, rotationDeg: 0 } }) })`)
  await a.sleep(1200)
  check((await a.js<number>(`window.__flew`)) === 0, 'Undo, Redo and a crop made by a script do not fly')
  // the pane closed: nothing flies
  await a.js(`document.querySelector('[aria-label="Collapse Inspector"]').click()`)
  await a.sleep(1000)
  const n = await cropCount(a)
  await chooseRectangle(a)
  await drawCrop(a, [0.65, 0.82], [0.95, 0.95])
  await a.sleep(1000)
  check((await cropCount(a)) === n + 1 && (await a.js<number>(`window.__flew`)) === 0, 'with the Inspector closed the crop is saved and nothing flies')
  await a.js(`document.querySelector('[aria-label="Expand Inspector"]').click()`)
  await a.sleep(1500)
}

// a Max typed by hand: the start of each glide (typing itself never glides)
const TYPE_MAX = `(() => { const f = document.querySelector('[aria-label="Max"]'); f.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(f, '120'); f.dispatchEvent(new Event('input', { bubbles: true })); f.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); f.blur(); return true })()`
const HANDLES = `(() => { const h = (k) => { const r = document.querySelector('.bs-display-histogram__handle--' + k + ' .bs-display-histogram__glyph').getBoundingClientRect(); return k === 'min' ? r.right : r.left }; return { min: h('min'), max: h('max'), minField: document.querySelector('[aria-label="Min"]').value, maxField: document.querySelector('[aria-label="Max"]').value } })()`
interface Handles { min: number; max: number; minField: string; maxField: string }
async function contrast(a: RealApp): Promise<void> {
  log.push('4. Auto contrast at Slow')
  await a.js(`document.querySelector('.bs-inspector-stack').scrollTop = 0`)
  const canvasSum = `(() => { const c = document.querySelector('.bs-image-canvas'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i]; return s })()`
  await a.js(TYPE_MAX)
  await a.sleep(1500)
  const start = await a.js<Handles>(HANDLES)
  const sum0 = await a.js<number>(canvasSum)
  const autoClick = `document.querySelector('.bs-display-auto__main').click()`
  await a.js(autoClick)
  await a.sleep(120)
  const mid = await a.js<Handles>(HANDLES)
  const sum1 = await a.js<number>(canvasSum)
  await shot(a, 'auto-gliding')
  await a.sleep(1300)
  const end = await a.js<Handles>(HANDLES)
  const sum2 = await a.js<number>(canvasSum)
  check(mid.minField === end.minField && mid.maxField === end.maxField && end.maxField !== start.maxField, `Auto sets the numbers at once (Max ${start.maxField} -> ${mid.maxField})`)
  check(sum1 === sum2 && sum1 !== sum0, 'the image changes at once')
  const moved = Math.abs(end.max - start.max)
  check(moved > 8 && Math.abs(mid.max - start.max) > 0.5 && Math.abs(end.max - mid.max) > 0.5, `the Max handle glides (${start.max.toFixed(1)} -> ${mid.max.toFixed(1)} -> ${end.max.toFixed(1)})`)
  // again, and a press on the handle's real place while it still glides: the drag starts there at once
  await a.js(TYPE_MAX)
  await a.sleep(1000)
  await a.js(autoClick)
  await a.sleep(60)
  const y = await a.js<number>(`(() => { const r = document.querySelector('.bs-display-histogram__handle--max .bs-display-histogram__glyph').getBoundingClientRect(); return r.top + r.height / 2 })()`)
  mouse(a, 'mouseMove', end.max + 4, y)
  mouse(a, 'mouseDown', end.max + 4, y)
  mouse(a, 'mouseMove', end.max - 16, y)
  await a.sleep(80)
  const dragged = await a.js<Handles>(HANDLES)
  mouse(a, 'mouseUp', end.max - 16, y)
  check(Math.abs(dragged.max - (end.max - 20)) < 3 && dragged.maxField !== end.maxField, `a press during the glide takes the handle at its real place and it follows the pointer (${end.max.toFixed(1)} -> ${dragged.max.toFixed(1)})`)
  await a.sleep(1200)
  await a.js(`(async () => { for (let i = 0; i < 5; i++) { ${TYPE_MAX}; await new Promise((r) => setTimeout(r, 60)); ${autoClick}; await new Promise((r) => setTimeout(r, 60)) } })()`)
  await a.sleep(1400)
  const rest = await a.js<Handles>(HANDLES)
  check(Math.abs(rest.max - end.max) < 1 && rest.maxField === end.maxField, `five quick changes and Auto end at the right place (${rest.max.toFixed(1)})`)
}

const BUTTON = `(() => { const b = document.querySelector('.bs-figure-grid-finish-main'); return { text: b.textContent.trim(), w: Math.round(b.getBoundingClientRect().width * 10) / 10, tick: b.querySelector('.bs-exported-tick') !== null, line: document.querySelector('.bs-export-outline') !== null } })()`
interface Button { text: string; w: number; tick: boolean; line: boolean }
// watches the button and the line for `ms` from now (every frame)
const watch = (ms: number): string => `(async () => { const out = []; const t0 = performance.now(); while (performance.now() - t0 < ${ms}) { const s = JSON.stringify(${BUTTON}); if (out[out.length - 1]?.s !== s) out.push({ s, at: Math.round(performance.now() - t0) }); await new Promise((r) => requestAnimationFrame(r)) } return out.map((o) => ({ ...JSON.parse(o.s), at: o.at })) })()`
type Seen = Button & { at: number }
const pixels = async (file: string): Promise<string> => createHash('sha256').update(await sharp(file).ensureAlpha().raw().toBuffer()).digest('hex')

// the arrow keeps `pinned` after an entry was chosen (as before Prompt 338), so without a pointer over it the next click may only unpin it
async function openFinish(a: RealApp): Promise<void> {
  const entry = `document.querySelector('[data-finish-entry="saveElsewhere"]')`
  for (let i = 0; i < 2; i++) {
    await a.js(`document.querySelector('.bs-figure-grid-finish-arrow').click()`)
    if (await a.waitFor(entry, 1000)) return a.sleep(100)
  }
}

async function exporting(a: RealApp): Promise<string> {
  log.push('5. exporting a figure at Slow')
  await clickTab(a, 'myFigures')
  await a.sleep(1500)
  await a.js(`(() => { const r = [...document.querySelectorAll('.bs-tree-cell--name')].find((e) => (e.textContent || '').trim().startsWith('Figure 2')); r.click() })()`)
  check(await a.waitFor(`document.querySelector('.bs-figure-grid-canvas')?.dataset.rowCenters && !document.querySelector('.bs-figure-grid-finish-main').disabled`, 8000), 'the figure is open')
  await a.sleep(1500)
  const d = dialog as unknown as { showSaveDialog: () => Promise<{ canceled: boolean; filePath?: string }> }
  const saveAs = async (answer: string | null): Promise<void> => {
    d.showSaveDialog = async () => (answer === null ? { canceled: true } : { canceled: false, filePath: answer })
    await openFinish(a)
    await a.js(`document.querySelector('[data-finish-entry="saveElsewhere"]').click()`)
  }
  const file = path.join(root, 'slow.png')
  const rest = await a.js<Button>(BUTTON)
  await saveAs(file)
  const lineSeen = await a.waitFor(`document.querySelector('.bs-export-outline')`, 20000)
  const there = fs.existsSync(file) && fs.statSync(file).size > 0
  check(lineSeen && there, 'the line starts and the file is already there')
  const box = await a.js<{ dx: number; dy: number; pe: string }>(`(() => { const o = document.querySelector('.bs-export-outline'); const r = o.getBoundingClientRect(); const c = document.querySelector('.bs-figure-grid-canvas'); const b = c.getBoundingClientRect(); const cols = c.dataset.columnEdges.split(',').map(Number), rows = c.dataset.rowEdges.split(',').map(Number); return { dx: Math.abs(r.right - (b.left + cols[cols.length - 1])), dy: Math.abs(r.bottom - (b.top + rows[rows.length - 1])), pe: getComputedStyle(o).pointerEvents } })()`)
  check(box.dx < 1.5 && box.dy < 1.5 && box.pe === 'none', `the line is round the figure and takes no press (${JSON.stringify(box)})`)
  // a click during the line: the grid takes it at once
  const cell = await a.js<{ x: number; y: number }>(`(() => { const c = document.querySelector('.bs-figure-grid-canvas'); const b = c.getBoundingClientRect(); return { x: b.left + Number(c.dataset.columnCenters.split(',')[2]), y: b.top + Number(c.dataset.rowCenters.split(',')[0]) } })()`)
  await press(a, cell.x, cell.y)
  await a.sleep(100)
  const sel = await a.js<{ n: string; line: boolean }>(`({ n: document.querySelector('.bs-figure-grid-canvas').dataset.selectedCellCount, line: document.querySelector('.bs-export-outline') !== null })`)
  check(Number(sel.n) >= 1 && sel.line, `a click on the figure during the line selects a cell (${JSON.stringify(sel)})`)
  await a.sleep(200)
  await shot(a, 'export-line')
  const seen = await a.js<Seen[]>(watch(3800))
  const on = seen.find((s) => s.text === 'Exported')
  const off = seen.find((s) => on && s.at > on.at && s.text === 'Finish')
  check(on !== undefined && on.tick, 'then the button shows a tick and Exported')
  check(off !== undefined && on !== undefined && off.at - on.at > 1350 && off.at - on.at < 1900, `for about 1.5 s (${on && off ? off.at - on.at : 'never'} ms)`)
  check([rest, ...seen].every((s) => s.w === rest.w), `the button keeps its width (${[...new Set([rest, ...seen].map((s) => s.w))].join(', ')})`)
  check((await leftover(a)).length === 0, 'nothing is left behind', (await leftover(a)).join())
  // cancelled, failed
  await saveAs(null)
  let quiet = await a.js<Seen[]>(watch(2000))
  check(quiet.every((s) => s.text === 'Finish' && !s.line && !s.tick), `a cancelled export shows neither (${JSON.stringify(quiet.map((s) => s.text))})`)
  await saveAs(path.join(root, 'no such folder', 'deeper', 'x.png'))
  quiet = await a.js<Seen[]>(watch(2500))
  const said = await a.js<string>(`[...document.querySelectorAll('.bs-toast--error')].map((t) => t.textContent).join(' | ')`)
  check(said !== '', 'a failed export says so')
  check(!fs.existsSync(path.join(root, 'no such folder', 'deeper', 'x.png')) && quiet.every((s) => s.text !== 'Exported' && !s.line && !s.tick), `a failed export shows neither (${JSON.stringify(quiet.map((s) => s.text))}; ${said.slice(0, 160)})`)
  // twice in a row: the second starts again
  await saveAs(path.join(root, 'twice-1.png'))
  await a.waitFor(`document.querySelector('.bs-export-outline')`, 20000)
  await saveAs(path.join(root, 'twice-2.png'))
  await a.waitFor(`document.querySelector('.bs-figure-grid-finish-main').textContent.trim() === 'Exported'`, 20000)
  check(fs.existsSync(path.join(root, 'twice-2.png')) && (await a.js<number>(`document.querySelectorAll('.bs-export-outline').length`)) === 1, 'a second export during the first line starts it again (one line)')
  await shot(a, 'exported')
  await a.sleep(2200)
  check((await leftover(a)).length === 0 && (await a.js<Button>(BUTTON)).text === 'Finish', 'and nothing is left behind', (await leftover(a)).join())
  // another figure opened while the file is being written: the mark belongs to neither
  const openRow = (name: string): string => `[...document.querySelectorAll('.bs-tree-cell--name')].find((e) => (e.textContent || '').trim().startsWith('${name}')).click()`
  await openFinish(a)
  const other = path.join(root, 'other.png')
  d.showSaveDialog = async () => ({ canceled: false, filePath: other })
  await a.js(`document.querySelector('[data-finish-entry="saveElsewhere"]').click()`)
  const early = await a.js<string>(`(async () => { const b = () => document.querySelector('.bs-figure-grid-finish-main').textContent.trim(); const t0 = performance.now(); while (b() !== 'Saving…' && performance.now() - t0 < 5000) await new Promise((r) => setTimeout(r, 4)); const seen = b(); ${openRow('Figure 3')}; return seen })()`)
  quiet = await a.js<Seen[]>(watch(5000))
  check(early === 'Saving…' && fs.existsSync(other) && quiet.every((s) => s.text !== 'Exported' && !s.line), `opening another figure during the save: neither shows on it (${early}; ${quiet.map((s) => s.text).join(' > ')})`)
  await a.js(openRow('Figure 2'))
  await a.sleep(1500)
  return file
}

async function still(a: RealApp, motion: 'Reduced' | 'Off', slowFile: string): Promise<void> {
  log.push(`6. Motion ${motion}`)
  await setSetting(a, 'motion', motion)
  await a.js(`document.querySelector('.bs-topbar-tab[data-tab="uploadAndLabel"]').click()`)
  const p = await page(a, 'uploadAndLabel')
  check(p.slide === '' && p.left === 0 && (await page(a, 'myFigures')).display === 'none', `${motion}: the page simply changes`)
  await a.sleep(500)
  await a.js(`window.__flew = 0`)
  await chooseRectangle(a)
  const crops0 = await cropCount(a)
  await drawCrop(a, motion === 'Reduced' ? [0.55, 0.05] : [0.77, 0.05], motion === 'Reduced' ? [0.73, 0.2] : [0.97, 0.2])
  await a.sleep(500)
  check((await cropCount(a)) === crops0 + 1, `${motion}: a crop is saved`)
  await a.js(TYPE_MAX)
  await a.sleep(600)
  const typedMax = (await a.js<Handles>(HANDLES)).max
  const g = await a.js<{ a: Handles; b: Handles }>(`(async () => { document.querySelector('.bs-display-auto__main').click(); await new Promise((r) => setTimeout(r, 60)); const a = ${HANDLES}; await new Promise((r) => setTimeout(r, 700)); return { a, b: ${HANDLES} } })()`)
  check(g.a.max === g.b.max && Math.abs(g.a.max - typedMax) > 8 && (await a.js<number>(`window.__flew`)) === 0, `${motion}: no crop flies and no handle glides`)
  await clickTab(a, 'myFigures')
  await a.sleep(900)
  const file = path.join(root, `${motion}.png`)
  ;(dialog as unknown as { showSaveDialog: () => Promise<unknown> }).showSaveDialog = async () => ({ canceled: false, filePath: file })
  await openFinish(a)
  const seen = await a.js<Seen[]>(`(async () => { document.querySelector('[data-finish-entry="saveElsewhere"]').click(); return ${watch(6000)} })()`)
  check(seen.some((s) => s.text === 'Exported' && s.tick) && seen.every((s) => !s.line) && seen[seen.length - 1].text === 'Finish', `${motion}: no line, and Exported still shows (${seen.map((s) => s.text).join(' > ')})`)
  check(fs.existsSync(file) && (await pixels(file)) === (await pixels(slowFile)), `the exported PNG is the same at Slow and at ${motion}`)
}

async function settingShots(a: RealApp): Promise<void> {
  if (!SHOTS) return
  for (const theme of ['Light Modern', 'Dark Modern']) {
    await showSettingsPage(a, 'Appearance')
    await a.clickEl(`(l) => (l.textContent || '').trim() === ${JSON.stringify(theme)}`, '[aria-label="Theme"] label')
    for (const motion of ['Follow Windows', 'Off']) {
      await a.clickEl(`(l) => (l.textContent || '').trim() === ${JSON.stringify(motion)}`, '[data-settings-row="motion"] label')
      await a.sleep(1200)
      await shot(a, `setting-${theme.split(' ')[0]}-${motion === 'Off' ? 'greyed' : 'live'}`)
    }
  }
}

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) return check(false, `the real app can be started: ${problem}`)
  const fixture = await buildFixture(root)
  const a = await launchRealApp(root)
  if (a.win.isMaximized()) a.win.unmaximize()
  await a.size(1280, 900)
  const dbg = a.win.webContents.debugger
  if (!dbg.isAttached()) dbg.attach('1.3')
  await dbg.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] })
  check((await a.js<string>(`document.documentElement.dataset.motion + ' ' + document.documentElement.dataset.animationSpeed`)) === 'full slow', 'full motion at Slow')
  await a.js(`window.api.figurePanels.unlock(${JSON.stringify(fixture.figures.review)}).then(() => true)`) // a locked figure holds its images' display
  await tabs(a)
  log.push('2. closing a menu')
  await ghosts(a, 'Slow', 270)
  await setSetting(a, 'animation-speed', 'Relaxed')
  await ghosts(a, 'Relaxed', 162)
  await setSetting(a, 'animation-speed', 'Slow')
  await crops(a)
  await contrast(a)
  const file = await exporting(a)
  await still(a, 'Reduced', file)
  await still(a, 'Off', file)
  await settingShots(a)
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    check(false, `the run failed: ${error instanceof Error ? error.stack : String(error)}`)
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-motion-speed: all checks passed' : `verify-motion-speed: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
