// Prompt 286 (spec Rev 330 K-19, IR-16) - the watch folder while the library is not open, in the REAL built app on a SYNTHETIC library (a temp folder, never a user's).
// Before the launch the library's watch setting is in settings.json (as a closed BlotStudio leaves it) with one file in its seen list; a second file arrived since.
// At the open: only the new file is imported, with the card `Imported 1 new file from Watched while BlotStudio was closed`. Then the library is released
// (auto-release, test times): a file added while paused is NOT imported and the library is not re-taken; the idle pill says `1 new file in Watched: Import now`;
// the click that re-takes imports it (`Imported 1 new file from Watched`). Needs `npm run build` first.
//   npm run verify -- --lane 286 --only watch-folder-offline --timeout 300
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import sharp from 'sharp'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-286-offline-'))
process.env['BS_AUTO_RELEASE'] = 'on' // this test asks for auto-release (realApp.ts sets Off otherwise)
process.env['BS_AUTO_RELEASE_IDLE_MS'] = '2500'
process.env['BS_AUTO_RELEASE_TICK_MS'] = '100'
process.env['BS_OPEN_NOTE_COMPUTER'] = 'THIS-PC'
process.env['BS_WATCH_POLL_MS'] = '1000' // the paused count looks every second instead of 10 s
prepareRealApp(path.join(root, 'ud-normal'))

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string, detail = ''): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${!cond && detail ? `: ${detail}` : ''}`)
  if (!cond) failures++
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const settingsFile = (): string => path.join(root, 'ud-normal', 'settings.json')

function patchSettings(patch: Record<string, unknown>): void {
  const s = JSON.parse(fs.readFileSync(settingsFile(), 'utf8').replace(/^\uFEFF/, '')) as Record<string, unknown>
  fs.writeFileSync(settingsFile(), JSON.stringify({ ...s, ...patch }))
}

async function png(seed: number): Promise<Buffer> {
  const w = 200
  const h = 100
  const raw = Buffer.alloc(w * h * 3)
  let x = seed * 2654435761
  for (let i = 0; i < raw.length; i++) {
    x = (x * 1103515245 + 12345) >>> 0
    raw[i] = x >>> 24
  }
  return sharp(raw, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer()
}

async function imageNames(a: RealApp): Promise<string[]> {
  return a.js<string[]>(`window.api.filesystem.list().then((items) => items.filter((i) => i.type === 'image').map((i) => i.name))`)
}

function namesInDb(lib: string): string[] {
  const db = new Database(path.join(lib, 'project.sqlite'), { readonly: true, fileMustExist: true })
  try {
    return (db.prepare("SELECT name FROM filesystem_items WHERE type = 'image' AND is_archived = 0").all() as Array<{ name: string }>).map((r) => r.name)
  } finally {
    db.close()
  }
}

async function clickMiddle(a: RealApp): Promise<void> {
  const [w, h] = a.win.getContentSize()
  const x = Math.round(w / 2)
  const y = Math.round(h * 0.8)
  a.win.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 })
  a.win.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 })
  await sleep(300)
}

const cardText = `(document.querySelector('[data-toast-key="watch-folder"]')?.textContent || '')`
const pillShown = `document.querySelector('.bs-idle-pill')?.dataset.pausedStep === 'card'`
const pillText = `(document.querySelector('.bs-idle-pill')?.textContent || '')`

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  const fixture = await buildFixture(root)
  const lib = fixture.library
  const watched = path.join(root, 'Watched')
  fs.mkdirSync(watched)
  const before = path.join(watched, 'Seen before.png')
  fs.writeFileSync(before, await png(11))
  const st = fs.statSync(before)
  fs.writeFileSync(path.join(watched, 'While closed.png'), await png(12))
  patchSettings({ releaseWhenIdleMinutes: 0, watchFolders: { [path.resolve(lib)]: { on: true, folder: watched, intoId: null, seen: [{ name: 'Seen before.png', size: st.size, mtimeMs: st.mtimeMs }] } } })

  const a = await launchRealApp(root)
  check(await a.waitFor(`${cardText}.includes('Imported 1 new file from Watched while BlotStudio was closed')`, 25000), 'at the open: `Imported 1 new file from Watched while BlotStudio was closed`', await a.js<string>(cardText))
  const names1 = await imageNames(a)
  check(names1.includes('While closed.png') && !names1.includes('Seen before.png'), 'the file that arrived while closed is imported; the one in the seen list is not', JSON.stringify(names1))
  check(await a.clickEl(`(b) => b.textContent.trim() === 'Done'`, '[data-toast-key="watch-folder"] button'), '`Done`')
  check(await a.js<boolean>(`!document.querySelector('[data-toast-key="watch-folder"]')`), '`Done` closes the card')

  // paused: the file waits, the library is not re-taken
  patchSettings({ releaseWhenIdleMinutes: 5 })
  check(await a.waitFor(pillShown, 15000), 'the library is released (the idle pill)')
  fs.writeFileSync(path.join(watched, 'While paused.png'), await png(13))
  check(await a.waitFor(`${pillText}.includes('1 new file in Watched: Import now')`, 12000), 'the idle pill says `1 new file in Watched: Import now`', await a.js<string>(pillText))
  await sleep(5000)
  check(await a.js<boolean>(pillShown), 'still paused 5 s later: the watch folder does not re-take the library')
  check(!namesInDb(lib).includes('While paused.png'), 'not imported while paused (the database file has no such image)')

  patchSettings({ releaseWhenIdleMinutes: 0 }) // the test's own checks after the re-take must not be paused again
  await sleep(500)
  await clickMiddle(a)
  check(await a.waitFor(`!document.querySelector('.bs-idle-pill')`, 10000), 'a click re-takes the library')
  check(await a.waitFor(`${cardText}.includes('Imported 1 new file from Watched')`, 25000), 'the re-take imports it: `Imported 1 new file from Watched`', await a.js<string>(cardText))
  check(!(await a.js<string>(cardText)).includes('while BlotStudio was closed'), 'the re-take card does not say `while BlotStudio was closed`')
  check((await imageNames(a)).includes('While paused.png'), 'the file is in the library')
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-watch-folder-offline: all checks passed' : `verify-watch-folder-offline: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
