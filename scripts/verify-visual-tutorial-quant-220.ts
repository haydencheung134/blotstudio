// Prompt 220 (spec Rev 301 TU-51, A-5, A-6, C-14, C-40, C-41; TP-6) - the Quantification tour in the REAL built app, on the tutorial's sample library (a temp folder), at
// 1280 x 800 and at a non-maximised 1100 x 750 window, with REAL input (sendInputEvent), every step:
//   - `on`: the text asks for a click on `Quantify` and ends with the short `(or Alt+1)`; a real press turns it on;
//   - `first`: Rectangle is ARMED when the step starts (the Region picker shows it, active), the card names the three shapes, says the tour uses Rectangle and links to
//     Drawing regions; switching shapes in the list is accepted (no orange border), a 2-Line Area does not finish the step, a real Rectangle drag over lane 1 does;
//   - `lanes`: two Alt-drags; `invert` (NEW): Invert off at the start (the card speaks of valleys and peaks), a ring on `Dark`, the card clear of it; a real press on `Dark`
//     turns Quantify's Invert on and finishes the step;
//   - `background`, then `numbers`: every Background Subtracted Value is POSITIVE, and the card covers neither `Copy table` nor those numbers;
//   - `chart`: Save as new figure finishes the tour; the finished card has no arrow and no ring (TU-43).
// Pictures go to qa-shots/220 (BS220_SHOTS overrides the folder). Needs `npm run build` first.
//   npm run verify -- --only visual-tutorial-quant-220
import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { sampleBandCentre, sampleLaneBand, samplePoint, sampleRowRect, SAMPLE_BACKGROUND, SAMPLE_ROW_A } from '../src/shared/tutorialSample'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'
import { boxOf, kicker, overlaps, prevStep, nextStep, realClickPast as realClick, realClickAtPast as realClickAt, sleep, stopDemoFirst, tutorialRoot, type Box } from './helpers/tutorialReworkKit'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const SHOTS = process.env['BS220_SHOTS'] ?? path.resolve('qa-shots/220')
fs.mkdirSync(SHOTS, { recursive: true })
const { root, userData } = tutorialRoot('bs-220-quant-', 'quantify', 0)
prepareRealApp(userData)

const N = 8 // Prompt 226 (TU-66): the copy is two steps (lane 1 to 2, lane 2 to 3), so the tour has eight
const STACK = '.bs-image-canvas-pane .bs-image-canvas-stack'
const REGION_ENTRY = '[data-tutorial="quant-region"] .bs-tool-picker__entry'
const DARK = '[data-tutorial="quant-invert"] [data-band="dark"]'
const FIRST = sampleRowRect(SAMPLE_ROW_A, sampleLaneBand(0))
const band = (lane: number): { x: number; y: number } => sampleBandCentre(SAMPLE_ROW_A, lane)
type Progress = Record<string, unknown>
const progress = (a: RealApp): Promise<Progress> => a.js<Progress>('window.api.tutorial.progress()')
const wrong = (a: RealApp): Promise<boolean> => a.js<boolean>(`document.querySelector('.bs-tutorial-card')?.getAttribute('data-wrong') === 'true'`)
const cardText = (a: RealApp): Promise<string> => a.js<string>(`document.querySelector('.bs-tutorial-card-text')?.textContent ?? ''`)
const hint = (a: RealApp): Promise<string> => a.js<string>(`document.querySelector('[data-testid="tutorial-hint"]')?.textContent ?? ''`)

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
// a real press on the card's title: stops a running demo (its UI-only list would mix with the user's), and is never refused
// Prompt 224 (TU-59, TU-60): the demo now starts 500 ms after the control is found and holds presses back during its first play, so the stop waits for it to start
async function stopDemo(a: RealApp): Promise<void> {
  await stopDemoFirst(a)
  await sleep(250)
}
// rest the real pointer on the Region picker until its list opens, then press a row
async function pickRow(a: RealApp, tool: string): Promise<boolean> {
  const entry = await a.centerOf(REGION_ENTRY)
  if (!entry) return false
  a.win.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(entry.x) + 1, y: Math.round(entry.y) })
  await sleep(100)
  a.win.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(entry.x), y: Math.round(entry.y) })
  if (!(await a.waitFor(`!!document.querySelector('[data-tool-row="${tool}"]')`, 5000))) return false
  await sleep(350)
  return realClick(a, `[data-tool-row="${tool}"]`)
}
const armed = (a: RealApp): Promise<{ text: string; active: boolean }> =>
  a.js(`({ text: document.querySelector(${JSON.stringify(REGION_ENTRY)})?.textContent ?? '', active: !!document.querySelector('[data-tutorial="quant-region"] .bs-tool-picker--active') })`)
const cardBox = (a: RealApp): Promise<Box | null> => boxOf(a, '.bs-tutorial-card')

async function pass(a: RealApp, w: number, h: number): Promise<void> {
  const tag = `${w}x${h}`
  if (a.win.isMaximized()) a.win.unmaximize()
  await a.size(w, h)
  check(!a.win.isMaximized() && (await a.js<number>('window.innerWidth')) === w && (await a.js<number>('window.innerHeight')) === h, `${tag}: the window is ${w} x ${h}, not maximised`)

  // ---- step 1: Turn on Quantify; `(or Alt+1)` short and last ----
  check(await a.waitFor(kicker(1, N), 20000), `${tag}: the Quantification tour is at Step 1 of ${N}`)
  const t1 = (await cardText(a)).trim()
  check(/Click Quantify/.test(t1) && t1.endsWith('(or press Alt+1).') && (t1.match(/Alt\+1/g) ?? []).length === 1, `${tag}: step 1 asks for a click on Quantify and ends with the short \`(or press Alt+1)\` (${JSON.stringify(t1)})`)
  check(await a.waitFor(`!!document.querySelector('.bs-tutorial-ring')`, 10000), `${tag}: step 1: the control is ringed`)
  check(await realClick(a, '[data-tutorial="quantify"]'), `${tag}: step 1: a real press on Quantify`)
  check(await a.waitFor(kicker(2, N), 10000), `${tag}: Quantify on moves on to Step 2 of ${N}`)

  // ---- step 2: Draw the first lane: Rectangle armed for real ----
  check(await a.waitFor(`!!document.querySelector(${JSON.stringify(STACK)}) && (document.querySelector(${JSON.stringify(REGION_ENTRY)})?.textContent ?? '').includes('Rectangle')`, 10000), `${tag}: step 2: Sample blot A is open and the Region picker shows Rectangle`)
  const arm = await armed(a)
  check(arm.text.includes('Rectangle') && arm.active, `${tag}: step 2: Rectangle is ARMED when the step starts (entry ${JSON.stringify(arm.text)}, active ${arm.active})`)
  const t2 = await cardText(a)
  check(/2-Line Area/.test(t2) && /Band Select/.test(t2) && /Rectangle is chosen/.test(t2), `${tag}: step 2 names the three shapes and says Rectangle is chosen`)
  const link = await a.js<string>(`document.querySelector('.bs-tutorial-tour-link[data-tour-link="drawing"]')?.textContent ?? ''`)
  check(link === 'Shapes: Drawing regions', `${tag}: step 2 links to the Drawing regions tour (${JSON.stringify(link)})`)
  await sleep(1800)
  await a.shot(path.join(SHOTS, `quant-first-rectangle-armed-${tag}.png`))
  await stopDemo(a)
  // switching is allowed: 2-Line Area, then Rectangle again (both accepted, no orange border)
  check(await pickRow(a, 'twoLineRect'), `${tag}: step 2: a real press on the 2-Line Area row of the Region list`)
  check(!(await wrong(a)) && (await armed(a)).text.includes('2-Line Area'), `${tag}: step 2: switching to 2-Line Area is accepted (no orange border; entry ${JSON.stringify((await armed(a)).text)}; hint ${JSON.stringify(await hint(a))})`)
  check(await pickRow(a, 'rectangle'), `${tag}: step 2: a real press on the Rectangle row`)
  const back = await armed(a)
  check(!(await wrong(a)) && back.text.includes('Rectangle') && back.active, `${tag}: step 2: switching back arms Rectangle again (${JSON.stringify(back)})`)
  await drag(a, await at(a, FIRST.x0, FIRST.y0), await at(a, FIRST.x1, FIRST.y1))
  check(await a.waitFor(kicker(3, N), 8000), `${tag}: step 2: a real Rectangle drag over lane 1 finishes the step (Step 3 of ${N}; hint ${JSON.stringify(await hint(a))})`)
  const p2 = await progress(a)
  check(p2['quantRegions'] === 1 && p2['quantRectangles'] === 1, `${tag}: step 2: one region, a Rectangle (${String(p2['quantRegions'])}, ${String(p2['quantRectangles'])})`)

  // ---- steps 3 and 4 (Prompt 226): two Alt-drags, each its own step (the paths and circles are checked in verify-visual-tutorial-226-quant) ----
  await stopDemo(a)
  const lane1 = await at(a, band(0).x, band(0).y)
  await drag(a, lane1, await at(a, band(1).x, band(1).y), true)
  check(await a.waitFor(kicker(4, N), 10000), `${tag}: step 3: the Alt-drag from lane 1 to lane 2 finishes the step (Step 4 of ${N})`)
  check(await a.waitFor(`window.api.tutorial.progress().then((p) => p && p.quantRegions === 2)`, 5000), `${tag}: step 3: two regions`)
  await stopDemo(a)
  await drag(a, await at(a, band(1).x, band(1).y), await at(a, band(2).x, band(2).y), true)
  check(await a.waitFor(kicker(5, N), 10000), `${tag}: step 4: the Alt-drag from lane 2 to lane 3 finishes the step (Step 5 of ${N})`)

  // ---- step 5: Choose dark bands (the Invert switch) ----
  check(await a.waitFor(`!!document.querySelector(${JSON.stringify(DARK)}) && !!document.querySelector('.bs-tutorial-ring')`, 10000), `${tag}: step 5: the Invert control (\`Bands are:\` Dark) is on screen and ringed`)
  const t4 = await cardText(a)
  check(/negative/.test(t4) && /peaks/.test(t4) && /Dark/.test(t4), `${tag}: step 5 says the values are negative and \`Dark\` makes the bands peaks (${JSON.stringify(t4)})`)
  const p4 = await progress(a)
  check(p4['quantInverted'] === false && p4['quantRegions'] === 8, `${tag}: step 5 starts with Invert off and eight regions (${String(p4['quantInverted'])}, ${String(p4['quantRegions'])})`)
  await sleep(1500)
  const dark = await boxOf(a, DARK)
  const marks = await a.js<Array<{ kind: string; l: number; t: number; r: number; b: number }>>(`[...document.querySelectorAll('.bs-tutorial-press-mark')].map((m) => { const b = m.getBoundingClientRect(); return { kind: m.getAttribute('data-mark'), l: b.left, t: b.top, r: b.right, b: b.bottom } })`)
  check(dark !== null && marks.some((m) => m.l <= dark.l && m.t <= dark.t && m.r >= dark.r && m.b >= dark.b), `${tag}: step 5: a press mark is round the \`Dark\` button (${JSON.stringify(marks)} vs ${JSON.stringify(dark)})`)
  const card4 = await cardBox(a)
  check(card4 !== null && dark !== null && !overlaps(card4, dark), `${tag}: step 5: the card does not cover the Invert control`)
  await a.shot(path.join(SHOTS, `quant-invert-before-${tag}.png`))
  check(await realClick(a, DARK), `${tag}: step 5: a real press on Dark`)
  check(await a.waitFor(`window.api.tutorial.progress().then((p) => p && p.quantInverted === true)`, 5000), `${tag}: step 5: Quantify's Invert is on`)
  await sleep(250)
  await a.shot(path.join(SHOTS, `quant-invert-after-${tag}.png`))
  check(await a.waitFor(kicker(6, N), 8000), `${tag}: step 5: Invert on finishes the step (Step 6 of ${N})`)

  // ---- step 6: background ----
  await sleep(300)
  const role = await boxOf(a, '[data-tutorial="quant-role"]')
  if (role) await realClickAt(a, role.l + (role.r - role.l) * 0.75, (role.t + role.b) / 2)
  await drag(a, await at(a, SAMPLE_BACKGROUND.x0, SAMPLE_BACKGROUND.y0), await at(a, SAMPLE_BACKGROUND.x1, SAMPLE_BACKGROUND.y1))
  check(await a.waitFor(kicker(7, N), 8000), `${tag}: step 6: a Background box finishes the step (Step 7 of ${N}; hint ${JSON.stringify(await hint(a))})`)

  // ---- step 7: the numbers are positive; the card clear of Copy table and of them ----
  check(await a.waitFor(`document.querySelectorAll('.bs-quant-table tbody tr').length >= 8`, 10000), `${tag}: step 7: the results table lists the regions`)
  await sleep(1500)
  const table = await a.js<{ values: string[]; boxes: Box[]; copy: Box | null }>(`(() => {
    const heads = [...document.querySelectorAll('.bs-quant-table thead th')]
    const col = heads.findIndex((th) => /Background Subtracted/.test(th.textContent ?? ''))
    // the Signal rows (the Background row's own value is not a band's)
    const rows = [...document.querySelectorAll('.bs-quant-table tbody tr')].filter((tr) => tr.children.length === heads.length && !/Background/.test(tr.textContent ?? ''))
    const cells = col < 0 ? [] : rows.map((tr) => tr.children[col]).filter((td) => (td.textContent ?? '').trim() !== '' && (td.textContent ?? '').trim() !== '-')
    const box = (e) => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom } }
    const copy = document.querySelector('.bs-quant-table-strip__copy-all')
    return { values: cells.map((c) => (c.textContent ?? '').trim()), boxes: cells.filter((c) => c.getBoundingClientRect().height > 0).map(box), copy: copy ? box(copy) : null }
  })()`)
  const nums = table.values.map((v) => Number(v.replace(/−/g, '-').replace(/[^0-9.-]/g, '')))
  check(nums.length === 8 && nums.every((n) => Number.isFinite(n) && n > 0), `${tag}: step 7: every Background Subtracted Value is positive (${table.values.join(', ')})`)
  const card6 = await cardBox(a)
  check(card6 !== null && table.copy !== null && !overlaps(card6, table.copy), `${tag}: step 7: the card does not cover \`Copy table\` (card ${JSON.stringify(card6)}, button ${JSON.stringify(table.copy)})`)
  const covered = card6 ? table.boxes.filter((b) => overlaps(card6, b)).length : -1
  check(covered === 0 && table.boxes.length >= 1, `${tag}: step 7: the card covers none of the numbers it talks about (${covered} of ${table.boxes.length} visible cells covered)`)
  await a.shot(path.join(SHOTS, `quant-numbers-${tag}.png`))
  check(await nextStep(a), `${tag}: step 7: \`›\` moves on`)
  check(await a.waitFor(kicker(8, N), 8000), `${tag}: Step 8 of ${N}`)

  // ---- step 8: chart; the finished card has no arrow (Prompt 226: the strip is below the inspector's fold: the user scrolls it in) ----
  await sleep(1200)
  await stopDemo(a)
  await a.js(`document.querySelector('[data-tutorial="quant-chart"]')?.scrollIntoView({ block: 'center' })`)
  await sleep(500)
  check(await realClick(a, '[data-tutorial="quant-chart"] button:last-child'), `${tag}: step 8: a real press on Save as new figure`)
  check(await a.waitFor(`(document.querySelector('.bs-tutorial-card-title')?.textContent ?? '') === 'You finished Quantification'`, 15000), `${tag}: the tour is finished`)
  await sleep(600)
  const fin = await a.js<{ arrows: number; ring: boolean }>(`({ arrows: document.querySelectorAll('[data-testid="tutorial-arrow-line"]').length, ring: !!document.querySelector('.bs-tutorial-ring') })`)
  check(fin.arrows === 0 && !fin.ring, `${tag}: TU-43: the finished card has no arrow and no ring (${JSON.stringify(fin)})`)
  await a.shot(path.join(SHOTS, `quant-finished-${tag}.png`))
}

async function run(a: RealApp): Promise<void> {
  await pass(a, 1280, 800)
  let guard = 0
  while (guard++ < 12 && !(await a.js<boolean>(kicker(1, N)))) {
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
  console.log(failures === 0 ? 'verify-visual-tutorial-quant-220: all checks passed' : `verify-visual-tutorial-quant-220: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
