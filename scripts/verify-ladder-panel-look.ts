// Prompt 336 (spec Rev 354 LW-1..LW-4, LW-10), rewritten from Prompt 330B - the ladder window's look in the REAL built app, on a synthetic library:
//   - the title bar names the maker above the short name and opens the list; the unit stands once above the sizes, no label holds it; `3 of 14 placed` just above the divider,
//     `Done` (the blue primary button) under it as wide as the window's inner width, light and dark;
//   - one protein, one DNA and one RNA ladder: every tick line ends at a dot that touches the lane (0.5 px);
//   - EVERY ladder of the list: labels in order and not overlapping, each as wide as its number, one lane width (Chameleon Duo wider), the drawing's own outline cut off;
//   - a low window: the column gets smaller or scrolls, the count and Done stay in view; the title bar drags the window and does not open the list then;
//   - the list: a solid card under the title bar, groups Protein, DNA, RNA, a lane picture, name, maker and sizes per row, the ladder in use marked, other families greyed.
// BS336_SHOTS=<folder>: also save the pictures.  Needs `npm run build` first.
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildFixture } from './helpers/qaFixture'
import { chooseLadder, clickOn, holdFocus, openImage, PANEL, placeAt, rectOf, setTheme, takeLadderTool, tickEveryLadder } from './helpers/ladderKit'
import { buildProblem, contrastRatio, launchRealApp, parseColour, prepareRealApp, type RealApp } from './helpers/realApp'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const SHOTS = process.env['BS336_SHOTS'] ?? ''
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-330b-'))
prepareRealApp(path.join(root, 'ud-normal'))

interface Column {
  maker: string; name: string; units: string[]; laneWidth: number; laneHeight: number; imgOver: number; aria: string[]
  rows: Array<{ text: string; textWidth: number; left: number; right: number; top: number; bottom: number; dotGap: number; lineGap: number; lineStart: number }>
}
// dotGap: from the dot's right edge to the lane; lineGap: how far the line's end lies outside the dot; lineStart: from the label's right edge to the line's start
const COLUMN = `(() => {
  const p = document.querySelector('${PANEL}'), lane = p.querySelector('.bs-ladder-lane').getBoundingClientRect(), img = p.querySelector('.bs-ladder-lane img').getBoundingClientRect()
  const dots = [...p.querySelectorAll('.bs-size-dot')], lines = [...p.querySelectorAll('.bs-size-line')]
  return {
    maker: p.querySelector('.bs-ladder-title-label small').textContent, name: p.querySelector('.bs-ladder-title-label b').textContent, units: [...p.querySelectorAll('.bs-size-unit')].map((e) => e.textContent),
    laneWidth: lane.width, laneHeight: lane.height, imgOver: Math.min(lane.left - img.left, img.right - lane.right), aria: [...p.querySelectorAll('.bs-ladder-value')].map((e) => e.getAttribute('aria-label')),
    rows: [...p.querySelectorAll('.bs-ladder-value')].map((e, i) => {
      const b = e.getBoundingClientRect(), d = dots[i].getBoundingClientRect(), l = lines[i], m = l.getScreenCTM()
      const at = (n) => { const q = l.getPointAtLength(n); return { x: q.x + m.e, y: q.y + m.f } }
      const end = at(l.getTotalLength()), g = document.createRange(); g.selectNodeContents(e)
      return { text: e.textContent, textWidth: g.getBoundingClientRect().width, left: b.left, right: b.right, top: b.top, bottom: b.bottom, dotGap: lane.left - d.right,
        lineGap: Math.hypot(Math.max(d.left - end.x, 0, end.x - d.right), Math.max(d.top - end.y, 0, end.y - d.bottom)), lineStart: at(0).x - b.right }
    })
  }
})()`

interface Frame { inner: number; done: { w: number; h: number; bg: string; fg: string; cls: string; bottom: number }; accent: string; onAccent: string; count: string; countGap: number; muted: string; panelBg: string; panel: { top: number; bottom: number; left: number; right: number }; vh: number }
const FRAME = `(() => {
  const p = document.querySelector('${PANEL}'), b = p.getBoundingClientRect(), done = p.querySelector('.bs-ladder-done'), d = done.getBoundingClientRect(), ds = getComputedStyle(done)
  const probe = document.createElement('div'); probe.style.background = 'var(--bs-accent-fill)'; probe.style.color = 'var(--bs-on-accent)'; document.body.appendChild(probe)
  const accent = getComputedStyle(probe).backgroundColor, onAccent = getComputedStyle(probe).color; probe.remove()
  const foot = p.querySelector('.bs-ladder-footer').getBoundingClientRect(), count = p.querySelector('.bs-ladder-count'), g = document.createRange(); g.selectNodeContents(count)
  return { inner: p.clientWidth - 24, done: { w: d.width, h: d.height, bg: ds.backgroundColor, fg: ds.color, cls: done.className, bottom: d.bottom }, accent, onAccent, count: count.textContent,
    countGap: foot.top - g.getBoundingClientRect().bottom, muted: getComputedStyle(count).color, panelBg: getComputedStyle(p).backgroundColor, panel: { top: b.top, bottom: b.bottom, left: b.left, right: b.right }, vh: innerHeight }
})()`

async function themeChecks(a: RealApp, theme: string): Promise<void> {
  await setTheme(a, theme)
  const f = await a.js<Frame>(FRAME)
  check(f.count === '3 of 14 placed', `${theme}: the count reads "3 of 14 placed" (${f.count})`)
  check(f.countGap >= 4 && f.countGap <= 14, `${theme}: the count is just above the divider (${f.countGap.toFixed(1)} px)`)
  check(contrastRatio(parseColour(f.muted), parseColour(f.panelBg)) >= 4.5, `${theme}: the count reads at 4.5:1 or more`)
  check(Math.abs(f.done.w - f.inner) <= 1 && f.done.h >= 34, `${theme}: Done is as wide as the window's inner width (${f.done.w} of ${f.inner}, ${f.done.h} high)`)
  check(f.done.cls.includes('bs-btn--primary') && f.done.bg === f.accent && f.done.fg === f.onAccent, `${theme}: Done is the blue primary button (${f.done.bg}, ${f.done.fg})`)
  await clickOn(a, `${PANEL} .bs-ladder-title-picker`)
  const l = await a.js<{ top: number; bg: string; border: number; shadow: string; groups: string[]; rows: number; bad: string[]; current: string[]; greyed: number; notes: string[]; first: string } | null>(`(() => {
    const k = document.querySelector('.bs-ladder-picker'); if (!k) return null
    const s = getComputedStyle(k), rows = [...k.querySelectorAll('.bs-ladder-picker-row')]
    return { top: k.getBoundingClientRect().top - document.querySelector('.bs-ladder-title-picker').getBoundingClientRect().bottom, bg: s.backgroundColor, border: parseFloat(s.borderTopWidth), shadow: s.boxShadow,
      groups: [...k.querySelectorAll('.bs-ladder-picker-category-label')].map((e) => e.textContent), rows: rows.length,
      bad: rows.filter((r) => { const i = r.querySelector('.bs-ladder-lane').getBoundingClientRect(), t = r.children[2].textContent; return i.width !== 14 || i.height !== 36 || !/^[0-9.]+ to [0-9.]+ (kDa|kb|bp|nt)$/.test(t) || r.scrollWidth > r.clientWidth }).map((r) => r.textContent),
      current: rows.filter((r) => r.getAttribute('aria-current')).map((r) => r.textContent), greyed: rows.filter((r) => r.disabled).length, notes: [...k.querySelectorAll('.bs-ladder-picker-note')].map((e) => e.textContent), first: rows[0].textContent }
  })()`)
  check(l !== null, `${theme}: the title bar opens the list`)
  if (l) {
    check(parseColour(l.bg)[3] === 1 && l.border >= 1 && l.shadow !== 'none' && l.top >= 0, `${theme}: the list is a solid card with border and shadow under the title bar (${l.bg}, ${l.top} px under it)`)
    check(l.groups.join() === 'Protein,DNA,RNA', `${theme}: the groups are Protein, DNA, RNA (${l.groups.join()})`)
    check(l.rows >= 34 && l.bad.length === 0, `${theme}: every one of the ${l.rows} rows has its lane picture and its sizes, nothing cut off (${l.bad.join('; ') || 'none bad'})`)
    check(l.first === 'Precision Plus All BlueBio-Rad10 to 250 kDa', `${theme}: a row is name, maker, sizes (${l.first})`)
    check(l.current.length === 1 && l.current[0].startsWith('GeneRuler 100 bp Plus'), `${theme}: the ladder in use is marked (${l.current.join()})`)
    check(l.greyed > 0 && l.notes.length === 2 && l.notes.every((n) => n === 'This image has bp marks'), `${theme}: the protein and RNA ladders are greyed with the reason (${l.greyed} rows, ${l.notes.join('; ')})`)
  }
  if (SHOTS) await a.shot(path.join(SHOTS, `list-${theme}.png`))
  await clickOn(a, `${PANEL} .bs-ladder-title-picker`)
  check(await a.waitFor(`!document.querySelector('.bs-ladder-picker')`, 4000), `${theme}: the title bar closes the list again`)
}

function columnChecks(c: Column, precise: boolean): void {
  const at = `${c.maker} ${c.name}`
  check(c.units.length === 1 && c.rows.every((r) => /^[0-9.]+$/.test(r.text)), `${at}: the unit stands once as a heading, the labels hold only numbers (${c.units.join()}; ${c.rows.map((r) => r.text).join()})`)
  const over = c.rows.filter((r, i) => i > 0 && r.top < c.rows[i - 1].bottom - 0.05)
  check(over.length === 0, `${at}: no two labels overlap (${over.map((r) => r.text).join() || 'none'})`)
  const widths = c.rows.map((r) => r.right - r.left - r.textWidth)
  check(Math.max(...widths) - Math.min(...widths) <= 1 && Math.max(...widths) <= 20, `${at}: every label is as wide as its number (${Math.min(...widths).toFixed(1)} to ${Math.max(...widths).toFixed(1)} px more)`)
  const wide = c.name.startsWith('Chameleon Duo')
  check(c.laneWidth === (wide ? 112 : 78) && c.laneHeight === 470 && c.imgOver >= 1, `${at}: the lane is ${wide ? 112 : 78} px wide and 470 high, the drawing's edge cut off (${c.laneWidth} x ${c.laneHeight}, ${c.imgOver.toFixed(1)} px)`)
  check(c.rows.every((r) => Math.abs(r.dotGap) <= 0.5), `${at}: every dot touches the lane (${precise ? c.rows.map((r) => r.dotGap.toFixed(2)).join() : 'all within 0.5 px'})`)
  check(c.rows.every((r) => r.lineGap <= 0.5 && Math.abs(r.lineStart) <= 0.5), `${at}: every tick line runs from its label to its dot (0.5 px)`)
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
  check(await openImage(a, 'Phospho-ERK 20 min'), 'an image is open')
  await holdFocus(a)
  await takeLadderTool(a)
  check((await rectOf(a, '.bs-ladder-chooser')) !== null && (await rectOf(a, PANEL)) === null, 'with no ladder chosen yet, only the list opens')

  // every ladder of the list, on an image without marks
  const names = await a.js<string[]>(`[...document.querySelectorAll('.bs-ladder-picker-row__name')].map((e) => e.firstChild.textContent)`)
  check(names.length >= 34, `the list has ${names.length} ladders`)
  const precise = new Set(['Precision Plus All Blue', '1 kb Plus DNA Ladder', 'RiboRuler High Range'])
  for (const name of names) {
    check(await chooseLadder(a, name), `${name} can be chosen`)
    columnChecks(await a.js<Column>(COLUMN), precise.has(name))
  }

  // three marks: the states' accessible names; light and dark; the pictures
  for (const [name, shot] of [['Precision Plus All Blue', 'all-blue'], ['1 kb Plus DNA Ladder', 'neb-1kb-plus'], ['RiboRuler High Range', 'riboruler'], ['GeneRuler 100 bp Plus', 'generuler-100bp-plus']] as const) {
    check(await chooseLadder(a, name), `${name} is chosen for the marks`)
    for (const y of [0.3, 0.48, 0.66]) await placeAt(a, 0.12, y)
    const c = await a.js<Column>(COLUMN)
    check(c.aria.filter((t) => t.endsWith(', placed')).length === 3 && c.aria.filter((t) => t.endsWith(', next')).length === 1, `${name}: the accessible names say placed and next (${c.aria.slice(0, 5).join('; ')})`)
    if (SHOTS) {
      for (const theme of ['lightModern', 'darkModern']) {
        await setTheme(a, theme)
        await a.shot(path.join(SHOTS, `${shot}-${theme}.png`))
      }
      await setTheme(a, 'lightModern')
    }
    if (shot !== 'generuler-100bp-plus') for (let i = 0; i < 3; i++) await a.clickEl(`(b) => /^Undo/.test(b.getAttribute('aria-label') || b.title || '')`)
  }
  for (const theme of ['lightModern', 'darkModern']) await themeChecks(a, theme)
  await setTheme(a, 'lightModern')

  // the title bar moves the window (a real drag from the middle of it) and does not open the list
  const from = (await a.centerOf(`${PANEL} .bs-ladder-title-picker`))!
  const was = (await rectOf(a, PANEL))!
  const send = (type: 'mouseMove' | 'mouseDown' | 'mouseUp', dx: number, dy: number): void => a.win.webContents.sendInputEvent({ type, x: Math.round(from.x + dx), y: Math.round(from.y + dy), button: 'left', clickCount: 1, ...(type === 'mouseMove' ? { modifiers: ['leftButtonDown'] } : {}) })
  send('mouseDown', 0, 0)
  for (let i = 1; i <= 5; i++) {
    send('mouseMove', i * 40, -i * 4)
    await a.sleep(40)
  }
  send('mouseUp', 200, -20)
  await a.sleep(400)
  const now = (await rectOf(a, PANEL))!
  check(Math.abs(now.x - was.x - 200) <= 2 && Math.abs(now.y - was.y + 20) <= 2 && (await rectOf(a, '.bs-ladder-picker')) === null, `the title bar drags the window and the list stays closed (${now.x - was.x}, ${now.y - was.y})`)

  // a low window
  check(await chooseLadder(a, '1 kb Plus DNA Ladder'), 'a ladder with many sizes is chosen')
  for (const h of [640, 480]) {
    await a.size(1000, h)
    await a.sleep(300)
    const f = await a.js<Frame>(FRAME)
    const c = await a.js<Column>(COLUMN)
    check(f.panel.top >= 0 && f.panel.bottom <= f.vh && f.done.bottom <= f.vh, `${h} px high: the whole window, with Done, is on screen (${Math.round(f.panel.top)} to ${Math.round(f.panel.bottom)} of ${f.vh})`)
    check(c.laneHeight < 470 && c.rows.every((r, i) => i === 0 || r.top >= c.rows[i - 1].bottom - 0.05), `${h} px high: the lane is smaller (${Math.round(c.laneHeight)} px), its labels still apart`)
    const next = await a.js<boolean>(`(() => { const v = document.querySelector('.bs-ladder-view').getBoundingClientRect(), n = document.querySelector('.bs-ladder-value--active').getBoundingClientRect(); return n.top >= v.top - 1 && n.bottom <= v.bottom + 1 })()`)
    check(next, `${h} px high: the next size is in view`)
    if (SHOTS) await a.shot(path.join(SHOTS, `low-${h}.png`))
  }
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-ladder-panel-look: all checks passed' : `verify-ladder-panel-look: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
