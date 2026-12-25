// Prompt 213 (spec Rev 300 TP-5, TP-6; TU-19) - the Electron child of scripts/verify-visual-tutorial-start-all.ts. `Start all` is tested AS IT IS.
// Prompt 224 (spec Rev 302 TU-53): `Start all` no longer relaunches: a fixture library opens, the title bar's Tutorial opens the picker, a real press on `Start all`
// opens the sample library IN THE SAME process and window (the page loads again); the test measures the time to the first card (fail above 4 s), checks the window's
// bounds and maximised state are unchanged, then walks every tour of the chain with its expected input (scripts/helpers/tourDriver.ts), `Next tour` (a real press on
// the finished card's `›`) between them, in the same sample.
// A chain may also start at a later tour (BS_START_ALL_TOURS): the parent then writes the pending start file itself, with `allTours` (what `Start all` writes).
// Every check is appended to the state's log as it is made, so a killed process still leaves its checks; the result file is written at the end.
import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './realApp'
import { buildFixture } from './qaFixture'
import { nextTour, TourDriver, walkTour, sleep } from './tourDriver'
import { TUTORIAL_FLOWS, TUTORIAL_START_ALL } from '../../src/shared/tutorialSteps'

export interface StartAllChain {
  name: string
  tours: string[] // consecutive tours in the picker's order
  viaPicker: boolean // true: the chain starts with a real press on `Start all` (the first tour is The basics); false: the parent wrote the pending start
  width: number
  height: number
  root: string
  userData: string
  state: string // the phase file
  log: string // every check, one line each, as made
  result: string
  shots: string | null
  tag: string
}
interface State {
  phase: 'picker' | 'relaunch' | 'walk'
  pids: number[]
  pressedAt?: number
}

function readState(file: string): State {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as State
  } catch {
    return { phase: 'picker', pids: [] }
  }
}
function writeState(file: string, s: State): void {
  fs.writeFileSync(file, JSON.stringify(s), 'utf8')
}

async function setSize(a: RealApp, w: number, h: number): Promise<boolean> {
  if (a.win.isMaximized()) a.win.unmaximize()
  await a.size(w, h)
  return !a.win.isMaximized() && (await a.js<number>('window.innerWidth')) === w && (await a.js<number>('window.innerHeight')) === h
}

async function childMain(c: StartAllChain): Promise<void> {
  let failures = 0
  const line = (text: string): void => fs.appendFileSync(c.log, `${text}\n`)
  const report = (ok: boolean | 'blocked', label: string): void => {
    line(`${ok === 'blocked' ? 'BLOCKED' : ok ? 'ok  ' : 'FAIL'} ${label}`)
    if (ok === false) failures++
  }
  const note = (text: string): void => line(`note ${new Date().toISOString().slice(11, 19)} ${text}`)
  const state = readState(c.state)
  state.pids.push(process.pid)
  const finish = (): void => {
    fs.writeFileSync(c.result, JSON.stringify({ failures }), 'utf8')
    app.exit(failures === 0 ? 0 : 1)
  }
  try {
    const problem = buildProblem()
    if (problem) throw new Error(problem)
    if (state.phase === 'picker' && c.viaPicker) {
      writeState(c.state, state)
      await buildFixture(c.root) // a fixture library (not the user's) in <root>/QA blot library, settings in <root>/ud-normal
      const a = await launchRealApp(c.root)
      report(await setSize(a, c.width, c.height), `${c.tag}: the window is ${c.width} x ${c.height}, not maximised`)
      const opened = await a.clickEl(`(b) => b.getAttribute('title') === 'A guided tour on a sample library of made-up blots'`, 'button')
      report(opened, `${c.tag}: the title bar ? opens the picker`)
      const btn = await a.js<{ x: number; y: number; primary: boolean } | null>(
        `(() => { const b = [...document.querySelectorAll('.bs-delete-crop-modal button')].find((x) => x.textContent === ${JSON.stringify(TUTORIAL_START_ALL)}); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, primary: b.classList.contains('bs-open-files-import') } })()`
      )
      report(btn !== null && btn.primary, `${c.tag}: TU-19: the picker's primary button is \`Start all\``)
      if (!btn) return finish()
      if (c.shots) await a.shot(path.join(c.shots, `picker-start-all-${c.tag}.png`))
      // Prompt 224 (spec Rev 302 TU-53): the press opens the sample IN THIS PROCESS and window (no relaunch): the page loads again and the first card shows
      const before = { bounds: a.win.getBounds(), max: a.win.isMaximized() }
      writeState(c.state, { ...state, phase: 'walk', pressedAt: Date.now() })
      note(`${c.tag}: pressing Start all (pid ${process.pid})`)
      const wc = a.win.webContents
      const pressedAt = Date.now()
      wc.sendInputEvent({ type: 'mouseMove', x: Math.round(btn.x), y: Math.round(btn.y) })
      await sleep(120)
      wc.sendInputEvent({ type: 'mouseDown', x: Math.round(btn.x), y: Math.round(btn.y), button: 'left', clickCount: 1 })
      await sleep(60)
      wc.sendInputEvent({ type: 'mouseUp', x: Math.round(btn.x), y: Math.round(btn.y), button: 'left', clickCount: 1 })
      let firstCardMs = -1
      while (Date.now() - pressedAt < 20000) {
        const kicker = await a.js<string>(`document.querySelector('.bs-tutorial-card-kicker')?.textContent ?? ''`).catch(() => '')
        if (/^Step 1 of/.test(kicker)) {
          firstCardMs = Date.now() - pressedAt
          break
        }
        await sleep(50)
      }
      report(firstCardMs >= 0 && firstCardMs <= 4000, `${c.tag}: TU-53: \`Start all\` opens the tutorial in this window without a relaunch (same pid ${process.pid}); the first card shows ${firstCardMs} ms after the press (fail above 4 s)`)
      const after = { bounds: a.win.getBounds(), max: a.win.isMaximized() }
      report(JSON.stringify(after) === JSON.stringify(before), `${c.tag}: TU-53: the window keeps its size, place and maximised state (${JSON.stringify(before)} -> ${JSON.stringify(after)})`)
      await walkChain(a, c, report, note, () => failures)
      return finish()
    }
    // the walk of a chain the parent started with the pending start file (the app's launch flow opens it)
    writeState(c.state, { ...state, phase: 'walk' })
    app.on('will-quit', () => note(`${c.tag}: will-quit in pid ${process.pid}`))
    const a = await launchRealApp(c.root)
    report(await setSize(a, c.width, c.height), `${c.tag}: the window is ${c.width} x ${c.height}, not maximised`)
    await walkChain(a, c, report, note, () => failures)
  } catch (error) {
    report(false, `${c.tag}: the run failed: ${error instanceof Error ? error.stack : String(error)}`)
  }
  finish()
}

// every tour of the chain, `Next tour` between them, in the same sample
async function walkChain(a: RealApp, c: StartAllChain, report: (ok: boolean | 'blocked', label: string) => void, note: (text: string) => void, failuresNow: () => number): Promise<void> {
  {
    const d = new TourDriver(a, report, { userData: c.userData, shots: c.shots, tag: c.tag, note })
    const s = await d.status()
    report(
      s?.tutorial?.allTours === true && s.tutorial.flow === c.tours[0] && (s.currentPath ?? '').toLowerCase().startsWith(path.join(c.userData, 'tutorial').toLowerCase()),
      `${c.tag}: the app opened the tutorial's sample library with a \`Start all\` session at ${c.tours[0]} (${JSON.stringify(s?.tutorial?.flow)}, allTours ${String(s?.tutorial?.allTours)})`
    )
    const lastOverall = TUTORIAL_FLOWS[TUTORIAL_FLOWS.length - 1].id
    for (let i = 0; i < c.tours.length; i++) {
      const tour = c.tours[i]
      const before = failuresNow()
      await walkTour(d, tour, { chain: true, lastShot: c.shots !== null })
      if (failuresNow() > before && !(await a.js<boolean>(`(document.querySelector('.bs-tutorial-card-title')?.textContent ?? '').startsWith('You finished')`))) {
        report(false, `${c.tag}: the chain stops at ${tour} (the tour did not finish)`)
        break
      }
      if (i + 1 < c.tours.length) {
        if (!(await nextTour(d, tour))) break
      } else if (tour === lastOverall) {
        // Prompt 311 (TU-R1): the last tour is now `Review a figure`, so the expected card follows the tour list instead of naming `Reviewing`
        const lastTitle = `You finished ${TUTORIAL_FLOWS[TUTORIAL_FLOWS.length - 1].title}`
        const endTitle = await a.js<string>(`document.querySelector('.bs-tutorial-card-title')?.textContent ?? ''`)
        report(endTitle === lastTitle, `${c.tag}: the walk ends on the last tour's finished card (\`${lastTitle}\`; shown ${JSON.stringify(endTitle)})`)
        if (c.shots) await a.shot(path.join(c.shots, `start-all-end-${c.tag}.png`))
      }
    }
  }
}

const env = process.env['BS213_START_ALL']
if (env) {
  const c = JSON.parse(env) as StartAllChain
  prepareRealApp(c.userData)
  void app.whenReady().then(() => childMain(c))
}
