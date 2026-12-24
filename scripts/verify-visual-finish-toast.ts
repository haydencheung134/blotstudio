// Prompt 193 (the lesson of Prompt 190's D1) - a test that looks at the DRAWN result of the REAL built app (out/main + out/renderer, started on a temp userData folder and a synthetic library):
//   `Finish` (the label and the arrow) has a real fill and a label that reads on it (contrast >= 4.5) in the light AND the dark theme, and nothing else in the figure toolbar is filled
//   (one standout); the toast after `Save to library` keeps all three buttons inside the window at 1280, 900 and 640 px and is not taller than needed.
// Needs `npm run build` first (level 0 does it); the test says so when the build is older than the source.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-visual-finish-toast.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, contrastRatio, launchRealApp, parseColour, prepareRealApp, type RealApp, showSettingsPage } from './helpers/realApp'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-193-visual-'))
prepareRealApp(path.join(root, 'ud-normal'))

interface Drawn {
  main: { bg: string; color: string; x: number; y: number; w: number; h: number; text: string } | null
  arrow: { bg: string; color: string; w: number; h: number } | null
  otherFilled: string[]
}

const DRAWN = `(() => {
  const main = document.querySelector('.bs-figure-grid-finish-main')
  const arrow = document.querySelector('.bs-figure-grid-finish-arrow')
  const read = (e) => { if (!e) return null; const s = getComputedStyle(e); const r = e.getBoundingClientRect(); return { bg: s.backgroundColor, color: s.color, x: r.x, y: r.y, w: r.width, h: r.height, text: (e.textContent || '').trim() } }
  const other = [...document.querySelectorAll('.bs-figure-grid-toolbar-btn')].filter((b) => b.offsetParent && !b.classList.contains('bs-figure-grid-toolbar-btn--primary') && !b.classList.contains('bs-figure-grid-toolbar-btn--active'))
    .filter((b) => { const a = getComputedStyle(b).backgroundColor.match(/rgba?\\(([^)]+)\\)/); if (!a) return false; const p = a[1].split(',').map((x) => Number(x.trim())); return (p.length > 3 ? p[3] : 1) > 0.05 })
    .map((b) => (b.textContent || b.title || b.className).trim().slice(0, 30))
  return { main: read(main), arrow: read(arrow), otherFilled: other }
})()`

async function finishChecks(app2: RealApp, theme: string): Promise<void> {
  const d = await app2.js<Drawn>(DRAWN)
  check(d.main !== null && d.arrow !== null, `${theme}: the Finish button and its arrow are in the figure toolbar`)
  if (!d.main || !d.arrow) return
  for (const [name, part] of [['label', d.main], ['arrow', d.arrow]] as const) {
    const bg = parseColour(part.bg)
    check(bg[3] > 0.9, `${theme}: Finish ${name} has a solid fill (computed background ${part.bg})`)
    const ratio = bg[3] > 0 ? contrastRatio(parseColour(part.color), bg) : 1
    check(ratio >= 4.5, `${theme}: Finish ${name} text ${part.color} on ${part.bg} reads (contrast ${ratio.toFixed(2)}, needs 4.5)`)
    check(part.w >= 10 && part.h >= 16, `${theme}: Finish ${name} has a real size (${Math.round(part.w)} x ${Math.round(part.h)})`)
  }
  check(d.main.text === 'Finish', `${theme}: the label says Finish ("${d.main.text}")`)
  const win = await app2.js<{ w: number; h: number }>('({ w: window.innerWidth, h: window.innerHeight })')
  check(d.main.x >= 0 && d.main.x + d.main.w <= win.w && d.main.y >= 0 && d.main.y + d.main.h <= win.h, `${theme}: the Finish button is inside the window`)
  check(d.otherFilled.length === 0, `${theme}: nothing else in the toolbar is filled (one standout): ${d.otherFilled.join(', ') || 'none'}`)
}

interface ToastBox {
  toast: { l: number; t: number; r: number; b: number } | null
  actions: Array<{ label: string; l: number; r: number; t: number; b: number }>
  win: { w: number; h: number }
}
const TOAST = `(() => {
  const toast = [...document.querySelectorAll('.bs-toast')].find((e) => (e.textContent || '').includes('Saved to'))
  const win = { w: window.innerWidth, h: window.innerHeight }
  if (!toast) return { toast: null, actions: [], win }
  const b = toast.getBoundingClientRect()
  const actions = [...toast.querySelectorAll('.bs-toast-action')].map((a) => { const r = a.getBoundingClientRect(); return { label: (a.textContent || '').trim(), l: r.left, r: r.right, t: r.top, b: r.bottom } })
  return { toast: { l: b.left, t: b.top, r: b.right, b: b.bottom }, actions, win }
})()`

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  await buildFixture(root)
  const a = await launchRealApp(root)
  await a.clickEl(`b => (b.textContent || '').trim() === 'My Figures'`)
  await a.sleep(700)
  await a.js(`(() => { const rows = [...document.querySelectorAll('.bs-tree-cell--name')].filter((e) => (e.textContent || '').trim().startsWith('Figure 2')); rows[0].click() })()`)
  await a.sleep(2500)

  log.push('1. Finish is drawn: light theme')
  await finishChecks(a, 'light')

  log.push('2. the toast after Save to library')
  const fin = await a.centerOf('.bs-figure-grid-finish-wrap')
  if (fin) await a.hover(fin.x + 20, fin.y)
  if (!(await a.js<boolean>(`Boolean(document.querySelector('.bs-figure-grid-export-menu'))`))) await a.clickEl(`b => (b.textContent || '').trim() === '▾'`, '.bs-figure-grid-finish-wrap button')
  check(await a.clickEl(`b => (b.textContent || '').trim().startsWith('Save to library')`, '.bs-figure-grid-export-menu button'), 'the Finish menu offers Save to library and it was pressed')
  check(await a.waitFor(`[...document.querySelectorAll('.bs-toast')].some((e) => (e.textContent || '').includes('Saved to'))`, 30000), 'the toast "Saved to ..." appears')
  let tallest = 0
  for (const width of [1280, 900, 640]) {
    await a.size(width, 800)
    const t = await a.js<ToastBox>(TOAST)
    check(t.toast !== null && t.actions.length === 3, `${width} px: the toast has its three buttons (${t.actions.map((x) => x.label).join(' | ')})`)
    if (!t.toast) continue
    check(t.toast.r <= t.win.w && t.toast.l >= 0 && t.toast.b <= t.win.h, `${width} px: the toast is inside the window (right edge ${Math.round(t.toast.r)} of ${t.win.w})`)
    check(t.actions.every((x) => x.l >= t.toast!.l && x.r <= t.toast!.r && x.r <= t.win.w), `${width} px: every button is fully inside the toast and the window (right edges ${t.actions.map((x) => Math.round(x.r)).join(', ')})`)
    tallest = Math.max(tallest, t.toast.b - t.toast.t)
    if (width === 1280) check(new Set(t.actions.map((x) => Math.round(x.t))).size === 1, '1280 px: the three buttons sit on one row (the toast is not taller than needed)')
  }
  check(tallest > 0 && tallest <= 170, `the toast never grows taller than needed (tallest ${Math.round(tallest)} px, at most 170)`)
  await a.size(1280, 800)

  log.push('3. Finish is drawn: dark theme')
  await showSettingsPage(a, 'Appearance')
  await a.sleep(600)
  check(await a.clickEl(`l => (l.textContent || '').trim() === 'Dark Modern'`, 'label'), 'Settings > Appearance > Dark Modern was chosen')
  await a.sleep(800)
  await a.clickEl(`b => (b.textContent || '').trim() === 'Close'`)
  await a.sleep(600)
  const dark = await a.js<string>(`getComputedStyle(document.body).backgroundColor`)
  const darkBg = parseColour(dark)
  check(darkBg[0] < 90 && darkBg[1] < 90 && darkBg[2] < 90, `the app is now dark (page background ${dark})`)
  await finishChecks(a, 'dark')
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-visual-finish-toast: all checks passed' : `verify-visual-finish-toast: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
