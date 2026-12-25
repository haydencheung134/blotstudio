// Prompt 225 (spec Rev 302 TU-63) - The basics round 3 in the REAL built app, on the tutorial's sample library (a temp folder), at a 1280 x 800 and at a non-maximised 1100 x 750 window:
//   - step 3 (the crop): 2-Line Area is on at the start; the numbered circles are 1 = press (dot 1, left of the first band, on the row's centre line), 2 = release (dot 2, right of the
//     last band, same line), 3 = click (dot 3, beside dot 2: the width); the dotted path runs 1 -> 2 -> 3; the demo's press, release and click land within 4 px of the dots, the button
//     is held from 1 to 2 and up from 2 to 3; the user's own press-drag-release-click there completes the step; the planned crop is a 2-Line Area that holds every band;
//   - step 4 (the entry): any name (`Lysate A`) and Enter completes it, and the planned result keeps it;
//   - step 6 (the figure): a start circle (1) on the crop card and an end circle (2) on the merged middle cell, with the dotted path between;
//   - step 7 (Finish): the text no longer mentions an arrow; a press on `Finish` opens the list;
//   - every card of the tour: at most 25 words, inside the window, nothing cut off (the text's own box is no larger than its card).
// Pictures go to qa-shots/225 (BS225_SHOTS overrides the folder). Needs `npm run build` first.
//   npm run verify -- --only visual-tutorial-225
import { demoSegments } from '../src/shared/tutorialDemo'
import { TUTORIAL_FLOWS } from '../src/shared/tutorialSteps'
import { sampleRowLine, SAMPLE_ROWS_B } from '../src/shared/tutorialSample'
import { BASICS_LINE } from '../src/main/tutorial/plannedShapes'
import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'
import { boxOf, demoAppears, demoDone, kicker, nextStep, prevStep, realClickAt, realDrag, realKey, realType, setClock, sleep, tutorialRoot } from './helpers/tutorialReworkKit'
import { cardFits as cardFitsKit, settleStep, cursorAt, dist, dotsOf, gestureSegments, guidePaths, marksByNumber } from './helpers/tutorial225Kit'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const SHOTS = process.env['BS225_SHOTS'] ?? path.resolve('qa-shots/225')
fs.mkdirSync(SHOTS, { recursive: true })
const { root, userData } = tutorialRoot('bs-225-basics-', 'basics', 2)
prepareRealApp(userData)

const basics = TUTORIAL_FLOWS.find((f) => f.id === 'basics')!
const N = basics.steps.length
const stepData = (id: string) => basics.steps.find((s) => s.id === id)!
const LINE = sampleRowLine(SAMPLE_ROWS_B[0])
const ENTRY = 'input[data-tutorial="entry-name"]'
const TOL = 4

const progress = (a: RealApp): Promise<Record<string, unknown> | null> => a.js<Record<string, unknown> | null>(`window.api.tutorial.progress()`)

const cardFits = (a: RealApp, tag: string, id: string, shotName: string | null): Promise<void> => cardFitsKit(a, check, SHOTS, tag, id, shotName)

async function pass(a: RealApp, w: number, h: number, shots: boolean): Promise<void> {
  const tag = `${w}x${h}`
  if (a.win.isMaximized()) a.win.unmaximize()
  await a.size(w, h)
  check(!a.win.isMaximized() && (await a.js<number>('window.innerWidth')) === w, `${tag}: the window is ${w} x ${h}, not maximised`)

  // ---- step 3: the crop ----
  check(await a.waitFor(kicker(3, N), 20000), `${tag}: the basics tour is at step 3 of ${N} (the crop)`)
  check(await a.waitFor(`!!document.querySelector('${'.bs-image-canvas-pane .bs-image-canvas-stack'}')`, 20000), `${tag}: blot B is on screen`)
  check(await a.waitFor(`!!document.querySelector('[data-tutorial="crop-tool"] .bs-tool-picker--active')`, 10000), `${tag}: step 3: 2-Line Area is already on (the Crop picker is active)`)
  check((await a.js<string>(`document.querySelector('[data-tutorial="crop-tool"] .bs-tool-picker__entry')?.textContent ?? ''`)).includes('2-Line Area'), `${tag}: step 3: the Crop button shows 2-Line Area`)
  check(await a.waitFor(`document.querySelectorAll('[data-mark-n]').length === 3`, 15000), `${tag}: step 3: three numbered circles show`)
  await sleep(400)
  const dots = await dotsOf(a, LINE)
  check(dots !== null, `${tag}: step 3: the dots are measured`)
  if (!dots) return
  const marks = await marksByNumber(a)
  check(marks.length === 3 && marks.every((m, i) => m.n === i + 1), `${tag}: step 3: the circles are numbered 1, 2, 3 (${marks.map((m) => m.n).join(',')})`)
  for (let i = 0; i < 3; i++) check(marks[i] !== undefined && dist(marks[i], dots[i]) <= TOL, `${tag}: step 3: circle ${i + 1} is on dot ${i + 1} (${marks[i] ? Math.round(dist(marks[i], dots[i])) : '?'} px off)`)
  check(dots[1].x > dots[0].x && dots[1].y < dots[0].y, `${tag}: step 3: dot 2 is right of dot 1 and higher (the row is tilted): the line runs along the band centres`)
  check(dots[2].y > dots[1].y && Math.abs(dots[2].x - dots[1].x) < 0.1 * Math.abs(dots[1].x - dots[0].x), `${tag}: step 3: dot 3 is just below dot 2`)
  const paths = await guidePaths(a)
  check(paths.length === 2, `${tag}: step 3: the dotted path has two parts (1 -> 2, 2 -> 3) (${paths.length})`)
  if (paths.length === 2) {
    check(dist(paths[0][0], dots[0]) <= TOL && dist(paths[0][paths[0].length - 1], dots[1]) <= TOL, `${tag}: step 3: the first part runs from circle 1 to circle 2`)
    check(dist(paths[1][0], dots[1]) <= TOL && dist(paths[1][paths[1].length - 1], dots[2]) <= TOL, `${tag}: step 3: the second part runs from circle 2 to circle 3`)
  }

  // the demo: press at 1, held to 2, released there, up while moving to 3, click at 3
  check(await demoAppears(a), `${tag}: step 3: the demonstration cursor appears`)
  const g = gestureSegments(stepData('crop').demo ?? [])
  check(g !== null, `${tag}: step 3: the demo is a drag, a move and a click`)
  if (g) {
    const press = await cursorAt(a, g.drag.start + 2)
    check(press !== null && dist(press, dots[0]) <= TOL && press.held, `${tag}: step 3: the demo presses at dot 1 with the button held (${press ? Math.round(dist(press, dots[0])) : '?'} px off)`)
    const mid = await cursorAt(a, (g.drag.start + g.drag.end) / 2)
    check(mid !== null && mid.held, `${tag}: step 3: the button stays held on the way from 1 to 2`)
    if (shots) await a.shot(path.join(SHOTS, `basics-3-crop-mid-demo-${tag}.png`))
    const release = await cursorAt(a, g.drag.end - 1)
    check(release !== null && dist(release, dots[1]) <= TOL && release.held, `${tag}: step 3: the demo releases at dot 2 (${release ? Math.round(dist(release, dots[1])) : '?'} px off)`)
    const up = await cursorAt(a, (g.move.start + g.move.end) / 2)
    check(up !== null && !up.held, `${tag}: step 3: the button is up while the cursor moves from 2 to 3`)
    const click = await cursorAt(a, g.press.end - 1)
    check(click !== null && dist(click, dots[2]) <= TOL && click.held, `${tag}: step 3: the demo clicks at dot 3 (${click ? Math.round(dist(click, dots[2])) : '?'} px off)`)
  }
  await setClock(a, null)
  check(await demoDone(a), `${tag}: step 3: the demo runs to its last frame`)

  // the user's own gesture: press at 1, drag, release at 2, then click at 3
  await setClock(a, 0)
  await settleStep(a)
  const before = await progress(a)
  check((before?.['cropCount'] as number) === 0, `${tag}: step 3: no crop yet`)
  await realDrag(a, dots[0], dots[1])
  check(await a.js<boolean>(`document.querySelector('.bs-tutorial-card-kicker')?.textContent === 'Step 3 of ${N}'`), `${tag}: step 3: the press-drag-release alone does not finish the step (the width is still to set)`)
  check(await a.js<boolean>(`document.querySelector('.bs-tutorial-card')?.getAttribute('data-wrong') !== 'true'`), `${tag}: step 3: the drag from circle 1 to circle 2 is not a wrong move`)
  await realClickAt(a, dots[2].x, dots[2].y)
  check(await a.waitFor(kicker(4, N), 10000), `${tag}: step 3: the click at dot 3 completes the step (Step 4 of ${N})`)
  const after = await progress(a)
  check((after?.['cropCount'] as number) === 1, `${tag}: step 3: one crop`)
  const geo = JSON.parse(String(after?.['lastCropGeometry'] || 'null')) as { leftPoint?: { x: number; y: number }; rightPoint?: { x: number; y: number }; halfWidth?: number } | null
  const planned = BASICS_LINE as unknown as { leftPoint: { x: number; y: number }; rightPoint: { x: number; y: number }; halfWidth: number }
  check(geo?.leftPoint !== undefined && Math.abs(geo.leftPoint.x - planned.leftPoint.x) < 1 && Math.abs(geo.leftPoint.y - planned.leftPoint.y) < 1 && Math.abs((geo.rightPoint?.x ?? 0) - planned.rightPoint.x) < 1 && Math.abs((geo.halfWidth ?? 0) - planned.halfWidth) < 1, `${tag}: step 3: the planned crop is the 2-Line Area through the band centres (${JSON.stringify(geo)})`)
  // the planned crop holds every band: its four corners (a thick line) enclose the row's band span, ends included (the pixel check is verify-tutorial-sample-geometry)
  check(planned.leftPoint.x < Math.min(planned.rightPoint.x) && planned.halfWidth > 0, `${tag}: step 3: the planned crop has length and width`)
  if (shots) {
    await sleep(500)
    await a.shot(path.join(SHOTS, `basics-3-planned-crop-${tag}.png`))
  }

  // ---- step 4: the entry: any name ----
  check(await a.waitFor(`!!document.querySelector('${ENTRY}')`, 10000), `${tag}: step 4: the entry-name field is on screen`)
  await setClock(a, 0)
  await settleStep(a)
  // Enter commits the field by blurring it, and Chromium sends no blur event while the window lacks OS focus (another app in front, for example an
  // installed BlotStudio): give the test window the focus first so the real key presses behave as they do for a user at the window
  a.win.focus()
  a.win.webContents.focus()
  await sleep(150)
  const field = await a.centerOf(ENTRY)
  if (field) await realClickAt(a, field.x, field.y)
  if (!(await a.waitFor(`document.activeElement === document.querySelector('${ENTRY}')`, 1500)) && field) await realClickAt(a, field.x, field.y)
  await realType(a, 'Lysate A')
  const typed = await a.js<string>(`JSON.stringify({ value: document.querySelector('${ENTRY}')?.value, focused: document.activeElement === document.querySelector('${ENTRY}'), active: document.activeElement?.className ?? '', windowFocus: document.hasFocus() })`)
  check(await a.js<boolean>(`document.querySelector('.bs-tutorial-card-kicker')?.textContent === 'Step 4 of ${N}'`), `${tag}: step 4: typing alone does not finish the step (field after typing: ${typed})`)
  realKey(a, 'Enter')
  check(await a.waitFor(kicker(5, N), 10000), `${tag}: step 4: any name and Enter finishes the step (Step 5 of ${N})`)
  check((await progress(a))?.['entryName'] === 'Lysate A', `${tag}: step 4: the entry name is what the user typed (${JSON.stringify((await progress(a))?.['entryName'])})`)

  // ---- step 6: the figure: both circles ----
  check(await nextStep(a), `${tag}: \`Next\` to step 6`)
  check(await a.waitFor(kicker(6, N), 10000), `${tag}: step 6 (the figure) is shown`)
  check(await a.waitFor(`document.querySelectorAll('[data-mark-n]').length === 2`, 15000), `${tag}: step 6: two numbered circles show`)
  await sleep(500)
  const fm = await marksByNumber(a)
  check(fm.length === 2 && fm[0].n === 1 && fm[1].n === 2, `${tag}: step 6: the circles are 1 and 2`)
  const cardBox = await boxOf(a, '.bs-crop-browser-item')
  const grid = await boxOf(a, '[data-tutorial="figure-grid"]')
  check(fm.length === 2 && cardBox !== null && fm[0].x >= cardBox.l - 2 && fm[0].x <= cardBox.r + 2 && fm[0].y >= cardBox.t - 2 && fm[0].y <= cardBox.b + 2, `${tag}: step 6: circle 1 is on the crop card`)
  check(fm.length === 2 && grid !== null && fm[1].x >= grid.l && fm[1].x <= grid.r && fm[1].y >= grid.t && fm[1].y <= grid.b, `${tag}: step 6: circle 2 is on the figure's merged middle cell`)
  const fpaths = await guidePaths(a)
  check(fm.length === 2 && fpaths.length >= 1 && dist(fpaths[0][0], fm[0]) <= TOL && dist(fpaths[0][fpaths[0].length - 1], fm[1]) <= TOL, `${tag}: step 6: the dotted path runs from circle 1 to circle 2`)
  const fg = gestureSegmentsOf(stepData('figure').demo ?? [])
  if (fg && fm.length === 2) {
    await demoAppears(a)
    const c0 = await cursorAt(a, fg.start + 2)
    const c1 = await cursorAt(a, fg.end - 1)
    check(c0 !== null && dist(c0, fm[0]) <= TOL && c1 !== null && dist(c1, fm[1]) <= TOL, `${tag}: step 6: the demo drags from circle 1 to circle 2`)
    await setClock(a, null)
  }
  if (shots) await a.shot(path.join(SHOTS, `basics-6-figure-circles-${tag}.png`))

  // ---- step 7: Finish ----
  await setClock(a, 0)
  check(await nextStep(a), `${tag}: \`Next\` to step 7`)
  check(await a.waitFor(kicker(7, N), 10000), `${tag}: step 7 (Finish) is shown`)
  const finishText = await a.js<string>(`document.querySelector('.bs-tutorial-card-text')?.textContent ?? ''`)
  check(!/arrow/i.test(finishText), `${tag}: step 7: the text no longer mentions an arrow (${JSON.stringify(finishText)})`)
  await settleStep(a)
  const fin = await a.centerOf('.bs-figure-grid-finish-main')
  if (fin) await realClickAt(a, fin.x, fin.y)
  check(await a.waitFor(`!!document.querySelector('[data-finish-entry]')`, 5000), `${tag}: step 7: a press on \`Finish\` opens the list`)
  if (shots) await a.shot(path.join(SHOTS, `basics-7-finish-list-${tag}.png`))
  realKey(a, 'Escape')

  // ---- every card ----
  await setClock(a, 0)
  let guard = 0
  while (guard++ < 10 && !(await a.js<boolean>(`document.querySelector('.bs-tutorial-card-kicker')?.textContent === 'Step 1 of ${N}'`))) {
    if (!(await prevStep(a))) break
    await sleep(300)
  }
  for (let i = 1; i <= N; i++) {
    check(await a.waitFor(kicker(i, N), 10000), `${tag}: card ${i} of ${N} is shown`)
    await sleep(700)
    await cardFits(a, tag, `basics ${i} (${basics.steps[i - 1].id})`, shots ? `card-basics-${i}-${basics.steps[i - 1].id}-${tag}.png` : null)
    if (i < N && !(await nextStep(a))) break
  }
}

function gestureSegmentsOf(demo: Parameters<typeof demoSegments>[0]): { start: number; end: number } | null {
  // the figure demo is one drag: its drag segment
  const d = demoSegments(demo).find((s) => s.kind === 'drag')
  return d ? { start: d.start, end: d.end } : null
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
      // the second pass: back to step 3 (going back takes the sample back to that step's start, TU-42), then the same checks in the 1100 x 750 window
      await setClock(a, 0)
      let guard = 0
      while (guard++ < 10 && !(await a.js<boolean>(`document.querySelector('.bs-tutorial-card-kicker')?.textContent === 'Step 3 of ${N}'`))) {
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
  console.log(failures === 0 ? 'verify-visual-tutorial-225: all checks passed' : `verify-visual-tutorial-225: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
