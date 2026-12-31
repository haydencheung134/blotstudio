// Prompt 227 (spec Rev 302 TU-67, L-1..L-4, P-6, P-7; TU-52, TU-58, TU-60; TP-6) - the Molecular weight ladder tour, round 3, in the REAL built app on the tutorial's sample
// library (a temp folder), at 1280 x 800 and at a non-maximised 1100 x 750 window, with REAL input (sendInputEvent; the crop drop is a real HTML5 drag through the DevTools
// protocol, Prompt 213):
//   - every card has at most 25 words, is inside the window and its text is not cut off; a picture of each card;
//   - step 2: a press CIRCLE (not a ring) on the `Precision Plus All Blue` row, drawn above the list (the list's layer is under the tutorial layer) and the row
//     unshaded (in a hole of the dim);
//   - step 3: circles 1 and 2 on the first two bands (2 dimmer), no circle on `Done` yet; a placed mark loses its circle; after the fill no circle or ring on any placed mark
//     (P-6) and circle 3 on `Done` (a ring round the button, numbered 3, full);
//   - step 4: card-only with the blue `Next` inside the card;
//   - step 5 part 1: the crop card (`Experiment 1`, `Actin`: named by the prepare) with circle 1, the merged cell with circle 2 and a dotted path; at a 230 px crop pane the
//     card and its circle are still in the pane; the real drop puts the crop in the cell and its MW labels appear beside it (drawn pixels);
//   - step 5 part 2: its own demo (held first play) shows the left handle moved up: the drawn band and the MW labels change in the preview, and nothing is written; circle 1 on
//     the handle and circle 2 above it; a REAL mouse drag of the left handle up finishes the tour: the window turned clockwise, the drawn labels follow;
//   - the finished card is its title and one link; `Ladder figure` stays in the sample library with the crop (P-7).
// Pictures go to qa-shots/227 (BS227_SHOTS overrides the folder). Needs `npm run build` first.
//   npm run verify -- --only visual-tutorial-ladder-227
import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { demoSegments } from '../src/shared/tutorialDemo'
import { SAMPLE_CROP_PROTEIN, SAMPLE_LADDER_BAND_FRACTIONS, SAMPLE_LADDER_FIGURE_ENTRY, SAMPLE_LADDER_NAME, SAMPLE_LADDER_TILT_DEG, SAMPLE_LADDER_TILT_MIN_DEG } from '../src/shared/tutorialSample'
import { TUTORIAL_FLOWS, TUTORIAL_MERGED_CELL, TUTORIAL_MERGED_HANDLE } from '../src/shared/tutorialSteps'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'
import { boxOf, inside, kicker, prevStep, realClickAt, realClickAtPast, realClickPast, realDrag, setClock, sleep, stopDemoFirst, tutorialRoot, type Box } from './helpers/tutorialReworkKit'
import { cardFits, dist, onBlot, settleStep } from './helpers/tutorial225Kit'
import { TourDriver } from './helpers/tourDriver'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const SHOTS = process.env['BS227_SHOTS'] ?? path.resolve('qa-shots/227')
fs.mkdirSync(SHOTS, { recursive: true })
const { root, userData } = tutorialRoot('bs-227-ladder-', 'ladder', 0)
prepareRealApp(userData)

const FLOW = TUTORIAL_FLOWS.find((f) => f.id === 'ladder')!
const N = FLOW.steps.length
const FIGURE_STEP = FLOW.steps[4]
const CROP_CARD = '.bs-crop-browser-item[title="Sample blot E (ladder).png"]'
interface Mark {
  kind: string
  n: number | null
  later: boolean
  box: Box
}
const MARKS = `[...document.querySelectorAll('.bs-tutorial-press-mark')].map((m) => { const r = m.getBoundingClientRect(); return { kind: m.getAttribute('data-mark') || '', n: m.getAttribute('data-mark-n') === null ? null : Number(m.getAttribute('data-mark-n')), later: m.classList.contains('bs-tutorial-press-mark--later'), box: { l: r.left, t: r.top, r: r.right, b: r.bottom } } })`
const marks = (a: RealApp): Promise<Mark[]> => a.js<Mark[]>(MARKS)
const centreOf = (b: Box): { x: number; y: number } => ({ x: (b.l + b.r) / 2, y: (b.t + b.b) / 2 })
const area = (a: RealApp, name: string): Promise<{ left: number; top: number; width: number; height: number } | null> =>
  a.js(`window.__BS_TUTORIAL_AREA_BOX ? window.__BS_TUTORIAL_AREA_BOX(${JSON.stringify(name)}) : null`)
const progress = (a: RealApp): Promise<Record<string, unknown>> => a.js<Record<string, unknown>>('window.api.tutorial.progress().then((p) => p || {})')

// is the point in a hole of the tutorial's dim (not shaded)?
async function unshaded(a: RealApp, x: number, y: number): Promise<boolean> {
  return a.js<boolean>(`(() => { const rects = [...document.querySelectorAll('#bs-tutorial-dim-mask rect')].slice(1); let hole = rects.length === 0
    for (const h of rects) { const X = Number(h.getAttribute('x')), Y = Number(h.getAttribute('y')); if (${x} >= X && ${x} <= X + Number(h.getAttribute('width')) && ${y} >= Y && ${y} <= Y + Number(h.getAttribute('height'))) hole = h.getAttribute('fill') === 'black' }
    return hole })()`)
}

// dark pixels in a viewport box (the drawn MW labels are black text on the white figure page), and a row-by-row signature of where they are
async function darkPixels(a: RealApp, box: { x: number; y: number; width: number; height: number }): Promise<{ n: number; sig: string }> {
  const rect = { x: Math.max(0, Math.round(box.x)), y: Math.max(0, Math.round(box.y)), width: Math.max(1, Math.round(box.width)), height: Math.max(1, Math.round(box.height)) }
  const img = await a.win.webContents.capturePage(rect)
  const bmp = img.toBitmap()
  const size = img.getSize()
  let n = 0
  const rows: number[] = []
  for (let y = 0; y < size.height; y++) {
    let r = 0
    for (let x = 0; x < size.width; x++) {
      const i = (y * size.width + x) * 4
      if (bmp[i] < 110 && bmp[i + 1] < 110 && bmp[i + 2] < 110) r++
    }
    n += r
    rows.push(r > 0 ? 1 : 0)
  }
  return { n, sig: rows.join('') }
}
// the share of pixels that differ between two pictures of the same box
async function capture(a: RealApp, box: { x: number; y: number; width: number; height: number }): Promise<Buffer> {
  return (await a.win.webContents.capturePage({ x: Math.round(box.x), y: Math.round(box.y), width: Math.max(1, Math.round(box.width)), height: Math.max(1, Math.round(box.height)) })).toBitmap()
}
function changedShare(p: Buffer, q: Buffer): number {
  let changed = 0
  const n = Math.min(p.length, q.length)
  for (let i = 0; i < n; i += 4) if (Math.abs(p[i] - q[i]) + Math.abs(p[i + 1] - q[i + 1]) + Math.abs(p[i + 2] - q[i + 2]) > 30) changed++
  return n > 0 ? changed / (n / 4) : 0
}

async function pass(a: RealApp, d: TourDriver, w: number, h: number, first: boolean): Promise<void> {
  const tag = `${w}x${h}`
  if (a.win.isMaximized()) a.win.unmaximize()
  await a.size(w, h)
  check(!a.win.isMaximized() && (await a.js<number>('window.innerWidth')) === w && (await a.js<number>('window.innerHeight')) === h, `${tag}: the window is ${w} x ${h}, not maximised`)

  // ---- step 1 ----
  check(await a.waitFor(kicker(1, N), 20000), `${tag}: the ladder tour is at Step 1 of ${N}`)
  check(await a.waitFor(`!!document.querySelector('.bs-tutorial-ring') && !!document.querySelector('.bs-image-canvas-pane .bs-image-canvas-stack')`, 15000), `${tag}: step 1: the blot is open, the control ringed`)
  await cardFits(a, check, SHOTS, tag, 'step 1', `ladder-1-tool-${tag}.png`)
  check(await realClickPast(a, '[data-tutorial="mw-marker"] .bs-tool-picker__entry'), `${tag}: step 1: a real press on MW marker (Ladder)`)

  // ---- step 2: a circle on the ladder row, on top, the row unshaded ----
  check(await a.waitFor(kicker(2, N), 10000), `${tag}: Step 2 of ${N}`)
  check(await a.waitFor(`!!document.querySelector('.bs-ladder-picker-row')`, 10000), `${tag}: step 2: the ladder list is open`)
  await settleStep(a)
  await sleep(400)
  const row = await boxOf(a, '.bs-ladder-picker-row')
  const rowText = await a.js<string>(`document.querySelector('.bs-ladder-picker-row__name')?.firstChild?.textContent ?? ''`)
  check(rowText === SAMPLE_LADDER_NAME, `${tag}: step 2: the first row is ${SAMPLE_LADDER_NAME} (${rowText})`)
  const m2 = await marks(a)
  const onRow = m2.find((m) => row !== null && m.kind === 'circle' && inside({ l: centreOf(m.box).x, t: centreOf(m.box).y, r: centreOf(m.box).x, b: centreOf(m.box).y }, row, 0))
  check(onRow !== undefined, `${tag}: step 2: a press CIRCLE sits on the ladder row (marks ${JSON.stringify(m2.map((m) => ({ kind: m.kind, n: m.n })))}, row ${JSON.stringify(row)})`)
  check(!m2.some((m) => m.kind === 'ring'), `${tag}: step 2: no ring round the row instead of the circle`)
  const z = await a.js<{ list: number; layer: number }>(`(() => { const l = document.querySelector('.bs-ladder-picker-layer') || document.querySelector('.bs-ladder-chooser'); const t = document.querySelector('.bs-tutorial-layer'); return { list: l ? Number(getComputedStyle(l).zIndex) : -1, layer: t ? Number(getComputedStyle(t).zIndex) : -1 } })()`)
  check(z.list >= 0 && z.list < z.layer, `${tag}: step 2: the circle is drawn on top of the list (list z ${z.list} under the tutorial layer's ${z.layer})`)
  if (row) {
    const c = centreOf(row)
    check(await unshaded(a, c.x, c.y), `${tag}: step 2: the row is not shaded (in a hole of the dim)`)
    check(await a.js<boolean>(`(() => { const e = document.elementFromPoint(${c.x}, ${c.y}); return !!e && !!e.closest('.bs-ladder-picker-row') })()`), `${tag}: step 2: the row is what a press there reaches`)
  }
  await cardFits(a, check, SHOTS, tag, 'step 2', `ladder-2-sizes-circle-${tag}.png`)
  check(await realClickPast(a, '.bs-ladder-picker-row'), `${tag}: step 2: a real press on the ladder row`)

  // ---- step 3: circles 1, 2; then the fill; then circle 3 on Done; no circle on placed marks ----
  check(await a.waitFor(kicker(3, N), 10000), `${tag}: Step 3 of ${N}`)
  check(await a.waitFor(`window.api.tutorial.progress().then((p) => p && p.ladderMarks === 0)`, 10000), `${tag}: step 3 starts with no marks`)
  await settleStep(a)
  await sleep(500)
  const b0 = await onBlot(a, 0.0625, SAMPLE_LADDER_BAND_FRACTIONS[0])
  const b1 = await onBlot(a, 0.0625, SAMPLE_LADDER_BAND_FRACTIONS[1])
  const near = (m: Mark | undefined, p: { x: number; y: number } | null): boolean => !!m && !!p && dist(centreOf(m.box), p) < 6
  let m3 = await marks(a)
  check(near(m3.find((m) => m.n === 1), b0) && near(m3.find((m) => m.n === 2), b1), `${tag}: step 3: circle 1 on the top band, circle 2 on the next (${JSON.stringify(m3.map((m) => [m.n, Math.round(centreOf(m.box).x), Math.round(centreOf(m.box).y)]))})`)
  check(m3.find((m) => m.n === 2)?.later === true && m3.find((m) => m.n === 1)?.later === false, `${tag}: step 3: circle 2 is dimmer until circle 1 is done`)
  check(!m3.some((m) => m.n === 3), `${tag}: step 3: no circle on \`Done\` before the fill`)
  await cardFits(a, check, SHOTS, tag, 'step 3', `ladder-3-mark-circles-${tag}.png`)
  if (b0) await realClickAtPast(a, b0.x, b0.y)
  check(await a.waitFor(`window.api.tutorial.progress().then((p) => p && p.ladderMarks === 1)`, 5000), `${tag}: step 3: the first band's mark`)
  await sleep(500)
  m3 = await marks(a)
  check(!m3.some((m) => m.n === 1) && m3.some((m) => m.n === 2 && !m.later), `${tag}: step 3: the placed mark's circle is gone; circle 2 is the full one (${JSON.stringify(m3.map((m) => [m.n, m.later]))})`)
  if (b1) await realClickAtPast(a, b1.x, b1.y)
  check(await a.waitFor(`window.api.tutorial.progress().then((p) => p && p.ladderMarks === 7)`, 8000), `${tag}: step 3: the other five are placed (seven marks)`)
  await a.waitFor(`[...document.querySelectorAll('.bs-tutorial-press-mark')].some((m) => m.getAttribute('data-mark-n') === '3')`, 4000)
  await sleep(400)
  m3 = await marks(a)
  const done = await boxOf(a, '.bs-mw-ladder-panel .bs-ladder-done')
  const m3done = m3.find((m) => m.n === 3)
  check(m3.length === 1 && m3done !== undefined && m3done.kind === 'ring' && !m3done.later && done !== null && inside(done, m3done.box, 0), `${tag}: step 3 after the fill: one mark, circle 3 as a ring round \`Done\`, full (${JSON.stringify(m3.map((m) => ({ n: m.n, kind: m.kind, later: m.later })))})`)
  const markRows = SAMPLE_LADDER_BAND_FRACTIONS.map(() => 0)
  for (let i = 0; i < SAMPLE_LADDER_BAND_FRACTIONS.length; i++) {
    const p = await onBlot(a, 0.0625, SAMPLE_LADDER_BAND_FRACTIONS[i])
    if (p) markRows[i] = m3.filter((m) => inside({ l: p.x, t: p.y, r: p.x, b: p.y }, { l: m.box.l - 4, t: m.box.t - 4, r: m.box.r + 4, b: m.box.b + 4 }, 0)).length
  }
  check(markRows.every((n) => n === 0), `${tag}: step 3 after the fill: no circle or ring on any placed mark (P-6; per band ${markRows.join(',')})`)
  await a.shot(path.join(SHOTS, `ladder-3-after-fill-done-3-${tag}.png`))
  check(await realClickPast(a, '.bs-mw-ladder-panel .bs-ladder-done'), `${tag}: step 3: a real press on Done`)

  // ---- step 4: card-only, blue Next ----
  check(await a.waitFor(kicker(4, N), 8000), `${tag}: Done finishes the step: Step 4 of ${N}`)
  await sleep(1200)
  const next = await a.js<{ box: Box; card: Box; bg: string; accent: string } | null>(`(() => { const b = document.querySelector('[data-testid="tutorial-next"]'); const c = document.querySelector('.bs-tutorial-card'); if (!b || !c) return null; const r = b.getBoundingClientRect(), q = c.getBoundingClientRect()
    return { box: { l: r.left, t: r.top, r: r.right, b: r.bottom }, card: { l: q.left, t: q.top, r: q.right, b: q.bottom }, bg: getComputedStyle(b).backgroundColor, accent: getComputedStyle(document.documentElement).getPropertyValue('--bs-accent').trim() } })()`)
  check(next !== null && inside(next.box, next.card, 0), `${tag}: step 4: the \`Next\` button is inside the card`)
  check(next !== null && /rgb\(\s*\d+,\s*\d+,\s*(1\d\d|2\d\d)\)/.test(next.bg) && !/rgb\(255, 255, 255\)/.test(next.bg), `${tag}: step 4: \`Next\` is the blue primary button (${next?.bg})`)
  await cardFits(a, check, SHOTS, tag, 'step 4', `ladder-4-crop-next-${tag}.png`)
  check(await realClickPast(a, '[data-testid="tutorial-next"]'), `${tag}: step 4: a real press on \`Next\``)

  // ---- step 5 part 1: the crop into the cell ----
  check(await a.waitFor(`${kicker(5, N)} && document.querySelector('.bs-tutorial-card-title')?.textContent === ${JSON.stringify(FIGURE_STEP.title)}`, 10000), `${tag}: Step 5 of ${N}: ${FIGURE_STEP.title}`)
  check(await a.waitFor(`!!document.querySelector(${JSON.stringify(CROP_CARD)}) && !!window.__BS_TUTORIAL_AREA_BOX && !!window.__BS_TUTORIAL_AREA_BOX(${JSON.stringify(TUTORIAL_MERGED_CELL)})`, 15000), `${tag}: step 5: Ladder figure is open (its merged cell measured) and the ladder crop's card is shown`)
  const cardText = await a.js<string>(`document.querySelector(${JSON.stringify(CROP_CARD)})?.textContent ?? ''`)
  check(cardText.includes(SAMPLE_LADDER_FIGURE_ENTRY) && cardText.includes(SAMPLE_CROP_PROTEIN), `${tag}: step 5: the prepared crop is named \`${SAMPLE_LADDER_FIGURE_ENTRY}\` / \`${SAMPLE_CROP_PROTEIN}\` (card: ${cardText})`)
  await settleStep(a)
  await sleep(500)
  const cellBox = await area(a, TUTORIAL_MERGED_CELL)
  const card = await boxOf(a, CROP_CARD)
  const m5 = await marks(a)
  const c1 = m5.find((m) => m.n === 1)
  const c2 = m5.find((m) => m.n === 2)
  check(!!c1 && !!card && inside({ l: centreOf(c1.box).x, t: centreOf(c1.box).y, r: centreOf(c1.box).x, b: centreOf(c1.box).y }, card, 0), `${tag}: step 5 part 1: circle 1 on the crop card`)
  check(!!c2 && !!cellBox && dist(centreOf(c2.box), { x: cellBox.left + cellBox.width / 2, y: cellBox.top + cellBox.height / 2 }) < 6, `${tag}: step 5 part 1: circle 2 on the merged cell`)
  check((await a.js<number>(`document.querySelectorAll('[data-testid="tutorial-guide-path"]').length`)) >= 1, `${tag}: step 5 part 1: a dotted path from the card to the cell`)
  check(m5.length === 2, `${tag}: step 5 part 1: only the two circles of part 1 (${m5.length})`)
  await cardFits(a, check, SHOTS, tag, 'step 5', `ladder-5-part1-${tag}.png`)
  // TP-6: the crop pane at its narrowest (about 230 px): the ladder crop's card (and its circle) stays in the pane, its name readable
  await a.js(`(() => { const el = document.querySelector('.bs-pane--crop-browser'); if (el) el.style.width = '230px' })()`)
  await sleep(800)
  const pane = await boxOf(a, '.bs-pane--crop-browser')
  const cardN = await boxOf(a, CROP_CARD)
  const nameN = await a.js<{ fits: boolean; titled: boolean } | null>(`(() => { const n = document.querySelector(${JSON.stringify(CROP_CARD)} + ' .bs-crop-browser-item-name'); return n ? { fits: n.scrollWidth <= n.clientWidth + 1, titled: (n.getAttribute('title') || '') === (n.textContent || '') } : null })()`)
  const mN = (await marks(a)).find((m) => m.n === 1)
  check(pane !== null && pane.r - pane.l <= 232 && cardN !== null && inside(cardN, pane, 1), `${tag}: step 5 at a 230 px crop pane: the ladder crop's card is inside the pane (${Math.round((pane?.r ?? 0) - (pane?.l ?? 0))} px)`)
  check(nameN !== null && (nameN.fits || nameN.titled), `${tag}: step 5 at a 230 px crop pane: the card's name is whole, or cut with its full name as the hover title`)
  check(!!mN && !!cardN && inside({ l: centreOf(mN.box).x, t: centreOf(mN.box).y, r: centreOf(mN.box).x, b: centreOf(mN.box).y }, cardN, 0), `${tag}: step 5 at a 230 px crop pane: circle 1 is still on the card`)
  if (first && pane) await a.shot(path.join(SHOTS, `ladder-5-crop-pane-230-${tag}.png`), { x: Math.floor(pane.l), y: Math.floor(pane.t), width: Math.ceil(pane.r - pane.l), height: Math.ceil(pane.b - pane.t) })
  await a.js(`(() => { const el = document.querySelector('.bs-pane--crop-browser'); if (el) el.style.width = '' })()`)
  await sleep(600)
  // the real drop (HTML5 drag through the DevTools protocol)
  const cell0 = await area(a, TUTORIAL_MERGED_CELL)
  const from = await a.centerOf(CROP_CARD)
  if (!cell0 || !from) {
    check(false, `${tag}: step 5: the crop card and the merged cell are on screen`)
    return
  }
  const labelsBox = { x: cell0.left - 70, y: cell0.top, width: 66, height: cell0.height }
  const before = await darkPixels(a, labelsBox)
  const drag = await d.htmlDrag(from, { x: cell0.left + cell0.width / 2, y: cell0.top + cell0.height / 2 })
  check(drag.started, `${tag}: step 5 part 1: a REAL HTML5 drag started from the crop card (${drag.types.join(', ')})`)
  check(await a.waitFor(`window.api.tutorial.progress().then((p) => p && p.ladderFigureCrops === 1)`, 8000), `${tag}: step 5 part 1: the drop put the crop in a cell of Ladder figure`)
  await sleep(1500)
  const placed = await darkPixels(a, labelsBox)
  check(placed.n > before.n + 20, `${tag}: step 5 part 1: the MW labels appear beside the cell by themselves (${before.n} -> ${placed.n} dark label pixels)`)
  check(await a.waitFor(`!!window.__BS_TUTORIAL_AREA_BOX(${JSON.stringify(TUTORIAL_MERGED_HANDLE)})`, 5000), `${tag}: step 5 part 2: the crop's left alignment handle is measured`)
  check(await a.waitFor(`(() => { const t = document.querySelector('.bs-tutorial-card-kicker')?.textContent; return t === 'Step 5 of ${N}' })()`, 2000), `${tag}: step 5: the step is still on after part 1 (part 2 to come)`)

  // ---- step 5 part 2: its own demo (held, the preview moves the band and the labels, nothing written), then the user's real handle drag ----
  const frame0 = String((await progress(a))['ladderFigureFrame'] ?? '')
  check(await a.waitFor(`['pending', 'done'].includes(document.querySelector('.bs-tutorial-card')?.getAttribute('data-first-play') ?? '')`, 6000), `${tag}: step 5 part 2: its demo is a first play (pending, or already started and done under load: Rev 326 A-5)`)
  const segs = demoSegments(FIGURE_STEP.fillDemo ?? [])
  const dragSeg = segs.find((s) => s.kind === 'drag')
  check(await a.waitFor(`!!document.querySelector('[data-testid="tutorial-demo-cursor"]')`, 8000), `${tag}: step 5 part 2: the demo starts by itself`)
  // Prompt 247: the level picture is taken with the demo's clock held BEFORE its handle drag. It was taken while the first play ran freely, so under load the play was
  // already part-way into the drag and the change measured only 1.5 % (wave 241 end check)
  if (dragSeg) await setClock(a, dragSeg.start)
  if (dragSeg) await a.waitFor(`Math.round(Number(document.querySelector('[data-testid="tutorial-demo-cursor"]')?.getAttribute('data-demo-t'))) === ${Math.round(dragSeg.start)}`, 5000)
  await a.js('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))') // the held frame is drawn
  const cellNow = (await area(a, TUTORIAL_MERGED_CELL)) ?? cell0
  const cellPix = { x: cellNow.left, y: cellNow.top, width: cellNow.width, height: cellNow.height }
  const cellLevel = await capture(a, cellPix)
  const labelsLevel = await darkPixels(a, labelsBox)
  if (dragSeg) await setClock(a, dragSeg.end + 400)
  await sleep(700)
  const cellDemo = await capture(a, cellPix)
  const labelsDemo = await darkPixels(a, labelsBox)
  check(changedShare(cellLevel, cellDemo) > 0.02, `${tag}: step 5 part 2: the demo shows the band tilted (the cell's drawn crop changed: ${Math.round(changedShare(cellLevel, cellDemo) * 1000) / 10} %)`)
  check(labelsDemo.sig !== labelsLevel.sig || labelsDemo.n !== labelsLevel.n, `${tag}: step 5 part 2: in the demo the MW labels follow the handle (drawn labels changed)`)
  check(String((await progress(a))['ladderFigureFrame'] ?? '') === frame0, `${tag}: step 5 part 2: the demo writes nothing (the stored frame is unchanged)`)
  await a.shot(path.join(SHOTS, `ladder-5-part2-demo-${tag}.png`))
  await setClock(a, null)
  await settleStep(a)
  // the replays rest between plays with the cursor hidden: press the card title (a press there only stops the demo) until no play comes back
  for (let i = 0; i < 4; i++) {
    const t = await a.centerOf('.bs-tutorial-card-title')
    if (t) await realClickAt(a, t.x, t.y)
    await sleep(3500)
    if (!(await a.js<boolean>(`(() => { const c = document.querySelector('[data-testid="tutorial-demo-cursor"]'); return !!c && parseFloat(getComputedStyle(c).opacity) > 0.05 })()`))) break
  }
  await sleep(600)
  const handle = await area(a, TUTORIAL_MERGED_HANDLE)
  const hc = handle ? { x: handle.left + handle.width / 2, y: handle.top + handle.height / 2 } : null
  const m6 = await marks(a)
  const h1 = m6.find((m) => m.n === 1)
  const h2 = m6.find((m) => m.n === 2)
  check(!!h1 && !!hc && dist(centreOf(h1.box), hc) < 6, `${tag}: step 5 part 2: circle 1 on the left handle (${JSON.stringify(m6.map((m) => [m.n, Math.round(centreOf(m.box).x), Math.round(centreOf(m.box).y)]))}, handle ${JSON.stringify(hc)})`)
  check(!!h2 && !!hc && centreOf(h2.box).y < hc.y - 10 && Math.abs(centreOf(h2.box).x - hc.x) < 6, `${tag}: step 5 part 2: circle 2 straight above the handle`)
  check(m6.length === 2, `${tag}: step 5 part 2: part 1's circles are gone (${m6.length} marks)`)
  // the demo's preview is the figure's live drag drawing (guides on, the cell's height from its width): once the demo is stopped the cell is drawn from its data again
  // (its stored height), steady, and not the tilted preview
  const cellAgain = await capture(a, cellPix)
  await sleep(1500)
  const cellSteady = await capture(a, cellPix)
  const labelsSteady = await darkPixels(a, labelsBox)
  check(changedShare(cellAgain, cellSteady) < 0.01 && changedShare(cellDemo, cellSteady) > 0.02 && String((await progress(a))['ladderFigureFrame'] ?? '') === frame0, `${tag}: step 5 part 2: after the demo the cell is drawn from its (unchanged) data again, steady, not the tilted preview`)
  await cardFits(a, check, SHOTS, tag, 'step 5 part 2', `ladder-5-part2-before-${tag}.png`)
  if (!hc || !handle) return
  const rise = handle.width * Math.tan(((SAMPLE_LADDER_TILT_DEG + 1) * Math.PI) / 180)
  await realDrag(a, hc, { x: hc.x, y: hc.y - rise })
  check(await a.waitFor(`document.querySelector('.bs-tutorial-card-title')?.textContent === 'You finished ${FLOW.title}'`, 8000), `${tag}: step 5 part 2: the real handle drag finishes the tour (card: ${await a.js<string>(`document.querySelector('.bs-tutorial-card-title')?.textContent ?? ''`)})`)
  await sleep(1200)
  const after = await progress(a)
  const tilt = Number(after['ladderFigureTilt'] ?? 0)
  check(tilt >= SAMPLE_LADDER_TILT_MIN_DEG, `${tag}: step 5 part 2: the window turned clockwise (${tilt.toFixed(2)} degrees; planned ${SAMPLE_LADDER_TILT_DEG})`)
  check(Math.abs(tilt - SAMPLE_LADDER_TILT_DEG) < 0.05, `${tag}: step 5: the planned result is written (${tilt.toFixed(2)} degrees)`)
  const labelsAfter = await darkPixels(a, labelsBox)
  check(labelsAfter.n > 20 && labelsAfter.sig !== labelsSteady.sig, `${tag}: step 5 part 2: the drawn MW labels follow the moved handle (signature changed)`)
  await a.shot(path.join(SHOTS, `ladder-5-part2-after-${tag}.png`))
  // P-7 and the finished card
  check(String(after['ladderPanelId'] ?? '') !== '' && after['ladderFigureCrops'] === 1, `${tag}: P-7: \`Ladder figure\` stays in the sample library, with the crop (${String(after['ladderPanelId'])}, ${String(after['ladderFigureCrops'])} crop cells)`)
  const fin = await a.js<{ text: string; links: string[] }>(`(() => ({ text: document.querySelector('.bs-tutorial-card-text')?.textContent ?? '', links: [...document.querySelectorAll('.bs-tutorial-tour-link')].map((l) => l.textContent || '') }))()`)
  check(fin.links.length === 1 && fin.links[0] === 'Next: Reviewing', `${tag}: the finished card is its title and one link (${JSON.stringify(fin)})`)
  await a.shot(path.join(SHOTS, `ladder-finished-${tag}.png`))
}

async function run(a: RealApp): Promise<void> {
  const d = new TourDriver(a, (ok, label) => check(ok === true, label), { userData, shots: null, tag: '227' })
  await pass(a, d, 1280, 800, true)
  let guard = 0
  while (guard++ < 10 && !(await a.js<boolean>(kicker(1, N)))) {
    if (!(await prevStep(a))) break
    await sleep(700)
  }
  await stopDemoFirst(a)
  // going back takes the crop out of Ladder figure again (TU-42); the figure itself stays (P-7)
  const back = await progress(a)
  check(back['ladderFigureCrops'] === 0 && String(back['ladderPanelId'] ?? '') !== '', `back at step 1: Ladder figure is empty again but kept (${String(back['ladderFigureCrops'])} crop cells)`)
  await pass(a, d, 1100, 750, false)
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
  console.log(failures === 0 ? 'verify-visual-tutorial-ladder-227: all checks passed' : `verify-visual-tutorial-ladder-227: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
