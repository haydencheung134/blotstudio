// Prompt 207 (the wave's look, TU-17..TU-23, UI-40..UI-42, KB-2..KB-4, CB-1..CB-4, WM-3..WM-5) - the Electron child of scripts/verify-visual-wave-look.ts. One process, its own
// temp userData, in the REAL built app with REAL mouse and key input (sendInputEvent):
//   look: the map's Review with no figure open; the keyboard shortcut list and the cards (light, then dark after a reload of the theme setting); the tour picker in dark;
//   first (one tour): the tour starts at its first step; its demonstration cursor is pictured mid-action (clock frozen, `window.__BS_TUTORIAL_DEMO_CLOCK`); a refused press
//     shows its hint; the card sits away from the step's control (TU-23).
// Every picture is judged by the drawn-text rules (realApp.ts drawnTextProblems) as well as by the checks here. Needs `npm run build` first.
import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { buildProblem, drawnTextProblems, launchRealApp, prepareRealApp, type RealApp, showSettingsPage } from './realApp'
import { buildFixture } from './qaFixture'
import { TUTORIAL_FLOWS, TUTORIAL_HINT_CONTROL, TUTORIAL_HINT_RING } from '../../src/shared/tutorialSteps'

export interface LookWalk {
  mode: 'look' | 'first'
  flow: string
  step: number // the step the tour starts at: the tour's first action step
  size?: { w: number; h: number } // the window size of the case (Prompt 214: both sizes); default 1280 x 800
  root: string
  userData: string
  shots: string
  result: string
}

interface Box {
  x: number
  y: number
  w: number
  h: number
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const checks: string[] = []
const counter = { failures: 0 }
let logPath: string | null = null

function record(cond: unknown, label: string): void {
  checks.push(`${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (logPath) fs.appendFileSync(logPath, `${new Date().toISOString()} ${cond ? 'ok' : 'FAIL'} ${label}\n`)
  if (!cond) counter.failures++
}

function note(text: string): void {
  checks.push(`note ${text}`)
  if (logPath) fs.appendFileSync(logPath, `${new Date().toISOString()} note ${text}\n`)
}

async function box(a: RealApp, selector: string): Promise<Box | null> {
  return a.js<Box | null>(
    `(() => { const e = [...document.querySelectorAll(${JSON.stringify(selector)})].find((x) => { const r = x.getBoundingClientRect(); return r.width > 0 && r.height > 0 }); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height } })()`
  )
}

// a real press (move, press, release) at a point of an element's box (fractions of the box)
async function pressAt(a: RealApp, selector: string, fx: number, fy: number, button: 'left' | 'right' = 'left'): Promise<boolean> {
  const b = await box(a, selector)
  if (!b) return false
  await pressPoint(a, Math.round(b.x + b.w * fx), Math.round(b.y + b.h * fy), button)
  return true
}

async function pressPoint(a: RealApp, x: number, y: number, button: 'left' | 'right' = 'left'): Promise<void> {
  const wc = a.win.webContents
  wc.sendInputEvent({ type: 'mouseMove', x, y })
  await sleep(80)
  wc.sendInputEvent({ type: 'mouseDown', x, y, button, clickCount: 1 })
  await sleep(60)
  wc.sendInputEvent({ type: 'mouseUp', x, y, button, clickCount: 1 })
  await sleep(300)
}

function escape(a: RealApp): void {
  a.win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
  a.win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
}

async function setClock(a: RealApp, ms: number | null): Promise<void> {
  await a.js(ms === null ? `delete window.__BS_TUTORIAL_DEMO_CLOCK` : `window.__BS_TUTORIAL_DEMO_CLOCK = ${ms}`)
  await sleep(250)
}

// the drawn-text rules of one view (light or dark): a check per view, with the first problems in its label
async function drawnRules(a: RealApp, selector: string, label: string): Promise<void> {
  const problems = await drawnTextProblems(a, selector)
  record(problems.length === 0, `${label}: the drawn text rules hold (${problems.length} problem${problems.length === 1 ? '' : 's'}${problems.length ? `: ${problems.slice(0, 3).join('; ')}` : ''})`)
}

// the card does not overlap a box (the control or the start ring); the card is `.bs-tutorial-card`
async function cardClear(a: RealApp, selector: string, label: string): Promise<void> {
  const card = await box(a, '.bs-tutorial-card')
  const target = await box(a, selector)
  const overlaps = (r: Box | null): boolean => !!card && !!r && card.x < r.x + r.w && card.x + card.w > r.x && card.y < r.y + r.h && card.y + card.h > r.y
  record(card !== null && target !== null && !overlaps(target), `TU-23: the card sits away from ${label} (card ${JSON.stringify(card)}, control ${JSON.stringify(target)})`)
}

async function setTheme(a: RealApp, theme: 'lightModern' | 'darkModern'): Promise<void> {
  await a.js(`window.api.fileNav.writeSettings({ theme: '${theme}' })`)
  const done = new Promise<void>((resolve) => a.win.webContents.once('did-finish-load', () => resolve()))
  a.win.webContents.reload()
  await done
  // Prompt 247 (R-3): waits for the theme (state) up to 15 s; a fixed 2.5 s was too short under full-suite load
  record(await a.waitFor(`document.documentElement.dataset.theme === '${theme}'`, 15000), `the page is in ${theme} after the reload`)
}

// ----- look: the views that are not inside a tour -----
async function look(a: RealApp, shots: string): Promise<void> {
  // the map's Review with no figure open: the map is on the empty canvas, then Review opens My Figures with the newest figure
  record(await a.waitFor(`document.querySelector('[data-workflow-step="review"]') !== null`, 8000), 'WM-5: the workflow map is on the empty canvas')
  await a.shot(path.join(shots, 'map-review-no-figure.png'))
  await drawnRules(a, '.bs-workflow-map', 'WM-5: the map on the empty canvas')
  record(await a.js<boolean>(`document.querySelector('[data-tutorial="export-figure"]') === null`), 'WM-5: no figure is open before Review')
  await a.js(`(() => { document.querySelector('[data-workflow-step="review"]').click() })()`)
  record(await a.waitFor(`document.querySelector('[data-tutorial="export-figure"]') !== null`, 8000), 'WM-5: Review opens a figure (Finish is drawn)')
  await a.sleep(400)
  await a.shot(path.join(shots, 'map-review-opened.png'))

  await light(a, shots)
  await a.size(900, 800)
  await a.sleep(400)
  await cardsView(a, shots, 900, 'cards-light-900.png')
  await a.size(1280, 800)

  await setTheme(a, 'darkModern')
  await a.size(1280, 800)
  await light(a, shots, 'dark')
  await picker(a, shots, 'dark')
  await a.size(900, 800)
  await a.sleep(400)
  await cardsView(a, shots, 900, 'cards-dark-900.png')
  await a.size(1280, 800)
}

// the shortcut list (Settings) and the cards at 1280 px; `theme` names the pictures
async function light(a: RealApp, shots: string, theme = 'light'): Promise<void> {
  if (theme === 'light') {
    await cardsView(a, shots, 1280, 'cards-light-1280.png')
  } else {
    await cardsView(a, shots, 1280, 'cards-dark-1280.png')
  }
  await a.clickEl(`(b) => b.getAttribute('aria-label') === 'Settings'`, 'button')
  record(await a.waitFor(`document.querySelector('.bs-settings-modal') !== null`, 8000), `${theme}: Settings opens`)
  await showSettingsPage(a, 'Keyboard shortcuts')
  await a.js(`(() => { const s = document.getElementById('bs-settings-shortcuts'); if (s) s.scrollIntoView({ block: 'start' }) })()`)
  await a.sleep(500)
  await a.shot(path.join(shots, `shortcuts-window-${theme}.png`))
  await drawnRules(a, '.bs-settings-modal', `${theme} shortcut list`)
  escape(a)
  await a.sleep(500)
}

// the tour picker: its drawn text is judged; Escape closes it
async function picker(a: RealApp, shots: string, theme: string): Promise<void> {
  await a.clickEl(`(b) => b.getAttribute('title') === 'A guided tour on a sample library of made-up blots'`, 'button')
  record(await a.waitFor(`document.querySelectorAll('.bs-tutorial-flow-list > li').length === ${TUTORIAL_FLOWS.length}`, 8000), `${theme}: the picker lists every tour`)
  await a.sleep(300)
  await a.shot(path.join(shots, `picker-start-all-${theme}.png`))
  await drawnRules(a, '.bs-delete-crop-modal', `${theme} picker`)
  escape(a)
  await a.sleep(500)
}

// My Figures > Cards: the card view's scroll box is pictured and judged; `file` names the picture
async function cardsView(a: RealApp, shots: string, width: number, file: string): Promise<void> {
  await a.clickEl(`(b) => (b.textContent || '').trim() === 'My Figures'`, '.bs-topbar-tab, button')
  record(await a.waitFor(`document.querySelector('.bs-crop-view-labels')`, 8000), `${file}: My Figures shows the crop view control`)
  await a.clickEl(`(b) => (b.textContent || '').trim() === 'Cards'`, '.bs-crop-view-labels button')
  record(await a.waitFor(`document.querySelectorAll('.bs-crop-browser-item--largeCards').length >= 2`, 8000), `${file}: the Cards view lists the crops`)
  await a.sleep(500)
  await a.shot(path.join(shots, file.replace('.png', '-window.png')))
  await drawnRules(a, '.bs-crop-browser-scroll', `${file} (${width} px)`)
  const tags = await a.js<number>(`document.querySelectorAll('.bs-crop-browser-card-tag').length`)
  const more = await a.js<number>(`document.querySelectorAll('.bs-crop-browser-card-tag--more').length`)
  record(tags > 0 && more > 0, `${file}: the cards show tags and a +N badge (${tags} tags, ${more} +N)`)
  const region = await box(a, '.bs-crop-browser-scroll')
  if (region) await a.shot(path.join(shots, file), { x: Math.floor(region.x), y: Math.floor(region.y), width: Math.ceil(region.w), height: Math.ceil(region.h) })
}

// ----- first: a tour's first action step, mid-demo and refused -----
async function first(a: RealApp, w: LookWalk, shots: string): Promise<void> {
  const flow = w.flow
  const tour = TUTORIAL_FLOWS.find((f) => f.id === flow)!
  const step = tour.steps[w.step]
  const n = w.step + 1
  record(await a.waitFor(`(document.querySelector('.bs-tutorial-card-kicker')?.textContent ?? '') === 'Step ${n} of ${tour.steps.length}'`, 25000), `${flow}: the tour opens at Step ${n} of ${tour.steps.length}`)
  // Prompt 210 (TU-24): a run is three plays: it is stopped with a real press on the card (only a press stops a demo) before `Show me again`
  record(await a.waitFor(`document.querySelector('[data-testid="tutorial-demo-cursor"]') !== null`, 25000), `${flow}: the first run has started`)
  await pressAt(a, '.bs-tutorial-card-title', 0.5, 0.5)
  record(await a.waitFor(`!!document.querySelector('.bs-tutorial-show-again:not(:disabled)')`, 25000), `${flow}: the first run has stopped (\`Show me again\` is on the card)`)
  // the first play ran at launch; replay it with a real press on `Show me again` at a frozen frame, then freeze the picture mid-action
  await setClock(a, 300)
  await pressAt(a, '.bs-tutorial-show-again', 0.5, 0.5)
  record(await a.waitFor(`document.querySelector('[data-testid="tutorial-demo-cursor"]') !== null`, 8000), `${flow}: the demonstration cursor is on screen`)
  await setClock(a, 900)
  await a.shot(path.join(shots, `${flow}-${n}-demo-${w.size?.w ?? 1280}x${w.size?.h ?? 800}.png`))
  await setClock(a, null)
  // a press away from the expected control: refused with a hint (the stack when a picture is open, else the empty canvas centre)
  const stack = await box(a, '.bs-image-canvas-stack')
  // Prompt 224 (TU-55): the bigger card can cover the stack's centre at 1100 x 750, so the press goes a quarter in from the stack's left edge (still away from the control)
  if (stack) await pressPoint(a, Math.round(stack.x + stack.w * 0.25), Math.round(stack.y + stack.h * 0.5))
  else await pressPoint(a, 640, 420)
  // Prompt 247 (R-3): the hint is read once it is drawn (state, up to 5 s), not right after the press
  await a.waitFor(`(document.querySelector('[data-testid="tutorial-hint"]')?.textContent ?? '') !== ''`, 5000)
  const hint = await a.js<string>(`document.querySelector('[data-testid="tutorial-hint"]')?.textContent ?? ''`)
  record(hint === TUTORIAL_HINT_CONTROL || hint === TUTORIAL_HINT_RING, `${flow}: a press away from the control is refused with its hint (${JSON.stringify(hint)})`)
  // Prompt 214 (TU-30): the refused press turns the card's border orange (--bs-attention), measured on the drawn card
  const ORANGE = `(() => { const p = document.createElement('div'); p.style.color = 'var(--bs-attention)'; document.body.appendChild(p); const c = getComputedStyle(p).color; p.remove(); return getComputedStyle(document.querySelector('.bs-tutorial-card')).borderTopColor === c })()`
  await a.waitFor(ORANGE, 3000) // Prompt 247 (R-3): the border's colour is read once it has turned (a transition under load), at most 3 s
  const orange = await a.js<{ border: string; attention: string }>(`(() => { const p = document.createElement('div'); p.style.color = 'var(--bs-attention)'; document.body.appendChild(p); const c = getComputedStyle(p).color; p.remove(); return { border: getComputedStyle(document.querySelector('.bs-tutorial-card')).borderTopColor, attention: c } })()`)
  record(orange.border === orange.attention, `${flow}: TU-30: the refused press turns the card's border orange (${orange.border} = ${orange.attention})`)
  await a.shot(path.join(shots, `${flow}-${n}-refused-${w.size?.w ?? 1280}x${w.size?.h ?? 800}.png`))
  if (step.target !== '') {
    await cardClear(a, `[data-tutorial="${step.target}"]`, `the ${step.target} control (Step ${n} of ${tour.steps.length})`)
  } else {
    note(`${flow}: step ${n} has no control`)
  }
  await drawnRules(a, '.bs-tutorial-card', `${flow} card (Step ${n})`)
  // the card's own contrast and size, measured in the picture's window
  record(await a.js<boolean>(`(() => { const c = document.querySelector('.bs-tutorial-card'); if (!c) return false; const r = c.getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight })()`), `${flow}: the card is inside the window`)
}

async function run(w: LookWalk, a: RealApp): Promise<void> {
  if (w.mode === 'look') await look(a, w.shots)
  else await first(a, w, w.shots)
}

export async function childMain(w: LookWalk): Promise<void> {
  logPath = w.result + '.log'
  fs.writeFileSync(logPath, '')
  try {
    const problem = buildProblem()
    if (problem) throw new Error(problem)
    if (w.mode === 'look') await buildFixture(w.root, undefined, { cardTags: true }) // a fixture library (not the user's) with tagged crops
    const a = await launchRealApp(w.root)
    await a.size(w.size?.w ?? 1280, w.size?.h ?? 800)
    await run(w, a)
  } catch (error) {
    checks.push(`FAIL the run failed: ${error instanceof Error ? error.message : String(error)}`)
    counter.failures++
  }
  fs.writeFileSync(w.result, JSON.stringify({ checks, failures: counter.failures }), 'utf8')
  app.exit(counter.failures === 0 ? 0 : 1)
}

const env = process.env['BS207_LOOK']
if (env) {
  const w = JSON.parse(env) as LookWalk
  prepareRealApp(w.userData)
  void app.whenReady().then(() => childMain(w))
}
