// Prompt 248 (A-5, TU-67 amended) - the ladder tour's figure step in the REAL built app (the tutorial's sample library, in a temp folder, 1280 x 800): after the crop is dropped into the
// merged cell of `Ladder figure`, the cell is drawn at the same height a handle drag previews, so pressing the handle and moving it a hair makes no jump (the drawn crop and the MW labels
// beside it stay put; before, the cell was drawn from its stored height and a drag from the height its width gives, so the picture jumped). Real mouse input, the drop is a real HTML5 drag.
// Pictures go to qa-shots/248 (BS248_SHOTS overrides the folder).  Needs `npm run build` first.
//   npm run verify -- --only visual-248-ladder
import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { TUTORIAL_FLOWS, TUTORIAL_MERGED_CELL, TUTORIAL_MERGED_HANDLE } from '../src/shared/tutorialSteps'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'
import { kicker, realClickAt, sleep, stopDemoFirst, tutorialRoot } from './helpers/tutorialReworkKit'
import { TourDriver } from './helpers/tourDriver'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const SHOTS = process.env['BS248_SHOTS'] ?? path.resolve('qa-shots/248')
fs.mkdirSync(SHOTS, { recursive: true })
const FLOW = TUTORIAL_FLOWS.find((f) => f.id === 'ladder')!
const N = FLOW.steps.length
const { root, userData } = tutorialRoot('bs-248-ladder-', 'ladder', 4)
prepareRealApp(userData)
const CROP_CARD = '.bs-crop-browser-item[title="Sample blot E (ladder).png"]'
const notes: string[] = []

type Box = { left: number; top: number; width: number; height: number }
const area = (a: RealApp, name: string): Promise<Box | null> => a.js(`window.__BS_TUTORIAL_AREA_BOX ? window.__BS_TUTORIAL_AREA_BOX(${JSON.stringify(name)}) : null`)

async function capture(a: RealApp, box: { x: number; y: number; width: number; height: number }): Promise<{ bmp: Buffer; w: number; h: number }> {
  const img = await a.win.webContents.capturePage({ x: Math.round(box.x), y: Math.round(box.y), width: Math.max(1, Math.round(box.width)), height: Math.max(1, Math.round(box.height)) })
  const s = img.getSize()
  return { bmp: img.toBitmap(), w: s.width, h: s.height }
}
// the vertical centres of the dark marks (the drawn MW label ticks and numbers are black on the white page): one per run of rows holding dark pixels
function darkRuns(p: { bmp: Buffer; w: number; h: number }): number[] {
  const out: number[] = []
  let start = -1
  for (let y = 0; y <= p.h; y++) {
    let any = false
    if (y < p.h) for (let x = 0; x < p.w; x++) {
      const i = (y * p.w + x) * 4
      if (p.bmp[i] < 110 && p.bmp[i + 1] < 110 && p.bmp[i + 2] < 110) { any = true; break }
    }
    if (any && start < 0) start = y
    if (!any && start >= 0) { out.push((start + y - 1) / 2); start = -1 }
  }
  return out
}
function changedShare(p: Buffer, q: Buffer): number {
  let changed = 0
  const n = Math.min(p.length, q.length)
  for (let i = 0; i < n; i += 4) if (Math.abs(p[i] - q[i]) + Math.abs(p[i + 1] - q[i + 1]) + Math.abs(p[i + 2] - q[i + 2]) > 30) changed++
  return n > 0 ? changed / (n / 4) : 0
}

async function run(a: RealApp): Promise<void> {
  const d = new TourDriver(a, (ok, label) => check(ok === true, label), { userData, shots: null, tag: '248' })
  await a.size(1280, 800)
  check(await a.waitFor(`${kicker(5, N)}`, 25000), 'the ladder tour is at its figure step (Step 5)')
  check(await a.waitFor(`!!document.querySelector(${JSON.stringify(CROP_CARD)}) && !!window.__BS_TUTORIAL_AREA_BOX && !!window.__BS_TUTORIAL_AREA_BOX(${JSON.stringify(TUTORIAL_MERGED_CELL)})`, 20000), 'the crop card and the merged cell are on screen')
  await sleep(1000)
  const from = await d.centre(CROP_CARD)
  const cell0 = await area(a, TUTORIAL_MERGED_CELL)
  if (!from || !cell0) {
    check(false, 'the crop card and the merged cell have boxes')
    return
  }
  const drop = await d.htmlDrag(from, { x: cell0.left + cell0.width / 2, y: cell0.top + cell0.height / 2 })
  check(drop.started && (await a.waitFor(`window.api.tutorial.progress().then((p) => p && p.ladderFigureCrops === 1)`, 8000)), 'a REAL HTML5 drag drops the crop into the merged cell')
  check(await a.waitFor(`!!window.__BS_TUTORIAL_AREA_BOX(${JSON.stringify(TUTORIAL_MERGED_HANDLE)})`, 8000), 'the left alignment handle shows')
  // part 2's demo plays first (its live preview draws the cell tilted) and replays now and then: stop it for good, as the ladder tour's own test does (press the card title until no play comes back)
  await stopDemoFirst(a)
  for (let i = 0; i < 4; i++) {
    const t = await a.centerOf('.bs-tutorial-card-title')
    if (t) await realClickAt(a, t.x, t.y)
    await sleep(3500)
    if (!(await a.js<boolean>(`(() => { const c = document.querySelector('[data-testid="tutorial-demo-cursor"]'); return !!c && parseFloat(getComputedStyle(c).opacity) > 0.05 })()`))) break
  }
  await sleep(800)
  // wait until the cell stops moving (the figure scrolls and settles after a drop): the same box three times in a row
  let cell = cell0
  let still = 0
  for (let i = 0; i < 40 && still < 4; i++) {
    await sleep(400)
    const c = await area(a, TUTORIAL_MERGED_CELL)
    if (c && Math.abs(c.left - cell.left) < 0.5 && Math.abs(c.top - cell.top) < 0.5 && Math.abs(c.height - cell.height) < 0.5) still++
    else still = 0
    if (c) cell = c
  }
  notes.push(`the cell settled at ${Math.round(cell.left)},${Math.round(cell.top)} ${Math.round(cell.width)}x${Math.round(cell.height)} (still ${still})`)
  const handle = await area(a, TUTORIAL_MERGED_HANDLE)
  if (!handle) {
    check(false, 'the handle has a box')
    return
  }
  // the data: the stored height of the crop cell is the height its width gives (the number both the rest drawing and the drag preview use)
  const data = await a.js<{ stored: number; aspect: number | null; width: number } | null>(`(async () => { const p = await window.api.tutorial.progress(); const id = p && p.ladderPanelId; if (!id) return null; const g = await window.api.figurePanels.get(id); const cells = (g && (g.cells || (g.panel && g.panel.cells))) || []; const c = cells.find((x) => x.content_type === 'crop'); if (!c) return null; const f = JSON.parse(c.crop_frame_json); return { stored: c.frame_height_px, aspect: c.crop_aspect, width: f.rightEdgeCenter.x - f.leftEdgeCenter.x } })()`)
  notes.push(`stored crop cell: ${JSON.stringify(data)}`)
  check(!!data && data.aspect !== null && data.aspect > 0, 'the dropped crop cell has its aspect (so rest and drag both draw it at width x aspect)')
  const pix = { x: cell.left + 8, y: cell.top + 8, width: cell.width - 16, height: cell.height - 16 } // inside the cell's selection border: the drawn crop only
  const labelsBox = { x: cell.left - 70, y: cell.top, width: 66, height: cell.height }
  const rest = await capture(a, pix)
  const restLabels = await capture(a, labelsBox)
  const restBands = darkRuns(rest)
  await a.shot(path.join(SHOTS, 'ladder-drop-rest.png'), { x: Math.max(0, Math.round(cell.left - 80)), y: Math.round(cell.top - 10), width: Math.round(cell.width + 90), height: Math.round(cell.height + 20) })
  // press the handle and move it a hair: the live preview draws the cell
  const hc = { x: handle.left + handle.width / 2, y: handle.top + handle.height / 2 }
  const wc = a.win.webContents
  wc.sendInputEvent({ type: 'mouseMove', x: Math.round(hc.x), y: Math.round(hc.y) })
  await sleep(200)
  wc.sendInputEvent({ type: 'mouseDown', x: Math.round(hc.x), y: Math.round(hc.y), button: 'left', clickCount: 1 })
  await sleep(100)
  // proof the drag is live: move the handle well up and see the cell change
  for (let i = 1; i <= 6; i++) {
    wc.sendInputEvent({ type: 'mouseMove', x: Math.round(hc.x), y: Math.round(hc.y) - i * 8, modifiers: ['leftButtonDown'] })
    await sleep(40)
  }
  await sleep(300)
  const moved = await capture(a, pix)
  // and back to where it was pressed: the preview at no change at all
  for (let i = 5; i >= 0; i--) {
    wc.sendInputEvent({ type: 'mouseMove', x: Math.round(hc.x), y: Math.round(hc.y) - i * 8, modifiers: ['leftButtonDown'] })
    await sleep(40)
  }
  await sleep(500)
  const drag = await capture(a, pix)
  const dragLabels = await capture(a, labelsBox)
  const dragBands = darkRuns(drag)
  await a.shot(path.join(SHOTS, 'ladder-drop-drag-start.png'), { x: Math.max(0, Math.round(cell.left - 80)), y: Math.round(cell.top - 10), width: Math.round(cell.width + 90), height: Math.round(cell.height + 20) })
  wc.sendInputEvent({ type: 'mouseUp', x: Math.round(hc.x), y: Math.round(hc.y), button: 'left', clickCount: 1 })
  await sleep(600)
  check(changedShare(rest.bmp, moved.bmp) > 0.04, `the press on the handle started a real drag: moving it up changed the cell (${(changedShare(rest.bmp, moved.bmp) * 100).toFixed(1)} % of its pixels)`)
  const cellShare = changedShare(rest.bmp, drag.bmp)
  const labelShare = changedShare(restLabels.bmp, dragLabels.bmp)
  notes.push(`bands at rest ${restBands.join(',')}; in the drag ${dragBands.join(',')}; cell changed ${(cellShare * 100).toFixed(2)} %, labels changed ${(labelShare * 100).toFixed(2)} %`)
  const bandsMoved = dragBands.filter((y) => !restBands.some((r) => Math.abs(r - y) <= 1))
  check(restBands.length >= 1 && dragBands.length === restBands.length && bandsMoved.length === 0, `the drawn crop (its bands) is at the same height at rest and at zero change of a handle drag (at rest ${restBands.join(',')}, drag ${dragBands.join(',')})`)
  // the MW labels follow the crop's height: every label drawn in both pictures is at the same height (within 1 px)
  const runsRest = darkRuns(restLabels)
  const runsDrag = darkRuns(dragLabels)
  notes.push(`label runs at rest ${runsRest.join(',')}; in the drag ${runsDrag.join(',')}`)
  const unmatched = runsDrag.filter((y) => !runsRest.some((r) => Math.abs(r - y) <= 1))
  check(runsDrag.length >= 3 && runsDrag.length === runsRest.length && unmatched.length === 0, `every MW label of the drag preview is where it is at rest (${runsDrag.length} labels, ${unmatched.length} moved: ${unmatched.join(',')})`)
  check(cellShare < 0.08, `the cell is drawn the same at rest and at zero change of a drag (${(cellShare * 100).toFixed(2)} % of its pixels differ: only the drag's guides and handles)`)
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
  for (const n of notes) console.log(`  note ${n}`)
  try {
    fs.appendFileSync(path.join(SHOTS, 'index.md'), `\n## visual-248-ladder (A-5, ladder drop height)\n- ladder-drop-rest.png: the merged cell and its MW labels after the drop, settled\n- ladder-drop-drag-start.png: the same cell with the left handle pressed (the live preview)\n${notes.map((n) => `- ${n}`).join('\n')}\n${log.map((l) => `- ${l.trim()}`).join('\n')}\n`)
  } catch {
    // the pictures folder is not part of the checks
  }
  console.log(failures === 0 ? 'verify-visual-248-ladder: all checks passed' : `verify-visual-248-ladder: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
