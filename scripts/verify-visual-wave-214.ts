// Prompt 214 (the wave's look at the drawn result, TP-3, TP-6): each tour's first action step at the NON-MAXIMISED 1100 x 750 window (visual-wave-look takes the same
// pictures at 1280 x 800): the demonstration cursor mid-action (clock frozen), one refused press with its hint and the ORANGE border (TU-30, measured on the drawn card), the
// card away from the step's control (TU-23), and the card's drawn text (12 px, 4.5:1, inside the window, nothing cut off). Real built app, real input, one Electron child per tour
// (scripts/helpers/waveLookChild.ts). Pictures go to qa-shots/214 (BS214_SHOTS overrides the folder). Needs `npm run build` first.
//   npm run verify -- --lane 214 --only visual-wave-214
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import type { LookWalk } from './helpers/waveLookChild'

const SHOTS = process.env['BS214_SHOTS'] ?? path.resolve('qa-shots/214')
const electronExe = createRequire(path.resolve('package.json'))('electron') as string // the electron package exports the binary's path to plain Node
const childScript = path.join(path.dirname(process.argv[1]), 'helpers', 'waveLookChild.js')

function runChild(w: LookWalk): { checks: string[]; failures: number } {
  const env: NodeJS.ProcessEnv = { ...process.env, BS207_LOOK: JSON.stringify(w) }
  delete env.ELECTRON_RUN_AS_NODE
  const run = spawnSync(electronExe, [childScript], { env, cwd: path.resolve('.'), timeout: 280000, windowsHide: true, stdio: 'ignore' })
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

function writeOpen(userData: string, flow: string, step: number): void {
  fs.mkdirSync(path.join(userData, 'tutorial'), { recursive: true })
  fs.writeFileSync(path.join(userData, 'tutorial', 'open.json'), JSON.stringify({ step, flow, lastAccessedFolder: null }), 'utf8')
}

function main(): void {
  const log: string[] = []
  let failures = 0
  fs.mkdirSync(SHOTS, { recursive: true })
  const top = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-214-look-'))
  // the first action step of each tour (Prompt 212, TU-35: the ladder tour's Step 1 is an action step now: `Choose the ladder tool`)
  // Start all is not started here: it relaunches the app (tutorialIpc -> relaunchApplication), which ends this child; its chain is BLOCKED in the report
  const cases: { name: string; mode: 'look' | 'first'; flow: string; step: number }[] = [
    { name: 'basics (first action step, 1100 x 750)', mode: 'first', flow: 'basics', step: 1 },
    { name: 'drawing (first action step, 1100 x 750)', mode: 'first', flow: 'drawing', step: 0 },
    { name: 'quantify (first action step, 1100 x 750)', mode: 'first', flow: 'quantify', step: 0 },
    { name: 'ladder (first action step, 1100 x 750)', mode: 'first', flow: 'ladder', step: 0 },
    { name: 'reviewing (first action step, 1100 x 750)', mode: 'first', flow: 'reviewing', step: 0 }
  ]
  const only = process.env['BS214_CASES']?.split(',') ?? null // a comma list of cases (look, or a tour id), to rerun some of them
  const selected = cases.filter((c) => !only || only.includes(c.mode === 'first' ? c.flow : c.mode))
  if (selected.length === 0) {
    console.log(`verify-visual-wave-214: no case named by BS207_CASES (${only?.join(', ')})`)
    process.exit(1)
  }
  for (const c of selected) {
    const name = c.mode === 'first' ? c.flow : c.mode
    const root = path.join(top, name)
    // the fixture writes its settings (the last library) into <root>/ud-normal, so the look cases start there; a tour starts in its own userData
    const userData = path.join(root, c.mode === 'first' ? 'ud' : 'ud-normal')
    if (c.mode === 'first') writeOpen(userData, c.flow, c.step)
    const w: LookWalk = { mode: c.mode, flow: c.flow, step: c.step, size: { w: 1100, h: 750 }, root, userData, shots: SHOTS, result: path.join(top, `${name}.json`) }
    const r = runChild(w)
    log.push(c.name, ...r.checks.map((line) => `  ${line}`))
    failures += r.failures
  }
  try {
    fs.rmSync(top, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-visual-wave-214: all checks passed' : `verify-visual-wave-214: ${failures} FAILED`)
  if (failures > 0) process.exit(1)
}

main()
