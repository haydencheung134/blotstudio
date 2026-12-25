// Prompt 203 (WM-5) - the workflow map's `Review` box opened My Figures with the newest figure and focused Finish. Prompt 322 (spec Rev 343 WN-1): the welcome page REPLACES
// the empty canvas, so the map and its Review box are gone from the app. This test now checks that change in the REAL built app, on a synthetic library in a temp folder, with no
// figure open: Prepare's empty canvas shows the welcome page and no workflow map (no Review box), and the page's own way to a finished figure (`Open Gallery to send a figure`, the
// Finish card) opens Gallery. Needs `npm run build` first.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-visual-map-review.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, launchRealApp, prepareRealApp } from './helpers/realApp'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-203-map-'))
prepareRealApp(path.join(root, 'ud-normal'))

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  await buildFixture(root)
  const a = await launchRealApp(root)
  await a.size(1280, 800)
  check(await a.waitFor(`(() => { const e = document.querySelector('.bs-pane--canvas [data-testid="welcome-page"]'); return !!e && e.offsetParent !== null })()`, 8000), 'WN-1: the empty canvas shows the welcome page')
  check(await a.js<boolean>(`document.querySelector('.bs-workflow-map') === null && document.querySelector('[data-workflow-step]') === null`), 'WN-1: no workflow map and no Review box on the empty canvas')
  check(await a.js<boolean>(`document.querySelector('[data-tutorial="export-figure"]') === null`), 'no figure is open')
  check(await a.clickEl(`(b) => b.getAttribute('data-welcome-action') === 'finishGallery'`, '[data-welcome-action]'), 'the Finish card\'s `Open Gallery to send a figure` is pressed')
  check(await a.waitFor(`(() => { const t = document.querySelector('[data-label="Gallery"]'); return !!t && t.classList.contains('bs-topbar-tab--active') })()`, 6000), 'it opens Gallery, where a finished figure is sent from')
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-visual-map-review: all checks passed' : `verify-visual-map-review: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
