// Prompt 311 (spec Rev 338 TU-R1, TU-P1) - the `Review a figure` tour in the REAL built app, end to end:
//   - data: the tour is listed after the existing tours, about 7 steps, every text within the strict word limit, no step writes a result (`canonical`), its targets are
//     `review-pill` and `display-numbers`; TU-P1: the reviewing tour's save step and the basics' `Save to library` toast name `Figures`, `passports` (and `Show passport`);
//   - real app (its own temp userData and a qaFixture library as the user's library, never a real one): started from a pending start (as the picker writes it), the
//     tour packs the sample figure (one figure, two panels) into a sample review package INSIDE the tutorial's temp folder and opens it view-only (the title bar's
//     pill, a view-only status); every step is walked with its expected input (scripts/helpers/tourDriver.ts); the tour ends on its finished card; `Exit tutorial`
//     brings back the fixture library (not view-only), the tutorial's session folder (sample and package) is gone and the fixture library holds no package.
// Needs `npm run build` first.   npm run verify -- --only tutorial-review
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { buildProblem, launchRealApp, prepareRealApp } from './helpers/realApp'
import { buildFixture } from './helpers/qaFixture'
import { TourDriver, walkTour } from './helpers/tourDriver'
import {
  TUTORIAL_FINISH_TOASTS, TUTORIAL_FLOWS, TUTORIAL_REVIEW_FLOW, TUTORIAL_REVIEW_PACKAGE_NAME, TUTORIAL_SAVE_STEP_TEXT, TUTORIAL_WORD_LIMIT, TUTORIAL_WORD_LIMIT_STRICT_TOURS, tutorialFlowFor, tutorialTextNames, tutorialWordCount
} from '../src/shared/tutorialSteps'

const checks: string[] = []
let failures = 0
const check = (ok: unknown, label: string): void => {
  checks.push(`${ok ? 'ok  ' : 'FAIL'} ${label}`)
  if (!ok) failures++
}

function dataChecks(): void {
  const ids = TUTORIAL_FLOWS.map((f) => f.id)
  check(ids[ids.length - 1] === TUTORIAL_REVIEW_FLOW && ids.indexOf('reviewing') === ids.length - 2, `the review tour is listed after the existing tours (${ids.join(', ')})`)
  const flow = tutorialFlowFor(TUTORIAL_REVIEW_FLOW)
  check(flow.id === TUTORIAL_REVIEW_FLOW && flow.title === 'Review a figure', 'the tour is `Review a figure` (id `review`)')
  check(flow.steps.length >= 6 && flow.steps.length <= 9, `about 7 steps (${flow.steps.length})`)
  check(TUTORIAL_WORD_LIMIT_STRICT_TOURS.includes(TUTORIAL_REVIEW_FLOW), 'its texts are checked strictly')
  for (const s of flow.steps) {
    check(tutorialWordCount(s.text) <= TUTORIAL_WORD_LIMIT, `${s.id}: ${tutorialWordCount(s.text)} words (at most ${TUTORIAL_WORD_LIMIT})`)
    check(s.canonical === undefined, `${s.id}: writes nothing (no planned result in a view-only package)`)
    const named = new Set((s.shows ?? []).map((n) => n.name))
    check(tutorialTextNames(s.text).every((n) => named.has(n)), `${s.id}: every backticked name is listed in \`shows\``)
  }
  const targets = new Set(flow.steps.map((s) => s.target))
  check(targets.has('review-pill') && targets.has('display-numbers') && targets.has('gallery') && targets.has('figure-grid') && targets.has('verify-passport'), `the steps point at the pill, the gallery, the figure, the display numbers and Verify (${[...targets].join(', ')})`)
  check(flow.steps.map((s) => s.id).join() === 'package,banner,figure,source,numbers,passport,redraw,leave', 'the steps: package, banner, figure, source, numbers, passport, redraw, leave')
  // TU-P1: where the files of a Finish save went
  const save = tutorialFlowFor('reviewing').steps.find((s) => s.id === 'save')
  check(save?.text === TUTORIAL_SAVE_STEP_TEXT && /`Figures`/.test(TUTORIAL_SAVE_STEP_TEXT) && /`passports`/.test(TUTORIAL_SAVE_STEP_TEXT) && /`Show passport`/.test(TUTORIAL_SAVE_STEP_TEXT), 'TU-P1: the save step names `Figures`, `passports` and `Show passport`')
  check(/Figures/.test(TUTORIAL_FINISH_TOASTS['saveLibrary']) && /passports/.test(TUTORIAL_FINISH_TOASTS['saveLibrary']), "TU-P1: the basics' `Save to library` toast names Figures and passports")
  check(tutorialFlowFor('reviewing').finishedLinks?.some((l) => l.tour === TUTORIAL_REVIEW_FLOW) === true, 'the reviewing tour links to the new tour on its finished card')
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-311-review-'))
const userData = path.join(root, 'ud-normal')
prepareRealApp(userData)

interface Status {
  currentPath: string | null
  reviewPackage: { name: string } | null
  tutorial: { flow?: string } | null
}

async function realAppChecks(): Promise<void> {
  const problem = buildProblem()
  if (problem) throw new Error(problem)
  const fixture = await buildFixture(root)
  fs.mkdirSync(path.join(userData, 'tutorial'), { recursive: true })
  fs.writeFileSync(path.join(userData, 'tutorial', 'open.json'), JSON.stringify({ step: 0, flow: TUTORIAL_REVIEW_FLOW, lastAccessedFolder: null }), 'utf8')
  const a = await launchRealApp(root)
  if (a.win.isMaximized()) a.win.unmaximize()
  await a.size(1280, 800)
  check(await a.waitFor(`!!document.querySelector('[data-tutorial="review-pill"]')`, 60000), 'the sample review package opens (the View only pill shows)')
  const status = await a.js<Status>('window.api.library.getStatus()')
  const sessionDir = path.join(userData, 'tutorial', 'session')
  const inside = (p: string | null): boolean => !!p && path.resolve(p).toLowerCase().startsWith(path.resolve(sessionDir, 'review').toLowerCase())
  check(status.reviewPackage?.name === TUTORIAL_REVIEW_PACKAGE_NAME, `the open library is the package \`${TUTORIAL_REVIEW_PACKAGE_NAME}\` (${status.reviewPackage?.name ?? 'none'})`)
  check(status.tutorial?.flow === TUTORIAL_REVIEW_FLOW, 'the tutorial runs on (its flow is `review`)')
  check(inside(status.currentPath), `the package is unpacked in the tutorial's temp folder (${status.currentPath ?? ''})`)
  check(await a.js<boolean>(`(async () => { try { await window.api.tutorial.ensure('figureCrop'); return (await window.api.tutorial.ensure('figureCrop')).ok === false } catch { return true } })()`), 'a write in the package is refused (view-only)')
  if (status.currentPath) {
    const db = new Database(path.join(status.currentPath, 'project.sqlite'), { readonly: true, fileMustExist: true })
    try {
      const figures = db.prepare("SELECT id FROM figure_panels WHERE is_template = 0").all() as Array<{ id: string }>
      const crops = figures.length === 1 ? (db.prepare("SELECT COUNT(*) AS n FROM figure_cells c JOIN figure_rows r ON r.id = c.row_id WHERE r.panel_id = ? AND c.content_type = 'crop'").get(figures[0].id) as { n: number }).n : 0
      check(figures.length === 1 && crops === 2, `the package holds one figure with two panels (${figures.length} figure(s), ${crops} crop cell(s))`)
    } finally {
      db.close()
    }
  }
  const report = (ok: boolean | 'blocked', label: string): void => check(ok !== false, label)
  // BS311_SHOTS = a folder: one picture of each step's card (for a look by eye; off in the runner)
  const shots = process.env['BS311_SHOTS'] ?? null
  const driver = new TourDriver(a, report, { userData, shots, tag: 'review' })
  await walkTour(driver, TUTORIAL_REVIEW_FLOW, { chain: false, lastShot: false, beforeInput: async (s, i) => (shots ? driver.shot(`review-${i + 1}-${s.id}.png`) : undefined) })
  // Exit: back to the library the user had open
  const exited = await a.clickEl(`(b) => (b.textContent ?? '').trim() === 'Exit tutorial'`, 'button')
  check(exited, 'the finished card has `Exit tutorial`')
  check(await a.waitFor(`window.api.library.getStatus().then((s) => !s.tutorial && !s.reviewPackage && s.currentPath !== null)`, 30000), 'Exit ends the tutorial and the package')
  const after = await a.js<Status>('window.api.library.getStatus()')
  check(after.currentPath !== null && path.resolve(after.currentPath).toLowerCase() === path.resolve(fixture.library).toLowerCase(), `the user's library opens again (${after.currentPath ?? ''})`)
  check(await a.waitFor(`!document.querySelector('[data-tutorial="review-pill"]')`, 15000), 'no View only pill in the user\'s library')
  check(!fs.existsSync(sessionDir), "the tutorial's session folder (sample and package) is removed")
  check(!(fs.readdirSync(fixture.library, { recursive: true }) as string[]).some((f) => /\.blotreview$/i.test(f)), "no package was written into the user's library folder")
}

void app.whenReady().then(async () => {
  try {
    dataChecks()
    await realAppChecks()
  } catch (error) {
    check(false, `the run failed: ${error instanceof Error ? error.message : String(error)}`)
  }
  console.log(checks.join('\n'))
  console.log(failures === 0 ? `verify-tutorial-review: all ${checks.length} checks passed` : `verify-tutorial-review: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a file the app still holds; the temp folder is left for the OS
  }
  app.exit(failures === 0 ? 0 : 1)
})
