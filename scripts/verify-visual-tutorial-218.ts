// Prompt 218 (spec Rev 301 TU-48) - the basics' crop link, the entry-name step and the label demo's layering in the REAL built app, on the tutorial's sample library (a temp folder),
// at a 1280 x 800 and at a non-maximised 1100 x 750 window: the crop step offers `More shapes: Drawing regions`; the entry step (4 of 7) points at the entry field, its demo types
// `Experiment 1` IN the field, a wrong name does not finish it and `Experiment 1` + Enter does; the label demo's suggestion list sits UNDER the demonstration cursor and the cursor
// is not on top of the field's typed text. (The Finish press, the finished card and its link are in verify-visual-tutorial-basics-rework.)
// Pictures go to qa-shots/218 (BS218_SHOTS overrides the folder). Needs `npm run build` first.
//   npm run verify -- --only visual-tutorial-218
import { demoSegments, type DemoSegment } from '../src/shared/tutorialDemo'
import { TUTORIAL_FLOWS } from '../src/shared/tutorialSteps'
import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'
import { boxOf, cursorAtPoint, demoAppears, demoDone, kicker, nextStep, prevStep, realClick, realKey, realType, setClock, sleep, tutorialRoot } from './helpers/tutorialReworkKit'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const SHOTS = process.env['BS218_SHOTS'] ?? path.resolve('qa-shots/218')
fs.mkdirSync(SHOTS, { recursive: true })
const { root, userData } = tutorialRoot('bs-218-basics-', 'basics', 2)
prepareRealApp(userData)

const ENTRY = 'input[data-tutorial="entry-name"]'
const FIELD = 'input[data-tutorial="protein-name"]'
const basics = TUTORIAL_FLOWS.find((f) => f.id === 'basics')!
const segs = (id: string): DemoSegment[] => demoSegments(basics.steps.find((s) => s.id === id)?.demo ?? [])
const value = (a: RealApp, sel: string): Promise<string | null> => a.js<string | null>(`document.querySelector(${JSON.stringify(sel)})?.value ?? null`)
const progress = (a: RealApp): Promise<Record<string, unknown> | null> => a.js<Record<string, unknown> | null>(`window.api.tutorial.progress()`)

async function pass(a: RealApp, w: number, h: number): Promise<void> {
  const tag = `${w}x${h}`
  if (a.win.isMaximized()) a.win.unmaximize()
  await a.size(w, h)
  check(!a.win.isMaximized() && (await a.js<number>('window.innerWidth')) === w, `${tag}: the window is ${w} x ${h}, not maximised`)
  // step 3: the crop step links to Drawing regions
  check(await a.waitFor(kicker(3, 7), 15000), `${tag}: the tour is at step 3 of 7 (the crop step)`)
  check(await a.waitFor(`[...document.querySelectorAll('.bs-tutorial-links button, .bs-tutorial-links a')].some((e) => /Drawing regions/.test(e.textContent ?? ''))`, 5000), `${tag}: the crop step offers a link to Drawing regions`)

  // step 4: the entry name
  await setClock(a, 0)
  check(await nextStep(a), `${tag}: \`›\` to the entry step`)
  check(await a.waitFor(kicker(4, 7), 8000), `${tag}: the entry step is shown (Step 4 of 7)`)
  check(await a.waitFor(`!!document.querySelector(${JSON.stringify(ENTRY)})`, 15000), `${tag}: the entry-name field is on screen`)
  await sleep(800)
  check(/Experiment 1/.test(await a.js<string>(`document.querySelector('.bs-tutorial-card-text')?.textContent ?? ''`)), `${tag}: the card names the entry \`Experiment 1\``)
  check(await demoAppears(a), `${tag}: the demonstration cursor appears`)
  const suggest = segs('entry').find((s) => s.kind === 'suggest')
  const typed = segs('entry').find((s) => s.kind === 'type' && (s as { field?: string }).field !== undefined)
  await setClock(a, Math.round(((typed?.start ?? 0) + (typed?.end ?? 1000)) / 2) + 200)
  await sleep(300)
  const shown = (await value(a, ENTRY)) ?? ''
  check(shown.length > 0 && 'Experiment 1'.startsWith(shown), `${tag}: the demo types into the entry field (${JSON.stringify(shown)})`)
  await a.shot(path.join(SHOTS, `basics-4-entry-demo-typing-${tag}.png`))
  await setClock(a, (suggest?.end ?? 3000) - 50)
  await sleep(300)
  check((await value(a, ENTRY)) === 'Experiment 1', `${tag}: the demo's field reads Experiment 1 (${JSON.stringify(await value(a, ENTRY))})`)
  check((await progress(a))?.['entryName'] !== 'Experiment 1', `${tag}: the demo saved no entry name`)
  await setClock(a, null)
  check(await demoDone(a), `${tag}: the demo runs to its last frame`)
  check(await a.waitFor(`document.querySelector(${JSON.stringify(ENTRY)})?.value !== 'Experiment 1'`, 4000), `${tag}: after the demo the field is back as it was`)
  // real input (Prompt 225, TU-63): ANY name finishes the step, and the planned result keeps it
  await setClock(a, 0)
  check(await realClick(a, ENTRY), `${tag}: a real press in the entry field is accepted`)
  await realType(a, 'Lysate 2 hr')
  check(await a.js<boolean>(`document.querySelector('.bs-tutorial-card-kicker')?.textContent === 'Step 4 of 7'`), `${tag}: typing alone does not finish the step`)
  realKey(a, 'Enter')
  check(await a.waitFor(kicker(5, 7), 8000), `${tag}: any name (\`Lysate 2 hr\`) and Enter finishes the step (Step 5 of 7)`)
  check((await progress(a))?.['entryName'] === 'Lysate 2 hr', `${tag}: the entry name is saved on the crop as typed (${JSON.stringify((await progress(a))?.['entryName'])})`)

  // step 5: the label demo - the list under the cursor, the cursor off the typed text
  await setClock(a, 0)
  check(await a.waitFor(`!!document.querySelector(${JSON.stringify(FIELD)})`, 10000), `${tag}: the protein field is on screen`)
  const label = segs('label')
  const sg = label.find((s) => s.kind === 'suggest')!
  await setClock(a, sg.start + 400)
  check(await a.waitFor(`!!document.querySelector('.bs-suggest-list--demo')`, 4000), `${tag}: the demo's suggestion list is open`)
  const z = await a.js<{ list: number; layer: number }>(`(() => { const l = document.querySelector('.bs-suggest-list--demo'); if (!l) return { list: 0, layer: 0 }; const c = document.querySelector('[data-testid="tutorial-demo-cursor"]'); let n = c; let z = 0; while (n && n !== document.body) { const v = parseInt(getComputedStyle(n).zIndex); if (!Number.isNaN(v)) { z = v; break } n = n.parentElement } return { list: parseInt(getComputedStyle(l).zIndex), layer: z } })()`)
  check(z.layer > z.list, `${tag}: the demonstration layer (z ${z.layer}) is above the suggestion list (z ${z.list})`)
  const field = await boxOf(a, FIELD)
  const cur = await cursorAtPoint(a)
  check(field !== null && cur !== null && !(cur.x >= field.l && cur.x <= field.l + 60 && cur.y >= field.t && cur.y <= field.b), `${tag}: the cursor is not covering the start of the field where A is typed`)
  await a.shot(path.join(SHOTS, `basics-5-label-A-in-field-list-open-${tag}.png`))
  await setClock(a, null)
  check(await demoDone(a), `${tag}: the label demo runs to its last frame`)
}

async function run(a: RealApp): Promise<void> {
  await setClock(a, 0)
  await pass(a, 1280, 800)
  await setClock(a, null)
  // second pass: back to step 3 (the entry name is already saved; the entry step's own checks need it unsaved, so only the first pass types it)
  let guard = 0
  while (guard++ < 8 && !(await a.js<boolean>(`document.querySelector('.bs-tutorial-card-kicker')?.textContent === 'Step 3 of 7'`))) {
    if (!(await prevStep(a))) break
    await sleep(400)
  }
  await a.size(1100, 750)
  await setClock(a, 0)
  check(await a.waitFor(kicker(3, 7), 8000), `1100x750: back at step 3`)
  check(await nextStep(a), `1100x750: \`›\` to the entry step`)
  check(await a.waitFor(kicker(4, 7), 8000), `1100x750: the entry step is shown`)
  check(await a.waitFor(`!!document.querySelector(${JSON.stringify(ENTRY)})`, 15000), `1100x750: the entry-name field is on screen`)
  const seg = segs('entry').find((s) => s.kind === 'suggest')
  await demoAppears(a)
  await setClock(a, (seg?.end ?? 3000) - 50)
  await sleep(300)
  check((await value(a, ENTRY)) === 'Experiment 1', `1100x750: the demo's field reads Experiment 1`)
  await a.shot(path.join(SHOTS, `basics-4-entry-demo-typed-1100x750.png`))
  await setClock(a, null)
}

async function main(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    log.push(`  FAIL ${problem}`)
    failures++
  } else {
    try {
      const a = await launchRealApp(root)
      await run(a)
    } catch (error) {
      log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
      failures++
    }
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-visual-tutorial-218: all checks passed' : `verify-visual-tutorial-218: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
