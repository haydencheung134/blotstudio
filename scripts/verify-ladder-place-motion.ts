// Prompt 336 (spec Rev 354 LW-5..LW-9) - placing ladder sizes in the REAL built app, on a synthetic library, with a slowed mark write:
//   - LW-9 on every animation frame of three clicks in a row: exactly one label is next, every size before it is placed (before Prompt 336 the just placed
//     one was drawn as neither for a frame, and a quick second click placed the same size again), none is next and placed at once, every label is the same element;
//   - LW-8 a click while the mark before it is still written or drawn places the next size at once; the new label, line and dot are animated, the marker slides; Motion Off
//     animates nothing, Reduced only fades;
//   - LW-7 the unit menu: its number and unit stand exactly (1 px) under those being typed; mouse and keyboard; units of another family are greyed with the reason;
//   - bp to kb changes the heading and every label; Escape brings the old number back; Enter stores a typed one; Delete removes a selected mark;
//   - LW-5 the heading stands once (Prompt 341: once per blot, see ladder-clicks) and never covers a label: marks at the very top, zoomed in and out, a label dragged away.
// BS336_SHOTS=<folder>: also save pictures.  Needs `npm run build` first.   npm run verify -- --only ladder-place-motion
import { app, ipcMain } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildFixture } from './helpers/qaFixture'
import { chooseLadder, clickAt, clickOn, holdFocus, openImage, PANEL, placeAt, press, rectOf, STACK, tickEveryLadder, type Rect } from './helpers/ladderKit'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const SHOTS = process.env['BS336_SHOTS'] ?? ''
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-336-'))
prepareRealApp(path.join(root, 'ud-normal'))

// the mark is written 250 ms late, as on a slow disk
function slowMarks(ms: number): void {
  const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (...args: unknown[]) => unknown> })._invokeHandlers
  const create = handlers.get('mwMarks:create')
  if (!create) throw new Error('no mwMarks:create handler')
  handlers.set('mwMarks:create', async (...args) => {
    await new Promise((done) => setTimeout(done, ms))
    return create(...args)
  })
}

const placedCount = (a: RealApp): Promise<number> => a.js<number>(`document.querySelectorAll('${PANEL} .bs-ladder-value--placed').length`)
const nextText = (a: RealApp): Promise<string> => a.js<string>(`[...document.querySelectorAll('${PANEL} .bs-ladder-value--active')].map((e) => e.textContent.replace(/[^0-9.]/g, '')).join()`)
const blotNumbers = (a: RealApp): Promise<string[]> =>
  a.js<string[]>(`[...document.querySelectorAll('.bs-mw-value-bubble')].map((e) => ({ t: e.value, y: e.getBoundingClientRect().top })).sort((p, q) => p.y - q.y).map((e) => e.t)`)
const headings = (a: RealApp): Promise<string[]> => a.js<string[]>(`[...document.querySelectorAll('.bs-mw-unit-heading')].map((e) => e.textContent)`)

interface Frame { at: number; next: number; both: number; labels: number; placed: number; same: boolean }
async function watch(a: RealApp): Promise<void> {
  await a.js(`(() => {
    const first = [...document.querySelectorAll('${PANEL} .bs-ladder-value')]
    const frames = window.__frames = []
    const on = () => {
      const l = [...document.querySelectorAll('${PANEL} .bs-ladder-value')]
      const has = (e, c) => e.classList.contains('bs-ladder-value--' + c)
      frames.push({ at: l.findIndex((e) => has(e, 'active')), next: l.filter((e) => has(e, 'active')).length, both: l.filter((e) => has(e, 'active') && has(e, 'placed')).length, labels: l.filter((e) => e.getBoundingClientRect().height > 0).length, placed: l.filter((e) => has(e, 'placed')).length, same: l.every((e, i) => e === first[i]) })
      window.__watch = requestAnimationFrame(on)
    }
    on()
  })()`)
}
const watched = (a: RealApp): Promise<Frame[]> => a.js<Frame[]>(`(() => { cancelAnimationFrame(window.__watch); return window.__frames })()`)

// the running animations and transitions that belong to a size being placed
const moving = (a: RealApp): Promise<string[]> =>
  a.js<string[]>(`document.getAnimations().filter((x) => x.playState !== 'finished' && x.effect && x.effect.target && x.effect.target.closest('${PANEL}, .bs-mw-value-bubble-border, .bs-mw-mark-line, .bs-mw-mark-dot')).map((x) => x.animationName || x.transitionProperty)`)

// no heading box meets a label box, and each column has one
async function headingClear(a: RealApp, what: string): Promise<void> {
  const r = await a.js<{ headings: number; labels: number; hits: string[]; cut: number }>(`(() => {
    const pane = document.querySelector('.bs-image-canvas-pane').getBoundingClientRect()
    const box = (e) => e.getBoundingClientRect()
    const labels = [...document.querySelectorAll('.bs-mw-value-bubble-border')], heads = [...document.querySelectorAll('.bs-mw-unit-heading')]
    const hits = []
    for (const h of heads) for (const l of labels) { const p = box(h), q = box(l); if (p.left < q.right - 0.5 && q.left < p.right - 0.5 && p.top < q.bottom - 0.5 && q.top < p.bottom - 0.5) hits.push(l.querySelector('input').value) }
    return { headings: heads.length, labels: labels.length, hits, cut: heads.filter((h) => box(h).top < pane.top || box(h).bottom > pane.bottom).length }
  })()`)
  check(r.headings === 1 && r.hits.length === 0, `LW-5: ${what}: one heading, over none of the ${r.labels} labels (${r.headings} headings, over ${r.hits.join() || 'none'})`)
  check(r.cut === 0, `LW-5: ${what}: the heading is not cut off`)
}

async function flicker(a: RealApp): Promise<void> {
  await a.js(`document.documentElement.dataset.motion = 'full'`)
  await watch(a)
  await placeAt(a, 0.5, 0.3, 40)
  check((await nextText(a)) === '2000' && (await placedCount(a)) === 1, 'LW-9: right after the click, before the mark is written, 3000 is placed and 2000 is next')
  await placeAt(a, 0.5, 0.5, 40)
  check((await nextText(a)) === '1500' && (await placedCount(a)) === 2, 'LW-8: a second click while the first mark is still written places the next size at once')
  await placeAt(a, 0.5, 0.7, 0)
  check(await a.waitFor(`document.querySelectorAll('.bs-mw-value-bubble').length === 3`, 5000), 'three marks are on the blot')
  await a.sleep(500)
  const frames = await watched(a)
  check(frames.length > 20, `the frames were watched (${frames.length})`)
  check(frames.every((f) => f.both === 0), `LW-9: no frame has a label that is next and placed (${frames.filter((f) => f.both > 0).length} frames)`)
  check(frames.every((f) => f.next === 1), `LW-9: every frame has exactly one next label (${frames.filter((f) => f.next !== 1).length} frames without)`)
  check(frames.every((f) => f.labels === 14 && f.same), `LW-9: no label is missing or replaced in any frame (${frames.filter((f) => f.labels !== 14 || !f.same).length} frames)`)
  check(frames.every((f) => f.placed === f.at), `LW-9: in every frame each size before the next one is placed (${frames.filter((f) => f.placed !== f.at).length} frames not)`)
  check(frames.every((f, i) => i === 0 || f.placed >= frames[i - 1].placed), 'LW-9: a placed label never goes back to not placed')
  check((await blotNumbers(a)).join() === '3000,2000,1500', `the three sizes are on the blot in order (${(await blotNumbers(a)).join()})`)
}

async function motion(a: RealApp): Promise<void> {
  const seen = async (mode: string, y: number): Promise<Set<string>> => {
    await a.js(`document.documentElement.dataset.motion = '${mode}'`)
    const count = await a.js<number>(`document.querySelectorAll('.bs-mw-value-bubble').length`)
    const names = new Set<string>()
    await placeAt(a, 0.5, y, 0)
    for (let t = Date.now(); Date.now() - t < 1500; ) {
      for (const n of await moving(a)) names.add(n)
      await a.sleep(8)
    }
    check((await a.js<number>(`document.querySelectorAll('.bs-mw-value-bubble').length`)) === count + 1, `Motion ${mode}: the click placed one size`)
    return names
  }
  const full = await seen('full', 0.78)
  check([...full].some((n) => /^bs-mw-label-in-(left|right)$/.test(n)) && ['bs-size-line-in', 'bs-size-dot-in', 'bs-size-ring-in', 'transform'].every((n) => full.has(n)), `LW-8: the label, line, ring and dot come in and the marker slides (${[...full].join()})`)
  const reduced = await seen('reduced', 0.84)
  check(reduced.has('bs-fade-in') && ![...reduced].some((n) => /^bs-(mw|size)|transform/.test(n)), `LW-8: Reduced only fades (${[...reduced].join()})`)
  const off = await seen('off', 0.9)
  check(off.size === 0, `LW-8: Motion Off animates nothing (${[...off].join() || 'none'})`)
  await a.js(`document.documentElement.dataset.motion = 'full'`)
}

interface Lines { number: Rect; unit: Rect; label: Rect; menu: Rect; rows: Array<{ number: number; unit: number; text: string; name: string; off: boolean; title: string; checked: boolean }> }
const lines = (a: RealApp): Promise<Lines | null> =>
  a.js<Lines | null>(`(() => {
    const r = (e) => { const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height } }
    const text = (e) => { const g = document.createRange(); g.selectNodeContents(e); return g.getBoundingClientRect().left }
    const label = document.querySelector('.bs-mw-value-bubble-border--typing'), menu = document.querySelector('.bs-mw-unit-menu:not(.bs-motion-ghost)')
    if (!label || !menu) return null
    return { number: r(label.querySelector('input')), unit: r(label.querySelector('[data-unit-text]')), label: r(label), menu: r(menu),
      rows: [...menu.querySelectorAll('[role="menuitemradio"]')].map((b) => ({ number: text(b.children[0]), unit: text(b.children[1]), text: b.children[0].textContent, name: b.children[1].textContent, off: b.getAttribute('aria-disabled') === 'true', title: b.title, checked: b.getAttribute('aria-checked') === 'true' })) }
  })()`)
const typing = (a: RealApp): Promise<string | null> => a.js<string | null>(`document.querySelector('.bs-mw-value-bubble-border--typing input')?.value ?? null`)
const clickNumber = async (a: RealApp, value: string): Promise<void> => {
  const at = await a.js<{ x: number; y: number } | null>(`(() => { const e = [...document.querySelectorAll('.bs-mw-value-bubble')].find((i) => i.value === '${value}'); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 } })()`)
  if (at) await clickAt(a, at.x, at.y, 250)
  else check(false, `a label reads ${value}`)
}

const undo = async (a: RealApp): Promise<void> => {
  await a.clickEl(`(b) => /^Undo/.test(b.getAttribute('aria-label') || b.title || '')`)
}

async function units(a: RealApp): Promise<void> {
  await clickNumber(a, '2000')
  if (SHOTS) await a.shot(path.join(SHOTS, 'typing.png'))
  check((await typing(a)) === '2000' && (await a.js<boolean>(`document.activeElement.selectionStart === 0 && document.activeElement.selectionEnd === 4`)), 'LW-6: a click on a number starts typing, the number marked')
  check((await a.js<string>(`getComputedStyle(document.querySelector('.bs-mw-value-bubble-border--typing')).borderTopStyle`)) === 'solid' && (await rectOf(a, '.bs-mw-value-bubble-border--typing .bs-mw-unit-button')) !== null, 'LW-6: typing has a solid outline and the unit button in the label')
  await clickOn(a, '.bs-mw-unit-button', 500)
  const m = await lines(a)
  check(m !== null, 'LW-7: the unit button opens the menu')
  if (m) {
    check(m.rows.every((r) => Math.abs(r.number - m.number.x) <= 1), `LW-7: every number of the menu is under the number being typed (${m.rows.map((r) => (r.number - m.number.x).toFixed(1)).join()})`)
    check(m.rows.every((r) => Math.abs(r.unit - m.unit.x) <= 1), `LW-7: every unit of the menu is under the unit (${m.rows.map((r) => (r.unit - m.unit.x).toFixed(1)).join()})`)
    check(m.menu.y >= m.label.y + m.label.h || m.menu.y + m.menu.h <= m.label.y, 'LW-7: the menu does not cover the label')
    check(m.rows.map((r) => `${r.text} ${r.name}`).join() === '– kDa,2 kb,2000 bp,– nt', `LW-7: the size in each unit (${m.rows.map((r) => `${r.text} ${r.name}`).join()})`)
    check(m.rows.every((r) => r.off === (r.name === 'kDa' || r.name === 'nt')) && m.rows.filter((r) => r.off).every((r) => r.title === 'Other labels on this image are in bp') && m.rows.find((r) => r.checked)?.name === 'bp', 'LW-7: kDa and nt are greyed with the reason; bp is ticked')
  }
  if (SHOTS) await a.shot(path.join(SHOTS, 'typing-menu.png'))
  // a greyed unit does nothing; Escape closes the menu only
  await clickOn(a, '.bs-mw-unit-choice[aria-disabled="true"]', 200)
  check((await lines(a)) !== null && (await typing(a)) === '2000', 'LW-7: a press on a greyed unit changes nothing')
  await press(a, 'Escape')
  check((await lines(a)) === null && (await typing(a)) === '2000' && (await rectOf(a, PANEL)) !== null, 'LW-7: Escape closes the menu; the number is still being typed and the ladder window stays')
  // the keyboard: Tab to the button, Enter opens, Up to kb, Enter chooses
  await press(a, 'Tab')
  await press(a, 'Enter')
  await a.sleep(300)
  check((await lines(a)) !== null, 'LW-7: Tab and Enter open the menu')
  await press(a, 'Up')
  check((await a.js<string>(`document.activeElement.children[1]?.textContent ?? ''`)) === 'kb', 'LW-7: the arrow key goes to the next unit that can be chosen')
  await press(a, 'Enter')
  check(await a.waitFor(`[...document.querySelectorAll('.bs-mw-unit-heading')].map((e) => e.textContent).join() === 'kb'`, 4000), `UN-4: choosing kb changes the heading (${(await headings(a)).join()})`)
  check((await blotNumbers(a)).slice(0, 3).join() === '3,2,1.5' && (await typing(a)) === '2', `UN-4: every label changes, the number is still being typed (${(await blotNumbers(a)).join()})`)
  check((await a.js<string>(`document.querySelector('${PANEL} .bs-size-unit').textContent`)) === 'bp', 'UN-1: the ladder window keeps the unit printed on the ladder')
  // Escape: the old number; Enter: the typed one
  await press(a, '7')
  check((await typing(a)) === '7', 'typing replaces the marked number')
  await press(a, 'Escape')
  await a.sleep(300)
  check((await typing(a)) === null && (await blotNumbers(a))[1] === '2', `LW-6: Escape brings the old number back (${(await blotNumbers(a)).join()})`)
  await clickNumber(a, '2')
  await press(a, '7')
  await press(a, 'Enter')
  await a.sleep(500)
  check((await blotNumbers(a))[1] === '7', `LW-6: Enter stores the typed number (${(await blotNumbers(a)).join()})`)
  await undo(a)
  check(await a.waitFor(`[...document.querySelectorAll('.bs-mw-value-bubble')].some((e) => e.value === '2')`, 4000), 'one undo brings the size back')
  await undo(a)
  check(await a.waitFor(`[...document.querySelectorAll('.bs-mw-unit-heading')].map((e) => e.textContent).join() === 'bp'`, 4000), 'one undo brings the unit back')
}

async function selectAndDelete(a: RealApp): Promise<void> {
  const label = await a.js<Rect | null>(`(() => { const e = [...document.querySelectorAll('.bs-mw-value-bubble')].find((i) => i.value === '1500')?.parentElement; if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height } })()`)
  if (!label) return check(false, 'the 1500 label is there')
  await clickAt(a, label.x + 3, label.y + label.h / 2, 300)
  check((await a.js<number>(`document.querySelectorAll('.bs-mw-value-bubble-border--selected').length`)) === 1 && (await typing(a)) === null, 'LW-6: a press on the edge selects the label (ring) and does not type')
  if (SHOTS) await a.shot(path.join(SHOTS, 'selected.png'))
  await press(a, 'Delete')
  check(await a.waitFor(`![...document.querySelectorAll('.bs-mw-value-bubble')].some((e) => e.value === '1500')`, 4000), 'LW-6: Delete removes the selected mark')
}

async function headingPlaces(a: RealApp): Promise<void> {
  await headingClear(a, 'at rest')
  await clickOn(a, `${PANEL} .bs-ladder-value:last-of-type`, 200)
  await placeAt(a, 0.5, 0.004, 900)
  await headingClear(a, 'a mark at the very top of the image')
  for (const [name, times] of [['zoomed in', 18], ['zoomed out', 26]] as const) {
    for (let i = 0; i < times; i++) await a.clickEl(`(b) => /^[${name === 'zoomed in' ? '+' : '−-'}]$/.test(b.textContent.trim())`, '.bs-image-canvas-magnification button')
    await a.js(`(() => { const e = document.querySelector('.bs-image-canvas-scroll'); e.scrollTo((e.scrollWidth - e.clientWidth) / 2, 0) })()`)
    await a.sleep(200)
    const s = await rectOf(a, STACK)
    await headingClear(a, `${name} (${Math.round(s?.w ?? 0)} px wide)`)
    if (SHOTS) await a.shot(path.join(SHOTS, `heading-${name.replace(' ', '-')}.png`))
  }
  await a.clickEl(`(b) => b.textContent.trim() === 'Fit'`)
  // the top label dragged away, over where the heading stands
  const top = await a.js<Rect | null>(`(() => { const e = [...document.querySelectorAll('.bs-mw-value-bubble-border')].map((x) => x.getBoundingClientRect()).sort((p, q) => p.top - q.top)[1]; return e ? { x: e.left, y: e.top, w: e.width, h: e.height } : null })()`)
  if (top) {
    const send = (type: 'mouseMove' | 'mouseDown' | 'mouseUp', x: number, y: number): void => a.win.webContents.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1, ...(type === 'mouseMove' ? { modifiers: ['leftButtonDown'] } : {}) })
    send('mouseDown', top.x + 3, top.y + 11)
    for (let i = 1; i <= 6; i++) {
      send('mouseMove', top.x + 3 + i * 5, top.y + 11 - i * 9)
      await a.sleep(40)
    }
    await headingClear(a, 'while a label is dragged')
    send('mouseUp', top.x + 33, top.y - 43)
    await a.sleep(600)
    await headingClear(a, 'a label dragged away')
    if (SHOTS) await a.shot(path.join(SHOTS, 'heading-dragged.png'))
  }
}

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) return check(false, `the real app can be started: ${problem}`)
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true })
  await buildFixture(root)
  tickEveryLadder(path.join(root, 'ud-normal')) // Prompt 337: only the ticked ladders are in the list
  const a = await launchRealApp(root)
  await a.size(1280, 800)
  check(await a.waitFor(`document.querySelectorAll('.bs-tree-row').length > 0`), 'the navigator lists the library')
  check(await openImage(a, 'Actin loading control'), 'an image is open')
  await holdFocus(a)
  slowMarks(250)
  check(await chooseLadder(a, 'GeneRuler 100 bp Plus'), 'GeneRuler 100 bp Plus is chosen')
  await flicker(a)
  await motion(a)
  await units(a)
  await selectAndDelete(a)
  await headingPlaces(a)
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-ladder-place-motion: all checks passed' : `verify-ladder-place-motion: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
