// Prompt 322 (spec Rev 343 MO-1) - the shared pointer-motion loop (src/renderer/src/components/illustration/usePointerMotion.ts) on the welcome page's illustrations, in the
// REAL built app on a synthetic library. Every frame (requestAnimationFrame) the Prepare card's motion attribute and the box / transform of its crop box are recorded while
// real pointer events (sendInputEvent) are sent:
//   1. Motion full, the pointer MOVING inside the card: the attribute is `moving` and the crop box animates (its transform changes from frame to frame);
//   2. the pointer STOPS inside the card: after about 400 ms the loop is `settling`, the running cycle finishes, and the picture is at rest (the rest box, no transform) when
//      the attribute goes - no jump between two frames, and within one cycle (3 x --bs-dur-illustration = 1.26 s) plus a margin;
//   3. the pointer LEAVES the card while moving: settling at once, then at rest the same way;
//   4. the four cards all loop while the pointer moves inside each (Prepare, Assemble, Gallery, Finish);
//   5. Motion Off and Motion Reduced (Settings > Appearance): moving inside changes no transform and sets no attribute;
//   6. the source: one hook shared through an export (for the Assemble landing, Prompt 323), no polling (no setInterval, no animation-frame loop), one timeout armed by a move,
//      the loops use --bs-dur-illustration and transform / opacity only, and the Reduced / Off / prefers-reduced-motion rules switch them off.
// Needs `npm run build` first.
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, launchRealApp, prepareRealApp, showSettingsPage, type RealApp } from './helpers/realApp'

const lines: string[] = []
let failures = 0
function check(cond: boolean, label: string, detail = ''): void {
  lines.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${!cond && detail ? `: ${detail}` : ''}`)
  if (!cond) failures++
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-322-motion-'))
prepareRealApp(path.join(root, 'ud-normal'))

const CYCLE_MS = 1260
const IDLE_MS = 400
interface Sample { t: number; attr: string | null; box: number[]; tf: string }
const PARTS: Record<string, string> = { uploadAndLabel: '.bs-wp-crop', myFigures: '.bs-wp-drop--1', gallery: '.bs-wp-lift', finish: '.bs-wp-finish-icon' }

async function cardPoint(a: RealApp, card: string, dx = 0): Promise<{ x: number; y: number }> {
  return a.js<{ x: number; y: number }>(`(() => { const r = document.querySelector('[data-welcome-card="${card}"]').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2 + ${dx}), y: Math.round(r.top + r.height * 0.6) } })()`)
}
async function startSampling(a: RealApp, card: string, ms: number): Promise<void> {
  await a.js(`(() => {
    window.__bs322 = []
    const card = document.querySelector('[data-welcome-card="${card}"]'); const part = card.querySelector(${JSON.stringify(PARTS[card])})
    const t0 = performance.now()
    const tick = () => {
      const r = part.getBoundingClientRect()
      window.__bs322.push({ t: performance.now(), attr: card.getAttribute('data-illustration-motion'), box: [r.left, r.top, r.width, r.height], tf: getComputedStyle(part).transform })
      if (performance.now() - t0 < ${ms}) requestAnimationFrame(tick)
    }
    tick()
  })()`)
}
const samples = (a: RealApp): Promise<Sample[]> => a.js<Sample[]>('window.__bs322')
const now = (a: RealApp): Promise<number> => a.js<number>('performance.now()')
const move = (a: RealApp, x: number, y: number): void => a.win.webContents.sendInputEvent({ type: 'mouseMove', x, y })
async function wiggle(a: RealApp, card: string, ms: number): Promise<number> {
  const p = await cardPoint(a, card)
  const end = Date.now() + ms
  let k = 0
  while (Date.now() < end) {
    move(a, p.x + (k % 2 === 0 ? 6 : -6), p.y + (k % 3) * 3)
    k++
    await a.sleep(70)
  }
  return now(a)
}
const dist = (p: number[], q: number[]): number => Math.max(...p.map((v, i) => Math.abs(v - q[i])))
const isRest = (tf: string): boolean => tf === 'none' || tf === 'matrix(1, 0, 0, 1, 0, 0)'
async function outside(a: RealApp): Promise<void> {
  move(a, 150, 300) // the navigator, outside every card
  await a.sleep(CYCLE_MS + 500)
}

async function stopThenRest(a: RealApp, label: string, leave: boolean): Promise<void> {
  await outside(a)
  const restBox = (await a.js<number[]>(`(() => { const r = document.querySelector('[data-welcome-card="uploadAndLabel"] .bs-wp-crop').getBoundingClientRect(); return [r.left, r.top, r.width, r.height] })()`))
  await startSampling(a, 'uploadAndLabel', 1500 + IDLE_MS + CYCLE_MS + 1200)
  const lastMove = await wiggle(a, 'uploadAndLabel', 1500)
  if (leave) move(a, 150, 300)
  const stopAt = await now(a)
  await a.sleep(IDLE_MS + CYCLE_MS + 1300)
  const s = await samples(a)
  const during = s.filter((x) => x.t < lastMove - 100)
  const moving = during.filter((x) => x.attr === 'moving')
  check(moving.length > 10 && new Set(moving.map((x) => x.tf)).size >= 5, `${label}: while the pointer moves inside, the loop runs (\`moving\`, ${new Set(moving.map((x) => x.tf)).size} different transforms)`)
  const firstSettle = s.find((x) => x.attr === 'settling' && x.t > lastMove - 50)
  const settleDelay = firstSettle ? firstSettle.t - (leave ? stopAt : lastMove) : -1
  if (leave) check(firstSettle !== undefined && settleDelay <= 150, `${label}: leaving the card starts settling at once (${Math.round(settleDelay)} ms)`)
  else check(firstSettle !== undefined && settleDelay >= IDLE_MS - 120 && settleDelay <= IDLE_MS + 400, `${label}: the pointer still for about ${IDLE_MS} ms starts settling (${Math.round(settleDelay)} ms)`)
  const restIdx = s.findIndex((x, i) => i > 0 && x.attr === null && s[i - 1].attr === 'settling')
  const restAt = restIdx > 0 ? s[restIdx].t - (firstSettle?.t ?? 0) : -1
  check(restIdx > 0 && restAt <= CYCLE_MS + 300, `${label}: the running cycle finishes and the loop stops within one cycle (${Math.round(restAt)} ms after settling began)`)
  if (restIdx > 0) {
    const last = s[restIdx - 1]
    check(dist(last.box, restBox) <= 1.5 && dist(s[restIdx].box, restBox) <= 0.5 && isRest(s[s.length - 1].tf), `${label}: it settles in the rest state, no jump when the loop stops (last moving frame ${dist(last.box, restBox).toFixed(2)} px from rest)`)
  }
  let jump = 0
  for (let i = 1; i < s.length; i++) jump = Math.max(jump, dist(s[i].box, s[i - 1].box))
  check(jump <= 3, `${label}: no frame-to-frame jump anywhere (largest step ${jump.toFixed(2)} px)`)
  check(s.slice(-5).every((x) => x.attr === null && isRest(x.tf)), `${label}: at rest afterwards, nothing animates (no idle loop)`)
}

async function setMotion(a: RealApp, label: 'Off' | 'Reduced' | 'Follow Windows'): Promise<void> {
  await showSettingsPage(a, 'Appearance')
  await a.clickEl(`(l) => (l.textContent || '').trim() === ${JSON.stringify(label)}`, '[data-settings-row="motion"] label')
  a.win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
  a.win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
  await a.waitFor(`document.querySelector('.bs-settings-modal') === null`, 3000)
  await a.sleep(300)
}

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) return check(false, `the real app can be started: ${problem}`)
  await buildFixture(root)
  const a = await launchRealApp(root)
  await a.size(1600, 900)
  check(await a.waitFor(`(() => { const e = document.querySelector('[data-testid="welcome-page"]'); return !!e && e.offsetParent !== null })()`, 10000), 'the welcome page shows in Prepare')
  await a.sleep(600)
  check((await a.js<string>('document.documentElement.dataset.motion')) === 'full', 'the app runs with full motion')
  check(await a.js<boolean>(`[...document.querySelectorAll('[data-welcome-card]')].every((c) => c.classList.contains('bs-illustration-frame') && !c.hasAttribute('data-illustration-motion'))`), 'every card is a motion frame, at rest before any pointer move')

  lines.push(' 1-2. moving, then still inside the card')
  await stopThenRest(a, 'Motion full, pointer stops', false)
  lines.push(' 3. moving, then leaving the card')
  await stopThenRest(a, 'Motion full, pointer leaves', true)

  lines.push(' 4. the four cards')
  for (const card of Object.keys(PARTS)) {
    await outside(a)
    await startSampling(a, card, 1300)
    await wiggle(a, card, 1200)
    const s = await samples(a)
    check(s.some((x) => x.attr === 'moving') && new Set(s.map((x) => x.tf)).size >= 4, `the ${card} card loops while the pointer moves inside it (${new Set(s.map((x) => x.tf)).size} transforms)`)
  }

  lines.push(' 5. Motion Off and Reduced')
  for (const label of ['Off', 'Reduced'] as const) {
    await outside(a)
    await setMotion(a, label)
    await startSampling(a, 'uploadAndLabel', 1300)
    await wiggle(a, 'uploadAndLabel', 1200)
    const s = await samples(a)
    check(s.length > 10 && s.every((x) => x.attr === null && isRest(x.tf)) && s.every((x) => dist(x.box, s[0].box) < 0.01), `Motion ${label}: moving inside changes no transform and starts no loop`)
  }
  await setMotion(a, 'Follow Windows')
  a.win.destroy()
}

function sourceChecks(): void {
  lines.push(' 6. the source')
  const hook = fs.readFileSync('src/renderer/src/components/illustration/usePointerMotion.ts', 'utf8')
  const code = hook.replace(/\/\/.*$/gm, '')
  check(/export function usePointerMotion\(/.test(hook) && /export const POINTER_MOTION_IDLE_MS = 400/.test(hook), 'one exported hook, usePointerMotion, with the 400 ms DEFAULT')
  check(!/setInterval|requestAnimationFrame/.test(code) && (code.match(/setTimeout\(/g) ?? []).length === 1 && /onPointerMove = useCallback\([\s\S]*?setTimeout\(/.test(code), 'no polling: no interval or frame loop; the one timeout is armed by a pointer move')
  check(/pointerMotionAllowed\(\)/.test(code) && /dataset\.motion === 'full' && !motionReduced\(\)/.test(code), 'only full motion starts a loop (Settings Motion; prefers-reduced-motion through motionReduced())')
  check(/animationiteration|onAnimationIteration/.test(code) && /stateRef\.current === 'settling'/.test(code), 'the loop stops only at the end of a cycle (animationiteration while settling)')
  const pageSrc = fs.readFileSync('src/renderer/src/components/welcome/WelcomePage.tsx', 'utf8')
  check(/usePointerMotion\(\)/.test(pageSrc) && /bs-illustration-frame/.test(pageSrc), 'the welcome page uses the shared hook on each card')
  const css = fs.readFileSync('src/renderer/src/components/welcome/welcome.css', 'utf8').replace(/\r\n/g, '\n')
  const loops = [...css.matchAll(/(?:^|\n)\.bs-illustration-frame\[data-illustration-motion\][^{:]*\{\s*animation: ([^;]+);/g)].map((m) => m[1])
  check(loops.length >= 6 && loops.every((v) => /^bs-illustration-[\w-]+ calc\(var\(--bs-dur-illustration\) \* 3\) var\(--bs-ease-move\) infinite$/.test(v)), `every loop runs one cycle of 3 x --bs-dur-illustration, infinite, named bs-illustration-* (${loops.length} loops)`)
  const frames = [...css.matchAll(/@keyframes bs-illustration-[\w-]+ \{([\s\S]*?)\n\}/g)].map((m) => m[1])
  check(frames.length >= 6 && frames.every((f) => !/(left|top|width|height|margin|padding)\s*:/.test(f) && /0%,[\s\S]*100% \{\s*transform: none;/.test(f)), 'keyframes move only transform / opacity and are at rest at 0% and 100%')
  check(!/:hover \.bs-wp-move/.test(css), 'the one-shot hover motion is gone')
  const shared = fs.readFileSync('src/renderer/src/components/illustration/pointerMotion.css', 'utf8')
  check(/:root\[data-motion='reduced'\] \.bs-illustration-frame \.bs-illustration-loop/.test(shared) && /:root\[data-motion='off'\]/.test(shared), 'Reduced and Off (prefers-reduced-motion through Follow Windows) switch every loop off in CSS too')
  check(loops.length > 0 && [...css.matchAll(/\.bs-illustration-frame\[data-illustration-motion\] (\.[\w-]+) \{/g)].every((m) => css.includes(`:root[data-motion='reduced'] .bs-illustration-frame[data-illustration-motion] ${m[1]}`) && css.includes(`:root[data-motion='off'] .bs-illustration-frame[data-illustration-motion] ${m[1]}`)), 'each loop selector is switched off under Reduced and Off in welcome.css')
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    check(false, 'the run failed', error instanceof Error ? error.stack ?? error.message : String(error))
  }
  try {
    sourceChecks()
  } catch (error) {
    check(false, 'the source checks failed', error instanceof Error ? error.message : String(error))
  }
  console.log(lines.join('\n'))
  console.log(failures === 0 ? 'verify-pointer-motion: all checks passed' : `verify-pointer-motion: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
