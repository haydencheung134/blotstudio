// Prompt 341 (spec Rev 358 FX-2..FX-5) - placing ladder sizes in the REAL built app, on a synthetic library:
//   - FX-3 a grid of real clicks over a blot without crops, one with three crops and one with a selected crop: every click places the next size, except on a label (its own click)
//     and within 4 px of a dot (selects the mark); a click that cannot place says why in the ladder window or list;
//   - FX-2 three crops with marks on both sides: the unit stands once, above the topmost column (equal: the left one), over no label, fitted, zoomed in and out, a label dragged;
//   - FX-4 without a crop the label stands left of its dot (dots red); with crops as before;
//   - FX-5 the Protein / DNA / RNA selector: opens on the image's type, else on the ladder in use; mouse and keyboard; greyed types with the reason; a type with no ticked ladder;
//     the thumb slides, and stands still with Motion off.
// BS341_SHOTS=<folder>: also save pictures.  Needs `npm run build` first.   npm run verify -- --only ladder-clicks
import { app, ipcMain } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { createAnnotation } from '../src/main/db/annotationRepository'
import { sha256Stream } from '../src/main/import/hash'
import { commitImport } from '../src/main/import/importPipeline'
import { buildFixture } from './helpers/qaFixture'
import { chooseLadder, clickAt, clickOn, holdFocus, openImage, PANEL, placeAt, press, rectOf, setTheme, STACK, takeLadderTool, type Rect } from './helpers/ladderKit'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const SHOTS = process.env['BS341_SHOTS'] ?? ''
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-341-'))
prepareRealApp(path.join(root, 'ud-normal'))

const W = 420
const H = 480
const CROPS = [40, 190, 340].map((y) => ({ x: 130, y, width: 180, height: 110, rotationDeg: 0 }))
async function addBlots(library: string): Promise<void> {
  const db = openOrCreateProjectDatabase(library)
  const src = path.join(root, 'src341')
  fs.mkdirSync(src)
  try {
    for (const [i, [name, crops]] of ([['Blot plain', 0], ['Blot three crops', 3], ['Blot DNA', 0]] as const).entries()) {
      const file = path.join(src, `${name}.png`)
      const bands = [70, 130, 230, 300, 390].map((y) => `<rect x="150" y="${y + i}" width="140" height="12" rx="6" fill="#555"/>`).join('')
      await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="100%" height="100%" fill="#d8d8d8"/>${bands}</svg>`)).greyscale().png().toFile(file)
      const r = await commitImport(db, library, [{ path: file, fileSizeBytes: fs.statSync(file).size, hash: await sha256Stream(file), mimeType: 'image/png' }], null)
      for (const geometry of CROPS.slice(0, crops)) createAnnotation(db, { imageId: r.imageIds[0], tool: 'rectangle', geometry })
    }
  } finally {
    db.close()
  }
}

const count = (a: RealApp): Promise<number> => a.js<number>(`document.querySelectorAll('.bs-mw-value-bubble').length`)
const undo = (a: RealApp): Promise<boolean> =>
  a.js<boolean>(`(() => { const b = [...document.querySelectorAll("button")].find((e) => e.offsetParent && /^Undo/.test(e.getAttribute("aria-label") || e.title || "")); b?.click(); return !!b })()`)
async function shot(a: RealApp, name: string): Promise<void> {
  if (!SHOTS) return
  for (const theme of ['darkModern', 'lightModern']) {
    await setTheme(a, theme)
    await a.shot(path.join(SHOTS, `${name}-${theme}.png`))
  }
}

// what is under the point: a label, a dot (its centre within 4 px), something that is not the image, or the image
const UNDER = (x: number, y: number): string => `(() => {
  const e = document.elementFromPoint(${x}, ${y})
  if (e?.closest('.bs-mw-value-bubble-border')) return 'label'
  if ([...document.querySelectorAll('.bs-mw-mark-dot')].some((d) => { const b = d.getBoundingClientRect(); return Math.hypot(b.left + b.width / 2 - ${x}, b.top + b.height / 2 - ${y}) <= 4 })) return 'dot'
  return e?.closest('.bs-image-canvas-scroll') || e?.closest('.bs-crop-name-bubble-border') || e?.closest('.bs-crop-name-bubble') ? 'image' : 'other'
})()`

// the page counts its own labels on every frame, so a click costs as long as the app needs
const until = (a: RealApp, n: number, ms: number): Promise<boolean> =>
  a.js<boolean>(`(async () => { const end = performance.now() + ${ms}; for (;;) { if (document.querySelectorAll('.bs-mw-value-bubble').length === ${n}) return true; if (performance.now() > end) return false; await new Promise((r) => requestAnimationFrame(r)) } })()`)

async function clicks(a: RealApp, what: string, points: Array<{ x: number; y: number }>): Promise<void> {
  const s = (await rectOf(a, STACK))!
  const n = { placed: 0, label: 0, dot: 0 }
  const lost: string[] = []
  const before = await count(a)
  for (const { x, y } of points) {
    const under = await a.js<'label' | 'dot' | 'image' | 'other'>(UNDER(x, y))
    if (under === 'other') continue // the ladder window or the toolbar lies there
    await clickAt(a, x, y, 0)
    const at = `${x - Math.round(s.x)},${y - Math.round(s.y)}`
    if (await until(a, before + 1, under === 'image' ? 700 : 120)) {
      n.placed++
      if (under !== 'image') lost.push(`${at} placed on a ${under}`)
      await undo(a)
      if (!(await until(a, before, 3000))) return check(false, `${what}: Undo takes the size at ${at} away`)
    } else if (under !== 'image' && (await a.js<boolean>(`!!document.querySelector('.bs-mw-value-bubble-border--typing, .bs-mw-value-bubble-border--selected')`))) n[under]++
    else lost.push(`${at} ${await a.js<string>(`document.querySelector('.bs-mw-value-bubble-border--selected') ? 'selects a mark' : 'no answer'`)}`)
  }
  const all = n.placed + n.label + n.dot + lost.length
  check(all >= points.length * 0.8 && lost.length === 0, `FX-3: ${what}: of ${all} clicks ${n.placed} placed a size, ${n.label} were on a label, ${n.dot} on a dot, ${lost.length} went wrong (${lost.join('; ') || 'none'})`)
}
// a grid over the whole image
async function wide(a: RealApp, what: string, columns: number, rows: number): Promise<void> {
  const s = (await rectOf(a, STACK))!
  await clicks(a, `${what}, the whole image`, Array.from({ length: columns * rows }, (_, i) => ({ x: Math.round(s.x + (s.w * ((i % columns) + 0.5)) / columns), y: Math.round(s.y + (s.h * (Math.floor(i / columns) + 0.5)) / rows) })))
}
// a fine grid round the second mark: from its label to 100 px right of its dot, 14 px up and down
async function near(a: RealApp, what: string): Promise<void> {
  const dot = (await a.js<{ x: number; y: number }[]>(`[...document.querySelectorAll('.bs-mw-mark-dot')].map((e) => { const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 } }).sort((p, q) => p.y - q.y)`))[1]
  const xs = [-60, -30, -18, -8, -4, 0, 4, 8, 14, 30, 60, 100]
  await clicks(a, `${what}, round a mark`, [-14, -8, -5, -3, 0, 3, 6, 10].flatMap((dy) => xs.map((dx) => ({ x: Math.round(dot.x + dx), y: Math.round(dot.y + dy) }))))
}

async function plain(a: RealApp): Promise<void> {
  check(await openImage(a, 'Blot plain'), 'the blot without a crop is open')
  check(await chooseLadder(a, 'Precision Plus All Blue'), 'a protein ladder is chosen')
  for (const y of [0.15, 0.27, 0.48, 0.8]) await placeAt(a, 0.33, y)
  const sides = await a.js<{ left: boolean[]; red: number }>(`(() => { const dots = [...document.querySelectorAll('.bs-mw-mark-dot')].map((e) => e.getBoundingClientRect()); return { left: [...document.querySelectorAll('.bs-mw-value-bubble-border')].map((e, i) => e.getBoundingClientRect().right < dots[i].left), red: document.querySelectorAll('.bs-mw-mark-dot.bs-mw-mark--outside').length } })()`)
  check(sides.left.length === 4 && sides.left.every(Boolean) && sides.red === 4, `FX-4: without a crop every label stands left of its dot, the dots are red (${JSON.stringify(sides)})`)
  await shot(a, 'plain')
  await wide(a, 'no crop', 9, 10)
  await near(a, 'no crop')
}

interface Unit { heads: Rect[]; labels: Rect[]; hits: number; pane: Rect }
const unit = (a: RealApp): Promise<Unit> =>
  a.js<Unit>(`(() => {
    const r = (e) => { const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height } }
    const heads = [...document.querySelectorAll('.bs-mw-unit-heading')].map(r), labels = [...document.querySelectorAll('.bs-mw-value-bubble-border')].map(r)
    const hits = heads.flatMap((h) => labels.filter((l) => h.x < l.x + l.w - 0.5 && l.x < h.x + h.w - 0.5 && h.y < l.y + l.h - 0.5 && l.y < h.y + h.h - 0.5)).length
    return { heads, labels, hits, pane: r(document.querySelector('.bs-image-canvas-pane')) }
  })()`)
async function oneUnit(a: RealApp, what: string): Promise<Unit> {
  const u = await unit(a)
  check(u.heads.length === 1 && u.hits === 0, `FX-2: ${what}: the unit stands once, over none of the ${u.labels.length} labels (${u.heads.length} headings, over ${u.hits})`)
  return u
}

async function threeCrops(a: RealApp): Promise<void> {
  check(await openImage(a, 'Blot three crops'), 'the blot with three crops is open')
  await takeLadderTool(a)
  for (const [x, y] of [[0.2, 0.18], [0.2, 0.26], [0.2, 0.48], [0.2, 0.8], [0.84, 0.18], [0.84, 0.55]]) await placeAt(a, x, y)
  const u = await oneUnit(a, 'three crops, marks on both sides')
  const byTop = [...u.labels].sort((p, q) => p.y - q.y || p.x - q.x)
  check(u.heads.length === 1 && u.heads[0].y + u.heads[0].h <= byTop[0].y && u.heads[0].x < byTop[0].x + byTop[0].w && byTop[0].x < u.heads[0].x + u.heads[0].w, `FX-2: two columns start equally high: it stands above the left one (${JSON.stringify(u.heads)}, label ${JSON.stringify(byTop[0])})`)
  await shot(a, 'three-crops')
  await wide(a, 'three crops', 9, 10)
  await near(a, 'three crops')
  for (const [name, times] of [['zoomed in', 8], ['zoomed out', 14]] as const) {
    for (let i = 0; i < times; i++) await a.clickEl(`(b) => /^[${name === 'zoomed in' ? '+' : '−-'}]$/.test(b.textContent.trim())`, '.bs-image-canvas-magnification button')
    for (const to of name === 'zoomed in' ? [0, 0.5, 1] : [0]) {
      await a.js(`(() => { const e = document.querySelector('.bs-image-canvas-scroll'); e.scrollTo((e.scrollWidth - e.clientWidth) / 2, (e.scrollHeight - e.clientHeight) * ${to}) })()`)
      await a.sleep(200)
      await oneUnit(a, `${name} (${Math.round((await rectOf(a, STACK))!.w)} px wide, scrolled to ${to})`)
    }
  }
  await a.clickEl(`(b) => b.textContent.trim() === 'Fit'`)
  await a.sleep(200)
  // the top left label dragged away: the right column is now the topmost
  const top = [...(await unit(a)).labels].sort((p, q) => p.y - q.y || p.x - q.x)[0]
  const send = (type: 'mouseMove' | 'mouseDown' | 'mouseUp', x: number, y: number): void => a.win.webContents.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1, ...(type === 'mouseMove' ? { modifiers: ['leftButtonDown'] } : {}) })
  send('mouseDown', top.x + 3, top.y + 11)
  for (let i = 1; i <= 6; i++) {
    send('mouseMove', top.x + 3 + i * 6, top.y + 11 - i * 8)
    await a.sleep(40)
  }
  send('mouseUp', top.x + 39, top.y - 37)
  await a.sleep(600)
  const dragged = await oneUnit(a, 'a label dragged away')
  check(dragged.heads.length === 1 && dragged.heads[0].x > top.x + 100, 'FX-2: the topmost column is now the right one, and the unit stands there')
  await undo(a)
  await a.sleep(400)
}

async function selectedCrop(a: RealApp): Promise<void> {
  await press(a, 'Escape')
  await placeAt(a, 0.5, 0.52) // no tool: selects the middle crop
  check((await rectOf(a, '.bs-crop-name-bubble')) !== null, 'the middle crop is selected and shows its name field')
  await takeLadderTool(a)
  await wide(a, 'three crops, one selected', 7, 8)
}

async function reasons(a: RealApp): Promise<void> {
  const note = (): Promise<string> => a.js<string>(`document.querySelector('${PANEL} .bs-ladder-reason, .bs-ladder-chooser .bs-ladder-reason')?.textContent ?? ''`)
  const s = (await rectOf(a, STACK))!
  await clickAt(a, s.x + s.w + 20, s.y + s.h / 2, 200)
  check((await note()) === 'Click on the image', `FX-3: a click beside the image says why nothing is placed (${await note()})`)
  if (SHOTS) await shot(a, 'reason')
  await clickOn(a, '[data-tutorial="crop-tool"] .bs-tool-picker__entry', 300)
  check((await note()) === 'Choose a size to go on', `FX-3: with another tool chosen the open ladder window says how to go on (${await note()})`)
  await clickOn(a, `${PANEL} .bs-ladder-value--active`, 300)
  const n = await count(a)
  await placeAt(a, 0.5, 0.95)
  check((await count(a)) === n + 1 && (await note()) === '', 'FX-3: the next click on the image places the size and the reason goes')
  const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (...args: unknown[]) => unknown> })._invokeHandlers
  const create = handlers.get('mwMarks:create')!
  handlers.set('mwMarks:create', () => Promise.reject(new Error('the disk is full')))
  await placeAt(a, 0.5, 0.9)
  check((await note()) === 'Not saved, click again', `FX-3: a size that could not be saved says so (${await note()})`)
  handlers.set('mwMarks:create', create)
  await undo(a)
  await a.sleep(300)
}

interface Types { shown: string; tabs: Array<{ text: string; off: boolean; title: string; tab: number }>; rows: string[]; note: string; none: string; thumb: Rect; on: Rect; top: number; focus: string; last: string }
const LIST = '.bs-ladder-picker:not(.bs-motion-ghost)'
const types = (a: RealApp): Promise<Types | null> =>
  a.js<Types | null>(`(() => {
    const k = document.querySelector('${LIST}'); if (!k) return null
    const r = (e) => { const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height } }
    const tabs = [...k.querySelectorAll('.bs-ladder-types [role="menuitemradio"]')], on = tabs.find((t) => t.getAttribute('aria-checked') === 'true')
    return { shown: on.textContent, tabs: tabs.map((t) => ({ text: t.textContent, off: t.disabled, title: t.title, tab: t.tabIndex })), rows: [...k.querySelectorAll('.bs-ladder-picker-row')].map((e) => e.querySelector('.bs-ladder-picker-row__name').firstChild.textContent + '|' + e.children[2].textContent),
      note: k.querySelector('.bs-ladder-picker-note')?.textContent ?? '', none: k.querySelector('.bs-ladder-picker-none')?.textContent ?? '', thumb: r(k.querySelector('.bs-ladder-types .bs-switch__thumb')), on: r(on), top: r(k.querySelector('.bs-ladder-types')).y - r(k).y, focus: document.activeElement.textContent, last: k.lastElementChild.textContent }
  })()`)
const onThumb = (t: Types): boolean => Math.abs(t.thumb.x - t.on.x) <= 1 && Math.abs(t.thumb.w - t.on.w) <= 1

async function selector(a: RealApp): Promise<void> {
  // first open, no ladder chosen, no marks
  check(await openImage(a, 'Blot DNA'), 'a blot without marks is open')
  await takeLadderTool(a)
  await placeAt(a, 0.5, 0.5)
  const first = await types(a)
  check(first !== null && first.tabs.map((t) => t.text).join() === 'Protein,DNA,RNA' && first.shown === 'Protein' && first.tabs.every((t) => !t.off) && onThumb(first), `FX-5: Protein, DNA, RNA; without marks or a last ladder it opens on Protein (${first?.shown})`)
  check((await a.js<string>(`document.querySelector('.bs-ladder-chooser .bs-ladder-reason')?.textContent ?? ''`)) === 'Choose a ladder first', 'FX-3: a click before a ladder is chosen says so in the list')
  await shot(a, 'list-first')
  await a.js(`document.documentElement.dataset.motion = 'full'`)
  const slide = await a.js<number[]>(`(async () => {
    const at = () => document.querySelector('${LIST} .bs-switch__thumb').getBoundingClientRect().left, xs = [at()]
    document.querySelector('${LIST} [data-type="dna"]').click()
    for (const end = performance.now() + 400; performance.now() < end; ) { await new Promise((r) => requestAnimationFrame(r)); xs.push(at()) }
    return xs
  })()`)
  await a.sleep(500)
  const dna = (await types(a))!
  check(new Set(slide.map(Math.round)).size > 3 && slide[slide.length - 1] > slide[0] + 50 && onThumb(dna), `FX-5: the thumb slides to the chosen type (${[...new Set(slide.map(Math.round))].join()})`)
  check(dna.shown === 'DNA' && dna.rows.length === 3 && dna.rows.every((r) => /(bp|kb)$/.test(r)), `FX-5: DNA lists the ticked DNA ladders only (${dna.rows.join('; ')})`)
  // the keyboard
  await a.js(`document.documentElement.dataset.motion = 'off'`)
  await a.js(`document.querySelector('${LIST} .bs-ladder-types [aria-checked="true"]').focus()`)
  await press(a, 'Right')
  const rna = (await types(a))!
  check(rna.shown === 'RNA' && rna.focus === 'RNA' && rna.tabs.map((t) => t.tab).join() === '-1,-1,0' && onThumb(rna), `FX-5: the arrow keys choose and take the focus along; with Motion off the thumb is there at once (${rna.shown}, focus ${rna.focus})`)
  check(rna.rows.length === 0 && rna.none === 'No RNA ladders chosen' && rna.last.startsWith('Choose ladders in Settings'), `FX-5: a type with no ticked ladder says so above the Settings link (${rna.none})`)
  await shot(a, 'list-rna-empty')
  await press(a, 'Right')
  check((await types(a))!.shown === 'Protein', 'FX-5: right of RNA comes Protein again')
  await press(a, 'Left')
  await press(a, 'Left')
  await press(a, 'Enter')
  check((await types(a))?.shown === 'DNA', 'FX-5: Enter on a type keeps the list open')
  await press(a, 'Tab')
  await press(a, 'Enter')
  check(await a.waitFor(`document.querySelector('.bs-ladder-title-label b')?.textContent === '1 kb DNA Ladder'`, 3000), `FX-5: Tab and Enter choose the first ladder of the type (${await a.js<string>(`document.querySelector('.bs-ladder-title-label b')?.textContent ?? 'no window'`)})`)
  // no marks yet: the type used last
  await clickOn(a, '.bs-ladder-title-picker', 300)
  const last = (await types(a))!
  check(last.shown === 'DNA' && last.tabs.every((t) => !t.off) && last.note === '', `FX-5: without marks it opens on the type used last (${last.shown})`)
  await clickOn(a, '.bs-ladder-title-picker', 300)
  await placeAt(a, 0.5, 0.4)
  await clickOn(a, '.bs-ladder-title-picker', 300)
  const marked = (await types(a))!
  check(marked.tabs.map((t) => t.off).join() === 'true,false,true' && marked.tabs.filter((t) => t.off).every((t) => t.title === 'This image has kb marks') && marked.note === 'This image has kb marks', `FX-5: on an image with kb marks Protein and RNA are greyed with the reason (${marked.note})`)
  await clickOn(a, `${LIST} .bs-ladder-types [role="menuitemradio"]:nth-of-type(3)`, 150)
  await a.js(`document.querySelector('${LIST} .bs-ladder-types [aria-checked="true"]').focus()`)
  await press(a, 'Right')
  check((await types(a))!.shown === 'DNA', 'FX-5: neither a press nor the arrow keys choose a greyed type')
  await shot(a, 'list-greyed')
  // the selector stays while the list scrolls
  const scrolled = await a.js<number>(`(() => { const k = document.querySelector('${LIST}'); k.style.maxHeight = '150px'; k.scrollTop = 999; const d = k.querySelector('.bs-ladder-types').getBoundingClientRect().top - k.getBoundingClientRect().top; const moved = k.scrollTop; k.style.maxHeight = ''; return moved > 0 ? d : -1 })()`)
  check(scrolled >= 0 && scrolled <= marked.top + 1, `FX-5: the selector stays at the top while the list scrolls (${scrolled})`)
  await clickOn(a, '.bs-ladder-title-picker', 300)
  // the protein blot: the list of the image's unit, not of the DNA ladder used last
  check(await openImage(a, 'Blot plain'), 'the protein blot is open again')
  await takeLadderTool(a)
  const back = await types(a)
  check(back?.shown === 'Protein' && back.note === 'This image has kDa marks', `FX-5: an image with kDa marks opens on Protein after a DNA ladder (${back?.shown}, ${back?.note})`)
}

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) return check(false, `the real app can be started: ${problem}`)
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true })
  const { library } = await buildFixture(root)
  await addBlots(library)
  const a = await launchRealApp(root)
  await a.size(1280, 800)
  check(await a.waitFor(`document.querySelectorAll('.bs-tree-row').length > 0`), 'the navigator lists the library')
  await holdFocus(a)
  await a.js(`document.documentElement.dataset.motion = 'off'`)
  await plain(a)
  await threeCrops(a)
  await selectedCrop(a)
  if (process.env['BS341_GRID_ONLY'] === '1') return
  await reasons(a)
  await a.js(`localStorage.removeItem('scilezgo.lastSelectedLadderId'); location.reload()`)
  await a.waitFor(`document.querySelectorAll('.bs-tree-row').length > 0`)
  await a.sleep(1000)
  await a.js(`document.documentElement.dataset.motion = 'off'`)
  await selector(a)
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-ladder-clicks: all checks passed' : `verify-ladder-clicks: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
