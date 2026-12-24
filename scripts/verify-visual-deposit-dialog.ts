// Prompt 300 (spec Rev 337 OB-D2, OB-V5 design laws) - the `Export for a data repository` dialog in the REAL built app, on a SYNTHETIC library in a temp folder
// (scripts/helpers/openBlotE2eLibrary.ts), in the light and the dark theme, without and with a signing key: every text 12 px or larger, 4.5:1 contrast, nothing cut
// off; one primary button (`Export`), `Cancel` before it; the six fields and their labels; screenshots in qa-shots/300/ (BS300_SHOTS to move them). Cancel writes
// nothing. Needs `npm run build` first.   npm run verify -- --lane 300 --only visual-deposit-dialog --timeout 300
import { app, dialog } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildProblem, drawnTextProblems, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'
import { buildE2eLibrary, openE2eFigure, runFinishEntry, setFieldJs, setTheme } from './helpers/openBlotE2eLibrary'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-300-deposit-'))
const userData = path.join(root, 'ud')
prepareRealApp(userData)
const SHOTS = process.env['BS300_SHOTS'] ?? path.resolve('qa-shots/300')

// printed as it goes, so a timeout still shows how far the run got
const log = { push: (line: string): void => console.log(line) }
let failures = 0
function check(cond: boolean, label: string, detail = ''): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${!cond && detail ? `: ${detail}` : ''}`)
  if (!cond) failures++
}
const asked: string[] = []
const d = dialog as unknown as Record<string, unknown>
d.showSaveDialog = async () => {
  asked.push('save')
  return { canceled: true }
}

const RECT = `(() => { const b = document.querySelector('[data-deposit-dialog]').getBoundingClientRect(); return { x: Math.max(0, Math.floor(b.left) - 8), y: Math.max(0, Math.floor(b.top) - 8), width: Math.ceil(b.width) + 16, height: Math.ceil(b.height) + 16 } })()`

async function look(a: RealApp, tag: string): Promise<void> {
  const facts = await a.js<{ labels: string[]; buttons: string[]; primary: string[]; clipped: string[]; inView: boolean }>(`(() => {
    const dlg = document.querySelector('[data-deposit-dialog]')
    const r = dlg.getBoundingClientRect()
    const clipped = [...dlg.querySelectorAll('input, textarea, select, button, .bs-deposit-label, .bs-deposit-hint, label')].filter((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && (b.left < r.left - 0.5 || b.right > r.right + 0.5 || e.scrollWidth > e.clientWidth + 1 && e.tagName === 'BUTTON') }).map((e) => e.tagName + ':' + (e.textContent || e.getAttribute('data-deposit-field') || '').trim().slice(0, 30))
    return { labels: [...dlg.querySelectorAll('.bs-deposit-label')].map((e) => e.textContent), buttons: [...dlg.querySelectorAll('.bs-paste-edits-actions button')].map((b) => b.textContent.trim()),
      primary: [...dlg.querySelectorAll('.bs-btn--primary')].map((b) => b.textContent.trim()), clipped, inView: r.top >= 0 && r.bottom <= window.innerHeight && r.left >= 0 && r.right <= window.innerWidth }
  })()`)
  check(facts.labels.join('|') === 'Title|Creators|Description|Licence|Keywords', `${tag}: the fields ${facts.labels.join(', ')}`)
  check(facts.buttons.join('|') === 'Cancel|Export' && facts.primary.join() === 'Export', `${tag}: Cancel then Export, one primary (${facts.primary.join(', ')})`)
  check(facts.clipped.length === 0 && facts.inView, `${tag}: nothing cut off, the dialog inside the window`, facts.clipped.join('; '))
  const problems = await drawnTextProblems(a, '[data-deposit-dialog]')
  check(problems.length === 0, `${tag}: text 12 px or larger, contrast 4.5:1, nothing clipped`, problems.slice(0, 6).join('; '))
  await a.shot(path.join(SHOTS, `deposit-${tag}.png`), await a.js(RECT))
}

async function run(): Promise<void> {
  await buildE2eLibrary(root, [{ dir: userData, theme: 'lightModern' }])
  const a = await launchRealApp(root)
  check(await openE2eFigure(a), 'the figure is open')
  for (const [w, h] of [[1280, 800], [1100, 700]] as const) {
    if (a.win.isMaximized()) a.win.unmaximize()
    await a.size(w, h)
    await runFinishEntry(a, 'exportOpenBlot')
    check(await a.waitFor(`!!document.querySelector('[data-deposit-dialog]')`, 20000), `${w} x ${h}: the dialog opens`)
    for (const theme of ['lightModern', 'darkModern']) {
      await setTheme(a, theme)
      await look(a, `nokey-${theme === 'lightModern' ? 'light' : 'dark'}-${w}x${h}`)
    }
    await setTheme(a, 'lightModern')
    await a.clickEl(`b => (b.textContent || '').trim() === 'Cancel'`, '[data-deposit-dialog] button')
    check(await a.waitFor(`!document.querySelector('[data-deposit-dialog]')`, 5000), `${w} x ${h}: Cancel closes it`)
  }
  await a.size(1280, 800)
  const created = await a.js<{ ok: boolean }>(`window.api.signing.create('Ann Example', '0000-0002-1825-0097')`)
  check(created.ok, 'a signing key is made')
  await runFinishEntry(a, 'exportOpenBlot')
  await a.waitFor(`!!document.querySelector('[data-deposit-dialog]')`, 20000)
  // a bad ORCID iD: one plain line, the dialog stays
  await a.js(setFieldJs('creators', 'Ann Example; 0000-0002-1825-0097\nSomeone; 1234-5678'))
  await a.sleep(150)
  await a.js(`document.querySelector('[data-deposit-export]').click()`)
  await a.sleep(400)
  const err = await a.js<string>(`(document.querySelector('[data-deposit-error]') || {}).textContent || ''`)
  check(err === 'Creators, line 2: "1234-5678" is not a valid ORCID iD' && asked.length === 0, `a wrong ORCID iD: "${err}", no save dialog`)
  for (const theme of ['lightModern', 'darkModern']) {
    await setTheme(a, theme)
    await look(a, `key-error-${theme === 'lightModern' ? 'light' : 'dark'}`)
  }
  await setTheme(a, 'lightModern')
  await a.js(setFieldJs('creators', 'Ann Example; 0000-0002-1825-0097'))
  await a.sleep(150)
  await a.js(`document.querySelector('[data-deposit-export]').click()`)
  await a.sleep(800)
  check(asked.length === 1 && (await a.js<boolean>(`!!document.querySelector('[data-deposit-dialog]')`)), 'Export asks for the file; a cancelled save dialog leaves the dialog open, nothing written')
  const signed = await a.js<{ checked: boolean; disabled: boolean }>(`(() => { const c = document.querySelector('[data-deposit-field="sign"]'); return { checked: c.checked, disabled: c.disabled } })()`)
  check(signed.checked && !signed.disabled, 'with a key: Sign this package checked')
  for (const theme of ['lightModern', 'darkModern']) {
    await setTheme(a, theme)
    await look(a, `key-${theme === 'lightModern' ? 'light' : 'dark'}`)
  }
}

async function main(): Promise<void> {
  try {
    const problem = buildProblem()
    if (problem) check(false, `the real app can be started: ${problem}`)
    else await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(failures === 0 ? 'verify-visual-deposit-dialog: all checks passed' : `verify-visual-deposit-dialog: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
