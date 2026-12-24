// Prompt 198 (spec Rev 297 TU-6..TU-9) - in the REAL built app, on the tutorial's sample library (made in a temp folder; the user's library is never touched):
//   - the card shows ONE step: `Step 1 of 7`, `‹` (disabled on step 1) and `›`, no step list, no Skip (Prompt 211: the basics tour has seven steps, the first a card about the folder);
//   - the Import strip's Up button is disabled with the hover title `Not during the tutorial`; the Library button is disabled and shaded (Prompt 204) and opens no chooser;
//   - step 3: the crop tool is chosen and a crop is drawn by REAL mouse events on the canvas: the card shows `Done ✓`, then `Step 4 of 6` within 3 s;
//   - step 4: `A` typed in the (empty) protein name field offers `Actin` in the drawn suggestion list; Tab accepts it; leaving the field commits it: `Done ✓`, then `Step 5 of 6`;
//   - `›` steps on without a result (Prompt 211: the last step, `Finish`, ends the tour with `›`). Pictures go to qa-shots/198 (BS198_SHOTS, the folder).
// The tutorial starts the way Start does: a pending start file in <userData>/tutorial, then the app's own launch flow opens the sample. Needs `npm run build` first.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-visual-tutorial-card.js
import { samplePoint, sampleLineWidthPoint, sampleRowLine, SAMPLE_ROWS_B } from '../src/shared/tutorialSample'
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildProblem, drawnTextProblems, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'
import { realClickAt, realDrag, stopDemoFirst } from './helpers/tutorialReworkKit'
import { settleStep } from './helpers/tutorial225Kit'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const SHOTS = process.env['BS198_SHOTS'] ?? path.resolve('qa-shots/198')
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-198-card-'))
const userData = path.join(root, 'ud')
prepareRealApp(userData)
// the pending start a Start writes: step 1 of the basics tour, no import folder to put back
fs.mkdirSync(path.join(userData, 'tutorial'), { recursive: true })
fs.writeFileSync(path.join(userData, 'tutorial', 'open.json'), JSON.stringify({ step: 0, flow: 'basics', lastAccessedFolder: null }), 'utf8')

const KICKER = `(document.querySelector('.bs-tutorial-card-kicker')?.textContent ?? '')`
const stepIs = (n: number): string => `${KICKER} === 'Step ${n} of 7'`

// a condition that awaits the app (a promise in the page), polled until it holds
async function until(a: RealApp, expr: string, ms: number): Promise<boolean> {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    if (await a.js<boolean>(`(async () => Boolean(${expr}))()`).catch(() => false)) return true
    await sleep(200)
  }
  return false
}

async function clickButton(a: RealApp, selector: string): Promise<boolean> {
  const ok = await a.js<boolean>(`(() => { const b = document.querySelector(${JSON.stringify(selector)}); if (!b || b.disabled) return false; b.click(); return true })()`)
  await sleep(400)
  return ok
}

// a crop drawn with real mouse events on the image canvas (press, move in steps, release)
async function drawCrop(a: RealApp): Promise<boolean> {
  // the planned points are fractions of the image canvas stack (the same box the strict expectations use)
  const r = await a.js<{ x: number; y: number; w: number; h: number } | null>(`(() => { const c = document.querySelector('.bs-image-canvas-stack'); if (!c) return null; const b = c.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height } })()`)
  if (!r) return false
  const p = (fx: number, fy: number): { x: number; y: number } => ({ x: Math.round(r.x + r.w * samplePoint(fx)), y: Math.round(r.y + r.h * samplePoint(fy)) }) // Prompt 209: fractions of the blot, which sits in the middle of the padded picture
  // Prompt 204 (strict input): the presses the Rectangle step accepts (the drag's start, then the width click), as the basics tour plans them
  // Prompt 216 (SL-5): round the whole first band row of blot B, derived from the band geometry (the old 0.08 .. 0.92 cut the first and last bands)
  // Prompt 225 (TU-63): the basics crop is the 2-Line Area through the band centres: press at dot 1, drag, release at dot 2, then click dot 3
  const line = sampleRowLine(SAMPLE_ROWS_B[0])
  const dot3 = sampleLineWidthPoint(line)
  const from = p(line.left.x, line.left.y)
  const to = p(line.right.x, line.right.y)
  await realDrag(a, from, to) // the button is held through the moves (a 2-Line Area follows the pressed pointer)
  const width = p(dot3.x, dot3.y)
  await realClickAt(a, width.x, width.y) // the click that sets the width
  return true
}

async function run(a: RealApp): Promise<void> {
  const wc = a.win.webContents
  // ---------- step 1 ----------
  check(await a.waitFor(stepIs(1), 15000), 'TU-6: the card shows `Step 1 of 7`')
  check(await a.js<boolean>(`!document.querySelector('.bs-tutorial-steps') && ![...document.querySelectorAll('.bs-tutorial-btn')].some((b) => b.textContent === 'Skip')`), 'TU-6: no step list and no Skip')
  check(await a.js<boolean>(`document.querySelector('button[aria-label="Previous step"]')?.disabled === true && !!document.querySelector('button[aria-label="Next step"]')`), 'TU-6: `‹` is disabled on step 1 and `›` is there')
  // Prompt 217 (TU-44): `Choose a different tour` is on the card inside a tour too (it was only on the finished card)
  check(await a.js<boolean>(`[...document.querySelectorAll('.bs-tutorial-actions button')].map((b) => b.textContent).join('|') === 'Choose a different tour|Exit tutorial'`), 'TU-6 / TU-44: the card\'s buttons are `Choose a different tour` and `Exit tutorial`')
  // Prompt 202: the drawn card keeps text at 12 px or larger, at 4.5:1 or better, inside the window and not cut off (the design laws)
  const drawn1 = await drawnTextProblems(a, '.bs-tutorial-card')
  const cardBox1 = drawn1.length ? await a.js<unknown>(`(() => { const c = document.querySelector('.bs-tutorial-card'); if (!c) return null; const r = c.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: innerWidth, h: innerHeight, style: c.getAttribute('style') } })()`) : null
  check(drawn1.length === 0, `step 1: the drawn card's text is 12 px or larger, reads at 4.5:1 and is not cut off ${drawn1.length ? '(' + drawn1.join('; ') + ' card ' + JSON.stringify(cardBox1) + ')' : ''}`)
  await a.shot(path.join(SHOTS, 'card-step1.png'))

  // TU-8: the folder is held and the library switch is refused
  check(await a.js<boolean>(`(() => { const up = [...document.querySelectorAll('.bs-import-strip button')].find((b) => b.getAttribute('aria-label') === 'Up one folder'); return !!up && up.disabled && up.title === 'Not during the tutorial' })()`), 'TU-8: the Import strip\'s Up button is disabled with the hover title `Not during the tutorial`')
  check(await a.js<boolean>(`(() => { const p = document.querySelector('.bs-import-strip-pathbar input'); return !!p && p.disabled })()`), 'TU-8: the path box is disabled')
  // Prompt 204 (TU-8 / shaded Library): the Library button is disabled and shaded (its hover title says why), so it gives no toast and opens no chooser
  check(await a.js<boolean>(`(() => { const b = [...document.querySelectorAll('[data-tutorial="library-switch"]')].find((x) => x.getBoundingClientRect().width > 0); return !!b && b.disabled && b.title === 'Not during the tutorial' && b.getAttribute('data-shaded') === 'true' })()`), 'TU-8 / Prompt 204: the Library button is disabled and shaded with the hover title `Not during the tutorial`')
  check(await a.js<boolean>(`!document.querySelector('.bs-library-chooser')`), 'TU-8: no library chooser opened')

  // ---------- step 3: draw a crop ----------
  check(await clickButton(a, 'button[aria-label="Next step"]'), 'the `›` button moves to step 2 without a result')
  check(await a.waitFor(stepIs(2), 4000), 'step 2 is shown (`Step 2 of 7`)')
  check(await clickButton(a, 'button[aria-label="Next step"]'), 'the `›` button moves to step 3 without a result')
  check(await a.waitFor(stepIs(3), 4000), 'step 3 is shown (`Step 3 of 7`)')
  check(await a.waitFor(`!!document.querySelector('[data-tutorial="image-canvas"]')`, 15000), 'step 3: the sample blot B is open on the canvas')
  await settleStep(a) // Prompt 224 (TU-60): nothing outside the card is taken during the step's first demo play; Prompt 225: the demo may not have started yet, so it runs to its end first
  // Prompt 225 (TU-63): 2-Line Area is already on when the step starts, so the user draws at once (a press on `Crop` would switch it off)
  check(await a.waitFor(`!!document.querySelector('[data-tutorial="crop-tool"] .bs-tool-picker--active')`, 8000), 'step 3: the Crop tool is already on (2-Line Area)')
  await stopDemoFirst(a) // Prompt 224 (TU-60): a press during the step's first demo play is held back, so the demo is stopped first by a press on the card
  // the shape list the hover opened closes once the pointer has left the tool (its grace time); the drag starts after that
  const away = await a.centerOf('.bs-tutorial-card-title')
  if (away) wc.sendInputEvent({ type: 'mouseMove', x: Math.round(away.x), y: Math.round(away.y) })
  await sleep(800)
  check(await drawCrop(a), 'step 3: a crop is drawn with real mouse events on the canvas')
  check(await until(a, `(await window.api.tutorial.progress())?.cropCount === 1`, 4000), 'step 3: the drawn crop is in the library (one crop on blot B)')
  // Done ✓ appears (the card shows it for about a second), then Step 4 of 6, within 3 s of the drag
  check(await a.waitFor(`!!document.querySelector('.bs-tutorial-done')`, 3000), 'TU-7: the card shows `Done ✓` after the crop')
  await a.shot(path.join(SHOTS, 'card-done.png'))
  check(await a.waitFor(stepIs(4), 3000), 'TU-7: then `Step 4 of 7` (the entry name, Prompt 218) within 3 s, with no click')
  // Prompt 218 (TU-48): the entry-name step is passed with `›` here (verify-visual-tutorial-218 drives it)
  check(await clickButton(a, 'button[aria-label="Next step"]'), 'the `›` button moves past the entry step')
  check(await a.waitFor(stepIs(5), 4000), 'step 5 (the label) is shown (`Step 5 of 7`)')

  // ---------- step 4: label, with autocomplete (Prompt 211: the field starts empty; `A` offers `Actin`) ----------
  await a.shot(path.join(SHOTS, 'card-step3.png'))
  check(await a.waitFor(`!!document.querySelector('[data-tutorial="protein-name"]')`, 8000), 'step 4: the protein name field is there')
  check(await a.js<boolean>(`document.querySelector('[data-tutorial="protein-name"]')?.value === ''`), 'TU-33: the protein name field starts empty')
  await stopDemoFirst(a) // Prompt 224 (TU-60)
  await a.js(`(() => { const f = document.querySelector('[data-tutorial="protein-name"]'); f && f.focus() })()`)
  await sleep(300)
  wc.insertText('A')
  check(await a.waitFor(`[...document.querySelectorAll('[role="listbox"] [role="option"]')].some((o) => o.textContent === 'Actin')`, 4000), 'TU-9 / TU-33: `A` offers `Actin` in the drawn suggestion list')
  await a.sleep(300)
  const drawn3 = await drawnTextProblems(a, '.bs-tutorial-card')
  check(drawn3.length === 0, `step 4: the drawn card passes the same drawn-text rules ${drawn3.length ? '(' + drawn3.join('; ') + ')' : ''}`)
  await a.shot(path.join(SHOTS, 'label-suggest.png'))
  wc.sendInputEvent({ type: 'keyDown', keyCode: 'Tab' })
  wc.sendInputEvent({ type: 'keyUp', keyCode: 'Tab' })
  await sleep(300)
  check(await a.js<boolean>(`(() => { const f = document.querySelector('[data-tutorial="protein-name"]'); return !!f && f.value === 'Actin' })()`), 'TU-9: Tab takes `Actin`')
  check(await a.js<boolean>(`!document.querySelector('.bs-tutorial-done')`), 'TU-9: nothing is done before the name is committed')
  // leaving the field commits the name (the same as the app's own blur commit)
  await a.js(`(() => { const f = document.querySelector('[data-tutorial="protein-name"]'); f && f.blur() })()`)
  check(await a.waitFor(`!!document.querySelector('.bs-tutorial-done')`, 4000), 'TU-7: the committed name shows `Done ✓`')
  check(await a.waitFor(stepIs(6), 3000), 'TU-7: then `Step 6 of 7`')

  // ---------- the last step is reached by `›` after step 5 (Prompt 211: six steps; Finish has no result, `›` ends the tour) ----------
  check(await clickButton(a, 'button[aria-label="Next step"]'), '`›` moves to step 7')
  check(await a.waitFor(stepIs(7), 4000), 'step 7 is shown (`Step 7 of 7`)')
  check(await a.js<boolean>(`document.querySelector('button[aria-label="Next step"]')?.disabled === false`), '`›` is live on the last step (Finish has no result to wait for)')
  await a.shot(path.join(SHOTS, 'card-step5.png'))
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
  console.log(failures === 0 ? 'verify-visual-tutorial-card: all checks passed' : `verify-visual-tutorial-card: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
