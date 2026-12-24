// Prompt 203 (WM-5) - in the REAL built app, on a synthetic library in a temp folder, with no figure open: the workflow map's `Review` box opens My Figures with the most
// recently modified figure open (the title box shows its name, read from the database) and focuses `Finish ▾` (the export-figure zone). The map's `Start the tutorial`
// is wired to start `The basics` at once (its wiring is checked as text in verify-workflow-map). Synthetic key events and clicks on the map. Needs `npm run build` first.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-visual-map-review.js
import { app } from 'electron'
import Database from 'better-sqlite3'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { projectDbPath } from '../src/main/db/connection'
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
  const fixture = await buildFixture(root)
  const db = new Database(projectDbPath(fixture.library), { readonly: true, fileMustExist: true })
  let newest: { name: string } | undefined
  try {
    newest = db.prepare("SELECT name FROM filesystem_items WHERE type = 'figurePanel' AND is_archived = 0 ORDER BY last_edited_at DESC, id DESC LIMIT 1").get() as { name: string } | undefined
  } finally {
    db.close()
  }
  check(newest !== undefined, `the library holds figures (newest: "${newest?.name}")`)

  const a = await launchRealApp(root)
  await a.size(1280, 800)
  check(await a.waitFor(`document.querySelector('[data-workflow-step="review"]') !== null`, 8000), 'the map is on screen with its Review box')
  check(await a.js<boolean>(`document.querySelector('[data-tutorial="export-figure"]') === null`), 'no figure is open before Review is pressed')
  await a.js(`(() => { document.querySelector('[data-workflow-step="review"]').click() })()`)
  check(await a.waitFor(`(() => { const t = document.querySelector('[data-label="My Figures"]'); return !!t && t.classList.contains('bs-topbar-tab--active') })()`, 6000), 'Review opens My Figures')
  check(await a.waitFor(`document.querySelector('[data-tutorial="export-figure"]') !== null`, 8000), 'Review opens a figure, so Finish ▾ is drawn')
  const title = await a.js<string>(`(() => { const i = document.querySelector('.bs-figure-grid-title-input'); return i ? i.value : '' })()`)
  check(newest !== undefined && title === newest.name, `the figure opened is the most recently modified one ("${title}")`)
  check(await a.waitFor(`(() => { const z = document.querySelector('[data-tutorial="export-figure"]'); return !!z && !!document.activeElement && z.contains(document.activeElement) })()`, 4000), 'Finish ▾ has the focus')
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
