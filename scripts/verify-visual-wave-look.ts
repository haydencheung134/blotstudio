// Prompt 207 (the wave's look at the drawn result) - in the REAL built app, with REAL mouse and key input, each view in its own Electron process (scripts/helpers/waveLookChild.ts):
//   - look: the map's Review with no figure open (WM-5); the keyboard shortcut list, the cards at 1280 and 900 px (CB-1..CB-4, with tags and +N) in light and in dark (after
//     the theme setting is saved and the page reloads); every drawn text is judged by the drawn-text rules (12 px, 4.5:1, inside the window, no sideways cut-off);
//   - first: each tour's FIRST action step (basics, drawing, quantify, ladder, reviewing; files is covered by verify-visual-tutorial-files): the demonstration cursor
//     mid-action with the clock frozen, one refused press with its hint, and the card away from the step's control (TU-23).
// Pictures go to qa-shots/207 (BS207_SHOTS overrides the folder). Each case is a plain Node start of the Electron child with its own temp folders.
//   npm run verify -- --lane 207 --only visual-wave-look
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import type { LookWalk } from './helpers/waveLookChild'

const SHOTS = process.env['BS207_SHOTS'] ?? path.resolve('qa-shots/207')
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
  const top = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-207-look-'))
  // the first action step of each tour (Prompt 212, TU-35: the ladder tour's Step 1 is an action step now: `Choose the ladder tool`)
  // Start all is not started here: it relaunches the app (tutorialIpc -> relaunchApplication), which ends this child; its chain is BLOCKED in the report
  const cases: { name: string; mode: 'look' | 'first'; flow: string; step: number }[] = [
    { name: 'look (map Review, shortcuts, cards, picker, light and dark)', mode: 'look', flow: '', step: 0 },
    { name: 'basics (first action step)', mode: 'first', flow: 'basics', step: 1 },
    { name: 'drawing (first action step)', mode: 'first', flow: 'drawing', step: 0 },
    { name: 'quantify (first action step)', mode: 'first', flow: 'quantify', step: 0 },
    { name: 'ladder (first action step)', mode: 'first', flow: 'ladder', step: 0 },
    { name: 'reviewing (first action step)', mode: 'first', flow: 'reviewing', step: 0 }
  ]
  const only = process.env['BS207_CASES']?.split(',') ?? null // a comma list of cases (look, or a tour id), to rerun some of them
  const selected = cases.filter((c) => !only || only.includes(c.mode === 'first' ? c.flow : c.mode))
  if (selected.length === 0) {
    console.log(`verify-visual-wave-look: no case named by BS207_CASES (${only?.join(', ')})`)
    process.exit(1)
  }
  for (const c of selected) {
    const name = c.mode === 'first' ? c.flow : c.mode
    const root = path.join(top, name)
    // the fixture writes its settings (the last library) into <root>/ud-normal, so the look cases start there; a tour starts in its own userData
    const userData = path.join(root, c.mode === 'first' ? 'ud' : 'ud-normal')
    if (c.mode === 'first') writeOpen(userData, c.flow, c.step)
    const w: LookWalk = { mode: c.mode, flow: c.flow, step: c.step, root, userData, shots: SHOTS, result: path.join(top, `${name}.json`) }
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
  console.log(failures === 0 ? 'verify-visual-wave-look: all checks passed' : `verify-visual-wave-look: ${failures} FAILED`)
  if (failures > 0) process.exit(1)
}

main()
