// Prompt 213 (spec Rev 300 TP-5, TP-6; TU-18..TU-20) - `Start all` end to end in the REAL built app, run from a plain Node parent:
//   - a real press on `Start all` in the picker; Prompt 224 (TU-53): the sample library opens in the SAME process and window (no relaunch), the first card within 4 s,
//     the window's bounds unchanged;
//   - every tour in the picker's order (The basics, Files and folders, Drawing regions, Quantification, Molecular weight ladder, Reviewing), each step by its expected
//     input (real input events; Alt held for the Alt-drags; the basics crop dragged into the merged middle cell by a REAL HTML5 drag): the step moves on by itself
//     (or by `›` on a card-only step), never jumps back, leaves the planned state in the sample, its demo starts and is stopped on the step change;
//   - `Next tour` on each finished card (same sample, no relaunch); at the end the last tour's finished card shows.
// TP-6: the whole chain at 1280 x 800; at a non-maximised 1100 x 750 The basics (from `Start all`, with the relaunch) and Drawing regions (DEFAULT, Prompt 213).
// This script is plain Node: it starts each chain's Electron child (scripts/helpers/startAllChild.ts), waits for it to end (the relaunch ends it), then waits for the
// relaunched process's result; a process past its time is stopped by its pid (only that process tree). BS_START_ALL_TOURS=<ids> runs some tours only (at 1280 x 800,
// from the first named tour; the 1100 x 750 chains run when they are named). Pictures go to qa-shots/213 (BS213_SHOTS overrides).
//   npm run verify -- --only visual-tutorial-start-all --timeout 300
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { TUTORIAL_FLOWS } from '../src/shared/tutorialSteps'
import type { StartAllChain } from './helpers/startAllChild'

const SHOTS = process.env['BS213_SHOTS'] ?? path.resolve('qa-shots/213')
const electronExe = createRequire(path.resolve('package.json'))('electron') as string
const childScript = path.join(path.dirname(process.argv[1]), 'helpers', 'startAllChild.js')
const BUDGET_MS = Number(process.env['BS213_BUDGET_S'] ?? '285') * 1000 // under the runner's --timeout 300
const t0 = Date.now()
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
function stopTree(pid: number): void {
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true })
  else {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      // already gone
    }
  }
}

// one chain: the first process, then (after a `Start all` relaunch) the relaunched one, until the result file is written or the time is up
async function runChain(c: StartAllChain, deadline: number): Promise<{ lines: string[]; failures: number }> {
  const env: NodeJS.ProcessEnv = { ...process.env, BS213_START_ALL: JSON.stringify(c) }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(electronExe, [childScript], { env, cwd: path.resolve('.'), windowsHide: true, stdio: 'ignore' })
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
  let timedOut = false
  let exitedAt = 0
  let why = ''
  const readState = (): { phase: string; pids: number[] } => {
    try {
      return JSON.parse(fs.readFileSync(c.state, 'utf8')) as { phase: string; pids: number[] }
    } catch {
      return { phase: '', pids: [] }
    }
  }
  while (!fs.existsSync(c.result) && Date.now() < deadline) {
    await Promise.race([exited, sleep(500)])
    if (child.exitCode === null && child.signalCode === null) continue
    // the first process ended without a result: after a `Start all` press the relaunched process goes on (it adds its pid to the state as it starts)
    if (exitedAt === 0) exitedAt = Date.now()
    const st = readState()
    const relaunchPid = st.pids.find((pid) => pid !== child.pid)
    // (the state file is read while the child may be writing it: an unreadable read is not a phase, only the pids decide)
    if (st.phase === 'picker' && relaunchPid === undefined && Date.now() - exitedAt > 5000) {
      why = 'the first process ended before the press'
      break
    }
    if (relaunchPid === undefined && Date.now() - exitedAt > 30000) {
      why = 'no relaunched process within 30 s'
      break
    }
    if (relaunchPid !== undefined && !alive(relaunchPid) && !fs.existsSync(c.result)) {
      await sleep(500)
      why = `the relaunched process ${relaunchPid} ended`
      break
    }
  }
  if (!fs.existsSync(c.result)) {
    timedOut = Date.now() >= deadline
    for (const pid of [child.pid ?? 0, ...readState().pids]) if (pid > 0 && alive(pid)) stopTree(pid)
  }
  const lines: string[] = fs.existsSync(c.log) ? fs.readFileSync(c.log, 'utf8').split('\n').filter((l) => l.length > 0) : []
  let failures = lines.filter((l) => l.startsWith('FAIL')).length
  if (!fs.existsSync(c.result)) {
    lines.push(`FAIL ${c.tag}: the chain made no result (${timedOut ? 'out of time' : why || 'the process ended'})`)
    failures++
  }
  return { lines, failures }
}

async function main(): Promise<void> {
  fs.mkdirSync(SHOTS, { recursive: true })
  const top = fs.mkdtempSync(path.join(os.tmpdir(), `${process.env['BS_TEMP_PREFIX'] ?? 'bs-213'}-start-all-`))
  const named = process.env['BS_START_ALL_TOURS']?.split(',').filter(Boolean) ?? null
  const order = TUTORIAL_FLOWS.map((f) => f.id)
  const chains: StartAllChain[] = []
  const chain = (name: string, tours: string[], width: number, height: number): void => {
    const root = path.join(top, name)
    const viaPicker = tours[0] === order[0]
    const userData = viaPicker ? path.join(root, 'ud-normal') : path.join(root, 'ud')
    fs.mkdirSync(userData, { recursive: true })
    if (!viaPicker) {
      // what `Start all` writes, at a later tour of the chain (the same fresh sample a `Start all` relaunch builds)
      fs.mkdirSync(path.join(userData, 'tutorial'), { recursive: true })
      fs.writeFileSync(path.join(userData, 'tutorial', 'open.json'), JSON.stringify({ step: 0, flow: tours[0], allTours: true, lastAccessedFolder: null }), 'utf8')
    }
    const tag = `${width}x${height}`
    chains.push({ name, tours, viaPicker, width, height, root, userData, state: path.join(top, `${name}.state.json`), log: path.join(top, `${name}.log`), result: path.join(top, `${name}.result.json`), shots: SHOTS, tag })
  }
  if (named) {
    const unknown = named.filter((t) => !order.includes(t))
    if (unknown.length > 0) {
      console.log(`verify-visual-tutorial-start-all: unknown tour(s) in BS_START_ALL_TOURS: ${unknown.join(', ')}`)
      process.exit(1)
    }
    const from = Math.min(...named.map((t) => order.indexOf(t)))
    const to = Math.max(...named.map((t) => order.indexOf(t)))
    chain('large', order.slice(from, to + 1), 1280, 800)
    if (named.includes('basics')) chain('small-basics', ['basics'], 1100, 750)
    if (named.includes('drawing')) chain('small-drawing', ['drawing'], 1100, 750)
  } else {
    chain('large', order, 1280, 800)
    chain('small-basics', ['basics'], 1100, 750)
    chain('small-drawing', ['drawing'], 1100, 750)
  }
  const out: string[] = []
  let failures = 0
  for (const c of chains) {
    const started = Date.now()
    const r = await runChain(c, t0 + BUDGET_MS)
    out.push(`${c.name} (${c.tours.join(', ')} at ${c.tag}${c.viaPicker ? ', from Start all' : ', from a pending Start all at ' + c.tours[0]}; ${Math.round((Date.now() - started) / 1000)} s)`, ...r.lines.map((l) => `  ${l}`))
    failures += r.failures
  }
  try {
    fs.rmSync(top, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  console.log(out.join('\n'))
  console.log(failures === 0 ? 'verify-visual-tutorial-start-all: all checks passed' : `verify-visual-tutorial-start-all: ${failures} FAILED`)
  process.exit(failures > 0 ? 1 : 0)
}

void main()
