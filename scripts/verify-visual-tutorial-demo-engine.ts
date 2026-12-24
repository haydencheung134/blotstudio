// Prompt 210 (spec Rev 300 TU-24..TU-32, TP-6) - the demonstration engine in the REAL built app, on the tutorial's sample library (a temp folder), on the Drawing
// tour's `Draw a 2-Line Area` step, at a 1280 x 800 and at a non-maximised 1100 x 750 window:
//   - TU-24 / TU-26: entering the step, the demo starts about 1 s after the control is found and plays three times; each play reaches its LAST frame (real clock:
//     the cursor's data-demo-play / data-demo-t reach the end of plays 1, 2 and 3) while the test moves the real mouse (a move never stops it); at a frozen clock
//     the last frame of each of the three plays shows the whole 2-Line Area; a real mousedown stops a run within 300 ms;
//   - TU-25: going to the next step and back replays the demo from its start;
//   - TU-28: the dotted path (two parts: the drag, the width move) and the press markers exist, lie on the drag's start and end within 4 px, never take the
//     pointer, and follow a resize;
//   - TU-29 (changed by Prompt 217, TU-40): no card arrow on this step (it has press marks); the start ring is on the drag's start;
//   - TU-30: a refused press (on the image, away from the start ring) turns the card's border orange (computed colour = --bs-attention); an accepted press (the
//     Crop button) clears it;
//   - TU-31: the zoom pill is shaded (no hole in the dim over it) and not ringed; it stays live (`Fit` is not a wrong move);
//   - TU-27: the cursor is 32 px with a near-black outline, the ring 36 px in the accent colour; on the DRAWN pixels the cursor's outline reads at 3:1 or more on a light
//     and on a dark blot (the blot is shown inverted for the dark case);
//   - TU-32: a test-only callout set (window.__BS_TUTORIAL_TEST_CALLOUTS) draws one dotted arrow and one label per target; labels 12 px or larger, inside the window,
//     clear of the card and each other;
//   - pictures in qa-shots/210 (BS210_SHOTS overrides), light and dark (the theme set by a reload), both window sizes.
// The tutorial starts the way Start does: a pending start file in <userData>/tutorial at the drawing tour. Needs `npm run build` first.
//   npm run verify -- --only visual-tutorial-demo-engine
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildProblem, contrastRatio, launchRealApp, parseColour, prepareRealApp, type RealApp } from './helpers/realApp'
import { demoDurationMs, demoSegments, DEMO_PLAYS, DEMO_REST_MS, DEMO_SHAPE_HOLD_MS, DEMO_SHAPE_TAIL_MS, type DemoPoint } from '../src/shared/tutorialDemo'
import { TUTORIAL_FLOWS } from '../src/shared/tutorialSteps'
import { SAMPLE_CONTENT_SCALE } from '../src/shared/tutorialSample'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const SHOTS = process.env['BS210_SHOTS'] ?? path.resolve('qa-shots/210')
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-210-engine-'))
const userData = path.join(root, 'ud')
prepareRealApp(userData)
fs.mkdirSync(path.join(userData, 'tutorial'), { recursive: true })
fs.writeFileSync(path.join(userData, 'tutorial', 'open.json'), JSON.stringify({ step: 0, flow: 'drawing', lastAccessedFolder: null }), 'utf8')

const STEP = TUTORIAL_FLOWS.find((f) => f.id === 'drawing')!.steps.find((s) => s.id === 'twoLine')!
const SEGS = demoSegments(STEP.demo!)
const PLAY_MS = demoDurationMs(SEGS)
const PERIOD = PLAY_MS + DEMO_REST_MS
const LAST_FRAME = PLAY_MS - DEMO_SHAPE_TAIL_MS + DEMO_SHAPE_HOLD_MS / 2 // the committed shape at full opacity: the play's last drawn moment
const DRAG = STEP.demo!.find((x) => x.do === 'drag') as { from: DemoPoint; to: DemoPoint }
const WIDTH = STEP.demo!.find((x, i) => x.do === 'move' && i > STEP.demo!.findIndex((y) => y.do === 'drag')) as { to: DemoPoint }
const dragSeg = SEGS.find((x) => x.kind === 'drag')!
const DRAG_MID = Math.round((dragSeg.start + dragSeg.end) / 2)

const CURSOR = `document.querySelector('[data-testid="tutorial-demo-cursor"]')`
const kicker = (n: number): string => `(document.querySelector('.bs-tutorial-card-kicker')?.textContent ?? '') === 'Step ${n} of 6'`

async function setClock(a: RealApp, ms: number | null): Promise<void> {
  await a.js(ms === null ? `delete window.__BS_TUTORIAL_DEMO_CLOCK` : `window.__BS_TUTORIAL_DEMO_CLOCK = ${ms}`)
  await sleep(250)
}
async function realClickAt(a: RealApp, x: number, y: number): Promise<void> {
  const wc = a.win.webContents
  wc.sendInputEvent({ type: 'mouseMove', x: Math.round(x), y: Math.round(y) })
  await sleep(100)
  wc.sendInputEvent({ type: 'mouseDown', x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 })
  wc.sendInputEvent({ type: 'mouseUp', x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 })
  await sleep(200)
}
async function realClick(a: RealApp, selector: string): Promise<boolean> {
  const at = await a.centerOf(selector)
  if (!at) return false
  await realClickAt(a, at.x, at.y)
  return true
}
async function nav(a: RealApp, label: 'Next step' | 'Previous step'): Promise<boolean> {
  return a.js<boolean>(`(() => { const b = document.querySelector('button[aria-label="${label}"]'); if (!b || b.disabled) return false; b.click(); return true })()`)
}
// the page point a demo point names (the stack's box and the point's fractions)
async function pointOf(a: RealApp, p: DemoPoint): Promise<{ x: number; y: number } | null> {
  return a.js<{ x: number; y: number } | null>(`(() => { const s = document.querySelector('[data-tutorial="${p.zone}"] ${p.selector ?? ''}'); if (!s) return null; const r = s.getBoundingClientRect(); return { x: r.left + r.width * ${p.x ?? 0.5}, y: r.top + r.height * ${p.y ?? 0.5} } })()`)
}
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
interface GuideRead {
  paths: Array<Array<{ x: number; y: number }>>
  presses: Array<{ x: number; y: number }>
  pointerNone: boolean
}
async function readGuide(a: RealApp): Promise<GuideRead | null> {
  return a.js<GuideRead | null>(`(() => {
    const svg = document.querySelector('[data-testid="tutorial-guide"]'); if (!svg) return null
    const paths = [...svg.querySelectorAll('[data-testid="tutorial-guide-path"]')].map((g) => g.getAttribute('data-points').split(' ').map((p) => { const [x, y] = p.split(',').map(Number); return { x, y } }))
    // Prompt 217 (TU-39): the guide's press dots are replaced by the press marks (one circle per press point, the same as the start ring)
    const presses = [...document.querySelectorAll('.bs-tutorial-press-mark')].map((c) => { const b = c.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 } })
    return { paths, presses, pointerNone: getComputedStyle(svg).pointerEvents === 'none' }
  })()`)
}
const near = (p: { x: number; y: number } | undefined, q: { x: number; y: number } | null, px = 4): boolean => !!p && !!q && Math.hypot(p.x - q.x, p.y - q.y) <= px

// ---------- TU-24 / TU-26: a run plays three times to the end while the mouse moves ----------
async function realTimeRun(a: RealApp, tag: string, enteredAt: number): Promise<void> {
  check(await a.waitFor(`${CURSOR} !== null`, 15000), `${tag}: the demo starts by itself`)
  const delay = Date.now() - enteredAt
  // Prompt 224 (TU-59): the demo now starts about 500 ms after the step's control is found (was 1 s)
  check(delay >= 400, `${tag}: the demo starts about 0.5 s after the step opens (${delay} ms after the step was entered)`)
  const reached = [0, 0, 0]
  const t0 = Date.now()
  let moves = 0
  while (Date.now() - t0 < DEMO_PLAYS * PERIOD + 8000) {
    const pos = await a.js<{ play: number; t: number } | null>(`(() => { const c = ${CURSOR}; return c ? { play: Number(c.dataset.demoPlay), t: Number(c.dataset.demoT) } : null })()`)
    if (pos && pos.play >= 1 && pos.play <= 3) reached[pos.play - 1] = Math.max(reached[pos.play - 1], pos.t)
    if (moves < 30 && (Date.now() - t0) % 900 < 120) {
      // the real pointer crosses the window (a user's mouse resting on or crossing it); it must not stop the demo
      a.win.webContents.sendInputEvent({ type: 'mouseMove', x: 200 + ((moves * 97) % 700), y: 150 + ((moves * 53) % 450) })
      moves++
    }
    if (await a.js<boolean>(`!!document.querySelector('.bs-tutorial-show-again:not(:disabled)')`)) break
    await sleep(60)
  }
  check(moves >= 5, `${tag}: the real mouse moved over the window during the run (${moves} moves)`)
  for (let p = 0; p < 3; p++) check(reached[p] >= LAST_FRAME, `${tag}: play ${p + 1} of 3 reaches its last frame (t ${reached[p]} of ${Math.round(PLAY_MS)} ms; the shape's hold starts at ${Math.round(PLAY_MS - DEMO_SHAPE_TAIL_MS)})`)
  check(await a.waitFor(`!!document.querySelector('.bs-tutorial-show-again:not(:disabled)')`, 5000), `${tag}: after the three plays, \`Show me again\` is on the card`)
}

// ---------- the frozen checks on a replay: the last frame of each play, the guide, the arrow, the cursor ----------
async function frozenChecks(a: RealApp, tag: string, shots: string): Promise<void> {
  await setClock(a, 0)
  check(await realClick(a, '.bs-tutorial-show-again'), `${tag}: \`Show me again\` (a real press) starts a run`)
  check(await a.waitFor(`${CURSOR} !== null`, 8000), `${tag}: the replay's cursor is on screen`)
  const stack = await a.js<{ l: number; t: number; r: number; b: number } | null>(`(() => { const s = document.querySelector('.bs-image-canvas-stack'); if (!s) return null; const r = s.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom } })()`)
  const from = await pointOf(a, DRAG.from)
  const to = await pointOf(a, DRAG.to)
  for (let p = 0; p < 3; p++) {
    await setClock(a, p * PERIOD + LAST_FRAME)
    const box = await drawnBox(a)
    const play = await a.js<number>(`Number(${CURSOR}?.dataset.demoPlay ?? 0)`)
    const full = box !== null && from !== null && to !== null && box.l <= from.x + 6 && box.r >= to.x - 6 && box.b - box.t > 12 * SAMPLE_CONTENT_SCALE
    check(play === p + 1 && full, `${tag}: play ${p + 1}'s last frame shows the whole 2-Line Area (play ${play}, drawn ${JSON.stringify(box)}, drag ${JSON.stringify(from)} to ${JSON.stringify(to)})`)
  }
  // the moment mid-drag: pictures of the path, markers, ring, dotted arrow and the pressed cursor
  await setClock(a, DRAG_MID)
  const guide = await readGuide(a)
  const width = await pointOf(a, WIDTH.to)
  check(guide !== null && guide.paths.length === 2, `${tag}: the dotted path has two parts (the drag, then the width move) (${guide?.paths.length})`)
  check(!!guide && near(guide.paths[0]?.[0], from) && near(guide.paths[0]?.[guide.paths[0].length - 1], to), `${tag}: the path lies on the drag's start and end within 4 px`)
  check(!!guide && near(guide.paths[1]?.[guide.paths[1].length - 1], width), `${tag}: its second part ends at the width point within 4 px`)
  check(!!guide && guide.presses.length === 3 && guide.presses.some((p) => near(p, from)) && guide.presses.some((p) => near(p, to)) && guide.presses.some((p) => near(p, width)), `${tag}: press marks on the drag's start, its release and the width click within 4 px (Prompt 225, TU-63) (${JSON.stringify(guide?.presses)})`)
  check(!!guide && guide.pointerNone, `${tag}: the guide never takes the pointer (pointer-events none)`)
  const order = await a.js<string>(`(() => { const g = document.querySelector('[data-testid="tutorial-guide"]'); const c = ${CURSOR}; if (!g || !c) return 'missing'; return g.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING ? 'under' : 'over' })()`)
  check(order === 'under', `${tag}: the guide is drawn under the demo cursor (${order})`)
  check(stack !== null && !!guide && guide.paths.flat().every((p) => p.x >= stack.l - 2 && p.x <= stack.r + 2 && p.y >= stack.t - 2 && p.y <= stack.b + 2), `${tag}: the guide lies on the image`)
  // TU-29, changed by Prompt 217 (TU-40): a step with press marks has NO card arrow (the marks show where to press); the start ring is on the drag's start
  const ringAt = await a.js<{ cx: number; cy: number } | null>(`(() => { const ring = document.querySelector('[data-testid="tutorial-start-ring"]'); if (!ring) return null; const b = ring.getBoundingClientRect(); return { cx: b.left + b.width / 2, cy: b.top + b.height / 2 } })()`)
  check((await a.js<number>(`document.querySelectorAll('[data-testid="tutorial-arrow-line"]').length`)) === 0, `${tag}: no card arrow on a step with press marks (TU-40)`)
  check(ringAt !== null && from !== null && Math.hypot(ringAt.cx - from.x, ringAt.cy - from.y) <= 4, `${tag}: the start ring is on the drag's start`)
  // TU-27: the cursor's size and the ring's size and colour (computed)
  const look = await a.js<{ w: number; stroke: string; ringW: number; ringColour: string; accent: string; attention: string } | null>(`(() => {
    const c = ${CURSOR}; if (!c) return null
    const svg = c.querySelector('svg'); const body = c.querySelector('.bs-tutorial-demo-cursor-body'); const ring = c.querySelector('.bs-tutorial-demo-ring')
    const probe = document.createElement('span'); document.body.appendChild(probe)
    probe.style.color = 'var(--bs-accent)'; const accent = getComputedStyle(probe).color
    probe.style.color = 'var(--bs-attention)'; const attention = getComputedStyle(probe).color; probe.remove()
    return { w: Number(svg.getAttribute('width')), stroke: getComputedStyle(body).stroke, ringW: ring ? ring.getBoundingClientRect().width : 0, ringColour: ring ? getComputedStyle(ring).borderTopColor : '', accent, attention }
  })()`)
  check(look !== null && look.w === 32, `${tag}: the demo cursor is 32 px (${look?.w})`)
  check(look !== null && Math.abs(look.ringW - 36) <= 1, `${tag}: the held press ring is 36 px (${look?.ringW})`)
  check(look !== null && look.ringColour === look.accent && look.ringColour !== look.attention, `${tag}: the ring is the accent colour, not orange (${look?.ringColour})`)
  check(look !== null && contrastRatio(parseColour(look.stroke), [255, 255, 255, 1]) >= 3, `${tag}: the cursor's outline is near-black (${look?.stroke})`)
  await a.shot(path.join(shots, `${tag}-drag-step.png`))
  // the cursor mid-press over the blot, light, then the blot shown dark (inverted), judged on the drawn pixels
  const pressT = Math.round(dragSeg.start + 0.15 * (dragSeg.end - dragSeg.start))
  await setClock(a, pressT)
  for (const blot of ['light', 'dark'] as const) {
    if (blot === 'dark') await a.js(`document.querySelectorAll('.bs-image-canvas-stack canvas').forEach((c) => { c.style.filter = 'invert(1)' })`)
    await sleep(300)
    const tip = await a.js<{ x: number; y: number } | null>(`(() => { const c = ${CURSOR}; if (!c) return null; const b = c.getBoundingClientRect(); return { x: b.left, y: b.top } })()`)
    if (!tip) {
      check(false, `${tag}: the cursor is on screen for the ${blot} blot check`)
      continue
    }
    const rect = { x: Math.round(tip.x - 24), y: Math.round(tip.y - 24), width: 64, height: 64 }
    const img = await a.win.webContents.capturePage(rect)
    const bmp = img.toBitmap() // BGRA
    const size = img.getSize()
    // the background: the colour of a pixel row well left of the cursor; the cursor's outline: its darkest (light blot) or lightest (dark blot) pixel near the tip
    const px = (x: number, y: number): [number, number, number, number] => {
      const i = (y * size.width + x) * 4
      return [bmp[i + 2], bmp[i + 1], bmp[i], 1]
    }
    const bg = px(2, Math.min(size.height - 1, 40))
    let best = bg
    let bestRatio = 1
    for (let y = 20; y < Math.min(size.height, 60); y++) {
      for (let x = 22; x < Math.min(size.width, 50); x++) {
        const c = px(x, y)
        const r = contrastRatio(c, bg)
        if (r > bestRatio) {
          bestRatio = r
          best = c
        }
      }
    }
    check(bestRatio >= 3, `${tag}: on a ${blot} blot the cursor's drawn edge reads at ${bestRatio.toFixed(1)}:1 against the blot (bg ${bg.slice(0, 3).join(',')}, cursor ${best.slice(0, 3).join(',')})`)
    await a.shot(path.join(shots, `${tag}-cursor-press-${blot}-blot.png`), { x: Math.max(0, Math.round(tip.x - 160)), y: Math.max(0, Math.round(tip.y - 110)), width: 320, height: 220 })
  }
  await a.js(`document.querySelectorAll('.bs-image-canvas-stack canvas').forEach((c) => { c.style.filter = '' })`)
  // a real mousedown stops the run within 300 ms (on the card's title: a press that changes nothing); the clock is held inside play 1 so the run is surely on
  await setClock(a, 1000)
  if (await a.js<boolean>(`!!document.querySelector('.bs-tutorial-show-again:not(:disabled)')`)) await realClick(a, '.bs-tutorial-show-again')
  check(await a.waitFor(`${CURSOR} !== null`, 3000), `${tag}: the replay's cursor is on screen before the press`)
  check(await realClick(a, '.bs-tutorial-card-title'), `${tag}: a real mousedown on the card`)
  check(await a.waitFor(`${CURSOR} === null`, 300), `${tag}: the mousedown stops the demo within 300 ms`)
  await setClock(a, null)
  await sleep(1500)
  check(await a.js<boolean>(`${CURSOR} === null && !!document.querySelector('.bs-tutorial-show-again:not(:disabled)')`), `${tag}: the demo stays stopped (no next play) and \`Show me again\` is offered`)
}

// ---------- TU-30 / TU-31: the zoom pill is shaded but live; the orange border after a refused press, cleared by an accepted press ----------
async function wrongMoveChecks(a: RealApp, tag: string, shots: string): Promise<void> {
  const pill = await a.js<{ x: number; y: number; w: number; h: number } | null>(`(() => { const p = document.querySelector('[data-tutorial="view-controls"]'); if (!p) return null; const b = p.getBoundingClientRect(); return b.width > 0 ? { x: b.left, y: b.top, w: b.width, h: b.height } : null })()`)
  check(pill !== null, `${tag}: the zoom pill is on screen`)
  if (!pill) return
  const shade = await a.js<{ dim: boolean; hole: boolean; ringed: boolean }>(`(() => {
    const cx = ${pill.x + pill.w / 2}, cy = ${pill.y + pill.h / 2}
    const dim = !!document.querySelector('[data-testid="tutorial-dim"]')
    // the mask paints in order: a later white rect (shaded) over an earlier black one (a hole) dims again
    let hole = false
    for (const h of [...document.querySelectorAll('#bs-tutorial-dim-mask rect')].slice(1)) { const x = Number(h.getAttribute('x')), y = Number(h.getAttribute('y')); if (cx >= x && cx <= x + Number(h.getAttribute('width')) && cy >= y && cy <= y + Number(h.getAttribute('height'))) hole = h.getAttribute('fill') === 'black' }
    const ring = document.querySelector('.bs-tutorial-ring'); let ringed = false
    if (ring) { const b = ring.getBoundingClientRect(); ringed = cx >= b.left && cx <= b.right && cy >= b.top && cy <= b.bottom }
    return { dim, hole, ringed }
  })()`)
  check(shade.dim && !shade.hole, `${tag}: the zoom pill is shaded (the dim is drawn and has no hole over it)`)
  check(!shade.ringed, `${tag}: the zoom pill is not ringed`)
  await realClickAt(a, pill.x + 12, pill.y + pill.h / 2) // `Fit`: live (DEFAULTED), so not a wrong move
  check(await a.js<boolean>(`document.querySelector('.bs-tutorial-card')?.getAttribute('data-wrong') !== 'true' && !document.querySelector('[data-testid="tutorial-hint"]')`), `${tag}: \`Fit\` on the shaded pill still works (no hint, no orange border)`)
  const before = JSON.stringify(await a.js(`window.api.tutorial.progress()`))
  const away = await pointOf(a, { zone: 'image-canvas', selector: '.bs-image-canvas-stack', x: 0.5, y: 0.85 })
  if (away) await realClickAt(a, away.x, away.y) // a press on the image far from the start ring: refused
  const colours = await a.js<{ border: string; attention: string; wrong: boolean; hint: string }>(`(() => {
    const card = document.querySelector('.bs-tutorial-card'); const probe = document.createElement('span'); probe.style.color = 'var(--bs-attention)'; document.body.appendChild(probe)
    const attention = getComputedStyle(probe).color; probe.remove()
    return { border: card ? getComputedStyle(card).borderTopColor : '', attention, wrong: card?.getAttribute('data-wrong') === 'true', hint: document.querySelector('[data-testid="tutorial-hint"]')?.textContent ?? '' }
  })()`)
  check(colours.wrong && colours.border === colours.attention, `${tag}: a refused press (on the image, away from the ring) turns the card's border orange (${colours.border}, --bs-attention ${colours.attention})`)
  check(colours.hint !== '', `${tag}: the one-line hint shows as before (${colours.hint})`)
  check(JSON.stringify(await a.js(`window.api.tutorial.progress()`)) === before, `${tag}: the refused press changed nothing (the progress counts are unchanged)`)
  const width = await a.js<number>(`document.querySelector('.bs-tutorial-card')?.getBoundingClientRect().width ?? 0`)
  // Prompt 224 (TU-55): the card is 420 px wide now (was 340); the orange border still does not change it
  check(Math.abs(width - Math.min(420, (await a.js<number>('window.innerWidth')) - 32)) <= 1, `${tag}: the orange border does not change the card's size (${width})`)
  await a.shot(path.join(shots, `${tag}-wrong-press-orange.png`))
  await a.shot(path.join(shots, `${tag}-zoom-pill-shaded.png`), { x: Math.max(0, Math.round(pill.x - 120)), y: Math.max(0, Math.round(pill.y - 60)), width: Math.round(pill.w + 240), height: Math.round(pill.h + 120) })
  // an accepted press: Prompt 218 (TU-49): the shape is already chosen on this step, so a press on the Crop button itself is not what it expects (it would switch the shape off);
  // a switch is never refused: hover Crop for the list, then press another shape's row (the step expects every row)
  const cropBox = await a.centerOf('[data-tutorial="crop-tool"] .bs-tool-picker__entry')
  if (cropBox) a.win.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(cropBox.x), y: Math.round(cropBox.y) })
  await sleep(900)
  check(await realClick(a, '[data-tool-row="lineCrop"]'), `${tag}: a real press on another shape's row in the Crop list`)
  await sleep(300)
  const after = await a.js<{ border: string; wrong: boolean }>(`(() => { const card = document.querySelector('.bs-tutorial-card'); return { border: card ? getComputedStyle(card).borderTopColor : '', wrong: card?.getAttribute('data-wrong') === 'true' } })()`)
  check(!after.wrong && after.border !== colours.attention, `${tag}: an accepted press clears the orange border (${after.border})`)
  a.win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
  a.win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
  await sleep(300)
}

// ---------- TU-32: a test-only callout set ----------
async function calloutChecks(a: RealApp, tag: string, shots: string): Promise<void> {
  const callouts = [
    { at: { zone: 'crop-tool' }, label: 'Crop: hold for the shape list' },
    { at: { zone: 'image-canvas', selector: '.bs-image-canvas-stack' }, label: 'The blot: draw on it' },
    { at: { zone: 'quantify' }, label: 'Quantify: measure the bands' }
  ]
  await a.js(`window.__BS_TUTORIAL_TEST_CALLOUTS = ${JSON.stringify(callouts)}`)
  await sleep(800)
  const r = await a.js<{ labels: Array<{ l: number; t: number; r: number; b: number; font: number; text: string }>; arrows: number; clear: number; card: { l: number; t: number; r: number; b: number } }>(`(() => {
    const box = (e) => { const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom } }
    const labels = [...document.querySelectorAll('[data-testid="tutorial-callout-label"]')].filter((e) => getComputedStyle(e).visibility !== 'hidden').map((e) => ({ ...box(e), font: parseFloat(getComputedStyle(e).fontSize), text: e.textContent }))
    const card = box(document.querySelector('.bs-tutorial-card'))
    // a target the card touches (padded 8 px) gets no arrow (TU-20: no head without a line)
    const targets = [document.querySelector('[data-tutorial="crop-tool"]'), document.querySelector('[data-tutorial="image-canvas"] .bs-image-canvas-stack'), document.querySelector('[data-tutorial="quantify"]')].filter(Boolean).map(box)
    const clear = targets.filter((t) => !(t.l - 8 < card.r && card.l < t.r + 8 && t.t - 8 < card.b && card.t < t.b + 8)).length
    return { labels, arrows: document.querySelectorAll('[data-testid="tutorial-arrow-line"]').length, clear, card }
  })()`)
  const vw = await a.js<number>('window.innerWidth')
  const vh = await a.js<number>('window.innerHeight')
  const overlap = (p: { l: number; t: number; r: number; b: number }, q: { l: number; t: number; r: number; b: number }): boolean => p.l < q.r && q.l < p.r && p.t < q.b && q.t < p.b
  check(r.labels.length === callouts.length, `${tag}: one label per callout (${r.labels.length})`)
  // Prompt 217 (TU-40): each arrow runs from its label (40 px from the target), so the card's place no longer hides one: one arrow per label
  check(r.arrows === r.labels.length && r.arrows >= 2, `${tag}: one dotted arrow per callout label (${r.arrows} arrows, ${r.labels.length} labels; ${r.clear} targets clear of the card)`)
  check(r.labels.every((l) => l.font >= 12), `${tag}: labels are 12 px or larger`)
  check(r.labels.every((l) => l.l >= 0 && l.t >= 0 && l.r <= vw && l.b <= vh), `${tag}: labels are inside the window`)
  check(r.labels.every((l) => !overlap(l, r.card)), `${tag}: no label is under the card`)
  check(r.labels.every((l, i) => r.labels.every((m, j) => i === j || !overlap(l, m))), `${tag}: no two labels overlap`)
  await a.shot(path.join(shots, `${tag}-callouts.png`))
  await a.js(`delete window.__BS_TUTORIAL_TEST_CALLOUTS`)
  await sleep(400)
}

async function atSize(a: RealApp, w: number, h: number, theme: 'light' | 'dark', full: boolean): Promise<void> {
  const tag = `${theme}-${w}`
  if (a.win.isMaximized()) a.win.unmaximize()
  await a.size(w, h)
  check(!a.win.isMaximized() && (await a.js<number>('window.innerWidth')) === w, `${tag}: the window is ${w} x ${h}, not maximised`)
  // enter step 2 from a neighbour (TU-25: the demo starts again from its beginning on every entry)
  const onTwo = await a.js<boolean>(kicker(2))
  if (onTwo) {
    check(await nav(a, 'Next step'), `${tag}: \`›\` to step 3`)
    check(await a.waitFor(kicker(3), 5000), `${tag}: step 3 is shown`)
    await sleep(600)
    check(await nav(a, 'Previous step'), `${tag}: \`‹\` back to step 2`)
  } else {
    check(await nav(a, 'Next step'), `${tag}: \`›\` to step 2`)
  }
  const enteredAt = Date.now()
  check(await a.waitFor(kicker(2), 5000), `${tag}: step 2 (Draw a 2-Line Area) is shown`)
  if (full) {
    await realTimeRun(a, tag, enteredAt)
  } else {
    check(await a.waitFor(`${CURSOR} !== null`, 15000), `${tag}: the demo starts by itself on entering the step`)
    const start = await a.js<{ play: number; t: number }>(`(() => { const c = ${CURSOR}; return { play: Number(c?.dataset.demoPlay ?? 0), t: Number(c?.dataset.demoT ?? -1) } })()`)
    check(start.play === 1 && start.t < 3000, `${tag}: it starts from the beginning of play 1 (play ${start.play}, ${start.t} ms)`)
    check(await realClick(a, '.bs-tutorial-card-title'), `${tag}: a real press on the card stops it`)
    check(await a.waitFor(`!!document.querySelector('.bs-tutorial-show-again:not(:disabled)')`, 3000), `${tag}: \`Show me again\` is offered`)
  }
  await frozenChecks(a, tag, SHOTS)
  await wrongMoveChecks(a, tag, SHOTS)
  if (full) await calloutChecks(a, tag, SHOTS)
}

async function run(a: RealApp): Promise<void> {
  check(await a.waitFor(kicker(1), 20000), 'the drawing tour opens at step 1')
  // TU-25: going to the next step and back replays: covered by atSize (the second size enters step 2 from step 3)
  await atSize(a, 1280, 800, 'light', true)
  // TU-26: a resize while the guide is up: the guide follows the image
  const before = await readGuide(a)
  await a.size(1100, 750)
  await sleep(800)
  const after = await readGuide(a)
  const stackFrom = await pointOf(a, DRAG.from)
  check(!!before && !!after && near(after.paths[0]?.[0], stackFrom) && !near(after.paths[0]?.[0], before.paths[0]?.[0] ?? null, 0.5), `light: after a resize the guide follows the image (start ${JSON.stringify(before?.paths[0]?.[0])} -> ${JSON.stringify(after?.paths[0]?.[0])})`)
  await atSize(a, 1100, 750, 'light', true)
  // dark: the theme setting is saved, then the page reloads in it
  await a.js(`window.api.fileNav.writeSettings({ theme: 'darkModern' })`)
  await sleep(300)
  a.win.webContents.reload()
  await sleep(2500)
  check(await a.waitFor(`!!document.querySelector('.bs-tutorial-card-kicker')`, 20000), 'dark: the tutorial card is back after the reload')
  check(await a.js<boolean>(`document.documentElement.dataset.theme === 'darkModern'`), 'dark: the page is in Dark Modern')
  for (let i = 0; i < 8 && !(await a.js<boolean>(kicker(1))); i++) {
    await nav(a, 'Previous step')
    await sleep(500)
  }
  await atSize(a, 1280, 800, 'dark', false)
  await atSize(a, 1100, 750, 'dark', false)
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
  console.log(failures === 0 ? 'verify-visual-tutorial-demo-engine: all checks passed' : `verify-visual-tutorial-demo-engine: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
