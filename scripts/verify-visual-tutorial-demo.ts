// Prompt 199 (spec Rev 297 TU-11) - in the REAL built app, on the tutorial's sample library (made in a temp folder; the user's library is never touched):
//   - every basics step with a demo shows its cursor by itself once (the points are found in the real layout): steps 2 to 6 (Prompt 211: step 1 is a card only), moved to with `›`;
//   - at step 3 (crop): the cursor is drawn (`data-testid="tutorial-demo-cursor"`) and is elsewhere at 300 ms than at 1200 ms (a frozen clock, window.__BS_TUTORIAL_DEMO_CLOCK);
//     elementFromPoint at its place is not the cursor (pointer-events none); a real mouse move of 10 px removes it within 300 ms;
//   - `Show me again` (a real click, which is not a stop) plays it again; a key press stops it; no database change during the replay (progress unchanged);
//   - pictures (qa-shots/199, BS199_SHOTS): the cursor mid-move, pressed (ring closed), released, a drag with its trail; light, then dark (the theme set by a reload).
// The tutorial starts the way Start does: a pending start file in <userData>/tutorial. Needs `npm run build` first (the verify runner checks it).
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'
import { DEMO_SPEED } from '../src/shared/tutorialDemo'
// Prompt 210 (TU-24, TU-26): a run is three plays, x 1.25 slower (the frozen moments below are base ms x DEMO_SPEED); a pointer move no longer stops a demo and
// neither does a modifier key: a real press on the card or a letter key does (the checks below were changed from the old stop-on-move rule).
const S = DEMO_SPEED

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const SHOTS = process.env['BS199_SHOTS'] ?? path.resolve('qa-shots/199')
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-199-demo-'))
const userData = path.join(root, 'ud')
prepareRealApp(userData)
// the pending start a Start writes: step 1 of the basics tour
fs.mkdirSync(path.join(userData, 'tutorial'), { recursive: true })
fs.writeFileSync(path.join(userData, 'tutorial', 'open.json'), JSON.stringify({ step: 0, flow: 'basics', lastAccessedFolder: null }), 'utf8')

const CURSOR = `document.querySelector('[data-testid="tutorial-demo-cursor"]')`
const kicker = (n: number): string => `[...document.querySelectorAll('.bs-tutorial-card-kicker')].some((k) => k.textContent === 'Step ${n} of 7')`

async function cursorPos(a: RealApp): Promise<{ x: number; y: number } | null> {
  return a.js<{ x: number; y: number } | null>(`(() => { const c = ${CURSOR}; if (!c) return null; return { x: parseFloat(c.style.left), y: parseFloat(c.style.top) } })()`)
}
async function setClock(a: RealApp, ms: number | null): Promise<void> {
  await a.js(ms === null ? `delete window.__BS_TUTORIAL_DEMO_CLOCK` : `window.__BS_TUTORIAL_DEMO_CLOCK = ${ms}`)
  await sleep(250)
}
// a real press at the centre of an element (sendInputEvent: a press the spotlight and the card see)
async function realClick(a: RealApp, selector: string): Promise<boolean> {
  const at = await a.centerOf(selector)
  if (!at) return false
  const wc = a.win.webContents
  wc.sendInputEvent({ type: 'mouseMove', x: Math.round(at.x), y: Math.round(at.y) })
  await sleep(120)
  wc.sendInputEvent({ type: 'mouseDown', x: Math.round(at.x), y: Math.round(at.y), button: 'left', clickCount: 1 })
  wc.sendInputEvent({ type: 'mouseUp', x: Math.round(at.x), y: Math.round(at.y), button: 'left', clickCount: 1 })
  await sleep(200)
  return true
}
async function nextStep(a: RealApp): Promise<boolean> {
  return a.js<boolean>(`(() => { const b = document.querySelector('button[aria-label="Next step"]'); if (!b || b.disabled) return false; b.click(); return true })()`)
}

// the cursor appears by itself once for a step (the real clock: the step is ready, the 400 ms settle, then the play)
async function demoAppears(a: RealApp): Promise<boolean> {
  return a.waitFor(`${CURSOR} !== null`, 8000)
}
// the step's demo has run its course (its cursor has faded away), so the next step's check cannot see this one fading
async function demoDone(a: RealApp): Promise<boolean> {
  return a.waitFor(`${CURSOR} === null`, 45000)
}
const BASICS = [1, 2, 3, 4, 5, 6, 7]

// pictures of the crop step's demo at four moments of its timeline (ms from its start, per the crop demo: move 0-700, click 700-1100, move 1100-1800,
// press 1800-1950, drag 1950-2850, release 2850-3100) and the card; `prefix` names the theme
async function shotsOfCrop(a: RealApp, prefix: string): Promise<void> {
  await setClock(a, 350 * S)
  await a.shot(path.join(SHOTS, `${prefix}-move.png`))
  await setClock(a, 840 * S)
  await a.shot(path.join(SHOTS, `${prefix}-pressed.png`))
  await setClock(a, 1000 * S)
  await a.shot(path.join(SHOTS, `${prefix}-released.png`))
  await setClock(a, 2400 * S)
  await a.shot(path.join(SHOTS, `${prefix}-drag-trail.png`))
  await a.shot(path.join(SHOTS, `${prefix}-card.png`))
}

// the dark theme: the app's theme setting is saved, then the page reloads in it; the tour then goes
// back to step 2, where the same frozen moments are photographed
async function darkPass(a: RealApp): Promise<void> {
  await a.js(`window.api.fileNav.writeSettings({ theme: 'darkModern' })`) // the app's own setting (Settings > Appearance writes it the same way)
  await sleep(300)
  a.win.webContents.reload()
  await sleep(2500)
  check(await a.waitFor(`!!document.querySelector('.bs-tutorial-card-kicker')`, 20000), 'dark: the tutorial card is back after the reload')
  check(await a.js<boolean>(`document.documentElement.dataset.theme === 'darkModern'`), 'dark: the page is in Dark Modern')
  for (let i = 0; i < 12 && !(await a.js<boolean>(`(${kicker(3)})`)); i++) {
    const n = Number(await a.js<string>(`(document.querySelector('.bs-tutorial-card-kicker')?.textContent ?? '').split(' ')[1] ?? '0'`))
    const button = n < 3 ? 'Next step' : 'Previous step'
    await a.js(`(() => { const b = document.querySelector('button[aria-label="${button}"]'); if (b && !b.disabled) b.click() })()`)
    await sleep(500)
  }
  check(await a.waitFor(kicker(3), 8000), 'dark: step 3 is shown')
  check(await demoAppears(a), 'dark: the demonstration cursor appears at step 3')
  await shotsOfCrop(a, 'dark')
  await setClock(a, null)
}

async function run(a: RealApp): Promise<void> {
  const wc = a.win.webContents
  // ---------- every basics step shows its demo once, by itself (the points are found in the real layout) ----------
  check(await a.waitFor(kicker(1), 15000), 'the card opens at step 1 (`Step 1 of 7`, the folder card)')
  check(await a.js<boolean>(`${CURSOR} === null`), 'step 1 (folder): a card only, no demonstration cursor')
  check(await nextStep(a), '`›` moves to step 2')
  check(await a.waitFor(kicker(2), 5000), 'step 2 is shown (the import step)')
  check(await demoAppears(a), 'step 2 (import): the demonstration cursor appears by itself')
  check(await demoDone(a), 'step 2: the demo runs its course and fades away')
  check(await nextStep(a), '`›` moves to step 3')
  check(await a.waitFor(kicker(3), 5000), 'step 3 is shown (the crop step)')
  check(await demoAppears(a), 'step 3 (crop): the demonstration cursor appears by itself')
  const onScreen = await a.js<string>(`(() => { const z = [...document.querySelectorAll('[data-tutorial]')].map((e) => e.getAttribute('data-tutorial')); return JSON.stringify({ zones: z, crop: !!document.querySelector('[data-tutorial="crop-tool"] button'), stack: !!document.querySelector('.bs-image-canvas-stack') }) })()`)
  check(onScreen.includes('"crop":true') && onScreen.includes('"stack":true'), `step 2: the crop tool and the blot picture are on screen (${onScreen})`)

  // ---------- step 2: the frozen clock: the cursor is elsewhere at 300 ms than at 1200 ms, and a press does not land on it ----------
  await a.hover(400, 300) // the real pointer's place when the demo started (the stop rule's baseline)
  await setClock(a, 300)
  const early = await cursorPos(a)
  await setClock(a, 1200)
  const later = await cursorPos(a)
  check(early !== null && later !== null && Math.abs(early.x - later.x) + Math.abs(early.y - later.y) > 5, `the cursor is elsewhere at 300 ms than at 1200 ms (${JSON.stringify(early)} and ${JSON.stringify(later)})`)
  check(
    await a.js<boolean>(`(() => { const c = ${CURSOR}; if (!c) return false; const inner = c.querySelector('.bs-tutorial-demo-cursor'); const b = inner.getBoundingClientRect(); return b.width > 10 && b.height > 10 && getComputedStyle(inner).pointerEvents === 'none' && !!c.closest('.bs-tutorial-layer') })()`),
    'the drawn cursor is in the tutorial layer, has pointer-events none and is drawn (a box of about 24 px)'
  )
  check(
    await a.js<boolean>(`(() => { const p = ${JSON.stringify(later)}; if (!p) return false; const el = document.elementFromPoint(p.x, p.y); return !!el && !el.closest('.bs-tutorial-demo') })()`),
    'elementFromPoint at the cursor is the page under it, not the cursor'
  )
  await setClock(a, null) // the real clock from here

  // ---------- Prompt 210 (TU-26): the real pointer moving does NOT stop the demo; a real press (on the card) does, within 300 ms ----------
  check(await a.waitFor(`${CURSOR} !== null`, 4000), 'the demo is still running before the pointer moves')
  wc.sendInputEvent({ type: 'mouseMove', x: 410, y: 300 })
  await a.sleep(150)
  wc.sendInputEvent({ type: 'mouseMove', x: 600, y: 420 })
  await a.sleep(400)
  check(await a.js<boolean>(`${CURSOR} !== null`), 'real mouse moves (10 px, then 200 px) do not stop the demo')
  check(await realClick(a, '.bs-tutorial-card-title'), 'a real press on the card')
  check(await a.waitFor(`${CURSOR} === null`, 300), 'a real press removes the cursor within 300 ms')

  // ---------- Show me again: a real press on it is not a stop; a key press stops the replay; no database change during it ----------
  check(await a.waitFor(`!!document.querySelector('.bs-tutorial-show-again:not(:disabled)')`, 2000), '`Show me again` is on the card after the demo stopped')
  const before = JSON.stringify(await a.js(`window.api.tutorial.progress()`))
  check(await realClick(a, '.bs-tutorial-show-again'), 'the `Show me again` button is clicked with a real press')
  check(await a.waitFor(`${CURSOR} !== null`, 1500), '`Show me again` brings the cursor back')
  await a.sleep(1200)
  const during = JSON.stringify(await a.js(`window.api.tutorial.progress()`))
  check(before === during, 'no database change during the replay (the image and crop counts are unchanged)')
  wc.sendInputEvent({ type: 'keyDown', keyCode: 'Shift' })
  wc.sendInputEvent({ type: 'keyUp', keyCode: 'Shift' })
  await a.sleep(300)
  check(await a.js<boolean>(`${CURSOR} !== null`), 'a modifier key alone (Shift) does not stop the replay')
  wc.sendInputEvent({ type: 'keyDown', keyCode: 'A' })
  wc.sendInputEvent({ type: 'keyUp', keyCode: 'A' })
  check(await a.waitFor(`${CURSOR} === null`, 300), 'a key press (A) stops the replay within 300 ms')

  // ---------- pictures, light theme: the cursor mid-move, pressed, released, and a drag with its trail ----------
  check(await realClick(a, '.bs-tutorial-show-again'), 'the replay is started for the pictures')
  await a.sleep(200)
  await shotsOfCrop(a, 'light')
  check(await a.js<boolean>(`!!document.querySelector('.bs-tutorial-trail polyline')`), 'the drag draws its trail')
  await setClock(a, null)

  // ---------- the rest of the tour by `›`: each step's cursor appears by itself ----------
  check(await demoDone(a), 'the replay for the pictures runs its course')
  for (const n of BASICS.slice(3)) {
    check(await nextStep(a), `\`›\` moves to step ${n}`)
    check(await a.waitFor(kicker(n), 5000), `step ${n} is shown`)
    check(await demoAppears(a), `step ${n}: the demonstration cursor appears by itself (its points are found)`)
    if (n === 6) {
      // the drop: the cursor is on the first empty cell of the figure when the drag is at its end (a picture for the eye)
      await setClock(a, 1250 * S) // the end of the drag (press 150, drag 150-1050 base, x 1.25)
      await a.shot(path.join(SHOTS, 'light-figure-drop.png'))
      await setClock(a, null)
    }
    check(await demoDone(a), `step ${n}: the demo runs its course and fades away`)
  }
  check(await a.js<boolean>(`document.querySelector('button[aria-label="Next step"]')?.disabled === false`), '`›` is live on the last step (Finish ends the tour)')
  await a.shot(path.join(SHOTS, 'light-step6-card.png'))
  await darkPass(a)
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
  console.log(failures === 0 ? 'verify-visual-tutorial-demo: all checks passed' : `verify-visual-tutorial-demo: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
