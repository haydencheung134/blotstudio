// Prompt 347 (spec Rev 360 R-4, R-1) in the REAL built app on a synthetic library in a temp folder. Two phases, each its own process:
//   1. every choice of the three tool pickers: the triangle about 4 px after the word, the picker keeps its width, what stands beside it does not move, the open list keeps its
//      place and width, a click on the spare area does what a click on the prefix does; the question from the title bar's `?` is as before; then Settings > Tutorials >
//      `Start` of The basics with `Start at`: the button `Start` starts that tour at that step;
//   2. Settings > Tutorials > `Start` of another tour: Enter starts that tour (not `Start all`); from a running tour the question is as before.
// Needs `npm run build` first.   npm run verify -- --only picker-word
import { app } from 'electron'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { TUTORIAL_FLOWS } from '../src/shared/tutorialSteps'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, closeSettings, drawnTextProblems, launchRealApp, prepareRealApp, showSettingsPage, type RealApp } from './helpers/realApp'

const phase = process.env['BS347_PHASE'] ?? ''
const root = process.env['BS347_ROOT'] ?? ''
const SHOTS = process.env['BS347_SHOTS'] ?? ''
const lines: string[] = []
let failures = 0
function check(cond: boolean, label: string, detail: unknown = ''): void {
  lines.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${!cond && detail !== '' ? `: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`)
  if (!cond) failures++
}

interface State { word: string; gap: number; picker: number[]; quantify: number; entry: number[]; more: number }
interface Box { left: number; width: number }
const zone = (z: string): string => `[data-tutorial="${z}"]`
const measure = (a: RealApp, z: string): Promise<State> =>
  a.js<State>(`(() => { const p = document.querySelector('${zone(z)} .bs-tool-picker'), label = p.querySelector('.bs-tool-picker__label'), more = p.querySelector('.bs-tool-picker__more'), entry = p.querySelector('.bs-tool-picker__entry')
    const text = (e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect() }
    const b = p.getBoundingClientRect(), n = entry.getBoundingClientRect()
    return { word: label.textContent, gap: text(more).left - text(label).right, picker: [b.left, b.width], quantify: document.querySelector('[data-tutorial="quantify"]').getBoundingClientRect().left, entry: [n.left, n.width], more: more.getBoundingClientRect().left } })()`)
const openList = async (a: RealApp, z: string): Promise<Box> => {
  await a.clickEl(`() => true`, `${zone(z)} .bs-tool-picker__more`)
  await a.sleep(500)
  return a.js<Box>(`(() => { const l = document.querySelector('.bs-tool-picker__list'); return { left: l.offsetLeft, width: l.offsetWidth } })()`)
}
const listOpen = (a: RealApp): Promise<boolean> => a.js<boolean>(`document.querySelector('.bs-tool-picker__list') !== null`)
const active = (a: RealApp, z: string): Promise<boolean> => a.js<boolean>(`document.querySelector('${zone(z)} .bs-tool-picker--active') !== null`)
const same = (x: number, y: number): boolean => Math.abs(x - y) <= 0.5

// a click on the empty area right of the triangle (the point itself is hit-tested: it must be the picker's, not a button)
const clickSpare = async (a: RealApp, z: string): Promise<string> => {
  const hit = await a.js<string>(`(() => { const p = document.querySelector('${zone(z)} .bs-tool-picker'), m = p.querySelector('.bs-tool-picker__more').getBoundingClientRect(), b = p.getBoundingClientRect()
    if (b.right - m.right < 6) return 'no spare'
    const e = document.elementFromPoint((m.right + 4 + b.right) / 2, b.top + b.height / 2); if (!p.contains(e) || e.closest('button')) return 'hit ' + e.className; e.click(); return 'ok' })()`)
  await a.sleep(500)
  return hit
}

async function picker(a: RealApp, z: string, choices: string[]): Promise<void> {
  const states: State[] = []
  const lists: Box[] = []
  for (const id of choices) {
    await openList(a, z)
    await a.clickEl(`() => true`, `.bs-tool-picker__list [data-tool-row="${id}"]`)
    await a.sleep(900)
    const s = await measure(a, z)
    states.push(s)
    lists.push(await openList(a, z))
    if (SHOTS) await a.shot(path.join(SHOTS, `${z}-${id}-open.png`))
    await a.js(`(document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
    await a.sleep(400)
    if (SHOTS) await a.shot(path.join(SHOTS, `${z}-${id}.png`))
  }
  lines.push(`  ${z}: ${states.map((s, i) => `${s.word} gap ${s.gap.toFixed(1)} picker ${s.picker[1].toFixed(1)} entry ${s.entry[1].toFixed(1)} list ${lists[i].left}+${lists[i].width}`).join('; ')}`)
  check(states.every((s) => s.gap >= 3 && s.gap <= 6), `R-4 ${z}: the triangle sits about 4 px after every word`, states.map((s) => `${s.word} ${s.gap.toFixed(1)}`).join())
  check(states.every((s) => same(s.picker[0], states[0].picker[0]) && same(s.picker[1], states[0].picker[1]) && same(s.quantify, states[0].quantify)), `R-4 ${z}: the picker keeps its width and what stands beside it does not move`, states.map((s) => [s.picker, s.quantify]))
  check(lists.every((l, i) => same(l.left, lists[0].left) && same(l.width, lists[0].width) && Math.abs(l.left - states[i].entry[0]) <= 1), `R-4 ${z}: the list opens at the word's left, one width for every choice`, lists)
  check(states.every((s) => lists[0].width >= s.entry[1] - 0.5 && s.more <= s.picker[0] + s.picker[1]), `R-4 ${z}: the word's area is no wider than the list, the triangle inside the picker`, states)
  const problems = await drawnTextProblems(a, `${zone(z)} .bs-tool-picker`)
  check(problems.length === 0, `R-4 ${z}: text reads and is not cut off`, problems.join('; '))
  // the spare area (the shortest word leaves it) does what the prefix does: a quick click, on and off
  const shortest = choices[states.map((s) => s.entry[1]).indexOf(Math.min(...states.map((s) => s.entry[1])))]
  await openList(a, z)
  await a.clickEl(`() => true`, `.bs-tool-picker__list [data-tool-row="${shortest}"]`)
  await a.sleep(900)
  const was = await active(a, z)
  const hit = await clickSpare(a, z)
  check(hit === 'ok' && (await active(a, z)) !== was && !(await listOpen(a)), `R-4 ${z}: a click on the spare area switches the tool, no list`, hit)
  await a.js(`document.querySelector('${zone(z)} .bs-tool-picker__prefix').click()`)
  await a.sleep(500)
  check((await active(a, z)) === was, `R-4 ${z}: and the prefix switches it back`)
}

const FOOTER = `[...document.querySelectorAll('.bs-delete-crop-modal-actions button')].map((b) => b.textContent.trim() + (b.classList.contains('bs-btn--primary') ? '*' : '')).join('|')`
const footer = async (a: RealApp): Promise<string> => {
  await a.waitFor(`document.querySelector('.bs-tutorial-flow-list') !== null`, 5000)
  return a.js<string>(FOOTER)
}
const cancel = async (a: RealApp): Promise<void> => {
  await a.clickEl(`(b) => b.textContent.trim() === 'Cancel'`, '.bs-delete-crop-modal-actions button')
  await a.waitFor(`document.querySelector('.bs-tutorial-flow-list') === null`, 4000)
}
const startFromSettings = async (a: RealApp, id: string): Promise<void> => {
  await showSettingsPage(a, 'Tutorials')
  await a.clickEl(`() => true`, `[data-settings-row="tour-${id}"] button`)
}
const session = (a: RealApp): Promise<{ flow?: string; allTours?: boolean; step?: number } | null> => a.js(`window.api.library.getStatus().then((s) => s?.tutorial ?? null)`)
const kicker = (a: RealApp, text: string): Promise<boolean> => a.waitFor(`(document.querySelector('.bs-tutorial-card-kicker')?.textContent ?? '') === ${JSON.stringify(text)}`, 40000)

async function phase1(): Promise<void> {
  prepareRealApp(path.join(root, 'ud-normal'))
  await app.whenReady()
  const a = await launchRealApp(root)
  await a.size(1280, 800)
  await a.clickEl(`b => b.getAttribute('data-tutorial') === 'tab-uploadAndLabel' || (b.textContent || '').trim() === 'Prepare'`)
  await a.sleep(700)
  await a.js(`(() => { const e = document.querySelector('[data-tree-name="Actin loading control.png"] .bs-tree-name') || document.querySelector('[data-tree-name="Actin loading control.png"]'); if (e) e.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })) })()`)
  check(await a.waitFor(`document.querySelector('[data-tutorial="crop-tool"] .bs-tool-picker__more') !== null`, 15000), 'an image is open')
  await a.sleep(1500)
  await picker(a, 'crop-tool', ['twoLineRect', 'lineCrop', 'rectangle'])
  await picker(a, 'mw-marker', ['mwMark', 'mwLadder'])
  await a.js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
  await a.clickEl(`() => true`, '[data-tutorial="quantify"]')
  await a.sleep(900)
  await picker(a, 'quant-region', ['lineCrop', 'rectangle', 'twoLineRect'])
  await a.clickEl(`() => true`, '[data-tutorial="quantify"]')
  await a.sleep(600)

  await a.clickEl(`(b) => b.getAttribute('title') === 'A guided tour on a sample library of made-up blots'`, 'button')
  check((await footer(a)) === 'Cancel|Start all*', 'R-1: from the title bar `?` the question is unchanged', await footer(a))
  await cancel(a)
  await showSettingsPage(a, 'Tutorials')
  await a.js(`(() => { const s = document.querySelector('[data-settings-row="tour-${TUTORIAL_FLOWS[0].id}"] select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, '2'); s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
  await startFromSettings(a, TUTORIAL_FLOWS[0].id)
  check((await footer(a)) === 'Start all|Cancel|Start*', 'R-1: from Settings `Start` the primary is `Start`, `Start all` an ordinary button left of `Cancel` (BTN-4)', await footer(a))
  await closeSettings(a)
  if (SHOTS) await a.shot(path.join(SHOTS, 'start-question.png'))
  await a.clickEl(`(b) => b.textContent.trim() === 'Start'`, '.bs-delete-crop-modal-actions button')
  check(await kicker(a, `Step 3 of ${TUTORIAL_FLOWS[0].steps.length}`), 'R-1: `Start` starts The basics at its `Start at` step', await session(a))
  check((await session(a))?.allTours !== true, 'R-1: and not as `Start all`', await session(a))
}

async function phase2(): Promise<void> {
  prepareRealApp(path.join(root, 'ud-normal'))
  await app.whenReady()
  const a = await launchRealApp(root)
  await a.size(1280, 800)
  const flow = TUTORIAL_FLOWS.find((f) => f.id === 'drawing')!
  await startFromSettings(a, flow.id)
  check((await footer(a)) === 'Start all|Cancel|Start*', 'R-1: the same for another tour', await footer(a))
  a.win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' })
  a.win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' })
  check(await kicker(a, `Step 1 of ${flow.steps.length}`), 'R-1: Enter starts the marked tour', await session(a))
  const s = await session(a)
  check(s?.flow === flow.id && s.allTours !== true, 'R-1: that tour, not `Start all`', s)
  // Settings is not reachable inside a tour; its own picker is the card's `Choose a different tour`
  await a.clickEl(`(b) => b.textContent.trim() === 'Choose a different tour'`, '.bs-tutorial-actions button')
  const inside = await footer(a)
  check(inside === 'Cancel|Start all*', 'R-1: from inside a running tour the question is unchanged', inside)
}

async function child(): Promise<void> {
  try {
    await (phase === '1' ? phase1 : phase2)()
  } catch (error) {
    check(false, `phase ${phase} failed`, error instanceof Error ? (error.stack ?? error.message) : String(error))
  }
  fs.writeFileSync(process.env['BS347_OUT'] ?? '', lines.join('\n') + '\n')
  app.exit(0)
}

async function parent(): Promise<void> {
  const problem = buildProblem()
  if (problem) return check(false, problem)
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-347-picker-'))
  try {
    for (const p of ['1', '2']) {
      // each phase its own fresh library: phase 1 leaves a tutorial running
      const own = path.join(folder, `p${p}`)
      fs.mkdirSync(own)
      await buildFixture(own)
      const out = path.join(folder, `phase-${p}.txt`)
      const env: NodeJS.ProcessEnv = { ...process.env, BS347_PHASE: p, BS347_ROOT: own, BS347_OUT: out }
      delete env['ELECTRON_RUN_AS_NODE']
      const run = spawnSync(process.execPath, [process.argv[1]], { env, cwd: path.resolve('.'), windowsHide: true, timeout: 130000, stdio: 'ignore' })
      lines.push(` phase ${p}`)
      if (fs.existsSync(out)) {
        const text = fs.readFileSync(out, 'utf8').trimEnd()
        lines.push(text)
        failures += text.split('\n').filter((l) => l.startsWith('  FAIL')).length
      } else check(false, `phase ${p} wrote no result (exit ${run.status})`)
    }
  } finally {
    try {
      fs.rmSync(folder, { recursive: true, force: true })
    } catch {
      // a lock on the temp folder: it is in the OS temp folder
    }
  }
}

app.on('window-all-closed', () => undefined)
if (phase) void child()
else {
  void app.whenReady().then(async () => {
    try {
      await parent()
    } catch (error) {
      check(false, 'the run failed', error instanceof Error ? (error.stack ?? error.message) : String(error))
    }
    console.log(lines.join('\n'))
    console.log(failures === 0 ? 'verify-picker-word: all checks passed' : `verify-picker-word: ${failures} FAILED`)
    app.exit(failures === 0 ? 0 : 1)
  })
}
