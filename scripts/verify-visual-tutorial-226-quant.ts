// Prompt 226 (spec Rev 302 TU-66; Q-1..Q-3, P-8; TP-6) - the Quantification tour's changes in the REAL built app, on the tutorial's sample library (a temp folder), at
// 1280 x 800 and at a non-maximised 1100 x 750 window, with REAL input (sendInputEvent):
//   - the copy is two steps: `lanes` (lane 1 to lane 2) has ONE dotted path that starts at lane 1 and ENDS at lane 2 (nothing reaches lane 3), with circle 1 at lane 1 and
//     circle 2 at lane 2; `lanes3` runs from lane 2 to lane 3 and its start circle is on lane 2 (none on lane 1); an Alt-drag from lane 2 finishes it at 1280 x 800, an
//     Alt-drag from lane 1 to lane 3 finishes it at 1100 x 750 (both give the same result: three regions, then the planned eight);
//   - `background` and `numbers`: the card is clear of the results table (every column) at both sizes (P-8);
//   - `chart`: the chart strip is below the inspector's fold; the demo scrolls the inspector down; the user's own wheel scrolls it; the real press on `Save as new figure`
//     finishes the tour; every card is at most 25 words; the finished card is its title and one link.
// Every card is photographed at both sizes into qa-shots/226 (BS226_SHOTS overrides the folder). Needs `npm run build` first.
//   npm run verify -- --only visual-tutorial-226-quant
import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { sampleBandCentre, sampleLaneBand, samplePoint, sampleRowRect, SAMPLE_BACKGROUND, SAMPLE_ROW_A } from '../src/shared/tutorialSample'
import { tutorialFlowFor } from '../src/shared/tutorialSteps'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'
import { boxOf, kicker, overlaps, prevStep, realClickPast as realClick, realClickAtPast as realClickAt, sleep, stopDemoFirst, tutorialRoot, type Box } from './helpers/tutorialReworkKit'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const SHOTS = process.env['BS226_SHOTS'] ?? path.resolve('qa-shots/226')
fs.mkdirSync(SHOTS, { recursive: true })
const { root, userData } = tutorialRoot('bs-226-quant-', 'quantify', 0)
prepareRealApp(userData)

const FLOW = tutorialFlowFor('quantify')
const N = FLOW.steps.length
const STACK = '.bs-image-canvas-pane .bs-image-canvas-stack'
const DARK = '[data-tutorial="quant-invert"] [data-band="dark"]'
const INSPECTOR = '.bs-inspector-stack'
const BUTTON = '.bs-quant-chart__strip[data-tutorial="quant-chart"] button:last-child'
const FIRST = sampleRowRect(SAMPLE_ROW_A, sampleLaneBand(0))
const band = (lane: number): { x: number; y: number } => sampleBandCentre(SAMPLE_ROW_A, lane)
type Progress = Record<string, unknown>
const progress = (a: RealApp): Promise<Progress> => a.js<Progress>('window.api.tutorial.progress()')
const wrong = (a: RealApp): Promise<boolean> => a.js<boolean>(`document.querySelector('.bs-tutorial-card')?.getAttribute('data-wrong') === 'true'`)
const hint = (a: RealApp): Promise<string> => a.js<string>(`document.querySelector('[data-testid="tutorial-hint"]')?.textContent ?? ''`)
const cardBox = (a: RealApp): Promise<Box | null> => boxOf(a, '.bs-tutorial-card')

async function at(a: RealApp, fx: number, fy: number): Promise<{ x: number; y: number }> {
  const s = await boxOf(a, STACK)
  if (!s) return { x: 0, y: 0 }
  return { x: Math.round(s.l + (s.r - s.l) * samplePoint(fx)), y: Math.round(s.t + (s.b - s.t) * samplePoint(fy)) }
}
async function drag(a: RealApp, p0: { x: number; y: number }, p1: { x: number; y: number }, alt = false): Promise<void> {
  const wc = a.win.webContents
  const modifiers: Array<'alt' | 'leftButtonDown'> = alt ? ['alt'] : []
  wc.sendInputEvent({ type: 'mouseMove', x: p0.x, y: p0.y, modifiers })
  await sleep(150)
  wc.sendInputEvent({ type: 'mouseDown', x: p0.x, y: p0.y, button: 'left', clickCount: 1, modifiers })
  for (let i = 1; i <= 6; i++) {
    wc.sendInputEvent({ type: 'mouseMove', x: Math.round(p0.x + ((p1.x - p0.x) * i) / 6), y: Math.round(p0.y + ((p1.y - p0.y) * i) / 6), modifiers: [...modifiers, 'leftButtonDown'] })
    await sleep(60)
  }
  wc.sendInputEvent({ type: 'mouseUp', x: p1.x, y: p1.y, button: 'left', clickCount: 1, modifiers })
  await sleep(900)
}
async function stopDemo(a: RealApp): Promise<void> {
  await stopDemoFirst(a)
  await sleep(250)
}
const near = (p: { x: number; y: number }, q: { x: number; y: number }, tol: number): boolean => Math.hypot(p.x - q.x, p.y - q.y) <= tol
async function guidePaths(a: RealApp): Promise<Array<Array<{ x: number; y: number }>>> {
  const raw = await a.js<string[]>(`[...document.querySelectorAll('[data-testid="tutorial-guide-path"]')].map((g) => g.getAttribute('data-points') || '')`)
  return raw.map((s) => s.split(' ').filter(Boolean).map((p) => ({ x: Number(p.split(',')[0]), y: Number(p.split(',')[1]) })))
}
async function marks(a: RealApp): Promise<Array<{ x: number; y: number; n: string | null }>> {
  return a.js(`[...document.querySelectorAll('[data-testid="tutorial-press-mark"], [data-testid="tutorial-start-ring"]')].map((m) => { const r = m.getBoundingClientRect(); return { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2, n: m.getAttribute('data-mark-n') } })`)
}
async function stepBasics(a: RealApp, tag: string, i: number, nn: string): Promise<void> {
  const s = FLOW.steps[i]
  const words = (await a.js<string>(`document.querySelector('.bs-tutorial-card-text')?.textContent ?? ''`)).split(/\s+/).filter((x) => /[\p{L}\p{N}]/u.test(x)).length
  const card = await cardBox(a)
  const w = await a.js<number>('window.innerWidth')
  const h = await a.js<number>('window.innerHeight')
  check(words <= 25, `${tag} step ${i + 1} (${s.id}): the card text is at most 25 words (${words})`)
  check(card !== null && card.l >= 0 && card.t >= 0 && card.r <= w + 1 && card.b <= h + 1, `${tag} step ${i + 1} (${s.id}): the card is inside the window`)
  await a.shot(path.join(SHOTS, `quant-${nn}-${s.id}-${tag}.png`))
}

async function pass(a: RealApp, w: number, h: number, fromLane1: boolean): Promise<void> {
  const tag = `${w}x${h}`
  if (a.win.isMaximized()) a.win.unmaximize()
  await a.size(w, h)
  check(!a.win.isMaximized() && (await a.js<number>('window.innerWidth')) === w && (await a.js<number>('window.innerHeight')) === h, `${tag}: the window is ${w} x ${h}, not maximised`)

  // ---- 1: on ----
  check(await a.waitFor(kicker(1, N), 20000), `${tag}: the Quantification tour is at Step 1 of ${N}`)
  check(await a.waitFor(`!!document.querySelector('.bs-tutorial-ring')`, 10000), `${tag}: step 1: the control is ringed`)
  await sleep(900)
  await stepBasics(a, tag, 0, '01')
  check(await realClick(a, '[data-tutorial="quantify"]'), `${tag}: step 1: a real press on Quantify`)
  check(await a.waitFor(kicker(2, N), 10000), `${tag}: Quantify on moves on to Step 2 of ${N}`)

  // ---- 2: first ----
  check(await a.waitFor(`!!document.querySelector(${JSON.stringify(STACK)}) && !!document.querySelector('.bs-tutorial-ring')`, 10000), `${tag}: step 2: the blot is open`)
  await sleep(1500)
  await stepBasics(a, tag, 1, '02')
  await stopDemo(a)
  await drag(a, await at(a, FIRST.x0, FIRST.y0), await at(a, FIRST.x1, FIRST.y1))
  check(await a.waitFor(kicker(3, N), 8000), `${tag}: step 2: a real Rectangle drag over lane 1 finishes the step (hint ${JSON.stringify(await hint(a))})`)

  // ---- 3: copy to lane 2: ONE path, lane 1 to lane 2 ----
  check(await a.waitFor(`document.querySelectorAll('[data-testid="tutorial-guide-path"]').length >= 1 && document.querySelectorAll('[data-testid="tutorial-start-ring"], [data-testid="tutorial-press-mark"]').length >= 1`, 10000), `${tag}: step 3: the dotted path and its circles are drawn`)
  await sleep(1200)
  const lane1 = await at(a, band(0).x, band(0).y)
  const lane2 = await at(a, band(1).x, band(1).y)
  const lane3 = await at(a, band(2).x, band(2).y)
  const paths3 = await guidePaths(a)
  const m3 = await marks(a)
  check(paths3.length === 1, `${tag}: step 3 (lanes): Q-1: ONE dotted path (${paths3.length})`)
  const p3 = paths3[0] ?? []
  check(p3.length >= 2 && near(p3[0], lane1, 10) && near(p3[p3.length - 1], lane2, 10), `${tag}: step 3: Q-1: the path starts at lane 1 and ends at lane 2 (${JSON.stringify([p3[0], p3[p3.length - 1]])} vs ${JSON.stringify([lane1, lane2])})`)
  check(!p3.some((p) => near(p, lane3, 25)), `${tag}: step 3: nothing of the path reaches lane 3`)
  check(m3.some((m) => near(m, lane1, 12)) && m3.some((m) => near(m, lane2, 12)) && !m3.some((m) => near(m, lane3, 25)), `${tag}: step 3: circles at lane 1 (start) and lane 2 (end), none at lane 3 (${JSON.stringify(m3)})`)
  const c3 = await cardBox(a)
  check(c3 !== null && !m3.some((m) => m.x >= c3.l - 12 && m.x <= c3.r + 12 && m.y >= c3.t - 12 && m.y <= c3.b + 12), `${tag}: step 3: the card is clear of the circles`)
  await stepBasics(a, tag, 2, '03')
  await stopDemo(a)
  await drag(a, lane1, lane2, true)
  check(await a.waitFor(kicker(4, N), 10000), `${tag}: step 3: the Alt-drag from lane 1 to lane 2 finishes the step (Step 4 of ${N}; hint ${JSON.stringify(await hint(a))})`)
  check((await progress(a))['quantRegions'] === 2, `${tag}: step 3: two regions (lane 1 and the copy)`)

  // ---- 4: copy to lane 3: the path runs from lane 2; a drag from lane 1 is accepted too ----
  check(await a.waitFor(`document.querySelectorAll('[data-testid="tutorial-guide-path"]').length >= 1 && document.querySelectorAll('[data-testid="tutorial-start-ring"], [data-testid="tutorial-press-mark"]').length >= 1`, 10000), `${tag}: step 4: the dotted path and its circles are drawn`)
  await sleep(1200)
  const paths4 = await guidePaths(a)
  const m4 = await marks(a)
  const p4 = paths4[0] ?? []
  check(paths4.length === 1 && p4.length >= 2 && near(p4[0], lane2, 10) && near(p4[p4.length - 1], lane3, 10), `${tag}: step 4 (lanes3): Q-2: ONE path from lane 2 to lane 3 (${JSON.stringify([p4[0], p4[p4.length - 1]])})`)
  check(m4.some((m) => near(m, lane2, 12)) && m4.some((m) => near(m, lane3, 12)) && !m4.some((m) => near(m, lane1, 25)), `${tag}: step 4: the start circle is on lane 2, the end circle on lane 3, none on lane 1 (${JSON.stringify(m4)})`)
  await stepBasics(a, tag, 3, '04')
  await stopDemo(a)
  if (fromLane1) await drag(a, lane1, lane3, true)
  else await drag(a, lane2, lane3, true)
  check(!(await wrong(a)), `${tag}: step 4: the Alt-drag from lane ${fromLane1 ? 1 : 2} is not refused (no orange border; hint ${JSON.stringify(await hint(a))})`)
  check(await a.waitFor(kicker(5, N), 10000), `${tag}: step 4: an Alt-drag from lane ${fromLane1 ? '1 to lane 3 (accepted too)' : '2 to lane 3'} finishes the step (Step 5 of ${N})`)
  check((await progress(a))['quantRegions'] === 8, `${tag}: step 4: the planned eight regions follow`)

  // ---- 5: invert ----
  check(await a.waitFor(`!!document.querySelector(${JSON.stringify(DARK)}) && !!document.querySelector('.bs-tutorial-ring')`, 10000), `${tag}: step 5: the Invert control is on screen and ringed`)
  await sleep(1200)
  await stepBasics(a, tag, 4, '05')
  check(await realClick(a, DARK), `${tag}: step 5: a real press on Dark`)
  check(await a.waitFor(kicker(6, N), 8000), `${tag}: step 5: Invert on finishes the step (Step 6 of ${N})`)

  // ---- 6: background; P-8: the card is clear of the table ----
  await sleep(1500)
  const tableBox = await boxOf(a, '[data-tutorial="quant-table"]')
  const cells = await a.js<Box[]>(`[...document.querySelectorAll('.bs-quant-table th, .bs-quant-table td')].filter((c) => c.getBoundingClientRect().width > 0 && c.getBoundingClientRect().height > 0).map((c) => { const r = c.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom } })`)
  const c6 = await cardBox(a)
  check(c6 !== null && tableBox !== null && !overlaps(c6, tableBox), `${tag}: step 6 (background): P-8: the card does not cover the results table (card ${JSON.stringify(c6)}, table ${JSON.stringify(tableBox)})`)
  check(c6 !== null && cells.length > 0 && cells.every((c) => !overlaps(c6, c)), `${tag}: step 6: the card covers none of the table's ${cells.length} header and body cells`)
  await stepBasics(a, tag, 5, '06')
  const role = await boxOf(a, '[data-tutorial="quant-role"]')
  if (role) await realClickAt(a, role.l + (role.r - role.l) * 0.75, (role.t + role.b) / 2)
  await drag(a, await at(a, SAMPLE_BACKGROUND.x0, SAMPLE_BACKGROUND.y0), await at(a, SAMPLE_BACKGROUND.x1, SAMPLE_BACKGROUND.y1))
  check(await a.waitFor(kicker(7, N), 8000), `${tag}: step 6: a Background box finishes the step (Step 7 of ${N}; hint ${JSON.stringify(await hint(a))})`)

  // ---- 7: numbers ----
  check(await a.waitFor(`document.querySelectorAll('.bs-quant-table tbody tr').length >= 8`, 10000), `${tag}: step 7: the results table lists the regions`)
  await sleep(1500)
  const cells7 = await a.js<Box[]>(`[...document.querySelectorAll('.bs-quant-table th, .bs-quant-table td, .bs-quant-table-strip__copy-all')].filter((c) => c.getBoundingClientRect().width > 0 && c.getBoundingClientRect().height > 0).map((c) => { const r = c.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom } })`)
  const c7 = await cardBox(a)
  check(c7 !== null && cells7.length > 0 && cells7.every((c) => !overlaps(c7, c)), `${tag}: step 7 (numbers): the card covers no cell of the table and not \`Copy table\``)
  await stepBasics(a, tag, 6, '07')
  const next = await a.centerOf('.bs-tutorial-card button.bs-tutorial-nav[aria-label^="Next"]')
  if (next) await realClickAt(a, next.x, next.y)
  check(await a.waitFor(kicker(8, N), 8000), `${tag}: step 7: \`›\` moves on to Step 8 of ${N}`)

  // ---- 8: chart: the demo scrolls the inspector down; the user's wheel works ----
  await sleep(600)
  const info = await a.js<{ scrollable: boolean; top: number; visible: boolean }>(`(() => { const i = document.querySelector(${JSON.stringify(INSPECTOR)}); const b = document.querySelector(${JSON.stringify(BUTTON)}); const ir = i.getBoundingClientRect(); const br = b ? b.getBoundingClientRect() : null; return { scrollable: i.scrollHeight > i.clientHeight + 4, top: i.scrollTop, visible: !!br && br.top >= ir.top && br.bottom <= ir.bottom && br.bottom <= window.innerHeight } })()`)
  check(info.scrollable && info.top === 0, `${tag}: step 8 (chart): the inspector can scroll and starts at the top (scrollable ${info.scrollable}, top ${info.top})`)
  check(!info.visible, `${tag}: step 8: \`Save as new figure\` is below the inspector's fold when the step starts (the step does not scroll it in by itself)`)
  check(await a.waitFor(`(document.querySelector(${JSON.stringify(INSPECTOR)})?.scrollTop ?? 0) > 20`, 25000), `${tag}: step 8: Q-3: the demo scrolls the inspector down`)
  await sleep(500)
  await a.shot(path.join(SHOTS, `quant-08-chart-demo-scrolled-${tag}.png`))
  await stopDemo(a)
  check(await a.waitFor(`(document.querySelector(${JSON.stringify(INSPECTOR)})?.scrollTop ?? 0) === 0`, 4000), `${tag}: step 8: when the demo stops the inspector is back at the top`)
  await stepBasics(a, tag, 7, '08')
  // the user's own wheel
  const mid = await a.centerOf(INSPECTOR)
  if (mid) {
    for (let k = 0; k < 6; k++) {
      a.win.webContents.sendInputEvent({ type: 'mouseWheel', x: Math.round(mid.x), y: Math.round(mid.y), deltaX: 0, deltaY: -400 })
      await sleep(120)
    }
  }
  await sleep(500)
  const after = await a.js<{ top: number; visible: boolean }>(`(() => { const i = document.querySelector(${JSON.stringify(INSPECTOR)}); const b = document.querySelector(${JSON.stringify(BUTTON)}); const ir = i.getBoundingClientRect(); const br = b ? b.getBoundingClientRect() : null; return { top: i.scrollTop, visible: !!br && br.top >= ir.top && br.bottom <= ir.bottom && br.bottom <= window.innerHeight } })()`)
  check(after.top > 20, `${tag}: step 8: Q-3: the user's own wheel scrolls the inspector (scrollTop ${after.top})`)
  check(after.visible, `${tag}: step 8: after the scroll \`Save as new figure\` is in view`)
  const c8 = await cardBox(a)
  const btn = await boxOf(a, BUTTON)
  check(c8 !== null && btn !== null && !overlaps(c8, btn), `${tag}: step 8: the card does not cover \`Save as new figure\``)
  await a.shot(path.join(SHOTS, `quant-08-chart-after-scroll-${tag}.png`))
  check(await realClick(a, BUTTON), `${tag}: step 8: a real press on Save as new figure`)
  check(await a.waitFor(`(document.querySelector('.bs-tutorial-card-title')?.textContent ?? '') === 'You finished Quantification'`, 15000), `${tag}: the tour is finished`)
  await sleep(600)
  const fin = await a.js<{ arrows: number; ring: boolean; link: string }>(`({ arrows: document.querySelectorAll('[data-testid="tutorial-arrow-line"]').length, ring: !!document.querySelector('.bs-tutorial-ring'), link: document.querySelector('.bs-tutorial-tour-link')?.textContent ?? '' })`)
  check(fin.arrows === 0 && !fin.ring && fin.link === 'Next: Molecular weight ladder', `${tag}: the finished card is its title and one link, no arrow, no ring (${JSON.stringify(fin)})`)
  await a.shot(path.join(SHOTS, `quant-finished-${tag}.png`))
}

async function run(a: RealApp): Promise<void> {
  await pass(a, 1280, 800, false)
  let guard = 0
  while (guard++ < 14 && !(await a.js<boolean>(kicker(1, N)))) {
    if (!(await prevStep(a))) break
    await sleep(700)
  }
  await pass(a, 1100, 750, true)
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
  console.log(failures === 0 ? 'verify-visual-tutorial-226-quant: all checks passed' : `verify-visual-tutorial-226-quant: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
