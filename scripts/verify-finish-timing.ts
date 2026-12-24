// Prompt 307 (spec Rev 338 FP-2) - the REAL built app on a synthetic library (qaFixture): the time from each Finish action's click to its next view being ready (drawn in the
// next animation frame, or the native dialog asked for in main), for `Save to library` (its first toast), `Copy` (its toast), `Save as`, `Create review package`,
// `Get Figure Passport` and `Export interactive figure` (the native picker: stubbed here in main, so no real dialog opens and nothing is written), `Share` and
// `Export Open Blot package` (their dialogs). Target: every one under 300 ms. The times are printed (and written to BS_FINISH_TIMING_OUT when set) for the report.
// Needs `npm run build` first.
//   npm run verify -- --lane 307 --only finish-timing --timeout 300
import { app, ipcMain } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'

const TARGET_MS = 300
const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-307-timing-'))
prepareRealApp(path.join(root, 'ud-normal'))

// the native pickers: replaced in main by a stub that notes when it was asked and answers `cancelled`
const asked = new Map<string, number>()
function stubDialog(channel: string): void {
  ipcMain.removeHandler(channel)
  ipcMain.handle(channel, () => {
    asked.set(channel, Date.now())
    return null
  })
}

// clicks the Finish entry and waits (each animation frame) until `ready` holds in the page; the time is from the click to the first frame where it holds
const clickAndWait = (entryId: string, ready: string): string => `(async () => {
  const entry = document.querySelector('.bs-figure-grid-export-menu [data-finish-entry="${entryId}"]')
  if (!entry) return { ms: -1, clickedAt: 0 }
  const t0 = performance.now()
  const clickedAt = Date.now()
  entry.click()
  return await new Promise((resolve) => {
    const tick = () => {
      const ms = performance.now() - t0
      if (${ready}) resolve({ ms, clickedAt })
      else if (ms > 30000) resolve({ ms: -1, clickedAt })
      else requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
})()`

const toastWith = (text: string): string => `[...document.querySelectorAll('.bs-toast')].some((e) => (e.textContent || '').includes(${JSON.stringify(text)}))`

async function openMenu(a: RealApp): Promise<boolean> {
  // the arrow toggles the menu (a hover may have opened it already): try a few times
  for (let i = 0; i < 4; i++) {
    if (await a.js<boolean>(`Boolean(document.querySelector('.bs-figure-grid-export-menu [data-finish-entry]'))`)) return true
    await a.clickEl(`b => (b.textContent || '').trim() === '▾'`, '.bs-figure-grid-finish-wrap button')
    if (await a.waitFor(`Boolean(document.querySelector('.bs-figure-grid-export-menu [data-finish-entry]'))`, 1500)) return true
  }
  return false
}

async function closeEverything(a: RealApp): Promise<void> {
  await a.js(`(() => { for (const d of document.querySelectorAll('[role=dialog]')) { const c = [...d.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === 'Cancel'); if (c) c.click() } })()`)
  await a.js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
  await a.js(`(() => { for (const b of document.querySelectorAll('.bs-toast-dismiss')) b.click() })()`)
  await a.sleep(600)
}

const times: Record<string, number> = {}

async function measureDom(a: RealApp, name: string, entryId: string, ready: string): Promise<void> {
  await closeEverything(a)
  check(await openMenu(a), `${name}: the Finish menu is open`)
  const r = await a.js<{ ms: number }>(clickAndWait(entryId, ready))
  times[name] = Math.round(r.ms)
  check(r.ms >= 0 && r.ms < TARGET_MS, `${name}: the next view is ready in ${Math.round(r.ms)} ms (target under ${TARGET_MS})`)
  await a.sleep(1500)
}

// `channel`: the picker's IPC channel (`a|b`: the first of either that is asked for)
async function measureDialog(a: RealApp, name: string, entryId: string, channel: string): Promise<void> {
  await closeEverything(a)
  const channels = channel.split('|')
  for (const c of channels) asked.delete(c)
  check(await openMenu(a), `${name}: the Finish menu is open`)
  const r = await a.js<{ ms: number; clickedAt: number }>(clickAndWait(entryId, 'true'))
  for (let i = 0; i < 300 && !channels.some((c) => asked.has(c)); i++) await a.sleep(50)
  const at = channels.map((c) => asked.get(c)).find((t) => t !== undefined)
  const ms = at === undefined ? -1 : Math.max(0, at - r.clickedAt)
  times[name] = ms
  check(ms >= 0 && ms < TARGET_MS, `${name}: the native dialog is asked for ${ms} ms after the click (target under ${TARGET_MS})`)
  await a.sleep(800)
}

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  await buildFixture(root)
  const a = await launchRealApp(root)
  for (const c of ['export:showSaveDialog', 'reviewPackage:pickSavePath', 'passport:pickPassportFolder', 'passport:exportOnly', 'openblot:pickInteractivePath']) stubDialog(c)
  await a.clickEl(`b => (b.textContent || '').trim() === 'My Figures'`)
  await a.sleep(700)
  await a.js(`(() => { const rows = [...document.querySelectorAll('.bs-tree-cell--name')].filter((e) => (e.textContent || '').trim().startsWith('Figure 3')); rows[0].click() })()`)
  await a.sleep(3000)
  check(await a.waitFor(`Boolean(document.querySelector('.bs-figure-grid-finish-wrap'))`, 10000), 'a figure with two crops is open (Finish is shown)')

  // a first save warms the caches (crops decoded once), as a user's second save would be; then every action is timed
  await closeEverything(a)
  await openMenu(a)
  await a.js(`document.querySelector('.bs-figure-grid-export-menu [data-finish-entry="saveLibrary"]').click()`)
  await a.waitFor(toastWith('Saved to'), 30000)
  await a.sleep(1500)

  await measureDom(a, 'Save to library', 'saveLibrary', `${toastWith('Saved to')} || ${toastWith('Saving')}`)
  check(await a.waitFor(toastWith('Saved to'), 30000), 'Save to library: the result toast follows')
  // the window after the result toast (the next tutorial step, the next click): its longest frame over 2.5 s (the Figures folder copy is drawn when idle)
  const gap = await a.js<number>(`new Promise((resolve) => { let last = performance.now(); let worst = 0; const t0 = last; const tick = () => { const now = performance.now(); worst = Math.max(worst, now - last); last = now; if (now - t0 > 2500) resolve(worst); else requestAnimationFrame(tick) }; requestAnimationFrame(tick) })`)
  times['Save to library: longest frame after the toast'] = Math.round(gap)
  log.push(`  info Save to library: the longest frame in the 2.5 s after the result toast: ${Math.round(gap)} ms`)
  await measureDom(a, 'Copy', 'copyImage', `${toastWith('Copied')} || ${toastWith('Copying')}`)
  await measureDialog(a, 'Save as', 'saveElsewhere', 'export:showSaveDialog')
  await measureDialog(a, 'Create review package', 'createPackage', 'reviewPackage:pickSavePath')
  await measureDom(a, 'Share', 'share', `Boolean(document.querySelector('[data-share-dialog]'))`)
  await measureDialog(a, 'Get Figure Passport', 'savePassport', 'passport:pickPassportFolder|passport:exportOnly')
  await measureDom(a, 'Export Open Blot package', 'exportOpenBlot', `Boolean(document.querySelector('[data-deposit-dialog]'))`)
  await measureDialog(a, 'Export interactive figure', 'exportInteractive', 'openblot:pickInteractivePath')
  await closeEverything(a)
  log.push(`  times (ms, click -> next view ready): ${JSON.stringify(times)}`)
  if (process.env['BS_FINISH_TIMING_OUT']) fs.writeFileSync(process.env['BS_FINISH_TIMING_OUT'], JSON.stringify(times, null, 2))
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-finish-timing: all checks passed' : `verify-finish-timing: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
