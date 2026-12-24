// Prompt 200 - the Electron child of scripts/verify-tutorial-walk.ts: the picker, or one tour, in the REAL built app, in its own process and temp userData.
// The parent (plain Node) starts this file with the electron binary and the BS200_WALK environment (a JSON `Walk`), and reads the result file it writes.
// Prompt 213 (TP-5, TU-18): a tour is no longer started step by step with no input: the tour starts at its first step (the pending start file, as a picker row
// writes it) and every step is walked with its EXPECTED input through scripts/helpers/tourDriver.ts (the driver of verify-visual-tutorial-start-all), so a
// step's result, its planned replacement and the next step's start are those a user gets.
import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './realApp'
import { buildFixture } from './qaFixture'
import { TourDriver, walkTour } from './tourDriver'
import { TUTORIAL_FLOWS } from '../../src/shared/tutorialSteps'

export interface Walk {
  mode: 'picker' | 'tour'
  flow: string
  root: string
  userData: string
  result: string
  shots: string
}

function record(checks: string[], counter: { failures: number }, cond: unknown, label: string): void {
  checks.push(`${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) counter.failures++
}

async function picker(a: RealApp, w: Walk, checks: string[], counter: { failures: number }): Promise<void> {
  const opened = await a.clickEl(`(b) => b.getAttribute('title') === 'A guided tour on a sample library of made-up blots'`, 'button')
  record(checks, counter, opened, 'the title bar `?` opens the start modal (K-3: the one tutorial button)')
  const rows = await a.waitFor(`document.querySelectorAll('.bs-tutorial-flow-list li').length === ${TUTORIAL_FLOWS.length}`, 8000)
  record(checks, counter, rows, `the tour list has ${TUTORIAL_FLOWS.length} rows`)
  const titles = await a.js<string[]>(`[...document.querySelectorAll('.bs-tutorial-flow-list li strong')].map((s) => s.textContent ?? '')`)
  const want = TUTORIAL_FLOWS.map((f) => f.title)
  record(checks, counter, JSON.stringify(titles) === JSON.stringify(want), `the rows are in the picker's order (${titles.join(' / ')})`)
  const optional = await a.js<string>(`[...document.querySelectorAll('.bs-tutorial-flow-list li')].filter((li) => li.querySelector('.bs-tutorial-flow-optional')).map((li) => li.querySelector('strong')?.textContent ?? '').join('|')`)
  // Prompt 212 (TU-35): no tour is marked optional (the ladder tour was until then)
  const wantOptional = TUTORIAL_FLOWS.filter((f) => f.optional).map((f) => f.title).join('|')
  record(checks, counter, optional === wantOptional && optional === '', `no tour is marked \`optional\` (${optional || 'none'})`)
  const counts = await a.js<string[]>(`[...document.querySelectorAll('.bs-tutorial-flow-count')].map((s) => s.textContent ?? '')`)
  record(checks, counter, JSON.stringify(counts) === JSON.stringify(TUTORIAL_FLOWS.map((f) => (f.steps.length === 1 ? '1 step' : `${f.steps.length} steps`))), `each row shows its step count (${counts.join(', ')})`)
  await a.sleep(300)
  await a.shot(path.join(w.shots, 'picker.png'))
}

async function childMain(w: Walk): Promise<void> {
  const checks: string[] = []
  const counter = { failures: 0 }
  const report = (ok: boolean | 'blocked', label: string): void => record(checks, counter, ok !== false, `${ok === 'blocked' ? 'BLOCKED ' : ''}${label}`)
  try {
    const problem = buildProblem()
    if (problem) throw new Error(problem)
    if (w.mode === 'picker') await buildFixture(w.root) // a library and settings in <root>/ud-normal (the userData of this process)
    const a = await launchRealApp(w.root)
    if (a.win.isMaximized()) a.win.unmaximize()
    await a.size(1280, 800)
    if (w.mode === 'picker') await picker(a, w, checks, counter)
    else await walkTour(new TourDriver(a, report, { userData: w.userData, shots: null, tag: 'walk' }), w.flow, { chain: false, lastShot: false })
  } catch (error) {
    checks.push(`FAIL the run failed: ${error instanceof Error ? error.message : String(error)}`)
    counter.failures++
  }
  fs.writeFileSync(w.result, JSON.stringify({ checks, failures: counter.failures }), 'utf8')
  app.exit(counter.failures === 0 ? 0 : 1)
}

const env = process.env['BS200_WALK']
if (env) {
  const w = JSON.parse(env) as Walk
  prepareRealApp(w.userData)
  void app.whenReady().then(() => childMain(w))
}
