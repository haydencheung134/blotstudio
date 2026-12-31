// Prompt 220 (spec Rev 301 TU-52, C-42..C-47, A-10; TP-6) - the Molecular weight ladder tour in the REAL built app, on the tutorial's sample library (a temp folder), at
// 1280 x 800 and at a non-maximised 1100 x 750 window, with REAL input (sendInputEvent):
//   - step 1 mentions `Manual` (single marks by hand, in the same list);
//   - the panel's ladder list (its title menu) is drawn in a top layer: a portal under <body> above the tutorial layer, inside the window, every row is what
//     elementFromPoint finds there, no row is shaded (computed colours, 4.5:1), and in the `sizes` step (target: the panel) the tutorial's frame goes round panel AND list;
//   - `Done`: its press mark is a RING round the button (not a dot on it), the ring's accent edge reads at 3:1 or more on the panel and its white halo (or, on the
//     panel-coloured button of Prompt 278, its accent edge) at 3:1 or more on the button; the ring does not cover the button's text;
//   - step 4: no callouts (`The ladder sizes, in kDa`, `The crop over lanes 2 to 4` removed); the text says the position is a y position relative to the crop, recorded on it
//     even though the ladder lane is outside it;
//   - step 5: Prompt 227 (TU-67) made it an action step (`Put it in a figure`); here only that it opens with its circles (visual-tutorial-ladder-227 checks it in full).
//   Prompt 227: the ladder list's layer is now just BELOW the tutorial layer (the tour's circle is drawn over it), so the top-layer check asks for that.
// Pictures go to qa-shots/220 (BS220_SHOTS overrides the folder). Needs `npm run build` first.
//   npm run verify -- --only visual-tutorial-ladder-220
import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { samplePoint, SAMPLE_LADDER_BAND_FRACTIONS } from '../src/shared/tutorialSample'
import { buildProblem, contrastRatio, launchRealApp, parseColour, prepareRealApp, type RealApp } from './helpers/realApp'
import { tickEveryLadder } from './helpers/ladderKit'
import { boxOf, kicker, nextStep, prevStep, realClickPast as realClick, realClickAtPast as realClickAt, sleep, stopDemoFirst, tutorialRoot, type Box } from './helpers/tutorialReworkKit'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const SHOTS = process.env['BS220_SHOTS'] ?? path.resolve('qa-shots/220')
fs.mkdirSync(SHOTS, { recursive: true })
const { root, userData } = tutorialRoot('bs-220-ladder-', 'ladder', 0)
// Prompt 341 (FX-5): one type at a time, so the default ten no longer fill the list; every ladder is ticked to have rows below the fold for the wheel
if (!fs.existsSync(path.join(userData, 'settings.json'))) fs.writeFileSync(path.join(userData, 'settings.json'), '{}')
tickEveryLadder(userData)
prepareRealApp(userData)

const N = 5
const STACK = '.bs-image-canvas-pane .bs-image-canvas-stack'
const TITLE = `(document.querySelector('.bs-tutorial-card-title')?.textContent ?? '')`
const cardText = (a: RealApp): Promise<string> => a.js<string>(`document.querySelector('.bs-tutorial-card-text')?.textContent ?? ''`)

// the open ladder list: its box, whether it is a top layer (a portal under <body>, z above the tutorial layer), each row's centre found by elementFromPoint inside the list,
// each row in a hole of the dim, and its text contrast
interface ListLook {
  box: Box | null
  portal: boolean
  z: number
  layerZ: number
  rows: number
  hit: number
  shaded: number
  minContrast: number
}
// Wave 331 (Prompt 333): the list has 37 rows and scrolls, so a row out of view is scrolled into the list first (as a user would) and judged there; every row is still judged
async function listLook(a: RealApp): Promise<ListLook> {
  const raw = await a.js<{ box: Box | null; portal: boolean; z: number; layerZ: number; rows: Array<{ hit: boolean; hole: boolean; fg: string; bg: string }> }>(`(async () => {
    const list = [...document.querySelectorAll('.bs-ladder-picker')].find((e) => e.getBoundingClientRect().width > 0)
    const layer = document.querySelector('.bs-tutorial-layer')
    const layerZ = layer ? Number(getComputedStyle(layer).zIndex) : 0
    if (!list) return { box: null, portal: false, z: 0, layerZ, rows: [] }
    const top = list.closest('.bs-ladder-picker-layer')
    const lb = list.getBoundingClientRect()
    const bgOf = (el) => { for (let e = el; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; if (c && !c.endsWith(', 0)') && c !== 'transparent') return c } return 'rgb(255, 255, 255)' }
    const start = list.scrollTop
    const rows = []
    for (const r of list.querySelectorAll('.bs-ladder-picker-row, .bs-ladder-types [data-type]')) {
      const rb = r.getBoundingClientRect(), vb = list.getBoundingClientRect()
      if (rb.top < vb.top || rb.bottom > vb.bottom) { list.scrollTop += rb.top - vb.top - 40; await new Promise((done) => setTimeout(done, 80)) }
      const rects = [...document.querySelectorAll('#bs-tutorial-dim-mask rect')].slice(1)
      const b = r.getBoundingClientRect(); const cx = b.left + Math.min(30, b.width / 2), cy = b.top + b.height / 2
      let hole = rects.length === 0
      for (const h of rects) { const x = Number(h.getAttribute('x')), y = Number(h.getAttribute('y')); if (cx >= x && cx <= x + Number(h.getAttribute('width')) && cy >= y && cy <= y + Number(h.getAttribute('height'))) hole = h.getAttribute('fill') === 'black' }
      const at = document.elementFromPoint(cx, cy)
      rows.push({ hit: !!at && list.contains(at), hole, fg: getComputedStyle(r).color, bg: bgOf(r) })
    }
    list.scrollTop = start
    return { box: { l: lb.left, t: lb.top, r: lb.right, b: lb.bottom }, portal: !!top && top.parentElement === document.body, z: top ? Number(getComputedStyle(top).zIndex) : 0, layerZ, rows }
  })()`)
  let minContrast = Infinity
  for (const r of raw.rows) minContrast = Math.min(minContrast, contrastRatio(parseColour(r.fg), parseColour(r.bg)))
  return { box: raw.box, portal: raw.portal, z: raw.z, layerZ: raw.layerZ, rows: raw.rows.length, hit: raw.rows.filter((r) => r.hit).length, shaded: raw.rows.filter((r) => !r.hole).length, minContrast }
}
async function judgeList(a: RealApp, tag: string, what: string, topLayer: boolean): Promise<ListLook> {
  const look = await listLook(a)
  const w = await a.js<number>('window.innerWidth')
  const h = await a.js<number>('window.innerHeight')
  check(look.rows >= 2, `${tag}: ${what}: the ladder list is open (${look.rows} rows)`)
  check(look.box !== null && look.box.l >= 0 && look.box.t >= 0 && look.box.r <= w && look.box.b <= h, `${tag}: ${what}: the list is inside the window (${JSON.stringify(look.box)} in ${w} x ${h})`)
  check(look.shaded === 0, `${tag}: ${what}: no row is shaded (every row in a hole of the dim; shaded ${look.shaded})`)
  check(look.hit === look.rows, `${tag}: ${what}: elementFromPoint at every row finds the list (${look.hit} of ${look.rows})`)
  check(look.minContrast >= 4.5, `${tag}: ${what}: the list's text reads at 4.5:1 or more (lowest ${look.minContrast.toFixed(2)}:1)`)
  // Prompt 227 (TU-67): the list sits just below the tutorial layer (as the suggestion list does), so the tour's circle is drawn over it; it stays a portal, unshaded and pressable
  if (topLayer) check(look.portal && look.z > 0 && look.z < look.layerZ, `${tag}: ${what}: the list is a layer of its own (a portal under <body>: ${look.portal}; z ${look.z} just below the tutorial layer's ${look.layerZ}, so the circle is on top)`)
  // Wave 331: the rows below the fold are reached with the real wheel while the tutorial is up
  if (look.box) {
    const listTop = `[...document.querySelectorAll('.bs-ladder-picker')].find((e) => e.getBoundingClientRect().width > 0)`
    const x = Math.round((look.box.l + look.box.r) / 2)
    const y = Math.round((look.box.t + look.box.b) / 2)
    // up to three notches: the page gets every one, but Chromium does not always apply the first synthetic notch of a gesture
    let scrolled = false
    a.win.webContents.sendInputEvent({ type: 'mouseMove', x, y })
    for (let notch = 0; notch < 3 && !scrolled; notch++) {
      await sleep(200)
      a.win.webContents.sendInputEvent({ type: 'mouseWheel', x, y, deltaX: 0, deltaY: -240, canScroll: true })
      scrolled = await a.waitFor(`${listTop}?.scrollTop > 0`, 1000)
    }
    check(scrolled, `${tag}: ${what}: the wheel scrolls the list to its lower rows`)
    await a.js(`(() => { const l = ${listTop}; if (l) l.scrollTop = 0 })()`)
    await sleep(300)
  }
  return look
}

async function onStack(a: RealApp, x: number, y: number): Promise<{ x: number; y: number } | null> {
  const s = await boxOf(a, STACK)
  return s ? { x: s.l + (s.r - s.l) * samplePoint(x), y: s.t + (s.b - s.t) * samplePoint(y) } : null
}

async function pass(a: RealApp, w: number, h: number): Promise<void> {
  const tag = `${w}x${h}`
  if (a.win.isMaximized()) a.win.unmaximize()
  await a.size(w, h)
  check(!a.win.isMaximized() && (await a.js<number>('window.innerWidth')) === w && (await a.js<number>('window.innerHeight')) === h, `${tag}: the window is ${w} x ${h}, not maximised`)
  // ---- step 1: Manual mentioned ----
  check(await a.waitFor(kicker(1, N), 20000), `${tag}: the ladder tour is at Step 1 of ${N}`)
  const t1 = await cardText(a)
  check(/Manual/.test(t1) && /by hand/.test(t1) && /Ladder/.test(t1), `${tag}: step 1 mentions \`Manual\` in the same list, for single marks by hand`)
  check(await a.waitFor(`!!document.querySelector('.bs-tutorial-ring') && !!document.querySelector(${JSON.stringify(STACK)})`, 15000), `${tag}: step 1: the blot is open, the control ringed`)
  check(await realClick(a, '[data-tutorial="mw-marker"] .bs-tool-picker__entry'), `${tag}: step 1: a real press on MW marker (Ladder)`)
  check(await a.waitFor(kicker(2, N), 10000), `${tag}: Step 2 of ${N}`)
  // ---- step 2: the list (the chooser the first time; the panel's own list after a ladder was chosen) ----
  check(await a.waitFor(`!!document.querySelector('.bs-ladder-picker-row')`, 10000), `${tag}: step 2: the ladder list is open`)
  await sleep(1500)
  const panelList = await a.js<boolean>(`!!document.querySelector('.bs-ladder-picker-layer .bs-ladder-picker')`)
  const look2 = await judgeList(a, tag, panelList ? "step 2: the panel's list" : 'step 2: the chooser', panelList)
  if (panelList) {
    const ring = await boxOf(a, '.bs-tutorial-ring')
    const panel = await boxOf(a, '.bs-mw-ladder-panel')
    const holds = (o: Box | null, i: Box | null): boolean => !!o && !!i && o.l <= i.l + 0.5 && o.t <= i.t + 0.5 && o.r >= i.r - 0.5 && o.b >= i.b - 0.5
    check(holds(ring, look2.box) && holds(ring, panel), `${tag}: step 2: the tutorial's frame goes round the panel AND its list (ring ${JSON.stringify(ring)}, list ${JSON.stringify(look2.box)}, panel ${JSON.stringify(panel)})`)
  }
  await a.shot(path.join(SHOTS, `ladder-list-step2-${panelList ? 'panel-list' : 'chooser'}-${tag}.png`))
  check(await realClick(a, '.bs-ladder-picker-row'), `${tag}: step 2: a real press on the first ladder`)
  check(await a.waitFor(kicker(3, N), 10000), `${tag}: Step 3 of ${N}`)
  // ---- step 3: the panel's title list on top; two marks; Done with its ring ----
  check(await a.waitFor(`!!document.querySelector('.bs-mw-ladder-panel .bs-ladder-done')`, 10000), `${tag}: step 3: the panel is open with Done`)
  check(await a.waitFor(`window.api.tutorial.progress().then((p) => p && p.ladderMarks === 0)`, 10000), `${tag}: step 3 starts with no marks`)
  await sleep(1200)
  await stopDemoFirst(a) // Prompt 224 (TU-60): nothing outside the card is taken during the step's first demo play, a DOM click neither
  await a.js(`document.querySelector('.bs-ladder-title-picker')?.click()`)
  await sleep(700)
  await judgeList(a, tag, "step 3: the panel's title list", true)
  await a.shot(path.join(SHOTS, `ladder-list-on-top-${tag}.png`))
  await a.js(`document.querySelector('.bs-ladder-title-picker')?.click()`)
  await sleep(400)
  check(!(await a.js<boolean>(`!!document.querySelector('.bs-ladder-picker-layer')`)), `${tag}: step 3: the title list closes again (its layer is gone)`)
  const b0 = await onStack(a, 0.0625, SAMPLE_LADDER_BAND_FRACTIONS[0])
  if (b0) await realClickAt(a, b0.x, b0.y)
  check(await a.waitFor(`window.api.tutorial.progress().then((p) => p && p.ladderMarks === 1)`, 5000), `${tag}: step 3: the first band's mark`)
  const b1 = await onStack(a, 0.0625, SAMPLE_LADDER_BAND_FRACTIONS[1])
  if (b1) await realClickAt(a, b1.x, b1.y)
  check(await a.waitFor(`window.api.tutorial.progress().then((p) => p && p.ladderMarks === 7)`, 8000), `${tag}: step 3: the other five are placed (seven marks)`)
  await sleep(1200)
  const done = await a.js<{ ring: Box | null; button: Box | null; text: Box | null; accent: string; buttonBg: string; panelBg: string; kinds: string[] }>(`(() => {
    const btn = document.querySelector('.bs-mw-ladder-panel .bs-ladder-done'); if (!btn) return { ring: null, button: null, text: null, accent: '', buttonBg: '', panelBg: '', kinds: [] }
    const bb = btn.getBoundingClientRect()
    const marks = [...document.querySelectorAll('.bs-tutorial-press-mark')]
    const mark = marks.find((m) => { const r = m.getBoundingClientRect(); return r.left <= bb.left && r.top <= bb.top && r.right >= bb.right && r.bottom >= bb.bottom })
    const range = document.createRange(); range.selectNodeContents(btn); const tr = range.getBoundingClientRect()
    const box = (r) => ({ l: r.left, t: r.top, r: r.right, b: r.bottom })
    const bgOf = (el) => { for (let e = el; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; if (c && !c.endsWith(', 0)') && c !== 'transparent') return c } return 'rgb(255, 255, 255)' }
    return { ring: mark ? box(mark.getBoundingClientRect()) : null, button: box(bb), text: box(tr), accent: mark ? getComputedStyle(mark).borderTopColor : '', buttonBg: getComputedStyle(btn).backgroundColor, panelBg: bgOf(btn.parentElement), kinds: marks.map((m) => m.getAttribute('data-mark') ?? '') }
  })()`)
  check(done.ring !== null && done.kinds.includes('ring'), `${tag}: step 3: the press mark on Done is a RING round the button, not a dot on it (${JSON.stringify(done.ring)} round ${JSON.stringify(done.button)}; marks ${done.kinds.join(', ')})`)
  const white: [number, number, number, number] = [255, 255, 255, 1]
  const onPanel = done.accent ? contrastRatio(parseColour(done.accent), parseColour(done.panelBg)) : 0
  // Prompt 278 (BTN-3) CHANGED THIS CHECK: `Done` became a secondary small button (panel fill, no longer blue), so the ring must read on the button by
  // one of its two edges: the white halo on a filled button, or the accent edge on a panel-coloured one
  const buttonBg = parseColour(done.buttonBg || 'rgb(0, 0, 0)')
  const haloOnButton = contrastRatio(white, buttonBg)
  const edgeOnButton = done.accent ? contrastRatio(parseColour(done.accent), buttonBg) : 0
  const onButton = Math.max(haloOnButton, edgeOnButton)
  check(onPanel >= 3 && onButton >= 3, `${tag}: step 3: the ring reads: its accent edge ${onPanel.toFixed(2)}:1 on the panel (${done.panelBg}), on the button (${done.buttonBg}) its white halo ${haloOnButton.toFixed(2)}:1 / its accent edge ${edgeOnButton.toFixed(2)}:1`)
  const clear = !!done.ring && !!done.text && (done.ring.l + 1 < done.text.l && done.ring.r - 1 > done.text.r && done.ring.t + 1 < done.text.t && done.ring.b - 1 > done.text.b)
  check(clear, `${tag}: step 3: the ring does not cover Done's text (text ${JSON.stringify(done.text)})`)
  await a.shot(path.join(SHOTS, `ladder-done-ring-${tag}.png`))
  check(await realClick(a, '.bs-mw-ladder-panel .bs-ladder-done'), `${tag}: step 3: a real press on Done`)
  check(await a.waitFor(kicker(4, N), 8000), `${tag}: Done finishes the step: Step 4 of ${N}`)
  // ---- step 4: no callouts; relative y text ----
  await sleep(1500)
  const callouts = await a.js<number>(`document.querySelectorAll('[data-testid="tutorial-callout-label"]').length`)
  check(callouts === 0, `${tag}: step 4: the two callouts are gone (${callouts} labels)`)
  const t4 = await cardText(a)
  check(/y position relative to the crop/.test(t4) && /recorded on the crop/.test(t4) && /outside/.test(t4), `${tag}: step 4 says each position is a y position relative to the crop, recorded on it even with the ladder outside it`)
  await a.shot(path.join(SHOTS, `ladder-step4-text-${tag}.png`))
  // ---- step 5: Prompt 227 (TU-67) made it an action step (drop the crop into the figure, then move its left handle up); its parts are checked by visual-tutorial-ladder-227 ----
  check(await nextStep(a), `${tag}: step 4: \`›\` moves on`)
  check(await a.waitFor(`${kicker(5, N)} && ${TITLE} === 'Put it in a figure'`, 10000), `${tag}: Step 5 of ${N}: Put it in a figure`)
  check(await a.waitFor(`!!document.querySelector('[data-tutorial="figure-grid"]') && !!window.__BS_TUTORIAL_AREA_BOX && !!window.__BS_TUTORIAL_AREA_BOX('merged-cell')`, 15000), `${tag}: step 5: the Ladder figure is open (its merged cell measured)`)
  const panelId = await a.js<string>(`window.api.tutorial.progress().then((p) => (p ? p.ladderPanelId : ''))`)
  check(panelId !== '', `${tag}: step 5: the Ladder figure exists (${panelId})`)
  await stopDemoFirst(a)
  await sleep(600)
  const marks5 = await a.js<number>(`document.querySelectorAll('.bs-tutorial-press-mark').length`)
  const path5 = await a.js<number>(`document.querySelectorAll('[data-testid="tutorial-guide-path"]').length`)
  check(marks5 === 2 && path5 >= 1, `${tag}: step 5: an action step (Prompt 227): its two circles (card, cell) and the dotted path (${marks5} marks, ${path5} paths)`)
}

async function run(a: RealApp): Promise<void> {
  await pass(a, 1280, 800)
  let guard = 0
  while (guard++ < 10 && !(await a.js<boolean>(kicker(1, N)))) {
    if (!(await prevStep(a))) break
    await sleep(700)
  }
  await pass(a, 1100, 750)
}

async function main(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    log.push(`  FAIL ${problem}`)
    failures++
  } else {
    try {
      const a = await launchRealApp(root)
      await run(a)
    } catch (error) {
      log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
      failures++
    }
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-visual-tutorial-ladder-220: all checks passed' : `verify-visual-tutorial-ladder-220: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
