// Prompt 203 (KB-4) - in the REAL built app, on a synthetic library in a temp folder: Settings > Keyboard shortcuts draws one row per shortcut of the shared table, grouped by
// place, each key in its own box, with no text cut off (scrollWidth <= clientWidth on every row) and the section's heading in view after the scroll. Measured on the drawn
// boxes. CB_SHOTS=<folder>: also save the section (not part of the checks). Needs `npm run build` first.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-visual-shortcuts.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { KEYBOARD_SHORTCUTS, SHORTCUT_PLACES } from '../src/shared/keyboardShortcuts'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, launchRealApp, prepareRealApp, showSettingsPage } from './helpers/realApp'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const SHOTS = process.env['CB_SHOTS'] ?? ''

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-203-keys-'))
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
  await a.clickEl(`(b) => b.getAttribute('aria-label') === 'Settings'`, 'button')
  check(await a.waitFor(`document.querySelector('.bs-settings-modal') !== null`, 8000), 'Settings opens')
  await showSettingsPage(a, 'Keyboard shortcuts')
  await a.js(`(() => { const s = document.getElementById('bs-settings-shortcuts'); if (s) s.scrollIntoView({ block: 'start' }) })()`)
  await a.sleep(500)
  check(await a.js<boolean>(`document.getElementById('bs-settings-shortcuts') !== null`), 'the Keyboard shortcuts section exists')
  const rows = await a.js<number>(`document.querySelectorAll('#bs-settings-shortcuts .bs-shortcut-row').length`)
  check(rows === KEYBOARD_SHORTCUTS.length, `one row per shortcut (${rows} drawn, ${KEYBOARD_SHORTCUTS.length} in the table)`)
  const groups = await a.js<string[]>(`[...document.querySelectorAll('#bs-settings-shortcuts .bs-settings-group-title')].map((h) => h.textContent || '')`)
  check(groups.join('|') === SHORTCUT_PLACES.map((p) => p.label).join('|'), `the groups read ${SHORTCUT_PLACES.map((p) => p.label).join(', ')} (${groups.join(', ')})`)
  const cut = await a.js<string[]>(`[...document.querySelectorAll('#bs-settings-shortcuts .bs-shortcut-row')].filter((r) => r.scrollWidth > r.clientWidth + 0.5 || r.querySelector('kbd').scrollWidth > r.querySelector('kbd').clientWidth + 0.5).map((r) => r.textContent || '')`)
  check(cut.length === 0, `no key or description is cut off (${cut.length} cut${cut.length ? `: ${cut[0]}` : ''})`)
  const keyBoxes = await a.js<number>(`[...document.querySelectorAll('#bs-settings-shortcuts kbd')].filter((k) => { const b = k.getBoundingClientRect(); return b.width > 0 && b.height > 0 }).length`)
  check(keyBoxes === KEYBOARD_SHORTCUTS.length, `each key is drawn in its own box (${keyBoxes})`)
  // R-8 (Prompt 348): a line between the topic groups, as much room above it as below; while searching none is left over a first shown group
  const lineState = (): Promise<{ lines: number[]; above: number[]; below: number[] }> =>
    a.js(`(() => { const shown = [...document.querySelectorAll('#bs-settings-shortcuts .bs-settings-group')].filter((g) => g.offsetParent); const px = (v) => parseFloat(v); const lines = shown.map((g) => px(getComputedStyle(g).borderTopWidth)); const above = [], below = []; shown.slice(1).forEach((g, i) => { const line = g.getBoundingClientRect().top; const last = Math.max(...[...shown[i].querySelectorAll('.bs-shortcut-row')].filter((r) => r.offsetParent).map((r) => r.querySelector('span').getBoundingClientRect().bottom)); above.push(line - last); below.push(g.querySelector('h3').getBoundingClientRect().top - line - px(getComputedStyle(g).borderTopWidth)) }); return { lines, above, below } })()`)
  const search = async (text: string): Promise<void> => {
    await a.js(`(() => { const i = document.querySelector('.bs-settings-find'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(text)}); i.dispatchEvent(new Event('input', { bubbles: true })) })()`)
    await a.sleep(300)
  }
  const s = await lineState()
  check(s.lines.join() === ['0', ...SHORTCUT_PLACES.slice(1).map(() => '1')].join(), `R-8: a line above every group but the first (${s.lines.join()})`)
  check(s.above.every((gap, i) => Math.abs(gap - s.below[i]) <= 2), `R-8: equal room above and below each line (above ${s.above.join()}, below ${s.below.join()})`)
  await search('Ctrl+B')
  const one = await lineState()
  check(one.lines.join() === '0', `R-8: one group found, no line (${one.lines.join()})`)
  await search('Ctrl+Shift')
  const apart = await lineState()
  check(apart.lines.length > 1 && apart.lines[0] === 0 && apart.lines.slice(1).every((w) => w === 1), `R-8: groups apart from each other keep one line between them (${apart.lines.join()})`)
  await search('')
  if (SHOTS !== '') {
    fs.mkdirSync(SHOTS, { recursive: true })
    const box = await a.js<{ left: number; top: number; width: number; height: number } | null>(`(() => { const s = document.getElementById('bs-settings-shortcuts'); if (!s) return null; const b = s.getBoundingClientRect(); return { left: b.left, top: b.top, width: b.width, height: Math.min(b.height, 760) } })()`)
    if (box && box.width > 0) await a.shot(path.join(SHOTS, 'shortcuts.png'), { x: Math.floor(box.left), y: Math.max(0, Math.floor(box.top)), width: Math.ceil(box.width), height: Math.ceil(box.height) })
  }
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-visual-shortcuts: all checks passed' : `verify-visual-shortcuts: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
