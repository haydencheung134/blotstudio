// Prompt 283 (spec Rev 330 K-17) - font family and size consistency in Settings and My Figures, in the REAL built app on a SYNTHETIC library in a temp folder:
//   every <select>, field (<input> that takes text or a number), <textarea>, label and button of every Settings page and of the My Figures view (a figure open, so its
//   Details strip and font dropdown are on screen) computes to the UI font family (the one the page body has) and a size of the type scale (11, 12, 13, 15 or 16 px).
//   A font PICKER may preview a font on its own <option> entries; the closed control still shows its value in the UI font.
// Needs `npm run build` first.   npm run verify -- --lane 283 --only verify-font-consistency --timeout 300
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp, showSettingsPage } from './helpers/realApp'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-283-font-'))
prepareRealApp(path.join(root, 'ud-normal'))

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string, detail = ''): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${!cond && detail ? `: ${detail}` : ''}`)
  if (!cond) failures++
}

interface Offender { el: string; family: string; size: string }
// every visible control in `scope` whose computed font family differs from the body's or whose size is off the scale; returns [count scanned, offenders]
const SCAN = (scope: string): string => `(() => {
  const bodyFamily = getComputedStyle(document.body).fontFamily
  const SCALE = ['11px', '12px', '13px', '15px', '16px']
  const out = []
  let n = 0
  const skip = (e) => e.matches('input[type=checkbox], input[type=radio], input[type=range], input[type=color], input[type=file], input[type=hidden]')
  for (const e of document.querySelectorAll(${JSON.stringify(scope)} + ' select, ' + ${JSON.stringify(scope)} + ' input, ' + ${JSON.stringify(scope)} + ' textarea, ' + ${JSON.stringify(scope)} + ' label, ' + ${JSON.stringify(scope)} + ' button')) {
    if (skip(e)) continue
    const r = e.getBoundingClientRect()
    if (r.width === 0 || r.height === 0) continue
    n++
    const s = getComputedStyle(e)
    if (s.fontFamily !== bodyFamily || !SCALE.includes(s.fontSize)) {
      out.push({ el: e.tagName.toLowerCase() + (e.className && typeof e.className === 'string' ? '.' + e.className.split(' ').slice(0, 2).join('.') : '') + ' "' + (e.value || e.textContent || e.getAttribute('aria-label') || '').toString().trim().slice(0, 24) + '"', family: s.fontFamily.slice(0, 40), size: s.fontSize })
    }
  }
  return { n, out }
})()`

async function scan(a: RealApp, scope: string, label: string): Promise<void> {
  const r = await a.js<{ n: number; out: Offender[] }>(SCAN(scope))
  check(r.n > 0, `${label}: controls were found (${r.n})`)
  check(r.out.length === 0, `${label}: every control is in the UI font and a scale size (${r.n} scanned)`, r.out.slice(0, 8).map((o) => `${o.el} ${o.family} ${o.size}`).join(' | '))
}

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  await buildFixture(root)
  const a = await launchRealApp(root)
  if (a.win.isMaximized()) a.win.unmaximize()
  await a.size(1280, 800)
  const bodyFamily = await a.js<string>(`getComputedStyle(document.body).fontFamily`)
  check(/Segoe UI/.test(bodyFamily), `the page body is in the UI font stack (${bodyFamily})`)

  log.push('1. Settings, every page')
  check(await showSettingsPage(a, 'Appearance'), 'Settings opened')
  const pages = await a.js<string[]>(`[...document.querySelectorAll('.bs-settings-nav [role="tab"]')].map((t) => t.textContent.trim())`)
  check(pages.length >= 5, `Settings lists its pages (${pages.join(', ')})`)
  for (const page of pages) {
    check(await showSettingsPage(a, page), `Settings page ${page} opened`)
    await a.sleep(300)
    await scan(a, '.bs-settings-modal', `Settings > ${page}`)
  }
  await a.js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
  await a.sleep(400)

  log.push('2. My Figures')
  check(await a.clickEl(`(b) => (b.textContent || '').trim() === 'My Figures'`, 'button'), 'the My Figures tab')
  check(await a.waitFor(`document.querySelector('.bs-panel-list-row') !== null`, 10000), 'the figure list shows rows')
  await a.sleep(500)
  await scan(a, '.bs-panel-list', 'My Figures list')
  await a.clickEl(`(r) => !r.classList.contains('bs-panel-list-row--empty-folder') && r.getAttribute('data-item-type') !== 'folder'`, '.bs-panel-list-row')
  await a.sleep(1500)
  const grid = await a.js<boolean>(`document.querySelector('.bs-figure-grid-fontfamily-select') !== null`)
  check(grid, 'a figure is open: its font dropdown is on screen')
  const dd = await a.js<{ family: string; size: string }>(`(() => { const s = getComputedStyle(document.querySelector('.bs-figure-grid-fontfamily-select')); return { family: s.fontFamily, size: s.fontSize } })()`)
  check(dd.family === bodyFamily && ['11px', '12px', '13px', '15px', '16px'].includes(dd.size), `the font dropdown (Figures / Template font) shows its value in the UI font (${dd.family} ${dd.size})`)
  await scan(a, 'body', 'the whole window (My Figures shown)')
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-font-consistency: all checks passed' : `verify-font-consistency: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
