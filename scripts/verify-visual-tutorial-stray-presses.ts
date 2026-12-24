// Prompt 224 (spec Rev 302 TU-68) - no stray press breaks a tour, in the REAL built app (a fixture library and the sample in a temp folder).
// Every tour is walked from its first step to its finished card by the strict driver (scripts/helpers/tourDriver.ts). On EVERY step, after its demo is stopped and
// before its own input, a fixed set of off-target places is pressed with real input events: a file row of the Import strip (single and double press), the import
// path bar, a library tree row (single, double and right press), the canvas tool buttons, the canvas far from the step's circles, the figure grid, the Gallery tab,
// `Finish`, and the keys Ctrl+O, Delete, Enter and Alt+1 (Alt+1 is skipped on a step that takes the Quantify keys). A place is skipped when it is not on screen, when
// the card covers it, or when it IS the step's input (an expected entry holds it; a free zone's single press). After each press: the tour is on the same step, the
// planned state (window.api.tutorial.progress()) is unchanged, the active tab, the import path and the selection are unchanged, and no menu or window opened.
// Then the step's own input still completes it (the walk goes on).
// The tours run one after another in one process: the first from the title bar's picker, the next ones from the finished card's `Choose a different tour`.
// BS_STRAY_TOURS (a comma list of tour ids) runs some tours only; BS_STRAY_KEYS=all presses every place on every step, else each step presses a rotating share
// (DEFAULTED in the Prompt 224 report: every place is pressed in every tour, and on every step at least four places, so the default run fits 300 s).
//   npm run verify -- --lane 224 --only visual-tutorial-stray-presses --timeout 300
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'
import { buildFixture } from './helpers/qaFixture'
import { realClickAt } from './helpers/tutorialReworkKit'
import { TourDriver, sleep, walkTour } from './helpers/tourDriver'
import { TUTORIAL_FLOWS, TUTORIAL_QUANT_KEYS, type TutorialStep } from '../src/shared/tutorialSteps'

const log: string[] = []
let failures = 0
let checks = 0
function check(cond: boolean, label: string): void {
  checks++
  if (!cond) {
    log.push(`  FAIL ${label}`)
    failures++
  }
}
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-224-stray-'))
const userData = path.join(root, 'ud-normal')
prepareRealApp(userData)
const only = process.env['BS_STRAY_TOURS']?.split(',') ?? null
const everyPlace = process.env['BS_STRAY_KEYS'] === 'all'

type Kind = 'press' | 'double' | 'right'
interface Place {
  name: string
  selector: string
  kind: Kind
  corner?: boolean // a corner of the element away from the step's circles (the canvas)
  text?: string // the element's text (the Gallery tab)
}
const PLACES: Place[] = [
  { name: 'a file row of the Import strip', selector: '.bs-filenav-entry-name', kind: 'press' },
  { name: 'a double press on a file row', selector: '.bs-filenav-entry-name', kind: 'double' },
  { name: 'the import path bar', selector: '.bs-import-strip-path-input-wrap', kind: 'press' },
  { name: 'a library tree row', selector: '.bs-tree-row', kind: 'press' },
  { name: 'a double press on a tree row', selector: '.bs-tree-row', kind: 'double' },
  { name: 'a right press on a tree row', selector: '.bs-tree-row', kind: 'right' },
  { name: 'the crop tool button', selector: '[data-tutorial="crop-tool"] button', kind: 'press' },
  { name: 'the Quantify button', selector: '.bs-crop-toolbar-btn--quantify', kind: 'press' },
  { name: 'the canvas far from the circles', selector: '[data-tutorial="image-canvas"]', kind: 'press', corner: true },
  { name: 'the figure grid', selector: '[data-tutorial="figure-grid"]', kind: 'press' },
  { name: 'the Gallery tab', selector: '.bs-topbar-tab', kind: 'press', text: 'Gallery' },
  { name: '`Finish`', selector: '.bs-figure-grid-finish-main', kind: 'press' }
]
interface Key {
  name: string
  keyCode: string
  modifiers: Array<'control' | 'alt'>
}
const KEYS: Key[] = [
  { name: 'Ctrl+O', keyCode: 'O', modifiers: ['control'] },
  { name: 'Delete', keyCode: 'Delete', modifiers: [] },
  { name: 'Enter', keyCode: 'Return', modifiers: [] },
  { name: 'Alt+1', keyCode: '1', modifiers: ['alt'] }
]

// the point to press for a place on this step, or why it is skipped. The step's expected entries and free zones go in as JSON (the page judges them as the gate does,
// with an entry's planned point standing for its circle on screen)
async function pointOf(a: RealApp, place: Place, step: TutorialStep): Promise<{ x: number; y: number; free: boolean } | string> {
  const expect = JSON.stringify((step.expect ?? []).map((e) => ({ zone: e.zone ?? null, selector: e.selector ?? null, at: e.at !== undefined, radius: e.radius ?? 24 })))
  const free = JSON.stringify(step.freePresses?.zones ?? [])
  return a.js<{ x: number; y: number; free: boolean } | string>(`(() => {
    const place = ${JSON.stringify(place)}
    const expect = ${expect}
    const free = ${free}
    const els = [...document.querySelectorAll(place.selector)].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 4 && r.height > 4 && (!place.text || e.textContent.trim() === place.text) })
    if (els.length === 0) return 'not on screen'
    const marks = [...document.querySelectorAll('.bs-tutorial-press-mark')].map((m) => { const r = m.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })
    for (const el of els) {
      const r = el.getBoundingClientRect()
      const tries = place.corner
        ? [[0.06, 0.06], [0.94, 0.06], [0.06, 0.94], [0.94, 0.94]].map(([fx, fy]) => ({ x: r.left + r.width * fx, y: r.top + r.height * fy }))
        : [{ x: r.left + Math.min(r.width / 2, 40), y: r.top + r.height / 2 }]
      for (const p of tries) {
        if (p.x < 2 || p.y < 2 || p.x > innerWidth - 2 || p.y > innerHeight - 2) continue
        const hit = document.elementFromPoint(p.x, p.y)
        if (!hit || hit.closest('.bs-tutorial-layer')) continue
        if (marks.some((m) => Math.hypot(m.x - p.x, m.y - p.y) < 70)) continue
        const zone = (z) => '[data-tutorial="' + z + '"]'
        const expected = expect.some((e) => (e.zone !== null || e.selector !== null) && (e.zone === null || hit.closest(zone(e.zone))) && (e.selector === null || hit.closest(e.selector)) && (!e.at || marks.some((m) => Math.hypot(m.x - p.x, m.y - p.y) < e.radius + 40)))
        if (expected) return 'the step expects it'
        const inFree = free.some((z) => hit.closest(zone(z)))
        if (place.kind === 'press' && inFree) return 'a free single press'
        return { x: p.x, y: p.y, free: inFree }
      }
    }
    return 'covered or next to a circle'
  })()`)
}

// what a stray press must not change
const SNAPSHOT = `(() => {
  const outside = (sel) => [...document.querySelectorAll(sel)].filter((e) => !e.closest('.bs-tutorial-layer') && e.getBoundingClientRect().width > 0).length
  return JSON.stringify({
    kicker: document.querySelector('.bs-tutorial-card-kicker')?.textContent ?? '',
    title: document.querySelector('.bs-tutorial-card-title')?.textContent ?? '',
    tab: document.querySelector('.bs-topbar-tab--active')?.textContent ?? '',
    path: document.querySelector('.bs-filenav-path-input')?.value ?? '',
    // the selected rows by their selected class and text (a row's passing --revealed flash is not a change)
    selected: [...document.querySelectorAll('[class*="--selected"], [aria-selected="true"]')].filter((e) => !e.closest('.bs-tutorial-layer')).map((e) => [...e.classList].filter((c) => c.endsWith('--selected')).join(' ') + ':' + (e.textContent ?? '').slice(0, 24)).join('|'),
    menus: [...document.querySelectorAll('.bs-context-menu, [role="menu"], .bs-figure-grid-finish-menu')].filter((e) => !e.closest('.bs-tutorial-layer') && e.getBoundingClientRect().width > 0).map((e) => e.className).join('|'),
    modals: outside('.bs-modal-overlay, [role="dialog"]'),
    // the canvas tools: the armed tool and the toolbar's pressed / active buttons
    tools: (document.querySelector('.bs-crop-toolbar')?.textContent ?? '') + ':' + [...document.querySelectorAll('.bs-crop-toolbar [aria-pressed="true"], .bs-crop-toolbar [class*="--active"], .bs-crop-toolbar [class*="-on"]')].map((e) => e.className).join('|')
  })
})()`

async function realPress(a: RealApp, p: { x: number; y: number }, kind: Kind): Promise<void> {
  const wc = a.win.webContents
  const x = Math.round(p.x)
  const y = Math.round(p.y)
  if (kind === 'press') return realClickAt(a, x, y)
  const button = kind === 'right' ? 'right' : 'left'
  wc.sendInputEvent({ type: 'mouseMove', x, y })
  await sleep(80)
  for (const clickCount of kind === 'double' ? [1, 2] : [1]) {
    wc.sendInputEvent({ type: 'mouseDown', x, y, button, clickCount })
    await sleep(40)
    wc.sendInputEvent({ type: 'mouseUp', x, y, button, clickCount })
    await sleep(60)
  }
  await sleep(250)
}

async function realKeyWith(a: RealApp, key: Key): Promise<void> {
  const wc = a.win.webContents
  // a focused card button would take Enter as its own press (the tutorial's layer is always live): the test is about keys that reach the app
  await a.js(`(() => { const f = document.activeElement; if (f && f.closest('.bs-tutorial-layer')) f.blur() })()`)
  wc.sendInputEvent({ type: 'keyDown', keyCode: key.keyCode, modifiers: key.modifiers })
  if (key.modifiers.length === 0 && key.keyCode.length === 1) wc.sendInputEvent({ type: 'char', keyCode: key.keyCode })
  wc.sendInputEvent({ type: 'keyUp', keyCode: key.keyCode, modifiers: key.modifiers })
  await sleep(300)
}

let rotation = 0
const totals = { pressed: 0, skipped: 0, steps: 0 }
async function strayPresses(a: RealApp, d: TourDriver, step: TutorialStep, at: string): Promise<void> {
  totals.steps++
  let before = await a.js<string>(SNAPSHOT)
  const progress = JSON.stringify(await d.progress())
  const items: Array<Place | Key> = [...PLACES, ...KEYS]
  const pick = process.env['BS_STRAY_ONLY']?.split(',') ?? null // a debugging aid: only the places whose names hold one of these words
  const steps = process.env['BS_STRAY_STEPS']?.split(',') ?? null // a debugging aid: these step ids only
  if (steps && !steps.includes(step.id)) return
  const share = (everyPlace ? items : items.filter((_, i) => (i + rotation) % 4 === 0)).filter((x) => !pick || pick.some((w) => x.name.includes(w)))
  rotation++
  const done: string[] = []
  const failuresBefore = failures
  // a double press in a free zone starts with a single press, which the step lets through (it may select a row, and a picture that opens shows its toolbar); only its second press is judged
  const unselected = (snap: string): string => JSON.stringify({ ...(JSON.parse(snap) as Record<string, unknown>), selected: null, tools: null })
  for (const item of share) {
    let freeDouble = false
    if ('keyCode' in item) {
      if (item.name === 'Alt+1' && step.allow.includes(TUTORIAL_QUANT_KEYS)) continue
      // a key in a field the step types in is the step's own input (its text); only shortcuts are judged there
      const inField = await a.js<boolean>(`(() => { const f = document.activeElement; return !!f && f.matches('input, textarea, [contenteditable="true"]') && !f.closest('.bs-tutorial-layer') })()`)
      if (inField && item.modifiers.length === 0) {
        totals.skipped++
        continue
      }
      await realKeyWith(a, item)
    } else {
      const p = await pointOf(a, item, step)
      if (typeof p === 'string') {
        totals.skipped++
        continue
      }
      await realPress(a, p, item.kind)
      freeDouble = p.free && item.kind === 'double'
    }
    totals.pressed++
    done.push(item.name)
    // the pointer leaves for the card: a menu that opens on HOVER (`Finish ▾`) is not one the press opened, and closes as the pointer leaves
    const card = await a.js<{ x: number; y: number } | null>(`(() => {
      const c = document.querySelector('.bs-tutorial-card')
      if (!c) return null
      const r = c.getBoundingClientRect()
      const tries = [[0.5, 0.5], [0.9, 0.9], [0.1, 0.9], [0.9, 0.1], [0.1, 0.1]].map(([fx, fy]) => ({ x: r.left + r.width * fx, y: r.top + r.height * fy }))
      return tries.find((p) => document.elementFromPoint(p.x, p.y)?.closest('.bs-tutorial-card')) ?? null // a point where the card itself is on top (not a menu over it)
    })()`)
    if (card) a.win.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(card.x), y: Math.round(card.y) })
    await sleep(350)
    const after = await a.js<string>(SNAPSHOT)
    const progressAfter = JSON.stringify(await d.progress())
    const same = freeDouble ? unselected(after) === unselected(before) : after === before
    // Prompt 247 (R-5): the Prompt 224 DEFECT (on the reviewing tour's last step the `Finish ▾` list a HOVER opened stayed open after the pointer left for the card) is fixed
    // in the app: a list that closed under the pointer had kept its `hovered` flag. It was noted and closed with Escape here; it is now an ordinary failure.
    const finishLeftOpen = after.includes('bs-figure-grid-export-menu') && !before.includes('bs-figure-grid-export-menu')
    if (finishLeftOpen) log.push(`  note ${at}: the \`Finish ▾\` list is still open after the pointer left for the card`)
    check(same, `${at}: ${item.name} changes nothing on screen (before ${before}; after ${after})`)
    check(progressAfter === progress, `${at}: ${item.name} changes nothing in the sample (before ${progress}; after ${progressAfter})`)
    if (freeDouble && same) before = after // the single press's selection is the step's own
    if (!same || progressAfter !== progress) {
      await d.shot(`FAIL-stray-${step.id}.png`)
      break // the step's state is no longer the planned one; its own input is judged by the walk next
    }
  }
  if (process.env['BS_STRAY_DEBUG']) log.push('  debug ' + (await a.js<string>(`JSON.stringify([...document.querySelectorAll('.bs-tutorial-press-mark')].map((m) => { const r = m.getBoundingClientRect(); const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return [r.left, r.top, e ? e.tagName + '.' + e.className : null] }).concat([[[...document.querySelectorAll(':hover')].map((e) => e.className).slice(-3).join(' > '), String(!!document.querySelector('.bs-figure-grid-export-menu')), String(document.querySelector('.bs-figure-grid-finish-main')?.disabled), document.querySelector('.bs-figure-grid-finish-main')?.textContent, document.querySelector('.bs-tutorial-card')?.getBoundingClientRect().top, document.querySelector('.bs-figure-grid-finish-main')?.getBoundingClientRect().top]]).concat([[document.activeElement?.tagName, document.activeElement?.className, String(document.querySelector('[data-testid=tutorial-hint]')?.textContent), getSelection()?.toString().slice(0, 40)]]))`)))
  if (failures === failuresBefore) log.push(`  ok   ${at}: ${done.length} stray presses refused, nothing changed (${done.join(', ') || 'none on screen'})`)
}

async function startFromPicker(a: RealApp, title: string, steps: number, fromCard: boolean): Promise<boolean> {
  const opened = fromCard
    ? await a.clickEl(`(b) => b.textContent === 'Choose a different tour'`, 'button')
    : await a.clickEl(`(b) => b.getAttribute('title') === 'A guided tour on a sample library of made-up blots'`, 'button')
  if (!opened) return false
  const row = await a.js<{ x: number; y: number } | null>(
    `(() => { const b = [...document.querySelectorAll('.bs-tutorial-flow-list button')].find((x) => x.querySelector('strong')?.textContent === ${JSON.stringify(title)}); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`
  )
  if (!row) return false
  await realClickAt(a, row.x, row.y)
  return a.waitFor(`(document.querySelector('.bs-tutorial-card-kicker')?.textContent ?? '') === 'Step 1 of ${steps}'`, 30000)
}

async function main(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    log.push(`  FAIL ${problem}`)
    failures++
  } else {
    try {
      await buildFixture(root)
      const a = await launchRealApp(root)
      if (a.win.isMaximized()) a.win.unmaximize()
      await a.size(1280, 800)
      const report = (ok: boolean | 'blocked', label: string): void => check(ok !== false, label)
      const d = new TourDriver(a, report, { userData, shots: process.env['BS_STRAY_SHOTS'] ?? null, tag: 'stray' })
      const flows = TUTORIAL_FLOWS.filter((f) => !only || only.includes(f.id))
      for (let i = 0; i < flows.length; i++) {
        const flow = flows[i]
        const t0 = Date.now()
        const started = await startFromPicker(a, flow.title, flow.steps.length, i > 0)
        check(started, `${flow.id}: the tour starts from the picker`)
        if (!started) break
        const failuresBefore = failures
        await walkTour(d, flow.id, { chain: false, lastShot: false, stepTimeoutMs: 20000, beforeInput: (s, _i, at) => strayPresses(a, d, s, at) })
        log.push(`${failures === failuresBefore ? 'ok  ' : 'FAIL'} ${flow.id}: ${flow.steps.length} steps walked with stray presses in ${Math.round((Date.now() - t0) / 1000)} s`)
      }
      log.push(`  note ${totals.pressed} stray presses on ${totals.steps} steps (${totals.skipped} places skipped: off screen, covered, or the step's own input); ${checks} checks`)
    } catch (error) {
      log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
      failures++
    }
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-visual-tutorial-stray-presses: all checks passed' : `verify-visual-tutorial-stray-presses: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
