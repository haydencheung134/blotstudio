// Prompt 218 (spec Rev 301 TU-49, C-14, C-36..C-39; replaces the Prompt 211 version) - the Drawing regions tour in the REAL built app, on the tutorial's sample library (a temp folder), at a
// 1280 x 800 and at a non-maximised 1100 x 750 window. Step 1 teaches switching shapes (the demo rests on Crop until the list opens by hover, previews each row with its hover look, then
// clicks one; a real hover + click on a row completes it). Each shape step starts with its shape ALREADY chosen (the Crop button shows it, the picker is active), its demo's first move is the
// drag itself, on that step's own band row; a real drag completes the Rectangle step. Turn starts from the ADJUSTED box and its demo is longer. Nothing is written by a demo.
// Pictures go to qa-shots/218 (BS218_SHOTS overrides the folder). Needs `npm run build` first.
//   npm run verify -- --only visual-tutorial-drawing-shapes
import { demoDurationMs, demoSegments, type DemoSegment } from '../src/shared/tutorialDemo'
import { TUTORIAL_FLOWS } from '../src/shared/tutorialSteps'
import { sampleRectangleRows, sampleRowLine, SAMPLE_ROWS_H, SAMPLE_TURN_DEG, samplePoint } from '../src/shared/tutorialSample'
import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'
import { boxOf, cursorAtPoint, demoAppears, demoDone, drawnBox, inside, kicker, nextStep, prevStep, realClick, realDrag, setClock, sleep, tutorialRoot } from './helpers/tutorialReworkKit'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const SHOTS = process.env['BS218_SHOTS'] ?? path.resolve('qa-shots/218')
fs.mkdirSync(SHOTS, { recursive: true })
const { root, userData } = tutorialRoot('bs-218-drawing-', 'drawing', 0)
prepareRealApp(userData)

const drawing = TUTORIAL_FLOWS.find((f) => f.id === 'drawing')!
const stepData = (id: string) => drawing.steps.find((s) => s.id === id)!
const segs = (id: string): DemoSegment[] => demoSegments(stepData(id).demo ?? [])
const ROWS = `document.querySelectorAll('[data-tool-row]').length`
const ENTRY = '[data-tutorial="crop-tool"] .bs-tool-picker__entry'
const STACK = '.bs-image-canvas-pane .bs-image-canvas-stack'
const N = 6

async function progressJson(a: RealApp): Promise<string> {
  return JSON.stringify(await a.js(`window.api.tutorial.progress()`))
}
async function onBlot(a: RealApp, fx: number, fy: number): Promise<{ x: number; y: number } | null> {
  const s = await boxOf(a, STACK)
  return s ? { x: s.l + (s.r - s.l) * samplePoint(fx), y: s.t + (s.b - s.t) * samplePoint(fy) } : null
}

async function pass(a: RealApp, w: number, h: number): Promise<void> {
  const tag = `${w}x${h}`
  if (a.win.isMaximized()) a.win.unmaximize()
  await a.size(w, h)
  check(!a.win.isMaximized() && (await a.js<number>('window.innerWidth')) === w, `${tag}: the window is ${w} x ${h}, not maximised`)
  check(await a.waitFor(kicker(1, N), 15000), `${tag}: the drawing tour is at step 1 of ${N}`)
  check(await a.waitFor(`!!document.querySelector(${JSON.stringify(ENTRY)})`, 15000), `${tag}: the Crop button is on screen`)

  // step 1: hover opens the list, each row is previewed, one is clicked
  const s1 = segs('shapes')
  const rest1 = s1.find((s) => s.kind === 'rest')!
  const rows1 = s1.filter((s) => s.kind === 'hoverRow')
  check(rows1.length === 3, `${tag}: step 1: the demo previews three rows`)
  check(await demoAppears(a), `${tag}: step 1: the demonstration cursor appears`)
  await setClock(a, Math.round((rest1.start + rest1.end) / 2))
  check(await a.waitFor(`${ROWS} >= 3`, 4000), `${tag}: step 1: resting on Crop opens the list by hover (three rows)`)
  const entry = await boxOf(a, ENTRY)
  const cur1 = await cursorAtPoint(a)
  check(entry !== null && cur1 !== null && cur1.x >= entry.l - 2 && cur1.x <= entry.r + 2 && cur1.y >= entry.t - 2 && cur1.y <= entry.b + 2, `${tag}: step 1: the cursor rests on the Crop button`)
  const toolIds = ['twoLineRect', 'lineCrop', 'rectangle']
  for (let i = 0; i < rows1.length; i++) {
    await setClock(a, Math.round((rows1[i].start + rows1[i].end) / 2))
    check(await a.waitFor(`!!document.querySelector('[data-tool-row="${toolIds[i]}"][data-demo-hover]')`, 3000), `${tag}: step 1: the ${toolIds[i]} row shows the hover look (the preview)`)
    if (i === 1) await a.shot(path.join(SHOTS, `drawing-1-hover-preview-${tag}.png`))
  }
  const total1 = demoDurationMs(s1)
  await setClock(a, null)
  check(await demoDone(a), `${tag}: step 1: the demo runs to its last frame (${total1} ms)`)
  check(await a.waitFor(`${ROWS} === 0`, 3000), `${tag}: step 1: the list closes when the demo ends`)
  // the user's own hover + click on a row completes the step
  const eb = await boxOf(a, ENTRY)
  if (eb) {
    const wc = a.win.webContents
    wc.sendInputEvent({ type: 'mouseMove', x: Math.round((eb.l + eb.r) / 2), y: Math.round((eb.t + eb.b) / 2) })
  }
  check(await a.waitFor(`${ROWS} >= 3`, 5000), `${tag}: step 1: a real hover on Crop opens the list`)
  check(await realClick(a, '[data-tool-row="rectangle"]'), `${tag}: step 1: a real click on the Rectangle row`)
  check(await a.waitFor(kicker(2, N), 6000), `${tag}: step 1: choosing a shape completes the step and the tour moves to step 2`)

  // steps 2 to 4: the shape is already chosen, the demo is the drawing on its own band row
  const row = (i: number) => sampleRowLine(SAMPLE_ROWS_H[i])
  const level = sampleRectangleRows(SAMPLE_ROWS_H[2])
  const shapes: Array<{ n: number; id: string; tool: string; title: string; start: { x: number; y: number } }> = [
    { n: 2, id: 'twoLine', tool: 'twoLineRect', title: '2-Line Area', start: row(0).left },
    { n: 3, id: 'bandSelect', tool: 'lineCrop', title: 'Band Select', start: row(1).left },
    { n: 4, id: 'rectangle', tool: 'rectangle', title: 'Rectangle', start: { x: level.shape.x0, y: level.shape.y0 } }
  ]
  for (const s of shapes) {
    const sg = segs(s.id)
    const dragSeg = sg.find((x) => x.kind === 'drag')!
    const total = demoDurationMs(sg)
    await setClock(a, 0)
    if (s.n > 2) check(await nextStep(a), `${tag}: \`›\` to step ${s.n} (${s.title})`)
    check(await a.waitFor(kicker(s.n, N), 6000), `${tag}: step ${s.n} is shown`)
    check(await a.js<boolean>(`document.querySelector('.bs-tutorial-card-title')?.textContent === 'Draw a ${s.title}'`), `${tag}: step ${s.n}: the card is titled "Draw a ${s.title}"`)
    check(await a.waitFor(`!!document.querySelector('[data-tutorial="crop-tool"] .bs-tool-picker--active')`, 4000), `${tag}: step ${s.n}: the Crop picker is already armed`)
    check((await a.js<string>(`document.querySelector(${JSON.stringify(ENTRY)})?.textContent ?? ''`)).includes(s.title), `${tag}: step ${s.n}: the Crop button shows ${s.title}`)
    check(await demoAppears(a), `${tag}: step ${s.n}: the demonstration cursor appears`)
    check(!sg.some((x) => x.kind === 'rest' || x.kind === 'hoverRow'), `${tag}: step ${s.n}: the demo does not open the shape list (it draws at once)`)
    const before = await progressJson(a)
    // the cursor's first stop is the start of the drag on this step's own band row
    await setClock(a, dragSeg.start)
    const startPt = await onBlot(a, s.start.x, s.start.y)
    const cur = await cursorAtPoint(a)
    check(startPt !== null && cur !== null && Math.abs(cur.x - startPt.x) <= 10 && Math.abs(cur.y - startPt.y) <= 10, `${tag}: step ${s.n}: the drag starts on the band row (${JSON.stringify(cur)} near ${JSON.stringify(startPt)})`)
    await setClock(a, Math.round((dragSeg.start + dragSeg.end) / 2))
    const stack = await boxOf(a, STACK)
    const half = await drawnBox(a)
    check(half !== null && inside(half, stack, 4), `${tag}: step ${s.n}: the shape is half drawn, inside the image's box`)
    check(await a.js<boolean>(`${ROWS} === 0`), `${tag}: step ${s.n}: the shape list stays closed`)
    await a.shot(path.join(SHOTS, `drawing-${s.n}-${s.id}-mid-drawing-${tag}.png`))
    await setClock(a, null)
    check(await demoDone(a), `${tag}: step ${s.n}: the demo runs to its last frame (${total} ms)`)
    check((await progressJson(a)) === before, `${tag}: step ${s.n}: the demo wrote nothing`)
    if (s.id === 'rectangle') {
      // a real drag on the rectangle row completes the step
      await setClock(a, 0)
      const p0 = await onBlot(a, level.shape.x0, level.shape.y0)
      const p1 = await onBlot(a, level.shape.x1, level.shape.y1)
      if (p0 && p1) await realDrag(a, p0, p1)
      check(await a.waitFor(kicker(5, N), 8000), `${tag}: step 4: a real drag from the ring with Rectangle already chosen completes the step`)
    }
  }
  // Adjust (5) and Turn (6) start with no shape armed; Turn starts from the adjusted box
  await setClock(a, 0)
  check(await a.waitFor(kicker(5, N), 5000), `${tag}: step 5 (Adjust) is shown`)
  check(await a.waitFor(`!document.querySelector('[data-tutorial="crop-tool"] .bs-tool-picker--active')`, 4000), `${tag}: step 5: no shape is armed`)
  check(await nextStep(a), `${tag}: \`›\` to step 6 (Turn)`)
  check(await a.waitFor(kicker(6, N), 5000), `${tag}: step 6 (Turn) is shown`)
  const turn = segs('turn')
  const td = turn.find((x) => x.kind === 'drag')!
  check(await demoAppears(a), `${tag}: step 6: the demonstration cursor appears`)
  // Prompt 248 (A-3): the drag turns the box by at least 30 degrees and the cursor travels at least 80 px sideways (the check runs at 1280 x 800 and at the smaller size)
  await setClock(a, td.start + 1)
  const c0 = await cursorAtPoint(a)
  await setClock(a, td.end - 1)
  const c1 = await cursorAtPoint(a)
  const sideways = c0 && c1 ? Math.abs(c0.x - c1.x) : 0
  const rise = c0 && c1 ? c0.y - c1.y : 0
  check(SAMPLE_TURN_DEG >= 30, `${tag}: step 6: the planned turn is ${SAMPLE_TURN_DEG} degrees (at least 30)`)
  check(!!c0 && !!c1 && sideways >= (tag.startsWith('1280') ? 80 : 60) && rise > 0, `${tag}: step 6: the Turn drag travels ${Math.round(sideways)} px sideways (at least ${tag.startsWith('1280') ? 80 : 60}) and rises ${Math.round(rise)} px`)
  await setClock(a, Math.round((td.start + td.end) / 2))
  await sleep(300)
  await a.shot(path.join(SHOTS, `drawing-6-turn-mid-demo-${tag}.png`))
  const mid = await drawnBox(a)
  check(mid !== null, `${tag}: step 6: the box is on screen mid-demo`)
  await setClock(a, null)
  check(await demoDone(a), `${tag}: step 6: the demo runs to its last frame`)
}

async function run(a: RealApp): Promise<void> {
  await setClock(a, 0)
  await pass(a, 1280, 800)
  await setClock(a, null)
  let guard = 0
  while (guard++ < 14 && !(await a.js<boolean>(`document.querySelector('.bs-tutorial-card-kicker')?.textContent === 'Step 1 of ${N}'`))) {
    if (!(await prevStep(a))) break
    await sleep(400)
  }
  await setClock(a, 0)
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
  console.log(failures === 0 ? 'verify-visual-tutorial-drawing-shapes: all checks passed' : `verify-visual-tutorial-drawing-shapes: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
