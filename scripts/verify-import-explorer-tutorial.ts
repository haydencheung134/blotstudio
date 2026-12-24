// Prompt 255 (FE-1) - during the tutorial the Import strip's `Show in File Explorer` button is disabled with the strip's hover title `Not during the tutorial`, and a click calls nothing.
// REAL built app; the tutorial starts the way Start does (a pending start file in <userData>/tutorial). The shell is never called (BS_TEST_SHELL_LOG). Needs `npm run build` first.
//   npm run verify -- --only import-explorer-tutorial
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildProblem, launchRealApp, prepareRealApp } from './helpers/realApp'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-255-explorer-tut-'))
const userData = path.join(root, 'ud')
prepareRealApp(userData)
fs.mkdirSync(path.join(userData, 'tutorial'), { recursive: true })
fs.writeFileSync(path.join(userData, 'tutorial', 'open.json'), JSON.stringify({ step: 0, flow: 'basics', lastAccessedFolder: null }), 'utf8')
const shellLog = path.join(root, 'shell-calls.jsonl')
process.env['BS_TEST_SHELL_LOG'] = shellLog

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  const a = await launchRealApp(root)
  await a.size(1280, 800)
  check(await a.waitFor(`document.querySelector('.bs-tutorial-card')`, 25000), 'the tutorial is running')
  const BTN = `document.querySelector('.bs-import-strip button[aria-label="Browse for a folder to show here"]')`
  check(await a.waitFor(BTN, 10000), 'the button is in the strip')
  check(await a.js<boolean>(`(() => { const b = ${BTN}; return !!b && b.disabled && b.title === 'Not during the tutorial' })()`), 'the button is disabled with the hover title `Not during the tutorial`')
  await a.js(`${BTN}.click()`)
  await a.sleep(400)
  check(!fs.existsSync(shellLog), 'a click calls nothing')
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-import-explorer-tutorial: all checks passed' : `verify-import-explorer-tutorial: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
