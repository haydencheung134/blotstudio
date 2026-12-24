// Prompt 217 (spec Rev 301 TU-38..TU-44, TP-6) - tutorial engine round 3 in the REAL built app, on the tutorial's sample library (a temp folder), at a 1280 x 800 and at a
// non-maximised 1100 x 750 window (both sizes run every check and take every picture):
//   - TU-38: the card's last row is `‹ Step x of y ›` (32 px buttons, 20 px arrows), at the same distance from the card's bottom edge at two text lengths; `Show me again` is
//     in that row from the start (disabled) and the card's height is the same before and after a play;
//   - TU-39 / TU-40: a step with a drag (The basics `Draw a crop`) shows press marks and NO card arrow; on The basics' Finish step the mark lies on `Finish`, the main
//     (left) part of `Finish ▾`, and a real press there counts (no hint, no orange border; the list opens; nothing is saved); callout arrows start at their labels;
//   - TU-43: `›` on the last step shows the finished card (`Done`, no arrow, no mark), `‹` goes back to the last step;
//   - TU-44: from step 2 of The basics, `Choose a different tour` opens the picker above the tour and a real press on `Drawing regions` starts it;
//   - TU-42: Drawing regions, a Band Select drawn on step 3 (real input), then `‹` twice: the shape is gone from the sample.
// Pictures in qa-shots/217 (BS217_SHOTS overrides). Needs `npm run build` first.
//   npm run verify -- --only visual-tutorial-engine-217
import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'
import { boxOf, kicker, nextStep, prevStep, realClickAt, sleep, tutorialRoot, type Box } from './helpers/tutorialReworkKit'
import { runStepInput, TourDriver } from './helpers/tourDriver'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const SHOTS = process.env['BS217_SHOTS'] ?? path.resolve('qa-shots/217')
const { root, userData } = tutorialRoot('bs-217-engine-', 'basics', 0)
prepareRealApp(userData)

const CARD = '.bs-tutorial-card'
const NAV = '[data-testid="tutorial-nav-row"]'
const ARROWS = `document.querySelectorAll('[data-testid="tutorial-arrow-line"]').length`
const MARKS = `[...document.querySelectorAll('.bs-tutorial-press-mark')]`
const cardShot = async (a: RealApp, name: string): Promise<void> => {
  const c = await boxOf(a, CARD)
  if (c) await a.shot(path.join(SHOTS, name), { x: Math.max(0, Math.round(c.l - 8)), y: Math.max(0, Math.round(c.t - 8)), width: Math.round(c.r - c.l + 16), height: Math.round(c.b - c.t + 16) })
}
async function navGeometry(a: RealApp): Promise<{ card: Box; nav: Box; last: boolean; btn: { w: number; h: number; font: number }; kicker: string } | null> {
  return a.js(`(() => {
    const card = document.querySelector('${CARD}'); const nav = document.querySelector('${NAV}'); if (!card || !nav) return null
    const box = (e) => { const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom } }
    const btn = nav.querySelector('.bs-tutorial-nav'); const bb = btn.getBoundingClientRect()
    return { card: box(card), nav: box(nav), last: card.lastElementChild === nav, btn: { w: bb.width, h: bb.height, font: parseFloat(getComputedStyle(btn).fontSize) }, kicker: nav.querySelector('.bs-tutorial-card-kicker')?.textContent ?? '' }
  })()`)
}
async function marks(a: RealApp): Promise<Array<Box & { kind: string }>> {
  return a.js(`${MARKS}.map((e) => { const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom, kind: e.getAttribute('data-mark') } })`)
}

async function pass(a: RealApp, d: TourDriver, w: number, h: number): Promise<void> {
  const tag = `${w}x${h}`
  if (a.win.isMaximized()) a.win.unmaximize()
  await a.size(w, h)
  check(!a.win.isMaximized() && (await a.js<number>('window.innerWidth')) === w, `${tag}: the window is ${w} x ${h}, not maximised`)
  for (let i = 0; i < 8 && !(await a.js<boolean>(kicker(1, 7))); i++) {
    await prevStep(a)
    await sleep(300)
  }
  check(await a.waitFor(kicker(1, 7), 15000), `${tag}: The basics is at step 1 of 7`)

  // ----- TU-40: the callout step's arrows start at their labels (none from the card) -----
  check(await a.waitFor(`document.querySelectorAll('[data-testid="tutorial-callout-label"]').length === 2 && ${ARROWS} >= 1`, 10000), `${tag}: step 1 shows its two callouts with arrows`)
  await sleep(600)
  const callouts = await a.js<{ starts: Array<{ x: number; y: number }>; labels: Box[]; card: Box }>(`(() => {
    const box = (e) => { const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom } }
    return { starts: [...document.querySelectorAll('[data-testid="tutorial-arrow-line"]')].map((l) => ({ x: Number(l.getAttribute('x1')), y: Number(l.getAttribute('y1')) })),
      labels: [...document.querySelectorAll('[data-testid="tutorial-callout-label"]')].map(box), card: box(document.querySelector('${CARD}')) }
  })()`)
  const onEdge = (p: { x: number; y: number }, b: Box): boolean => p.x >= b.l - 1.5 && p.x <= b.r + 1.5 && p.y >= b.t - 1.5 && p.y <= b.b + 1.5
  check(callouts.starts.length > 0 && callouts.starts.every((p) => callouts.labels.some((l) => onEdge(p, l))), `${tag}: every callout arrow starts at a label (${JSON.stringify(callouts.starts)})`)
  check(callouts.starts.every((p) => !onEdge(p, callouts.card)), `${tag}: no arrow starts at the card`)
  await a.shot(path.join(SHOTS, `callouts-arrows-from-labels-${tag}.png`))

  // ----- TU-38: the bottom row at two text lengths -----
  const g1 = await navGeometry(a)
  check(!!g1 && g1.last && g1.kicker === 'Step 1 of 7', `${tag}: the card's last row is \`‹ Step 1 of 7 ›\` (${g1?.kicker})`)
  check(!!g1 && g1.btn.w >= 32 && g1.btn.h >= 32 && g1.btn.font >= 30, `${tag}: the arrows are 32 px buttons with 30 px glyphs (${JSON.stringify(g1?.btn)})`)
  check(await nextStep(a), `${tag}: \`›\` to step 2`)
  check(await a.waitFor(kicker(2, 7), 5000), `${tag}: step 2 is shown`)
  await sleep(500)
  const g2 = await navGeometry(a)
  const gap1 = g1 ? g1.card.b - g1.nav.b : NaN
  const gap2 = g2 ? g2.card.b - g2.nav.b : NaN
  check(!!g1 && !!g2 && Math.abs(g1.card.b - g1.card.t - (g2.card.b - g2.card.t)) > 4, `${tag}: steps 1 and 2 have different text lengths (card heights ${g1 ? Math.round(g1.card.b - g1.card.t) : '?'} / ${g2 ? Math.round(g2.card.b - g2.card.t) : '?'})`)
  check(Math.abs(gap1 - gap2) < 0.5 && gap1 <= 16, `${tag}: the row sits on the card's bottom edge at both lengths (${gap1.toFixed(1)} / ${gap2.toFixed(1)} px)`)

  // ----- TU-38: `Show me again` is there from the start (disabled); the card's height is the same before and after a play -----
  check(await a.waitFor(`!!document.querySelector('.bs-tutorial-show-again')?.disabled`, 3000), `${tag}: \`Show me again\` is in the row from the start, disabled until the first play ends`)
  const before = await boxOf(a, CARD)
  await cardShot(a, `nav-row-before-play-${tag}.png`)
  check(await a.waitFor(`document.querySelector('.bs-tutorial-show-again')?.disabled === false`, 30000), `${tag}: after the three plays \`Show me again\` is live`)
  const after = await boxOf(a, CARD)
  check(!!before && !!after && Math.abs(before.b - before.t - (after.b - after.t)) < 0.5 && Math.abs(before.r - before.l - (after.r - after.l)) < 0.5, `${tag}: the card's size is the same before and after a play (${before ? Math.round(before.b - before.t) : '?'} / ${after ? Math.round(after.b - after.t) : '?'} px high)`)
  await cardShot(a, `nav-row-after-play-${tag}.png`)

  // ----- TU-39 / TU-40: the crop step shows press marks and no card arrow -----
  check(await nextStep(a), `${tag}: \`›\` to step 3 (Draw a crop)`)
  check(await a.waitFor(`${kicker(3, 7)} && ${MARKS}.length >= 2`, 15000), `${tag}: step 3 shows its press marks (the Crop button, the drag's start)`)
  await sleep(600)
  const m3 = await marks(a)
  check(m3.some((m) => m.kind === 'circle') && (await a.js<boolean>(`!!document.querySelector('[data-testid="tutorial-start-ring"]')`)), `${tag}: the drag's start is a circle (the start ring) (${m3.map((m) => m.kind).join(',')})`)
  check((await a.js<number>(ARROWS)) === 0, `${tag}: no dotted arrow from the card on a step with press marks`)
  await a.shot(path.join(SHOTS, `crop-step-marks-no-arrow-${tag}.png`))

  // ----- TU-39: Finish ▾: the mark on the main part; a press there counts -----
  check(await nextStep(a), `${tag}: \`›\` to step 4`)
  check(await nextStep(a), `${tag}: \`›\` to step 5`)
  check(await nextStep(a), `${tag}: \`›\` to step 6`)
  check(await nextStep(a), `${tag}: \`›\` to step 7 (Finish)`)
  check(await a.waitFor(`${kicker(7, 7)} && ${MARKS}.length >= 1 && !!document.querySelector('.bs-figure-grid-finish-main:not([disabled])')`, 20000), `${tag}: step 7 shows a press mark and \`Finish\` is live`)
  await sleep(800)
  const main = await boxOf(a, '[data-tutorial="export-figure"] .bs-figure-grid-finish-main')
  const arrowPart = await boxOf(a, '[data-tutorial="export-figure"] .bs-figure-grid-finish-arrow')
  const m6 = await marks(a)
  const centreOn = (m: Box, b: Box | null): boolean => !!b && (m.l + m.r) / 2 >= b.l && (m.l + m.r) / 2 <= b.r && (m.t + m.b) / 2 >= b.t && (m.t + m.b) / 2 <= b.b
  check(m6.some((m) => centreOn(m, main)) && !m6.some((m) => centreOn(m, arrowPart)), `${tag}: the mark is on \`Finish\` (the main, left part), not on ▾ (${JSON.stringify(m6)}; main ${JSON.stringify(main)})`)
  check(m6.every((m) => m.kind === 'ring'), `${tag}: over a button's text the mark is a ring round it, not a circle on the text`)
  check((await a.js<number>(ARROWS)) === 0 || (await a.js<number>(`document.querySelectorAll('[data-testid="tutorial-callout-label"]').length`)) > 0, `${tag}: no card arrow on the Finish step (only callout arrows)`)
  await a.shot(path.join(SHOTS, `finish-split-mark-on-main-${tag}.png`))
  const saved = Number((await a.js<{ savedFigures: number }>(`window.api.tutorial.progress()`)).savedFigures)
  if (main) await realClickAt(a, main.l + (main.r - main.l) * 0.3, (main.t + main.b) / 2) // anywhere on the main part
  await sleep(500)
  check(await a.js<boolean>(`document.querySelector('${CARD}')?.getAttribute('data-wrong') !== 'true' && !document.querySelector('[data-testid="tutorial-hint"]')`), `${tag}: a press on \`Finish\` counts (no hint, no orange border)`)
  check(await a.waitFor(`document.querySelectorAll('[data-finish-entry]').length >= 6 && document.querySelectorAll('[data-testid="tutorial-callout-label"]').length >= 6`, 5000), `${tag}: the press opens the Finish list and its callouts`)
  await sleep(1500)
  check(Number((await a.js<{ savedFigures: number }>(`window.api.tutorial.progress()`)).savedFigures) === saved, `${tag}: nothing was saved by the press`)
  await a.shot(path.join(SHOTS, `finish-pressed-list-open-${tag}.png`))

  // ----- TU-43: `›` on the last step shows the finished card; `‹` goes back -----
  check(await nextStep(a), `${tag}: \`›\` on the last step`)
  check(await a.waitFor(`document.querySelector('.bs-tutorial-card-title')?.textContent === 'You finished The basics'`, 5000), `${tag}: \`›\` on the last step shows \`You finished The basics\``)
  await sleep(500)
  const fin = await navGeometry(a)
  check(fin?.kicker === 'Done', `${tag}: the finished card's counter reads \`Done\` (${fin?.kicker})`)
  check((await a.js<number>(ARROWS)) === 0 && (await a.js<number>(`${MARKS}.length`)) === 0 && !(await a.js<boolean>(`!!document.querySelector('.bs-tutorial-ring')`)), `${tag}: the finished card has no arrow, no mark and no ring`)
  await a.shot(path.join(SHOTS, `finished-card-${tag}.png`))
  check(await prevStep(a), `${tag}: \`‹\` on the finished card`)
  check(await a.waitFor(kicker(7, 7), 5000), `${tag}: \`‹\` goes back to Step 7 of 7`)

  // ----- TU-44: the picker from step 2 starts Drawing regions -----
  for (let i = 0; i < 5; i++) await prevStep(a)
  check(await a.waitFor(kicker(2, 7), 5000), `${tag}: back at step 2`)
  await sleep(1500) // the step's control is found and its gate is on
  check(await a.clickEl(`(b) => b.textContent === 'Choose a different tour'`, '.bs-tutorial-card button') || false, `${tag}: \`Choose a different tour\` is on the card`)
  check(await a.waitFor(`!!document.querySelector('.bs-tutorial-picker-overlay .bs-tutorial-flow-list')`, 5000), `${tag}: the picker opens over the tour`)
  const zs = await a.js<{ picker: number; layer: number }>(`({ picker: Number(getComputedStyle(document.querySelector('.bs-tutorial-picker-overlay')).zIndex), layer: Number(getComputedStyle(document.querySelector('.bs-tutorial-layer')).zIndex) })`)
  check(zs.picker > zs.layer, `${tag}: the picker is above the tutorial layer (z ${zs.picker} > ${zs.layer})`)
  await a.shot(path.join(SHOTS, `picker-over-a-tour-${tag}.png`))
  const row = await a.js<{ x: number; y: number } | null>(`(() => { const b = [...document.querySelectorAll('.bs-tutorial-flow-list button')].find((e) => (e.textContent || '').includes('Drawing regions')); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
  check(row !== null, `${tag}: the picker lists Drawing regions`)
  if (row) await realClickAt(a, row.x, row.y)
  check(await a.waitFor(`!document.querySelector('.bs-tutorial-picker-overlay') && document.querySelector('.bs-tutorial-card-title')?.textContent === 'Switch shapes' && ${kicker(1, 6)}`, 15000), `${tag}: a real press on the row starts Drawing regions at step 1`)

  // ----- TU-42: a Band Select drawn on step 3, then `‹` twice: the shape is gone -----
  check(await nextStep(a), `${tag}: drawing: \`›\` to step 2`)
  check(await nextStep(a), `${tag}: drawing: \`›\` to step 3 (Band Select)`)
  check(await a.waitFor(`${kicker(3, 6)} && !!document.querySelector('.bs-image-canvas-stack')`, 15000), `${tag}: drawing step 3 is shown with its blot`)
  check(await a.waitFor(`window.api.tutorial.progress().then((p) => p && p.cropTools.lineCrop === 0)`, 8000), `${tag}: no Band Select yet`)
  await sleep(2600) // the demo has started (it is stopped by a press on the card, as a user would)
  await d.pressCard()
  await runStepInput(d, 'drawing/bandSelect', tag)
  check(await a.waitFor(`window.api.tutorial.progress().then((p) => p && p.cropTools.lineCrop === 1)`, 8000), `${tag}: the Band Select drawn by real input is in the sample`)
  check(await a.waitFor(kicker(4, 6), 8000), `${tag}: the step moves on to step 4`)
  await a.shot(path.join(SHOTS, `back-before-drawn-${tag}.png`))
  check(await prevStep(a), `${tag}: \`‹\` once`)
  check(await a.waitFor(kicker(3, 6), 5000), `${tag}: step 3`)
  check(await prevStep(a), `${tag}: \`‹\` twice`)
  check(await a.waitFor(kicker(2, 6), 5000), `${tag}: step 2`)
  check(await a.waitFor(`window.api.tutorial.progress().then((p) => p && p.cropTools.lineCrop === 0 && p.cropTools.twoLineRect === 0 && p.cropTools.rectangle === 0)`, 8000), `${tag}: going back removed the Band Select (and every later shape) from the sample`)
  await sleep(800)
  await a.shot(path.join(SHOTS, `back-removed-${tag}.png`))

  // back to The basics for the next size (a tour switch through the picker, as a user would)
  await a.clickEl(`(b) => b.textContent === 'Choose a different tour'`, '.bs-tutorial-card button')
  await a.waitFor(`!!document.querySelector('.bs-tutorial-picker-overlay .bs-tutorial-flow-list')`, 5000)
  await a.clickEl(`(b) => (b.textContent || '').includes('The basics')`, '.bs-tutorial-flow-list button')
  check(await a.waitFor(`${kicker(1, 7)} && document.querySelector('.bs-tutorial-card-title')?.textContent === 'Find your folder'`, 15000), `${tag}: the picker starts The basics again`)
}

async function main(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    log.push(`  FAIL ${problem}`)
    failures++
  } else {
    try {
      const a = await launchRealApp(root)
      const d = new TourDriver(a, (ok, label) => check(ok === true, label), { userData, shots: null, tag: 'engine-217' })
      check(await a.waitFor(kicker(1, 7), 25000), 'The basics opens at step 1')
      fs.mkdirSync(SHOTS, { recursive: true })
      await pass(a, d, 1280, 800)
      await pass(a, d, 1100, 750)
    } catch (error) {
      log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
      failures++
    }
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-visual-tutorial-engine-217: all checks passed' : `verify-visual-tutorial-engine-217: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
