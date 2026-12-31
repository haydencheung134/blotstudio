// Prompt 212 (spec Rev 300 TU-35, TU-17 amended, TP-6) - the reworked `Molecular weight ladder` tour in the REAL built app, on the tutorial's sample library (a temp folder),
// at a 1280 x 800 and at a non-maximised 1100 x 750 window, with REAL mouse input (sendInputEvent):
//   - step 1 is an action step (`Step 1 of 5`, not optional): the blot is open WITH the planned crop over lanes 2 to 4 already on it; a real press on `MW marker` arms Ladder;
//   - the ladder list (the chooser at 1280 x 800, the panel's own list at 1100 x 750) and the panel open LEFT of the image: their boxes do not overlap the image's box; no
//     shade covers the list (its rows sit in a hole of the tutorial's dim) and its text reads at 4.5:1 or more (computed colours);
//   - the mark step: a press on `Done` before the marks, or on the second band first, is refused (orange border); the first band, then the second (each with its press
//     marker), then the other five are placed for the user (seven marks); the step is not done until a real press on `Done` in the panel;
//   - the crop step is a card; Prompt 220 (TU-52): its two small callout labels are gone (and a fifth step, the figure, follows: verify-visual-tutorial-ladder-220).
// Pictures go to qa-shots/212 (BS212_SHOTS overrides the folder). Needs `npm run build` first.
//   npm run verify -- --only visual-tutorial-ladder-left
import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { samplePoint, SAMPLE_LADDER_BAND_FRACTIONS } from '../src/shared/tutorialSample'
import { buildProblem, contrastRatio, launchRealApp, parseColour, prepareRealApp, type RealApp } from './helpers/realApp'
import { boxOf, kicker, overlaps, prevStep, realClickPast as realClick, realClickAtPast as realClickAt, sleep, stopDemoFirst, tutorialRoot, type Box } from './helpers/tutorialReworkKit'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const SHOTS = process.env['BS212_SHOTS'] ?? path.resolve('qa-shots/212')
fs.mkdirSync(SHOTS, { recursive: true })
const { root, userData } = tutorialRoot('bs-212-ladder-', 'ladder', 0)
prepareRealApp(userData)

const STACK = '.bs-image-canvas-pane .bs-image-canvas-stack'
const progress = (a: RealApp): Promise<Record<string, number>> => a.js<Record<string, number>>('window.api.tutorial.progress()')
const wrong = (a: RealApp): Promise<boolean> => a.js<boolean>(`document.querySelector('.bs-tutorial-card')?.getAttribute('data-wrong') === 'true'`)

// the list rows: each row's centre is in a HOLE of the tutorial's dim (the last mask rect over it is black), and its text contrast on the list's background
// Wave 331 (Prompt 333): the list has 37 rows and scrolls, so a row out of view is scrolled into the list first (as a user would) and judged there; every row is still judged
async function listLook(a: RealApp): Promise<{ rows: number; shaded: number; minContrast: number; box: Box | null; colours: string[] }> {
  const raw = await a.js<{ rows: Array<{ hole: boolean; fg: string; bg: string }>; box: Box | null }>(`(async () => {
    const list = [...document.querySelectorAll('.bs-ladder-picker')].find((e) => e.getBoundingClientRect().width > 0)
    if (!list) return { rows: [], box: null }
    const lb = list.getBoundingClientRect()
    const bgOf = (el) => { for (let e = el; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; if (c && !c.endsWith(', 0)') && c !== 'transparent') return c } return 'rgb(255, 255, 255)' }
    const start = list.scrollTop
    const rows = []
    for (const r of list.querySelectorAll('.bs-ladder-picker-row, .bs-ladder-picker-category-label')) {
      const rb = r.getBoundingClientRect(), vb = list.getBoundingClientRect()
      if (rb.top < vb.top || rb.bottom > vb.bottom) { list.scrollTop += rb.top - vb.top - 40; await new Promise((done) => setTimeout(done, 80)) }
      const rects = [...document.querySelectorAll('#bs-tutorial-dim-mask rect')].slice(1)
      const b = r.getBoundingClientRect(); const cx = b.left + Math.min(30, b.width / 2), cy = b.top + b.height / 2
      let hole = rects.length === 0
      for (const h of rects) { const x = Number(h.getAttribute('x')), y = Number(h.getAttribute('y')); if (cx >= x && cx <= x + Number(h.getAttribute('width')) && cy >= y && cy <= y + Number(h.getAttribute('height'))) hole = h.getAttribute('fill') === 'black' }
      if (cy < lb.top || cy > lb.bottom) hole = false // not reachable by scrolling: not visible in the list
      rows.push({ hole, fg: getComputedStyle(r).color, bg: bgOf(r) })
    }
    list.scrollTop = start
    return { rows, box: { l: lb.left, t: lb.top, r: lb.right, b: lb.bottom } }
  })()`)
  let minContrast = Infinity
  for (const r of raw.rows) minContrast = Math.min(minContrast, contrastRatio(parseColour(r.fg), parseColour(r.bg)))
  return { rows: raw.rows.length, shaded: raw.rows.filter((r) => !r.hole).length, minContrast, box: raw.box, colours: [...new Set(raw.rows.map((r) => `${r.fg} on ${r.bg}`))] }
}

function judgeList(tag: string, what: string, look: Awaited<ReturnType<typeof listLook>>, image: Box | null): void {
  check(look.rows >= 2, `${tag}: ${what}: the ladder list is on screen (${look.rows} rows)`)
  check(look.shaded === 0, `${tag}: ${what}: no shade covers the list (every row is in a hole of the dim; shaded rows: ${look.shaded})`)
  check(look.minContrast >= 4.5, `${tag}: ${what}: the list's text reads at 4.5:1 or more (lowest ${look.minContrast.toFixed(2)}:1; ${look.colours.join('; ')})`)
  check(look.box !== null && image !== null && !overlaps(look.box, image) && look.box.r <= image.l, `${tag}: ${what}: the list is LEFT of the image and does not overlap it (list ${JSON.stringify(look.box)}, image ${JSON.stringify(image)})`)
  check(look.box !== null && look.box.l >= 0 && look.box.b <= (look.box.b + 1) && look.box.r - look.box.l >= 279.5, `${tag}: ${what}: the list is inside the window and at least 280 px wide (${look.box ? Math.round(look.box.r - look.box.l) : 0} px)`)
}

// the viewport point of a blot fraction on the image stack
async function onStack(a: RealApp, x: number, y: number): Promise<{ x: number; y: number } | null> {
  const s = await boxOf(a, STACK)
  return s ? { x: s.l + (s.r - s.l) * samplePoint(x), y: s.t + (s.b - s.t) * samplePoint(y) } : null
}

async function pass(a: RealApp, w: number, h: number, first: boolean): Promise<void> {
  const tag = `${w}x${h}`
  if (a.win.isMaximized()) a.win.unmaximize()
  await a.size(w, h)
  check(!a.win.isMaximized() && (await a.js<number>('window.innerWidth')) === w && (await a.js<number>('window.innerHeight')) === h, `${tag}: the window is ${w} x ${h}, not maximised`)
  // ---- step 1: an action step; the planned crop is already on the blot ----
  check(await a.waitFor(kicker(1, 5), 20000), `${tag}: the ladder tour is at Step 1 of 5`)
  const card1 = await a.js<string>(`document.querySelector('.bs-tutorial-card')?.textContent ?? ''`)
  // Prompt 227 (TU-67): the ladder texts are 25 words or fewer, so step 1 names the ladder lane and the choice only (the crop is seen on the blot)
  check(/ladder in lane 1/.test(card1) && /MW marker/.test(card1) && /Ladder/.test(card1) && !/optional/i.test(card1), `${tag}: step 1 says the ladder is in lane 1 and asks for Ladder from MW marker (not optional)`)
  check(await a.waitFor(`window.api.tutorial.progress().then((p) => p && p.ladderCrops === 1)`, 10000), `${tag}: the planned crop is on the ladder blot before any action (one crop)`)
  check(await a.waitFor(`!!document.querySelector(${JSON.stringify(STACK)})`, 10000), `${tag}: the ladder blot is open`)
  if (first) {
    const picker = await a.js<string>(`[...document.querySelectorAll('.bs-tutorial-flow-optional')].map((e) => e.textContent).join('')`)
    check(picker === '', `${tag}: nothing on screen says optional`)
    await sleep(1500)
    await a.shot(path.join(SHOTS, `ladder-1-first-step-${tag}.png`))
  }
  check(await a.waitFor(`!!document.querySelector('.bs-tutorial-ring')`, 10000), `${tag}: step 1: the control is ringed (the step is live)`)
  check(await realClick(a, '[data-tutorial="mw-marker"] .bs-tool-picker__entry'), `${tag}: step 1: a real press on MW marker (its bar entry is Ladder)`)
  check(await a.waitFor(kicker(2, 5), 10000), `${tag}: choosing Ladder moves on to Step 2 of 5`)
  // ---- step 2: the ladder list (the chooser first time; the panel's own list when a ladder was chosen before) ----
  check(await a.waitFor(`!!document.querySelector('.bs-ladder-picker-row')`, 10000), `${tag}: step 2: the ladder list is open`)
  await sleep(1200)
  const image = await boxOf(a, STACK)
  judgeList(tag, first ? 'the chooser' : "the panel's list", await listLook(a), image)
  const panelNow = (await boxOf(a, '.bs-mw-ladder-panel')) ?? (await boxOf(a, '.bs-ladder-chooser'))
  check(panelNow !== null && image !== null && !overlaps(panelNow, image) && panelNow.r <= image.l, `${tag}: step 2: the panel box is left of the image box, no overlap (${JSON.stringify(panelNow)} vs ${JSON.stringify(image)})`)
  await a.shot(path.join(SHOTS, `ladder-2-list-left-${tag}.png`))
  check(await realClick(a, '.bs-ladder-picker-row'), `${tag}: step 2: a real press on the first ladder`)
  check(await a.waitFor(kicker(3, 5), 10000), `${tag}: choosing a ladder moves on to Step 3 of 5`)
  // ---- step 3: two marks, the rest filled, then Done ----
  check(await a.waitFor(`!!document.querySelector('.bs-mw-ladder-panel .bs-ladder-done')`, 10000), `${tag}: step 3: the ladder panel is open with its Done button`)
  check(await a.waitFor(`window.api.tutorial.progress().then((p) => p && p.ladderMarks === 0)`, 10000), `${tag}: step 3 starts with no marks`)
  await sleep(1200)
  const image3 = await boxOf(a, STACK)
  const panel3 = await boxOf(a, '.bs-mw-ladder-panel')
  check(panel3 !== null && image3 !== null && !overlaps(panel3, image3) && panel3.r <= image3.l && panel3.l >= 0, `${tag}: step 3: the panel is LEFT of the image and does not overlap it (panel ${JSON.stringify(panel3)}, image ${JSON.stringify(image3)})`)
  // the panel's own title list: opened by its ▾ (a DOM press: the step accepts only the marks and Done), left of the image, unshaded, readable
  await stopDemoFirst(a) // Prompt 224 (TU-60): nothing outside the card is taken during the step's first demo play, a DOM click neither
  await a.js(`document.querySelector('.bs-ladder-title-picker')?.click()`)
  await sleep(600)
  judgeList(tag, "step 3: the panel's title list", await listLook(a), image3)
  await a.js(`document.querySelector('.bs-ladder-title-picker')?.click()`)
  await sleep(400)
  // Prompt 217 (TU-39): the press marks replace the guide's press dots
  const markers = await a.js<Array<{ x: number; y: number }>>(`[...document.querySelectorAll('.bs-tutorial-press-mark')].map((c) => { const b = c.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 } })`)
  const band0 = await onStack(a, 0.0625, SAMPLE_LADDER_BAND_FRACTIONS[0])
  const band1 = await onStack(a, 0.0625, SAMPLE_LADDER_BAND_FRACTIONS[1])
  const near = (p: { x: number; y: number } | null): boolean => p !== null && markers.some((m) => Math.hypot(m.x - p.x, m.y - p.y) <= 4)
  check(near(band0) && near(band1), `${tag}: step 3: a press marker on each of the two expected bands (${markers.length} markers)`)
  // refused: Done before the marks; the second band before the first
  await realClick(a, '.bs-mw-ladder-panel .bs-ladder-done')
  check((await wrong(a)) && (await a.js<boolean>(kicker(3, 5))) && (await boxOf(a, '.bs-mw-ladder-panel')) !== null, `${tag}: step 3: Done before the marks is refused (orange border; the panel stays; still Step 3)`)
  if (band1) await realClickAt(a, band1.x, band1.y)
  check((await wrong(a)) && (await progress(a)).ladderMarks === 0, `${tag}: step 3: the second band before the first is refused (no mark)`)
  if (band0) await realClickAt(a, band0.x, band0.y)
  check(await a.waitFor(`window.api.tutorial.progress().then((p) => p && p.ladderMarks === 1)`, 5000), `${tag}: step 3: the first band's press places a mark`)
  if (band1) await realClickAt(a, band1.x, band1.y)
  check(await a.waitFor(`window.api.tutorial.progress().then((p) => p && p.ladderMarks === 7)`, 8000), `${tag}: step 3: after the second mark the other five are placed for the user (seven marks)`)
  await sleep(1500)
  check(await a.js<boolean>(kicker(3, 5)), `${tag}: step 3: seven marks alone do not finish the step (it waits for Done)`)
  check(await a.waitFor(`document.querySelectorAll('.bs-mw-value-bubble').length >= 7`, 5000), `${tag}: step 3: the seven sizes are drawn on the blot`)
  await a.shot(path.join(SHOTS, `ladder-3-after-two-marks-${tag}.png`))
  check(await realClick(a, '.bs-mw-ladder-panel .bs-ladder-done'), `${tag}: step 3: a real press on Done`)
  check(await a.waitFor(kicker(4, 5), 8000), `${tag}: Done finishes the step: Step 4 of 5`)
  check((await boxOf(a, '.bs-mw-ladder-panel')) === null, `${tag}: Done closed the panel`)
  // ---- step 4: a card; Prompt 220 (TU-52): no callout labels any more ----
  await sleep(1200)
  check(await a.js<boolean>(`document.querySelectorAll('[data-testid="tutorial-callout-label"]').length === 0`), `${tag}: step 4: no callout labels are drawn (Prompt 220)`)
  const p4 = await progress(a)
  check(p4.ladderMarks === 7 && p4.ladderCrops === 1, `${tag}: step 4: seven marks and the one planned crop (${p4.ladderMarks}, ${p4.ladderCrops})`)
  await a.shot(path.join(SHOTS, `ladder-4-after-done-card-${tag}.png`))
}

async function run(a: RealApp): Promise<void> {
  await pass(a, 1280, 800, true)
  let guard = 0
  while (guard++ < 8 && !(await a.js<boolean>(kicker(1, 5)))) {
    if (!(await prevStep(a))) break
    await sleep(500)
  }
  await pass(a, 1100, 750, false)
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
  console.log(failures === 0 ? 'verify-visual-tutorial-ladder-left: all checks passed' : `verify-visual-tutorial-ladder-left: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
