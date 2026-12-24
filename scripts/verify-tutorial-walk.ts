// Prompt 200 (spec Rev 297 TU-12..TU-14) - the tutorial's tours in the REAL built app: the picker, and every tour.
// Prompt 213 (spec Rev 300 TP-5, TU-18): STRICT input. Each tour starts at its first step (a pending start file, as a picker row writes it) and every step is
// walked with its expected input (real input events; Alt-drags; the basics crop by a real HTML5 drag), by the driver of verify-visual-tutorial-start-all
// (scripts/helpers/tourDriver.ts): the card shows `Step n of N` and the step's title, the control is ringed, the demo starts, the step moves on by itself (or by
// `›` on a card-only step) and never back, the planned state is in the sample, and the tour ends on its finished card. Steps are no longer started alone.
//   - the picker: `Tutorial` opens the tour list in the picker's order, no tour marked `optional` (Prompt 212), each row's step count.
// Each case is its own Electron process (scripts/helpers/tutorialWalkChild.ts, with its own temp userData and sample library); this script is plain Node and only
// starts them, so the test runs with its own temp folders and never the user's library. Pictures go to qa-shots/200 (BS200_SHOTS overrides the folder).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { TUTORIAL_FLOWS } from '../src/shared/tutorialSteps'
import type { Walk } from './helpers/tutorialWalkChild'

const SHOTS = process.env['BS200_SHOTS'] ?? path.resolve('qa-shots/200')
const electronExe = createRequire(path.resolve('package.json'))('electron') as string // the electron package exports the binary's path to plain Node
const childScript = path.join(path.dirname(process.argv[1]), 'helpers', 'tutorialWalkChild.js')

function runChild(w: Walk): { checks: string[]; failures: number } {
  const env: NodeJS.ProcessEnv = { ...process.env, BS200_WALK: JSON.stringify(w) }
  delete env.ELECTRON_RUN_AS_NODE
  const run = spawnSync(electronExe, [childScript], { env, cwd: path.resolve('.'), timeout: 150000, windowsHide: true, stdio: 'ignore' })
  try {
    return JSON.parse(fs.readFileSync(w.result, 'utf8')) as { checks: string[]; failures: number }
  } catch {
    return { checks: [`FAIL the child made no result (exit ${run.status ?? run.signal ?? run.error?.message ?? '?'})`], failures: 1 }
  }
}

// a tour started from its first step, as a picker row starts it (a pending start file; no `Start all`)
function writeOpen(userData: string, flow: string): void {
  fs.mkdirSync(path.join(userData, 'tutorial'), { recursive: true })
  fs.writeFileSync(path.join(userData, 'tutorial', 'open.json'), JSON.stringify({ step: 0, flow, lastAccessedFolder: null }), 'utf8')
}

function main(): void {
  const log: string[] = []
  let failures = 0
  fs.mkdirSync(SHOTS, { recursive: true })
  const top = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-200-walk-'))
  // Prompt 204: BS200_TOURS (a comma list of tour ids) runs some tours only, so one run fits the tool's time limit; the picker runs with every tour
  const only = process.env['BS200_TOURS']?.split(',') ?? null
  if (!only) {
    // the picker: a fixture library open, the title bar's `Tutorial` (the child builds the fixture in its own temp folder)
    const pickerRoot = path.join(top, 'picker')
    const picker: Walk = { mode: 'picker', flow: 'basics', root: pickerRoot, userData: path.join(pickerRoot, 'ud-normal'), shots: SHOTS, result: path.join(top, 'picker.json') }
    const pr = runChild(picker)
    log.push('picker', ...pr.checks.map((c) => `  ${c}`))
    failures += pr.failures
  }
  // Prompt 213: each tour alone, from its first step, every step by its expected input (strict); Prompt 201's quantification Alt-drag case is part of its tour now
  for (const flow of TUTORIAL_FLOWS.filter((f) => !only || only.includes(f.id))) {
    const dir = path.join(top, flow.id)
    const w: Walk = { mode: 'tour', flow: flow.id, root: dir, userData: path.join(dir, 'ud'), shots: SHOTS, result: path.join(top, `${flow.id}.json`) }
    writeOpen(w.userData, flow.id)
    const r = runChild(w)
    log.push(`${flow.id} (${flow.steps.length} steps, strict input)`, ...r.checks.map((c) => `  ${c}`))
    failures += r.failures
  }
  try {
    fs.rmSync(top, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-tutorial-walk: all checks passed' : `verify-tutorial-walk: ${failures} FAILED`)
  if (failures > 0) process.exit(1)
}

main()
