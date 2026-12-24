// Prompt 204 (spec Rev 298 TU-17..TU-23) - the strict tutorial and the picker's `Start all`, in the REAL built app with REAL mouse input:
//   - basics: a refused press shows one hint line and changes nothing; the Import row and the expected drags move the tour on; the card sits away from its control;
//     the Library button is disabled and shaded with its hover title `Not during the tutorial`;
//   - drawing: opening the shape list is Step 1's done rule (no hanging step); Step 2 stays put for five seconds; the start ring shows at a drag start;
//   - ladder: the sizes step opens with the ladder panel beside the blot, not over lane 1 (TU-17);
//   - picker: the footer's one primary button is `Start all`, and every tour is listed in the picker's order.
// Each case is its own Electron process (scripts/helpers/tutorialStrictChild.ts) with its own temp userData and sample library; this script is plain Node and only
// starts them. Pictures go to qa-shots/204 (BS204_SHOTS overrides the folder).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import type { StrictWalk } from './helpers/tutorialStrictChild'

const SHOTS = process.env['BS204_SHOTS'] ?? path.resolve('qa-shots/204')
const electronExe = createRequire(path.resolve('package.json'))('electron') as string // the electron package exports the binary's path to plain Node
const childScript = path.join(path.dirname(process.argv[1]), 'helpers', 'tutorialStrictChild.js')

function runChild(w: StrictWalk): { checks: string[]; failures: number } {
  const env: NodeJS.ProcessEnv = { ...process.env, BS204_STRICT: JSON.stringify(w) }
  delete env.ELECTRON_RUN_AS_NODE
  const run = spawnSync(electronExe, [childScript], { env, cwd: path.resolve('.'), timeout: 580000, windowsHide: true, stdio: 'ignore' })
  try {
    return JSON.parse(fs.readFileSync(w.result, 'utf8')) as { checks: string[]; failures: number }
  } catch {
    // a child that was killed still left its checks so far in the log
    let soFar: string[] = []
    try {
      soFar = fs.readFileSync(`${w.result}.log`, 'utf8').split('\n').filter((l) => l.length > 0).map((l) => `  (log) ${l}`)
    } catch {
      // no log: the child never started
    }
    return { checks: [...soFar, `FAIL the child made no result (exit ${run.status ?? run.signal ?? run.error?.message ?? '?'})`], failures: 1 }
  }
}

function writeOpen(userData: string, step: number, flow: string): void {
  fs.mkdirSync(path.join(userData, 'tutorial'), { recursive: true })
  fs.writeFileSync(path.join(userData, 'tutorial', 'open.json'), JSON.stringify({ step, flow, lastAccessedFolder: null }), 'utf8')
}

function main(): void {
  const log: string[] = []
  let failures = 0
  fs.mkdirSync(SHOTS, { recursive: true })
  const top = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-204-strict-'))
  const cases: { name: string; flow: string; step: number; picker?: boolean; mode?: string }[] = [
    { name: 'picker (Start all)', flow: 'picker', step: 0, picker: true },
    { name: 'basics (strict, from Step 1)', flow: 'basics', step: 0 },
    { name: 'drawing (strict, from Step 1)', flow: 'drawing', step: 0 },
    { name: 'ladder (sizes step, beside the blot)', flow: 'ladder', step: 1 }, // Prompt 212: the sizes step is Step 2 of 4 (Prompt 220: of 5)
    { name: 'quantify (Read the numbers, card away)', flow: 'quantify', step: 6, mode: 'quant-numbers' }, // Prompt 220: Invert is step 4; Prompt 226: two copy steps, so the numbers are Step 7 of 8
    { name: 'quantify (Make a chart, card away)', flow: 'quantify', step: 7, mode: 'quant-chart' }
  ]
  const only = process.env['BS204_CASES']?.split(',') ?? null // a comma list of case modes (a tour id or quant-numbers / quant-chart), to rerun some of the cases
  const selected = cases.filter((x) => !only || only.includes(x.mode ?? x.flow))
  if (selected.length === 0) {
    console.log(`verify-visual-tutorial-strict: no case named by BS204_CASES (${only?.join(', ')})`)
    process.exit(1)
  }
  for (const c of selected) {
    const root = path.join(top, c.flow)
    const userData = c.picker ? path.join(root, 'ud-normal') : path.join(root, 'ud')
    if (!c.picker) writeOpen(userData, c.step, c.flow)
    const w: StrictWalk = { flow: c.flow, mode: c.mode ?? c.flow, step: c.step, userData, root, shots: SHOTS, result: path.join(top, `${c.mode ?? c.flow}.json`) }
    const r = runChild(w)
    log.push(`${c.name}`, ...r.checks.map((line) => `  ${line}`))
    failures += r.failures
  }
  try {
    fs.rmSync(top, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-visual-tutorial-strict: all checks passed' : `verify-visual-tutorial-strict: ${failures} FAILED`)
  if (failures > 0) process.exit(1)
}

main()
