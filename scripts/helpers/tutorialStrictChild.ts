// Prompt 204 (spec Rev 298 TU-18..TU-23) - the Electron child of scripts/verify-visual-tutorial-strict.ts: one tour (or the ladder panel) in the REAL built app, with REAL
// mouse and keyboard input sent to the window (not element clicks): a refused press shows its hint and changes nothing; a step's expected press moves the tour on;
// a done step leaves the sample in its planned state (read from the database through the app's own tutorial progress); the card sits away from its control;
// the Library button is shaded; undo is refused. Its own process, its own temp userData and sample library (the parent writes the pending start file).
import { sampleLineWidthPoint, sampleRectangleRows, sampleRowLine, samplePoint, SAMPLE_ADJUST, SAMPLE_ROWS_B, SAMPLE_ROWS_H } from '../../src/shared/tutorialSample'
import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './realApp'
import { buildFixture } from './qaFixture'
import { TUTORIAL_FLOWS } from '../../src/shared/tutorialSteps'

export interface StrictWalk {
  flow: string
  mode: string // the walk to run: a tour id or picker, or `quant-numbers` / `quant-chart` (the card-away pictures of the quantification tour)
  step: number
  userData: string
  root: string
  shots: string
  result: string
}

interface Box {
  x: number
  y: number
  w: number
  h: number
}

// Prompt 216: the planned places, derived from the sample's band geometry (the same functions the steps use)
const BASICS_LINE = sampleRowLine(SAMPLE_ROWS_B[0]) // Prompt 225 (TU-63): the basics crop is a 2-Line Area through the band centres
const BASICS_WIDTH = sampleLineWidthPoint(BASICS_LINE)
const THICK = sampleRowLine(SAMPLE_ROWS_H[0])
const THICK_WIDTH = sampleLineWidthPoint(THICK)
const THIN = sampleRowLine(SAMPLE_ROWS_H[1])
const LEVEL = sampleRectangleRows(SAMPLE_ROWS_H[2])
const LEVEL_MID_X = (LEVEL.shape.x0 + LEVEL.shape.x1) / 2

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

// the checks so far, written as they are made: a child that is killed still leaves its last steps in the log
let logPath: string | null = null

class Driver {
  constructor(
    readonly a: RealApp,
    readonly checks: string[],
    readonly counter: { failures: number }
  ) {}

  // a check that the harness cannot drive: reported, not counted as a failure
  blocked(label: string): void {
    this.checks.push(`BLOCKED ${label}`)
    if (logPath) fs.appendFileSync(logPath, `${new Date().toISOString()} BLOCKED ${label}
`)
  }

  record(cond: unknown, label: string): void {
    this.checks.push(`${cond ? 'ok  ' : 'FAIL'} ${label}`)
    if (logPath) fs.appendFileSync(logPath, `${new Date().toISOString()} ${cond ? 'ok' : 'FAIL'} ${label}
`)
    if (!cond) this.counter.failures++
  }

  async box(selector: string): Promise<Box | null> {
    return this.a.js<Box | null>(
      `(() => { const e = [...document.querySelectorAll(${JSON.stringify(selector)})].find((x) => { const r = x.getBoundingClientRect(); return r.width > 0 && r.height > 0 }); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height } })()`
    )
  }

  // a point given as a fraction of an element's box (the same fractions the demo and the expected presses use)
  async at(selector: string, fx: number, fy: number): Promise<{ x: number; y: number } | null> {
    const b = await this.box(selector)
    // Prompt 209 (SL-1): on the image stack the fractions are fractions of the BLOT (the picture has wide empty margins), so they go through the one mapping
    const onPicture = selector.includes('bs-image-canvas-stack')
    const px = onPicture ? samplePoint(fx) : fx
    const py = onPicture ? samplePoint(fy) : fy
    return b ? { x: Math.round(b.x + b.w * px), y: Math.round(b.y + b.h * py) } : null
  }

  mouse(type: 'mouseMove' | 'mouseDown' | 'mouseUp', p: { x: number; y: number }): void {
    this.a.win.webContents.sendInputEvent({ type, x: p.x, y: p.y, button: 'left', clickCount: 1 })
  }

  async click(p: { x: number; y: number }): Promise<void> {
    this.mouse('mouseMove', p)
    await sleep(60)
    this.mouse('mouseDown', p)
    await sleep(60)
    this.mouse('mouseUp', p)
    await sleep(250)
  }

  async drag(from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
    this.mouse('mouseMove', from)
    await sleep(40)
    this.mouse('mouseDown', from)
    const steps = 12
    for (let i = 1; i <= steps; i++) {
      const p = { x: Math.round(from.x + ((to.x - from.x) * i) / steps), y: Math.round(from.y + ((to.y - from.y) * i) / steps) }
      this.mouse('mouseMove', p)
      await sleep(25)
    }
    this.mouse('mouseUp', to)
    await sleep(300)
  }

  key(keyCode: string, modifiers: string[] = []): void {
    this.a.win.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers: modifiers as Array<'control' | 'alt' | 'shift'> })
    this.a.win.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers: modifiers as Array<'control' | 'alt' | 'shift'> })
  }

  async typeText(text: string): Promise<void> {
    for (const ch of text) {
      this.a.win.webContents.sendInputEvent({ type: 'char', keyCode: ch })
      await sleep(60)
    }
    await sleep(200)
  }

  // Prompt 224 (spec Rev 302 TU-60): presses outside the card are held back during a step's first demo play (`Watch first`), so each step's demo is first stopped by a
  // real press on the card (the demo starts about 500 ms after the step's control is found)
  async stopDemo(): Promise<void> {
    const visible = `(() => { const c = document.querySelector('[data-testid="tutorial-demo-cursor"]'); return !!c && parseFloat(getComputedStyle(c).opacity) > 0.05 })()`
    if (!(await this.a.waitFor(visible, 4000))) return
    const title = await this.at('.bs-tutorial-card-title', 0.5, 0.5)
    if (title) await this.click(title)
    await this.a.waitFor(`!${visible}`, 3000)
  }

  kicker(n: number, of: number, ms = 15000): Promise<boolean> {
    return this.a.waitFor(`(document.querySelector('.bs-tutorial-card-kicker')?.textContent ?? '') === 'Step ${n} of ${of}'`, ms)
  }

  async hint(): Promise<string> {
    return this.a.js<string>(`document.querySelector('[data-testid="tutorial-hint"]')?.textContent ?? ''`)
  }

  async progress(): Promise<Record<string, unknown> | null> {
    return this.a.js<Record<string, unknown> | null>(`window.api.tutorial.progress().then((p) => p)`).catch(() => null)
  }

  // the card does not cover one point (the start point of a handle): the whole canvas is too big to keep clear, its handle is not
  async cardClearAt(p: { x: number; y: number } | null, label: string): Promise<void> {
    const card = await this.box('.bs-tutorial-card')
    const hit = !!card && !!p && p.x >= card.x && p.x <= card.x + card.w && p.y >= card.y && p.y <= card.y + card.h
    this.record(card !== null && p !== null && !hit, `TU-23: the card does not cover ${label} (card ${JSON.stringify(card)}, point ${JSON.stringify(p)})`)
  }

  // the card box does not overlap the box of the control (or the start ring when there is one)
  async cardClear(targetSelector: string, label: string): Promise<void> {
    const card = await this.box('.bs-tutorial-card')
    const target = await this.box(targetSelector)
    const ring = await this.box('[data-testid="tutorial-start-ring"]')
    const overlaps = (r: Box | null): boolean => !!card && !!r && card.x < r.x + r.w && card.x + card.w > r.x && card.y < r.y + r.h && card.y + card.h > r.y
    this.record(card !== null && !overlaps(target) && !overlaps(ring), `TU-23: the card does not cover ${label}`)
  }
}

function note(text: string): void {
  if (logPath) fs.appendFileSync(logPath, `${new Date().toISOString()} note ${text}
`)
}

// ----- the basics tour, every step by real input -----
async function basics(d: Driver, shots: string): Promise<void> {
  const { a } = d
  d.record(await d.kicker(1, 7), 'the basics tour opens at Step 1 of 7 (Prompt 211: a first card about finding the folder)')
  // Step 1 (Prompt 211): a card with callouts, no action: `›` moves on
  await a.js(`(() => { const b = document.querySelector('button[aria-label="Next step"]'); if (b && !b.disabled) b.click() })()`)
  d.record(await d.kicker(2, 7), 'TU-33: `›` on the folder card moves to Step 2 of 7')
  // Step 2: the file row and the Import button
  await a.waitFor(`!!document.querySelector('.bs-filenav-entry-name[title="Sample blot C.png"]')`, 15000)
  await a.sleep(500)
  await d.stopDemo()
  const row = await d.at('.bs-filenav-entry-name[title="Sample blot C.png"]', 0.5, 0.5)
  if (row) await d.click(row)
  const importBtn = await d.at('.bs-import-strip-footer .bs-filenav-btn--primary', 0.5, 0.5)
  if (importBtn) await d.click(importBtn)
  d.record(await d.kicker(3, 7), 'TU-20: Import by real input (the file row, then Import) moves on to Step 3 of 7')
  const lib = await a.js<{ disabled: boolean; title: string; shaded: string | null } | null>(
    `(() => { const b = document.querySelector('[data-tutorial="library-switch"]'); return b ? { disabled: b.disabled, title: b.getAttribute('title') || '', shaded: b.getAttribute('data-shaded') } : null })()`
  )
  d.record(lib?.disabled === true && lib.title === 'Not during the tutorial' && lib.shaded === 'true', 'the Library button is disabled and shaded during the tutorial, with its hover title')
  await a.shot(path.join(shots, 'library-shaded.png'))
  // Step 3 (crop): a refused press, then the expected drag. The step refuses presses only once its control is on screen (the ring shows): wait for the ring first
  const stack = '.bs-image-canvas-stack'
  d.record(await a.waitFor(`!!document.querySelector('[data-testid="tutorial-start-ring"]')`, 15000), 'TU-18: the start ring shows on Step 3 (the presses are limited from then on)')
  await d.stopDemo()
  const refused = await d.at(stack, 0.9, 0.9)
  if (refused) await d.click(refused)
  const hintText = await d.hint()
  d.record(hintText === 'Start at the ring', `TU-18: a press away from the start point is refused with "Start at the ring" (the hint reads ${JSON.stringify(hintText)}, the press ${JSON.stringify(refused)})`)
  const ring = await a.js<{ cx: number; cy: number } | null>(
    `(() => { const r = document.querySelector('[data-testid="tutorial-start-ring"]')?.getBoundingClientRect(); return r ? { cx: r.left + r.width / 2, cy: r.top + r.height / 2 } : null })()`
  )
  const expect = await d.at(stack, BASICS_LINE.left.x, BASICS_LINE.left.y)
  d.record(ring !== null && expect !== null && Math.abs(ring.cx - expect.x) <= 2 && Math.abs(ring.cy - expect.y) <= 2, 'TU-18: the start ring sits on the expected start point (dot 1 of the planned 2-Line Area through the first band row)')
  const progressBefore = await d.progress()
  d.record((progressBefore?.['cropCount'] as number) === 0, 'the refused press made no crop')
  await a.shot(path.join(shots, 'refused-press-hint.png'))
  await d.cardClear('[data-tutorial="crop-tool"]', 'the crop tool (Step 2)')
  // Prompt 225 (TU-63): `Crop` is already on (2-Line Area is armed when the step starts): a press on the button would switch it off again, so the user draws at once
  const from = await d.at(stack, BASICS_LINE.left.x, BASICS_LINE.left.y)
  const to = await d.at(stack, BASICS_LINE.right.x, BASICS_LINE.right.y)
  const width = await d.at(stack, BASICS_WIDTH.x, BASICS_WIDTH.y)
  if (from && to) await d.drag(from, to)
  if (width) await d.click(width)
  d.record(await d.kicker(4, 7), 'TU-20: the expected drag (and the width click) moves on to Step 4 of 7 (the entry name)')
  const afterCrop = await d.progress()
  const geometry = JSON.parse(String(afterCrop?.['lastCropGeometry'] || 'null')) as { leftPoint?: { x: number } } | null
  d.record(afterCrop !== null && (afterCrop['cropCount'] as number) === 1 && geometry?.leftPoint?.x !== undefined && Math.abs((geometry.leftPoint.x ?? 0) - (240 + BASICS_LINE.left.x * 480)) < 1, 'TU-18: the result is the planned 2-Line Area (the user shape is replaced), on the blot (Prompt 209: the blot starts 240 px into the padded picture; Prompt 216: the crop counts on blot B, the Drawing tour counts on blot H)')
  // Step 4 (entry, Prompt 218 TU-48): any non-empty name and Enter finish it (Prompt 225, TU-63)
  const entrySel = 'input[data-tutorial="entry-name"]'
  await d.stopDemo()
  const entryField = await d.at(entrySel, 0.5, 0.5)
  if (entryField) await d.click(entryField)
  // the first press may only stop the step's playing demo (TU-26)
  if (entryField && !(await a.waitFor(`document.activeElement === document.querySelector('${entrySel}')`, 1500))) await d.click(entryField)
  d.record(await a.waitFor(`document.activeElement === document.querySelector('${entrySel}')`, 4000), 'TU-48: a real press puts the caret in the entry-name field')
  await d.typeText('Lysate 2 hr')
  d.key('Enter')
  d.record(await d.kicker(5, 7), 'TU-63: any entry name (here `Lysate 2 hr`) and Enter moves on to Step 5 of 7')
  d.record((await d.progress())?.['entryName'] === 'Lysate 2 hr', 'TU-63: the entry name is what the user typed (the planned result keeps it)')
  // Step 5 (label, Prompt 211): the field starts empty; real typing of `A`, a real press on the Actin row, then Enter
  const fieldSel = 'input[data-tutorial="protein-name"]'
  d.record(await a.waitFor(`document.querySelector('${fieldSel}')?.value === ''`, 15000), 'TU-33: the label field starts empty')
  await d.stopDemo()
  const field = await d.at(fieldSel, 0.5, 0.5)
  if (field) await d.click(field)
  await d.typeText('A')
  const actinRow = await a.waitFor(`!!document.querySelector('.bs-suggest-option[data-suggest-text="Actin"]')`, 5000)
  d.record(actinRow, 'TU-33: typing `A` opens the list with the Actin row')
  d.record(await d.kicker(5, 7, 1500), 'TU-33: `A` alone does not finish the label step')
  const row2 = await d.at('.bs-suggest-option[data-suggest-text="Actin"]', 0.5, 0.5)
  if (row2) await d.click(row2)
  d.key('Enter')
  d.record(await d.kicker(6, 7), 'the label by real typing, the pick and Enter moves on to Step 6 of 7')
  d.record((await d.progress())?.['proteinName'] === 'Actin', 'TU-18: the label is the planned name (Actin)')
  await d.cardClear('[data-tutorial="protein-name"]', 'the label field (Step 5 of 7 was done)')
  // Step 4 (figure): a crop dragged from the crop pane onto the figure
  const item = await d.at('.bs-crop-browser-item', 0.5, 0.5)
  const grid = await d.at('[data-tutorial="figure-grid"]', 0.5, 0.5)
  // BLOCKED (not a failure): a crop dragged from the crop pane is an HTML5 drag; Electron's native drag loop blocks the main process while it runs, so the
  // sendInputEvent drag never returns in this harness. Step 5 (the figure) of the basics tour is not driven by real input here; Step 6 (Finish) is in verify-visual-tutorial-basics-rework.
  void item
  void grid
  d.blocked('the crop dragged into the merged cell (Step 6 of 7): HTML5 drag-and-drop via sendInputEvent blocks the main process, so it cannot be driven here')
  note('basics stops at the figure drop (BLOCKED)')
  // undo is refused in the tutorial (keys), at the step where the walk stops
  d.key('z', ['control'])
  const toast = await a.waitFor(`document.body.textContent.includes('Not during the tutorial')`, 3000)
  d.record(toast, 'TU-18: Ctrl+Z during the tutorial is refused with `Not during the tutorial`')
}

// ----- the drawing tour: the list opens (step 1), then the three shapes and the adjust step, each by real input -----
async function drawing(d: Driver, shots: string): Promise<void> {
  const { a } = d
  d.record(await d.kicker(1, 6), 'the drawing tour opens at Step 1 of 6')
  await d.stopDemo()
  const tool = await d.at('[data-tutorial="crop-tool"] .bs-tool-picker__entry', 0.5, 0.5)
  if (tool) {
    d.mouse('mouseMove', tool)
    await sleep(900) // the list opens on hover (400 ms)
  }
  // Prompt 218 (TU-49): opening the list is not enough: choosing a shape (a click on a row) is Step 1's done rule
  d.record(await d.kicker(1, 6, 1000), 'TU-49: opening the shape list alone does not finish Step 1')
  const first = await d.at('[data-tool-row="twoLineRect"]', 0.5, 0.5)
  if (first) await d.click(first)
  // the first press may only stop the step's playing demo (TU-26); the second is the choice itself
  if (first && !(await d.kicker(2, 6, 1200))) {
    const again = await d.at('[data-tool-row="twoLineRect"]', 0.5, 0.5)
    const crop2 = await d.at('[data-tutorial="crop-tool"] .bs-tool-picker__entry', 0.5, 0.5)
    if (!again && crop2) {
      d.mouse('mouseMove', crop2)
      await sleep(900)
    }
    const row2 = await d.at('[data-tool-row="twoLineRect"]', 0.5, 0.5)
    if (row2) await d.click(row2)
  }
  d.record(await d.kicker(2, 6), 'TU-20: choosing a shape is Step 1 done: the tour moves to Step 2 of 6 by itself')
  await sleep(5000)
  d.record(await d.kicker(2, 6, 1000), 'TU-20: Step 2 stays on Step 2 for five seconds (no jump back)')
  await a.shot(path.join(shots, 'drawing-step2.png'))
  // Step 2: 2-Line Area is already chosen (TU-49): the drag and the width click (its demo ran during the five seconds; stopped if it still runs)
  await d.stopDemo()
  const canvasFrom = await d.at('.bs-image-canvas-stack', THICK.left.x, THICK.left.y)
  const canvasTo = await d.at('.bs-image-canvas-stack', THICK.right.x, THICK.right.y)
  const canvasWidth = await d.at('.bs-image-canvas-stack', THICK_WIDTH.x, THICK_WIDTH.y)
  if (canvasFrom && canvasTo) await d.drag(canvasFrom, canvasTo)
  if (canvasWidth) await d.click(canvasWidth)
  d.record(await d.kicker(3, 6), 'the 2-Line Area by real input moves on to Step 3 of 6')
  const p2 = await d.progress()
  d.record(((p2?.['cropTools'] as Record<string, number>)?.['twoLineRect'] ?? 0) === 1, 'TU-18: one 2-Line Area on the blot (the planned one)')
  // Step 3: Band Select is already chosen
  await d.stopDemo()
  const band = await d.at('.bs-image-canvas-stack', THIN.left.x, THIN.left.y)
  const bandTo = await d.at('.bs-image-canvas-stack', THIN.right.x, THIN.right.y)
  if (band && bandTo) await d.drag(band, bandTo)
  d.record(await d.kicker(4, 6), 'Band Select by real input moves on to Step 4 of 6')
  // Step 4: Rectangle is already chosen
  await d.stopDemo()
  const rectFrom = await d.at('.bs-image-canvas-stack', LEVEL.shape.x0, LEVEL.shape.y0)
  const rectTo = await d.at('.bs-image-canvas-stack', LEVEL.shape.x1, LEVEL.shape.y1)
  if (rectFrom && rectTo) await d.drag(rectFrom, rectTo)
  d.record(await d.kicker(5, 6), 'Rectangle by real input moves on to Step 5 of 6')
  // Step 5: the card must not cover the handle; the arrow, when drawn, has a line of 24 px or more
  await d.stopDemo()
  const handleAt = await d.at('.bs-image-canvas-stack', LEVEL_MID_X, LEVEL.shape.y1)
  await d.cardClearAt(handleAt, 'the start point of the handle (Step 5 of 6)')
  // TU-20: no arrowhead without its line (the arrow is one svg: a line of at least 24 px, or no svg at all)
  const arrow = await a.js<{ svg: boolean; len: number } | null>(
    `(() => { const s = document.querySelector('.bs-tutorial-arrow'); if (!s) return { svg: false, len: 0 }; const l = s.querySelector('line'); if (!l) return { svg: true, len: 0 }; return { svg: true, len: Math.hypot(l.x2.baseVal.value - l.x1.baseVal.value, l.y2.baseVal.value - l.y1.baseVal.value) } })()`
  )
  d.record(arrow !== null && (!arrow.svg || arrow.len >= 24), `TU-20: Step 5 of 6 has no arrowhead without its line (arrow ${JSON.stringify(arrow)})`)
  await a.shot(path.join(shots, 'card-away-drawing-step5.png'))
  const handleTo = await d.at('.bs-image-canvas-stack', LEVEL_MID_X, LEVEL.shape.y1 + SAMPLE_ADJUST)
  // Prompt 212: the Turn step's prepare puts the Rectangle step's box back as it starts, so the adjusted (planned) box is watched for while the step changes
  let adjusted: { height?: number } | null = null
  let watching = true
  const watch = (async (): Promise<void> => {
    while (watching) {
      const p = await d.progress()
      const g = JSON.parse(String(p?.['lastShapeGeometry'] || 'null')) as { height?: number } | null
      if (g?.height !== undefined && Math.abs(g.height - (LEVEL.adjusted.y1 - LEVEL.adjusted.y0) * 320) < 1) adjusted = g
      await sleep(40)
    }
  })()
  if (handleAt && handleTo) await d.drag(handleAt, handleTo)
  // Prompt 212: the drawing tour has six steps since Prompt 205 (Turn a shape is Step 6), so the adjust drag moves on to Step 6 of 6; it does not end the tour
  const moved = await d.kicker(6, 6, 20000)
  d.record(moved, `TU-20: the handle drag by real input finishes the adjust step (Step 6 of 6; card: ${await a.js<string>(`(document.querySelector('.bs-tutorial-card-kicker')?.textContent ?? '') + ' ' + (document.querySelector('.bs-tutorial-card-title')?.textContent ?? '')`)})`)
  await sleep(500)
  watching = false
  await watch
  d.record(adjusted !== null, `TU-18: the adjusted rectangle is the planned one (its bottom edge 6 % of the blot lower; ${JSON.stringify(adjusted)})`)
}

// ----- the ladder tour's sizes step: the ladder panel opens beside the blot, not over lane 1 -----
async function ladderPanel(d: Driver, shots: string): Promise<void> {
  const { a } = d
  d.record(await d.kicker(2, 5, 25000), 'the ladder tour opens at its sizes step (Step 2 of 5; Prompt 212: four steps; Prompt 220: plus the figure step)')
  await sleep(800)
  // at this step the list of ladders (the chooser, `.bs-ladder-picker`) is what opens; the panel opens once a ladder is chosen
  const panel = (await d.box('.bs-ladder-picker')) ?? (await d.box('.bs-mw-ladder-panel'))
  const winW = await a.js<number>('window.innerWidth')
  const onScreen = panel !== null && panel.x >= 0 && panel.x + panel.w <= winW
  const stack = await d.box('.bs-image-canvas-stack')
  const lane1 = stack ? { x: stack.x + stack.w * samplePoint(0), y: stack.y, w: (stack.w * (samplePoint(1) - samplePoint(0))) / 8, h: stack.h } : null // lane 1 of the blot (Prompt 209: inside the margins)
  const overlaps = (p: Box | null, r: Box | null): boolean => !!p && !!r && p.x < r.x + r.w && p.x + p.w > r.x && p.y < r.y + r.h && p.y + p.h > r.y
  d.record(panel !== null && lane1 !== null && !overlaps(panel, lane1) && onScreen, `TU-17: the ladder panel opens beside the blot, its box does not overlap lane 1 (panel ${JSON.stringify(panel)}, lane 1 ${JSON.stringify(lane1)}, stack ${JSON.stringify(stack)})`)
  await a.shot(path.join(shots, 'ladder-panel-beside.png'))
}

// ----- the quantification tour's card-only steps (Prompt 220 added Invert: Read the numbers = Step 6 of 7, Make a chart = Step 7 of 7; Prompt 226: two copy steps, so Step 7 and Step 8 of 8): the card does not cover the table or the chart -----
async function quantCard(d: Driver, shots: string, n: number, target: string, name: string): Promise<void> {
  d.record(await d.kicker(n, 8, 25000), `the quantification tour opens at Step ${n} of 8`)
  await sleep(800)
  await d.cardClear(`[data-tutorial="${target}"]`, `the ${target} target (Step ${n} of 8)`)
  await d.a.shot(path.join(shots, `card-away-${name}.png`))
}

// ----- the picker: the rows start a tour; the footer's one primary button is `Start all` -----
async function picker(d: Driver, shots: string): Promise<void> {
  const { a } = d
  const opened = await a.clickEl(`(b) => b.getAttribute('title') === 'A guided tour on a sample library of made-up blots'`, 'button')
  d.record(opened, 'the title bar ? button opens the picker')
  await sleep(400)
  const footer = await a.js<{ text: string; primary: boolean; count: number } | null>(
    `(() => { const dlg = document.querySelector('.bs-delete-crop-modal'); if (!dlg) return null; const btns = [...dlg.querySelectorAll('button')]; const all = btns.find((b) => b.textContent === 'Start all'); return { text: all ? all.textContent || '' : '', primary: all ? all.classList.contains('bs-open-files-import') : false, count: btns.filter((b) => b.classList.contains('bs-open-files-import')).length } })()`
  )
  d.record(footer?.text === 'Start all' && footer.primary && footer.count === 1, 'TU-19: the picker footer button is `Start all`, and it is the one primary button')
  const rows = await a.js<number>(`document.querySelectorAll('.bs-tutorial-flow-list > li').length`)
  d.record(rows === TUTORIAL_FLOWS.length, `TU-19: the picker lists every tour (${rows} rows)`)
  await a.shot(path.join(shots, 'picker-start-all.png'))
}

async function childMain(w: StrictWalk): Promise<void> {
  logPath = w.result + '.log'
  fs.writeFileSync(logPath, '')
  const checks: string[] = []
  const counter = { failures: 0 }
  try {
    const problem = buildProblem()
    if (problem) throw new Error(problem)
    if (w.mode === 'picker') await buildFixture(w.root) // a fixture library (not the user's): the title bar's Tutorial opens the picker
    const a = await launchRealApp(w.root)
    const d = new Driver(a, checks, counter)
    if (w.mode === 'picker') await picker(d, w.shots)
    else if (w.mode === 'basics') await basics(d, w.shots)
    else if (w.mode === 'drawing') await drawing(d, w.shots)
    else if (w.mode === 'ladder') await ladderPanel(d, w.shots)
    else if (w.mode === 'quant-numbers') await quantCard(d, w.shots, 7, 'quant-table', 'read-numbers')
    else if (w.mode === 'quant-chart') await quantCard(d, w.shots, 8, 'quant-chart', 'make-chart')
    else throw new Error(`no strict walk for ${w.mode}`)
  } catch (error) {
    checks.push(`FAIL the run failed: ${error instanceof Error ? error.message : String(error)}`)
    counter.failures++
  }
  fs.writeFileSync(w.result, JSON.stringify({ checks, failures: counter.failures }), 'utf8')
  app.exit(counter.failures === 0 ? 0 : 1)
}

const env = process.env['BS204_STRICT']
if (env) {
  const w = JSON.parse(env) as StrictWalk
  prepareRealApp(w.userData)
  void app.whenReady().then(() => childMain(w))
}
