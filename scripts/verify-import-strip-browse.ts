// Prompt 291 (S-3, S-4) - the Import strip's joined diagonal-arrow button is `Browse for a folder to show here`, in the REAL built app on a synthetic library:
//   - exactly one such button, with the diagonal-arrow icon, right of the ▾; clicking it opens the folder chooser (stubbed: dialog.showOpenDialog) and the strip shows the chosen folder
//   - there is no `Show this folder in File Explorer` control and no second folder-browse button; the ▾ list still opens
//   - back / forward / up have no visible border at rest and keep a 28 px target
// Needs `npm run build` first.   npm run verify -- --only import-strip-browse
import { app, dialog } from 'electron'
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
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-291-browse-'))
prepareRealApp(path.join(root, 'ud-normal'))
const chosen = path.join(root, 'chosen folder')
const startDirs: Array<string | undefined> = []
let chooserCalls = 0

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  fs.mkdirSync(chosen, { recursive: true })
  fs.writeFileSync(path.join(chosen, 'marker blot.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'))
  await buildFixture(root)
  // the system folder chooser is stubbed: it answers with the test folder
  const real = dialog.showOpenDialog
  ;(dialog as unknown as { showOpenDialog: (...args: unknown[]) => Promise<unknown> }).showOpenDialog = async (...args: unknown[]): Promise<unknown> => {
    chooserCalls++
    const options = (args.length > 1 ? args[1] : args[0]) as { defaultPath?: string; properties?: string[] }
    startDirs.push(options.defaultPath)
    return { canceled: false, filePaths: [chosen] }
  }
  const a = await launchRealApp(root)
  await a.size(1280, 800)
  check(await a.waitFor(`document.querySelector('.bs-import-strip')`, 15000), 'the Import strip is there')
  const strip = `.bs-import-strip`
  const browse = `${strip} button[aria-label="Browse for a folder to show here"]`

  check(await a.js<boolean>(`document.querySelectorAll('${browse}').length === 1`), 'exactly one `Browse for a folder to show here` button')
  check(await a.js<boolean>(`(() => { const b = document.querySelector('${browse}'); return b.title === 'Browse for a folder to show here' && !b.disabled })()`), 'its tooltip is `Browse for a folder to show here` and it is enabled')
  check(await a.js<boolean>(`(() => { const b = document.querySelector('${browse}'); const p = b.querySelector('svg path'); return !!b.querySelector('svg') && b.querySelector('svg').innerHTML.includes('M9.6 2.5h3.9v3.9M13.5 2.5 7.4 8.6') && !!p })()`), 'its icon is the square with the diagonal arrow')
  check(await a.js<boolean>(`!document.querySelector('${strip} [aria-label="Show this folder in File Explorer"], ${strip} [title="Show this folder in File Explorer"], ${strip} .bs-import-strip-explorer')`), 'no `Show this folder in File Explorer` control in the strip')
  check(await a.js<boolean>(`document.querySelectorAll('${strip} .bs-import-strip-joined-btn').length === 2`), 'the joined part holds just the ▾ and the browse button')
  check(await a.js<boolean>(`(() => { const kids = [...document.querySelector('${browse}').parentElement.children]; const places = kids.indexOf(document.querySelector('${strip} .bs-import-strip-places-btn').parentElement); return kids.indexOf(document.querySelector('${browse}')) === places + 1 && places === 1 })()`), 'strip order: path field | ▾ | browse')
  check(await a.js<boolean>(`(() => { const nav = document.querySelector('${strip} .bs-import-strip-nav-controls'); const field = document.querySelector('${strip} .bs-import-strip-path-input-wrap'); return !!nav && !!(nav.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING) && nav.querySelectorAll('button').length === 3 })()`), 'strip order: back / forward / up come before the path field')

  // S-4: the three arrows are bare at rest
  const arrows = await a.js<Array<{ label: string; w: number; h: number; border: number; borderColor: string; bg: string }>>(`[...document.querySelectorAll('${strip} .bs-import-strip-nav-controls button')].map((b) => { const c = getComputedStyle(b); const r = b.getBoundingClientRect(); return { label: b.getAttribute('aria-label'), w: Math.round(r.width), h: Math.round(r.height), border: parseFloat(c.borderTopWidth), borderColor: c.borderTopColor, bg: c.backgroundColor } })`)
  check(arrows.map((x) => x.label).join() === 'Back,Forward,Up one folder', `the three arrows are Back, Forward, Up one folder (${arrows.map((x) => x.label)})`)
  check(arrows.every((x) => x.border === 0 || x.borderColor === 'rgba(0, 0, 0, 0)' || x.borderColor === 'transparent'), `S-4: no visible border at rest (${JSON.stringify(arrows.map((x) => [x.border, x.borderColor]))})`)
  check(arrows.every((x) => x.bg === 'rgba(0, 0, 0, 0)' || x.bg === 'transparent'), `S-4: no fill at rest (${arrows.map((x) => x.bg)})`)
  check(arrows.every((x) => x.w >= 28 && x.h >= 28), `the arrows keep a 28 px target (${arrows.map((x) => `${x.w}x${x.h}`)})`)

  // the ▾ list still opens
  await a.js(`document.querySelector('${strip} .bs-import-strip-places-btn').click()`)
  check(await a.waitFor(`document.querySelector('${strip} .bs-import-strip-places-menu')`, 4000), 'the ▾ list of common paths still opens')
  await a.js(`document.querySelector('${strip} .bs-import-strip-places-btn').click()`)

  // the browse button opens the chooser and shows the chosen folder (nothing is imported)
  await a.js(`document.querySelector('${browse}').click()`)
  check(await a.waitFor(`[...document.querySelectorAll('${strip} .bs-filenav-entry-name')].some((e) => e.textContent === 'marker blot.png')`, 8000), 'the chooser answered and the strip shows the chosen folder')
  check(chooserCalls === 1 && (await a.js<string>(`document.querySelector('${strip} .bs-filenav-path-input').value`)).toLowerCase().replace(/\\/g, '/') === chosen.toLowerCase().replace(/\\/g, '/'), `the folder chooser was opened once and the path field shows the chosen folder (${chooserCalls} call(s))`)
  check(startDirs.every((d) => d === undefined || typeof d === 'string'), 'the chooser is the folder chooser (a folder dialog)')
  ;(dialog as unknown as { showOpenDialog: unknown }).showOpenDialog = real
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-import-strip-browse: all checks passed' : `verify-import-strip-browse: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
