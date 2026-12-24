// Prompt 225 (spec Rev 302 TU-64) - Drawing regions round 3 in the REAL built app, on the tutorial's sample library (a temp folder), at a 1280 x 800 and at a non-maximised 1100 x 750 window:
//   - step 2 (2-Line Area): the same gesture as the basics' crop on its own thick row: circles 1 (press at the row's left end), 2 (release at the right end), 3 (click for the width);
//     the demo's press, release and click land within 4 px of the dots, the button is held from 1 to 2 and up from 2 to 3; the user's own press-drag-release-click completes the step;
//   - step 3 (Band Select): a press on the Crop button itself is accepted (no hint, no orange border, the step stays); the step is done only by its own shape;
//   - step 6 (Turn): the demo's last frame turns the box anticlockwise and so does the planned result, by the same angle;
//   - every card: at most 25 words, inside the window, nothing cut off.
// Pictures go to qa-shots/225 (BS225_SHOTS overrides the folder). Needs `npm run build` first.
//   npm run verify -- --only visual-tutorial-225-drawing
import { demoSegments } from '../src/shared/tutorialDemo'
import { TUTORIAL_FLOWS } from '../src/shared/tutorialSteps'
import { sampleRowLine, SAMPLE_ROWS_H } from '../src/shared/tutorialSample'
import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'
import { boxOf, demoAppears, demoDone, kicker, nextStep, prevStep, realClickAt, realDrag, setClock, sleep, tutorialRoot } from './helpers/tutorialReworkKit'
import { cardFits as cardFitsKit, settleStep, cursorAt, dist, dotsOf, gestureSegments, guidePaths, marksByNumber, onBlot, STACK } from './helpers/tutorial225Kit'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const SHOTS = process.env['BS225_SHOTS'] ?? path.resolve('qa-shots/225')
fs.mkdirSync(SHOTS, { recursive: true })
const { root, userData } = tutorialRoot('bs-225-drawing-', 'drawing', 1)
prepareRealApp(userData)

const drawing = TUTORIAL_FLOWS.find((f) => f.id === 'drawing')!
const N = drawing.steps.length
const stepData = (id: string) => drawing.steps.find((s) => s.id === id)!
const THICK = sampleRowLine(SAMPLE_ROWS_H[0])
const THIN = sampleRowLine(SAMPLE_ROWS_H[1])
const ENTRY = '[data-tutorial="crop-tool"] .bs-tool-picker__entry'
const TOL = 4
const progress = (a: RealApp): Promise<Record<string, unknown> | null> => a.js<Record<string, unknown> | null>(`window.api.tutorial.progress()`)
const cardFits = (a: RealApp, tag: string, id: string, shotName: string | null): Promise<void> => cardFitsKit(a, check, SHOTS, tag, id, shotName)
const kickerNow = (a: RealApp, n: number): Promise<boolean> => a.js<boolean>(`document.querySelector('.bs-tutorial-card-kicker')?.textContent === 'Step ${n} of ${N}'`)

// the orientation (degrees, screen y down) of the shape the demo has drawn on its canvas: from the second moments of the drawn pixels
async function drawnAngle(a: RealApp): Promise<number | null> {
  return a.js<number | null>(`(() => {
    const c = document.querySelector('[data-testid="tutorial-demo-shape"]'); if (!c || c.width === 0) return null
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
    let n = 0, sx = 0, sy = 0
    for (let y = 0; y < c.height; y += 2) for (let x = 0; x < c.width; x += 2) if (d[(y * c.width + x) * 4 + 3] > 0) { n++; sx += x; sy += y }
    if (n < 20) return null
    const mx = sx / n, my = sy / n
    let m20 = 0, m02 = 0, m11 = 0
    for (let y = 0; y < c.height; y += 2) for (let x = 0; x < c.width; x += 2) if (d[(y * c.width + x) * 4 + 3] > 0) { m20 += (x - mx) * (x - mx); m02 += (y - my) * (y - my); m11 += (x - mx) * (y - my) }
    return (0.5 * Math.atan2(2 * m11, m20 - m02) * 180) / Math.PI
  })()`)
}

async function pass(a: RealApp, w: number, h: number, shots: boolean): Promise<void> {
  const tag = `${w}x${h}`
  if (a.win.isMaximized()) a.win.unmaximize()
  await a.size(w, h)
  check(!a.win.isMaximized() && (await a.js<number>('window.innerWidth')) === w, `${tag}: the window is ${w} x ${h}, not maximised`)

  // ---- step 2: the 2-Line Area ----
  check(await a.waitFor(kicker(2, N), 20000), `${tag}: the drawing tour is at step 2 of ${N} (2-Line Area)`)
  check(await a.waitFor(`!!document.querySelector('[data-tutorial="crop-tool"] .bs-tool-picker--active')`, 15000), `${tag}: step 2: the Crop picker is already armed`)
  check(await a.waitFor(`document.querySelectorAll('[data-mark-n]').length === 3`, 15000), `${tag}: step 2: three numbered circles show`)
  await sleep(400)
  const dots = await dotsOf(a, THICK)
  check(dots !== null, `${tag}: step 2: the dots are measured`)
  if (!dots) return
  const marks = await marksByNumber(a)
  check(marks.length === 3 && marks.every((m, i) => m.n === i + 1), `${tag}: step 2: the circles are numbered 1, 2, 3 (${marks.map((m) => m.n).join(',')})`)
  for (let i = 0; i < 3; i++) check(marks[i] !== undefined && dist(marks[i], dots[i]) <= TOL, `${tag}: step 2: circle ${i + 1} is on dot ${i + 1} (${marks[i] ? Math.round(dist(marks[i], dots[i])) : '?'} px off)`)
  const paths = await guidePaths(a)
  check(paths.length === 2 && dist(paths[0][0], dots[0]) <= TOL && dist(paths[0][paths[0].length - 1], dots[1]) <= TOL && dist(paths[1][0], dots[1]) <= TOL && dist(paths[1][paths[1].length - 1], dots[2]) <= TOL, `${tag}: step 2: the dotted path runs 1 -> 2 -> 3`)
  check(await demoAppears(a), `${tag}: step 2: the demonstration cursor appears`)
  const g = gestureSegments(stepData('twoLine').demo ?? [])
  check(g !== null, `${tag}: step 2: the demo is a drag, a move and a click`)
  if (g) {
    const press = await cursorAt(a, g.drag.start + 2)
    check(press !== null && dist(press, dots[0]) <= TOL && press.held, `${tag}: step 2: the demo presses at dot 1 with the button held (${press ? Math.round(dist(press, dots[0])) : '?'} px off)`)
    const mid = await cursorAt(a, (g.drag.start + g.drag.end) / 2)
    check(mid !== null && mid.held, `${tag}: step 2: the button stays held from 1 to 2`)
    if (shots) await a.shot(path.join(SHOTS, `drawing-2-twoline-mid-demo-${tag}.png`))
    const rel = await cursorAt(a, g.drag.end - 1)
    check(rel !== null && dist(rel, dots[1]) <= TOL && rel.held, `${tag}: step 2: the demo releases at dot 2 (${rel ? Math.round(dist(rel, dots[1])) : '?'} px off)`)
    const up = await cursorAt(a, (g.move.start + g.move.end) / 2)
    check(up !== null && !up.held, `${tag}: step 2: the button is up from 2 to 3`)
    const click = await cursorAt(a, g.press.end - 1)
    check(click !== null && dist(click, dots[2]) <= TOL && click.held, `${tag}: step 2: the demo clicks at dot 3 (${click ? Math.round(dist(click, dots[2])) : '?'} px off)`)
  }
  await setClock(a, null)
  check(await demoDone(a), `${tag}: step 2: the demo runs to its last frame`)
  await setClock(a, 0)
  await settleStep(a)
  await realDrag(a, dots[0], dots[1])
  check(await kickerNow(a, 2), `${tag}: step 2: press-drag-release alone does not finish the step`)
  await realClickAt(a, dots[2].x, dots[2].y)
  check(await a.waitFor(kicker(3, N), 10000), `${tag}: step 2: the click at dot 3 completes the step (Step 3 of ${N})`)
  const p2 = await progress(a)
  const cropTools = p2?.['cropTools'] as { twoLineRect: number } | undefined
  check(cropTools?.twoLineRect === 1, `${tag}: step 2: one 2-Line Area on the picture`)

  // ---- step 3: a press on the Crop button itself is accepted ----
  check(await a.waitFor(`!!document.querySelector('[data-tutorial="crop-tool"] .bs-tool-picker--active')`, 10000), `${tag}: step 3: Band Select is armed`)
  await setClock(a, 0)
  await settleStep(a)
  const entry = await a.centerOf(ENTRY)
  check(entry !== null, `${tag}: step 3: the Crop button is on screen`)
  if (entry) {
    await realClickAt(a, entry.x, entry.y)
    await sleep(300)
    const hint = await a.js<boolean>(`!!document.querySelector('[data-testid="tutorial-hint"]')`)
    const wrong = await a.js<boolean>(`document.querySelector('.bs-tutorial-card')?.getAttribute('data-wrong') === 'true'`)
    check(!hint && !wrong, `${tag}: step 3: a press on the Crop button is accepted (no hint, no orange border)`)
    check(await kickerNow(a, 3), `${tag}: step 3: the step stays (it is done only by its own shape)`)
    if (shots) await a.shot(path.join(SHOTS, `drawing-3-crop-button-press-${tag}.png`))
    // the press switched the armed shape off; move away, press again to arm it again
    const card = await a.centerOf('.bs-tutorial-card-title')
    if (card) a.win.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(card.x), y: Math.round(card.y) })
    await sleep(700)
    await a.js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`)
    const open = await a.js<number>(`document.querySelectorAll('[data-tool-row]').length`)
    if (open > 0) await sleep(500)
    const active = await a.js<boolean>(`!!document.querySelector('[data-tutorial="crop-tool"] .bs-tool-picker--active')`)
    if (!active) {
      await realClickAt(a, entry.x, entry.y)
      await sleep(300)
    }
    if (card) a.win.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(card.x), y: Math.round(card.y) })
    await sleep(600)
    check(await a.waitFor(`!!document.querySelector('[data-tutorial="crop-tool"] .bs-tool-picker--active') && document.querySelectorAll('[data-tool-row]').length === 0`, 5000), `${tag}: step 3: after the second press Band Select is armed again`)
  }
  const a0 = await onBlot(a, THIN.left.x, THIN.left.y)
  const a1 = await onBlot(a, THIN.right.x, THIN.right.y)
  if (a0 && a1) await realDrag(a, a0, a1)
  check(await a.waitFor(kicker(4, N), 10000), `${tag}: step 3: its own shape (Band Select) completes the step (Step 4 of ${N})`)

  // ---- step 6: Turn: the demo's last frame and the planned result turn the same way ----
  await setClock(a, 0)
  check(await nextStep(a), `${tag}: \`Next\` to step 5`)
  check(await a.waitFor(kicker(5, N), 10000), `${tag}: step 5 (Adjust) is shown`)
  check(await nextStep(a), `${tag}: \`Next\` to step 6`)
  check(await a.waitFor(kicker(6, N), 10000), `${tag}: step 6 (Turn) is shown`)
  check(await demoAppears(a), `${tag}: step 6: the demonstration cursor appears`)
  const tsegs = demoSegments(stepData('turn').demo ?? [])
  const td = tsegs.find((s) => s.kind === 'drag')!
  const tr = tsegs.find((s) => s.kind === 'release' && s.start >= td.end)!
  await cursorAt(a, tr.end + 150)
  await sleep(300)
  const demoAngle = await drawnAngle(a)
  if (shots) await a.shot(path.join(SHOTS, `drawing-6-turn-last-demo-frame-${tag}.png`))
  check(demoAngle !== null && demoAngle < -1, `${tag}: step 6: the demo's last frame turns the box anticlockwise (${demoAngle === null ? '?' : demoAngle.toFixed(2)} degrees)`)
  await setClock(a, null)
  check(await demoDone(a), `${tag}: step 6: the demo runs to its last frame`)
  await setClock(a, 0)
  await settleStep(a)
  const dd = stepData('turn').demo?.find((x) => x.do === 'drag')
  const st = await boxOf(a, STACK)
  if (dd && dd.do === 'drag' && st && dd.from.x !== undefined && dd.from.y !== undefined && dd.to.x !== undefined && dd.to.y !== undefined) {
    const at = (x: number, y: number) => ({ x: st.l + (st.r - st.l) * x, y: st.t + (st.b - st.t) * y })
    // the box may not be selected yet (only the newest crop is, and a press at the handle of another box would not take it): a press just inside the ring selects it, then the handle is dragged
    await realClickAt(a, at(dd.from.x, dd.from.y).x - 14, at(dd.from.x, dd.from.y).y)
    await sleep(400)
    await realDrag(a, at(dd.from.x, dd.from.y), at(dd.to.x, dd.to.y))
  }
  await sleep(1200)
  const p6 = await progress(a)
  const shape = JSON.parse(String(p6?.['lastShapeGeometry'] || 'null')) as { rotationDeg?: number } | null
  check(shape?.rotationDeg !== undefined && shape.rotationDeg < -1 && demoAngle !== null && Math.abs(shape.rotationDeg - demoAngle) < 1.5, `${tag}: step 6: the planned result turns ${shape?.rotationDeg ?? '?'} degrees, the demo's last frame ${demoAngle === null ? '?' : demoAngle.toFixed(2)}: the same way, the same angle`)
  if (shots) {
    await sleep(600)
    await a.shot(path.join(SHOTS, `drawing-6-turn-planned-result-${tag}.png`))
  }

  // ---- every card ----
  await setClock(a, 0)
  {
    let guard = 0
    while (guard++ < 10 && !(await kickerNow(a, 1))) {
      if (!(await prevStep(a))) break
      await sleep(300)
    }
  }
  for (let i = 1; i <= N; i++) {
    check(await a.waitFor(kicker(i, N), 10000), `${tag}: card ${i} of ${N} is shown`)
    await sleep(700)
    await cardFits(a, tag, `drawing ${i} (${drawing.steps[i - 1].id})`, shots ? `card-drawing-${i}-${drawing.steps[i - 1].id}-${tag}.png` : null)
    if (i < N && !(await nextStep(a))) break
  }
}

async function main(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    log.push(`  FAIL ${problem}`)
    failures++
  } else {
    try {
      const a = await launchRealApp(root)
      await pass(a, 1280, 800, true)
      // the second pass: back to step 2 (going back takes the sample back to that step's start), then the same checks in the 1100 x 750 window
      await setClock(a, 0)
      let guard = 0
      while (guard++ < 12 && !(await kickerNow(a, 2))) {
        if (!(await prevStep(a))) {
          if (!(await nextStep(a))) break
        }
        await sleep(500)
      }
      await setClock(a, null)
      await pass(a, 1100, 750, true)
    } catch (error) {
      log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
      failures++
    }
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-visual-tutorial-225-drawing: all checks passed' : `verify-visual-tutorial-225-drawing: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
