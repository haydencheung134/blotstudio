// Prompt 205 (spec Rev 298 TU-21, TP-4) - the drawing tour's demonstration cursor in the REAL built app, on the tutorial's sample library (a temp folder):
//   - Drawing step 1 (`Open the shape list`): the demo rests on the Crop picker and its list opens (the three rows exist); the demo does not finish the step
//     (the list opening is a demo's own open: the step stays at step 1); after the demo the list is closed;
//   - Drawing steps 2 to 4 (2-Line Area, Band Select, Rectangle): at a frozen mid-drag moment the cursor is pressed (scale 90 %) with its ring closed, and
//     the demo shape is drawn INSIDE the image's box (the drawn pixels, read from the demo canvas, not the CSS); the 2-Line Area shows its width phase;
//     after the demo ends the demo's canvas is blank and the crop count is unchanged (a demo writes nothing);
//   - Drawing step 5 (`Adjust a shape`) and step 6 (`Turn a shape`): a handle drag: the shape is drawn with its handles and changes at the mid-drag moment;
//   - pictures in qa-shots/205 (BS205_SHOTS overrides the folder), with index.md written by hand from these shots.
// The tutorial starts the way Start does: a pending start file in <userData>/tutorial at the drawing tour. Needs `npm run build` first.
//   npm run verify -- --only visual-tutorial-demo-drawing
// Prompt 210 (TU-24): the frozen moments are computed from the step's own demo (demoSegments, x 1.25), not written as numbers; a run is three plays, so the
// first play of step 1 is stopped with a real press on the card before `Show me again` (it shows once a run has ended or been stopped).
import { SAMPLE_CONTENT_SCALE } from '../src/shared/tutorialSample'
import { demoSegments, type DemoSegment } from '../src/shared/tutorialDemo'
import { TUTORIAL_FLOWS } from '../src/shared/tutorialSteps'
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const SHOTS = process.env['BS205_SHOTS'] ?? path.resolve('qa-shots/205')
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-205-demo-'))
const userData = path.join(root, 'ud')
prepareRealApp(userData)
fs.mkdirSync(path.join(userData, 'tutorial'), { recursive: true })
fs.writeFileSync(path.join(userData, 'tutorial', 'open.json'), JSON.stringify({ step: 0, flow: 'drawing', lastAccessedFolder: null }), 'utf8')

const CURSOR = `document.querySelector('[data-testid="tutorial-demo-cursor"]')`
const kicker = (n: number, of: number): string => `[...document.querySelectorAll('.bs-tutorial-card-kicker')].some((k) => k.textContent === 'Step ${n} of ${of}')`
const ROWS = `document.querySelectorAll('[data-tool-row]').length`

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
async function demoAppears(a: RealApp): Promise<boolean> {
  return a.waitFor(`${CURSOR} !== null`, 8000)
}
async function demoDone(a: RealApp): Promise<boolean> {
  return a.waitFor(`${CURSOR} === null`, 45000)
}
// Prompt 210: the segments of a drawing step's demo (the frozen moments are read from them)
function segmentsOf(id: string): DemoSegment[] {
  const step = TUTORIAL_FLOWS.find((f) => f.id === 'drawing')?.steps.find((x) => x.id === id)
  return step?.demo ? demoSegments(step.demo) : []
}
function dragMidOf(id: string): number {
  const d = segmentsOf(id).find((x) => x.kind === 'drag')
  return d ? Math.round((d.start + d.end) / 2) : 0
}
// the 2-Line Area's width moment: the end of the move after its drag
function widthMomentOf(id: string): number {
  const segs = segmentsOf(id)
  const i = segs.findIndex((x) => x.kind === 'drag')
  const move = segs.slice(i + 1).find((x) => x.kind === 'move')
  return move ? Math.round(move.end - 1) : 0
}
// the drawn pixels of the demo canvas, as a box in CSS pixels (null when nothing is drawn)
async function drawnBox(a: RealApp): Promise<{ l: number; t: number; r: number; b: number } | null> {
  return a.js<{ l: number; t: number; r: number; b: number } | null>(`(() => {
    const c = document.querySelector('[data-testid="tutorial-demo-shape"]'); if (!c || c.width === 0) return null
    const ctx = c.getContext('2d'); const d = ctx.getImageData(0, 0, c.width, c.height).data
    const dpr = c.width / window.innerWidth
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity
    for (let y = 0; y < c.height; y += 2) for (let x = 0; x < c.width; x += 2) if (d[(y * c.width + x) * 4 + 3] > 0) { const X = x / dpr, Y = y / dpr; if (X < l) l = X; if (X > r) r = X; if (Y < t) t = Y; if (Y > b) b = Y }
    return r < 0 ? null : { l, t, r, b }
  })()`)
}
async function stackBox(a: RealApp): Promise<{ l: number; t: number; r: number; b: number } | null> {
  return a.js<{ l: number; t: number; r: number; b: number } | null>(`(() => { const s = document.querySelector('.bs-image-canvas-stack'); if (!s) return null; const r = s.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom } })()`)
}
async function cursorScale(a: RealApp): Promise<string> {
  return a.js<string>(`(() => { const c = ${CURSOR}; if (!c) return 'none'; const svg = c.querySelector('svg'); return svg ? svg.style.transform : '' })()`)
}
async function cursorRing(a: RealApp): Promise<boolean> {
  return a.js<boolean>(`!!${CURSOR} && !!${CURSOR}.querySelector('.bs-tutorial-demo-ring')`)
}
async function cropCount(a: RealApp): Promise<string> {
  return JSON.stringify(await a.js(`window.api.tutorial.progress()`))
}
function inside(inner: { l: number; t: number; r: number; b: number } | null, outer: { l: number; t: number; r: number; b: number } | null): boolean {
  if (!inner || !outer) return false
  const pad = 4
  return inner.l >= outer.l - pad && inner.t >= outer.t - pad && inner.r <= outer.r + pad && inner.b <= outer.b + pad
}

// the frozen moments (ms from the demo's start, see demoSegments): hover 0-700 move, rest 700-1600; pick 1600-2700 (move, press, release); the drag's move 2700-3400,
// press 3400-3550, drag 3550-4450, release 4450-4700. A shape demo's mid-drag moment is 4000 ms; the 2-Line Area's width moment is 5000 ms.
async function mid(a: RealApp, ms: number, name: string): Promise<void> {
  await setClock(a, ms)
  await a.shot(path.join(SHOTS, name))
}

async function run(a: RealApp): Promise<void> {
  // the clock is frozen BEFORE the card opens: the first demo of the tour plays at this frame (a real-time poll could miss a 1.6 s demo)
  await setClock(a, 1200)
  check(await a.waitFor(kicker(1, 6), 15000), 'the drawing tour opens at step 1 (`Step 1 of 6`)')
  // the first run starts at launch: a real press on the card's title stops it (Prompt 210: only a press stops a demo), then it is replayed with a real press on
  // `Show me again` (not a stop) at a frozen frame
  check(await demoAppears(a), 'step 1: the first run has started')
  check(await realClick(a, '.bs-tutorial-card-title'), 'step 1: a real press on the card stops the run')
  check(await a.waitFor(`!!document.querySelector('.bs-tutorial-show-again:not(:disabled)')`, 15000), 'step 1: the first run has stopped (`Show me again` is on the card)')
  await setClock(a, 1200)
  check(await realClick(a, '.bs-tutorial-show-again'), 'step 1: `Show me again` is clicked with a real press')
  check(await demoAppears(a), 'step 1: the demonstration cursor appears (replayed at the frozen frame)')
  check(await a.js<boolean>(`${ROWS} >= 3`), 'step 1: at the frozen hover frame the shape list is open (three rows)')
  check(await a.js<boolean>(`${ROWS} >= 3 && [...document.querySelectorAll('[data-tool-row]')].some((r) => r.getAttribute('data-tool-row') === 'twoLineRect')`), 'step 1: the rows are the Crop shapes')
  await mid(a, 1200, 'drawing-1-list-open.png')
  check(await a.js<boolean>(`document.querySelector('.bs-tutorial-card-kicker')?.textContent === 'Step 1 of 6'`), 'step 1: the demo does not finish the step (still step 1)')
  await setClock(a, null)
  check(await demoDone(a), 'step 1: the demo runs its course')
  check(await a.waitFor(`${ROWS} === 0`, 3000), 'step 1: after the demo the list is closed')
  check(await a.js<boolean>(`document.querySelector('.bs-tutorial-card-kicker')?.textContent === 'Step 1 of 6'`), 'step 1 is still shown after the demo (no auto-advance from a demo)')

  // ---------- steps 2 to 4: the held drag, the drawn shape inside the image, the width phase of the 2-Line Area ----------
  const shapes: Array<{ n: number; name: string; dragMid: number }> = [
    { n: 2, name: 'twoLine', dragMid: dragMidOf('twoLine') },
    { n: 3, name: 'bandSelect', dragMid: dragMidOf('bandSelect') },
    { n: 4, name: 'rectangle', dragMid: dragMidOf('rectangle') }
  ]
  for (const s of shapes) {
    await setClock(a, 0) // the step's demo, when it starts on its own, is held at its first frame
    check(await nextStep(a), `\`›\` moves to step ${s.n} (${s.name})`)
    check(await a.waitFor(kicker(s.n, 6), 5000), `step ${s.n} is shown`)
    check(await demoAppears(a), `step ${s.n}: the demonstration cursor appears by itself`)
    await setClock(a, s.dragMid)
    check((await cursorScale(a)) === 'scale(0.9)' && (await cursorRing(a)), `step ${s.n}: mid-drag the cursor is pressed (scale 90 %) with its ring closed`)
    const box = await drawnBox(a)
    const stack = await stackBox(a)
    check(box !== null && inside(box, stack), `step ${s.n}: the drawn shape lies inside the image's box (${JSON.stringify(box)} in ${JSON.stringify(stack)})`)
    check(await a.js<boolean>(`${ROWS} === 0`), `step ${s.n}: the picker's list is closed after its row was picked`)
    await mid(a, s.dragMid, `drawing-${s.n}-${s.name}-drag-held.png`)
    if (s.name === 'twoLine') {
      await setClock(a, widthMomentOf('twoLine'))
      const width = await drawnBox(a)
      check(width !== null && width.b - width.t > 12 * SAMPLE_CONTENT_SCALE && // Prompt 209: the picture is shown at about half its old scale (wide margins), so the area's height is half what it was
         inside(width, stack), `step 2: the width phase draws the 2-Line Area, taller than its thick line (${JSON.stringify(width)})`)
      await mid(a, widthMomentOf('twoLine'), 'drawing-2-twoLine-width.png')
    }
    await setClock(a, null)
    const before = await cropCount(a)
    check(await demoDone(a), `step ${s.n}: the demo runs its course`)
    check((await drawnBox(a)) === null || (await a.js<boolean>(`(() => { const c = document.querySelector('[data-testid="tutorial-demo-shape"]'); return !c || getComputedStyle(c).opacity === '0' })()`)), `step ${s.n}: the drawn shape is gone after the demo`)
    check((await cropCount(a)) === before, `step ${s.n}: the demo wrote nothing (the progress counts are unchanged)`)
  }

  // ---------- steps 5 and 6: a handle stretches the shape, then a handle turns it ----------
  for (const s of [
    { n: 5, name: 'adjust' },
    { n: 6, name: 'turn' }
  ]) {
    await setClock(a, 0) // the step's demo, when it starts on its own, is held at its first frame
    check(await nextStep(a), `\`›\` moves to step ${s.n} (${s.name})`)
    check(await a.waitFor(kicker(s.n, 6), 5000), `step ${s.n} is shown`)
    check(await demoAppears(a), `step ${s.n}: the demonstration cursor appears by itself`)
    await mid(a, dragMidOf(s.name === 'adjust' ? 'adjust' : 'turn'), `drawing-${s.n}-${s.name}-handle-mid.png`) // the handle drag's middle (its press first, the drag from the first action)
    check((await drawnBox(a)) !== null, `step ${s.n}: the shape and its handles are drawn while the handle is dragged`)
    await setClock(a, null)
    check(await demoDone(a), `step ${s.n}: the demo runs its course`)
  }
  await a.shot(path.join(SHOTS, 'drawing-6-card.png'))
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
  console.log(failures === 0 ? 'verify-visual-tutorial-demo-drawing: all checks passed' : `verify-visual-tutorial-demo-drawing: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
