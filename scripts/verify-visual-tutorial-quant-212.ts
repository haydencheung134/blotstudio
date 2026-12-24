// Prompt 212 (spec Rev 300 TU-37, TP-6) - the reworked Quantification steps 2 and 3 in the REAL built app, on the tutorial's sample library (a temp folder),
// at a 1280 x 800 and at a non-maximised 1100 x 750 window, with REAL mouse input (sendInputEvent):
//   - step 2 (`Draw the first lane`): the text names 2-Line Area, Band Select and Rectangle and says the tour uses Rectangle; Prompt 220 (TU-51, C-14): Rectangle is
//     ARMED for real when the step starts and the demo only drags (it no longer opens the list and picks), so a real drag over lane 1 finishes it;
//   - step 3 (`Copy to the next lanes`): the demo's first drag shows an `Alt` keycap at its middle (a frozen moment); a plain press (no Alt) on the lane-1 region is
//     refused with the Alt hint; a start ring, a dotted path and press markers are drawn; one real Alt-drag (lane 1 to 2) is not enough; a second (lane 1 to 3)
//     finishes the step and the planned result fills the blot to eight regions (Step 4 of 8).
// Pictures go to qa-shots/212 (BS212_SHOTS overrides the folder). Needs `npm run build` first.
//   npm run verify -- --only visual-tutorial-quant-212
import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { demoSegments } from '../src/shared/tutorialDemo'
import { sampleBandCentre, samplePoint, SAMPLE_ROW_A } from '../src/shared/tutorialSample'
import { TUTORIAL_FLOWS, TUTORIAL_HINT_ALT } from '../src/shared/tutorialSteps'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'
import { boxOf, demoAppears, demoDone, kicker, prevStep, realClick, setClock, sleep, tutorialRoot } from './helpers/tutorialReworkKit'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const SHOTS = process.env['BS212_SHOTS'] ?? path.resolve('qa-shots/212')
fs.mkdirSync(SHOTS, { recursive: true })
const { root, userData } = tutorialRoot('bs-212-quant-', 'quantify', 1)
prepareRealApp(userData)

const STACK = '.bs-image-canvas-pane .bs-image-canvas-stack'
const regions = (a: RealApp): Promise<number> => a.js<number>('window.api.tutorial.progress().then((p) => (p ? p.quantRegions : -1))')
const wrong = (a: RealApp): Promise<boolean> => a.js<boolean>(`document.querySelector('.bs-tutorial-card')?.getAttribute('data-wrong') === 'true'`)
const segmentsOf = (id: string): ReturnType<typeof demoSegments> => {
  const step = TUTORIAL_FLOWS.find((f) => f.id === 'quantify')?.steps.find((s) => s.id === id)
  return step?.demo ? demoSegments(step.demo) : []
}

async function at(a: RealApp, fx: number, fy: number): Promise<{ x: number; y: number }> {
  const s = await boxOf(a, STACK)
  if (!s) return { x: 0, y: 0 }
  return { x: Math.round(s.l + (s.r - s.l) * samplePoint(fx)), y: Math.round(s.t + (s.b - s.t) * samplePoint(fy)) }
}

async function drag(a: RealApp, p0: { x: number; y: number }, p1: { x: number; y: number }, alt: boolean): Promise<void> {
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

async function pass(a: RealApp, w: number, h: number, first: boolean): Promise<void> {
  const tag = `${w}x${h}`
  if (a.win.isMaximized()) a.win.unmaximize()
  await a.size(w, h)
  check(!a.win.isMaximized() && (await a.js<number>('window.innerWidth')) === w && (await a.js<number>('window.innerHeight')) === h, `${tag}: the window is ${w} x ${h}, not maximised`)
  // ---- step 2: Draw the first lane ----
  check(await a.waitFor(kicker(2, 8), 20000), `${tag}: the Quantification tour is at Step 2 of 8`)
  check(await a.waitFor(`!!document.querySelector(${JSON.stringify(STACK)})`, 10000), `${tag}: Sample blot A is open`)
  const card = await a.js<string>(`document.querySelector('.bs-tutorial-card')?.textContent ?? ''`)
  check(/2-Line Area/.test(card) && /Band Select/.test(card) && /Rectangle/.test(card) && /`?Rectangle`? is chosen|Rectangle. is chosen|Rectangle is chosen/.test(card), `${tag}: step 2 names 2-Line Area, Band Select and Rectangle and says the tour uses Rectangle`)
  if (first) {
    // Prompt 220 (TU-51, C-14): the demo draws with the shape the step armed: Rectangle is chosen before it, and it never opens the Region list
    check(!segmentsOf('first').some((g) => g.kind === 'release' && g.role === 'pick'), `${tag}: step 2 demo: no pick in the demo (Rectangle is armed)`)
    await setClock(a, 0)
    await prevStep(a)
    await a.waitFor(kicker(1, 8), 5000)
    await realClick(a, 'button[aria-label="Next step"]')
    check(await a.waitFor(kicker(2, 8), 5000) && (await demoAppears(a)), `${tag}: step 2: the demonstration starts by itself`)
    await setClock(a, null)
    check(await demoDone(a), `${tag}: step 2: the demonstration ends`)
    check(await a.waitFor(`document.querySelectorAll('[data-tool-row]').length === 0`, 5000), `${tag}: step 2: the Region list never stays open`)
  }
  const entryText = await a.js<string>(`document.querySelector('[data-tutorial="quant-region"] .bs-tool-picker__entry')?.textContent ?? ''`)
  check(/Rectangle/.test(entryText), `${tag}: step 2: Rectangle is armed on the Region picker (${JSON.stringify(entryText)})`)
  check(!(await wrong(a)), `${tag}: step 2: no orange border before the drag`)
  // the lanes demo is held at its first frame when it starts on its own
  await setClock(a, 0)
  const from2 = await at(a, 0.02, 0.36)
  const under = await a.js<string>(`(() => { const e = document.elementFromPoint(${from2.x}, ${from2.y}); return e ? e.tagName + '.' + e.className : 'nothing' })()`)
  await drag(a, from2, await at(a, 0.11, 0.48), false)
  check(
    await a.waitFor(kicker(3, 8), 8000),
    `${tag}: a real drag over lane 1 finishes step 2 (Step 3 of 8; pressed on ${under}; regions ${await regions(a)}; hint ${await a.js<string>(`document.querySelector('[data-testid="tutorial-hint"]')?.textContent ?? ''`)})`
  )
  // ---- step 3: Copy to the next lanes ----
  check(await a.waitFor(`window.api.tutorial.progress().then((p) => p && p.quantRegions === 1)`, 8000), `${tag}: step 3 starts with the one region in lane 1`)
  const card3 = await a.js<string>(`document.querySelector('.bs-tutorial-card')?.textContent ?? ''`)
  check(/Copy to lane 2/.test(card3) && /Alt/.test(card3) && !/Alt\+2/.test(card3), `${tag}: step 3 is \`Copy to lane 2\` and teaches Alt-drag, not Alt+2`)
  if (first) {
    check(await demoAppears(a), `${tag}: step 3: the demonstration starts by itself`)
    const d = segmentsOf('lanes').find((s) => s.kind === 'drag')
    await setClock(a, d ? Math.round((d.start + d.end) / 2) : 0)
    await sleep(500)
    check((await a.js<string>(`document.querySelector('.bs-tutorial-demo-keycap')?.textContent ?? ''`)) === 'Alt', `${tag}: step 3 demo: mid-drag an \`Alt\` keycap is shown`)
    await a.shot(path.join(SHOTS, `quant-2-alt-drag-mid-demo-${tag}.png`))
    await setClock(a, null)
    check(await demoDone(a), `${tag}: step 3: the demonstration ends`)
    check((await regions(a)) === 1, `${tag}: step 3: the demonstration wrote nothing (one region)`)
  } else {
    await setClock(a, null)
    await demoDone(a)
  }
  await sleep(600)
  check(await a.js<boolean>(`!!document.querySelector('[data-testid="tutorial-start-ring"]')`), `${tag}: step 3: a start ring is drawn on the lane-1 region`)
  check(await a.js<boolean>(`document.querySelectorAll('.bs-tutorial-press-mark').length >= 1 && !!document.querySelector('[data-testid="tutorial-guide-path"]')`), `${tag}: step 3: a dotted path and press marks are drawn (Prompt 217 TU-39: the marks replace the guide's press dots)`)
  // Prompt 216 (SL-3): the rows are tilted and smile, so each lane's band is at its own height
  const band = (lane: number): { x: number; y: number } => sampleBandCentre(SAMPLE_ROW_A, lane)
  const lane1 = await at(a, band(0).x, band(0).y)
  await drag(a, lane1, await at(a, band(1).x, band(1).y), false)
  check((await wrong(a)) && (await regions(a)) === 1, `${tag}: step 3: a drag without Alt is refused (orange border; still one region)`)
  check((await a.js<string>(`document.querySelector('[data-testid="tutorial-hint"]')?.textContent ?? ''`)).includes(TUTORIAL_HINT_ALT), `${tag}: step 3: the hint says ${TUTORIAL_HINT_ALT}`)
  await drag(a, lane1, await at(a, band(1).x, band(1).y), true)
  check(await a.waitFor(`window.api.tutorial.progress().then((p) => p && p.quantRegions === 2)`, 5000), `${tag}: step 3: the first real Alt-drag copies the region to lane 2 (two regions)`)
  await sleep(1200)
  check(await a.waitFor(kicker(4, 8), 10000), `${tag}: step 3: the first copy (to lane 2) finishes the step (Step 4 of 8, Copy to lane 3)`)
  await sleep(800)
  await drag(a, await at(a, band(1).x, band(1).y), await at(a, band(2).x, band(2).y), true)
  check(await a.waitFor(kicker(5, 8), 10000), `${tag}: step 4: the Alt-drag from lane 2 to lane 3 finishes the step (Step 5 of 8)`)
  check(await a.waitFor(`window.api.tutorial.progress().then((p) => p && p.quantRegions === 8)`, 10000), `${tag}: step 3 ends with eight regions (${await regions(a)})`)
  await a.shot(path.join(SHOTS, `quant-3-eight-regions-${tag}.png`))
}

async function run(a: RealApp): Promise<void> {
  await pass(a, 1280, 800, true)
  let guard = 0
  while (guard++ < 6 && !(await a.js<boolean>(kicker(2, 8)))) {
    if (!(await prevStep(a))) break
    await sleep(500)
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
  console.log(failures === 0 ? 'verify-visual-tutorial-quant-212: all checks passed' : `verify-visual-tutorial-quant-212: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
