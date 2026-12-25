// Prompt 197 (WM-3, WM-4) - the workflow map on the empty canvas. Rebuilt by Prompt 322 (spec Rev 343 WN-1, WN-5): the welcome page REPLACES the empty canvas, so this test
// now checks, in the REAL built app with no image open, that the empty centre is the welcome page and no longer the map, measured on the drawn result at three centre widths
// (1280, 640, 600 px; the window is resized so the centre is the wanted width): nothing scrolls sideways or is cut off (text 12 px or larger at 4.5:1), every card is inside the
// page, no two cards overlap. Then the page's step cards open their places as the map's boxes did: New figure (Assemble), Open Gallery (Gallery); Assemble offers the last
// opened figure, which opens (Finish ▾ is drawn), and Prepare with nothing selected shows the page again.
// Synthetic library in a temp folder. BS197_SHOTS=<folder>: also save the page at each width. Needs `npm run build` first.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-visual-workflow-map.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, drawnTextProblems, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const SHOTS = process.env['BS197_SHOTS'] ?? ''

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-197-wm-'))
prepareRealApp(path.join(root, 'ud-normal'))

interface Box { left: number; right: number; top: number; bottom: number }
const WELCOME = `(() => { const e = document.querySelector('.bs-pane--canvas [data-testid="welcome-page"]'); return !!e && e.offsetParent !== null })()`
// the centre's width: Prepare's canvas pane (the welcome page fills it)
const CENTRE = `(() => { const f = document.querySelector('.bs-pane--canvas'); return f ? f.getBoundingClientRect().width : 0 })()`

async function centreTo(a: RealApp, wanted: number): Promise<void> {
  for (let i = 0; i < 3; i++) {
    const now = await a.js<number>(CENTRE)
    if (Math.abs(now - wanted) <= 1) break
    const winWidth = await a.js<number>('window.innerWidth')
    await a.size(Math.round(winWidth + (wanted - now)), 800)
    await a.sleep(400)
  }
}

async function measure(a: RealApp, label: string, shot: string): Promise<void> {
  check(await a.waitFor(WELCOME, 8000), `${label}: the empty centre shows the welcome page`)
  check(await a.js<boolean>(`document.querySelector('.bs-workflow-map') === null`), `${label}: WN-1 no workflow map any more`)
  await a.sleep(400)
  const centre = await a.js<number>(CENTRE)
  check(Math.abs(centre - Number(label.match(/\d+/)?.[0] ?? 0)) <= 2, `${label}: the centre measures ${Math.round(centre)} px`)
  const page = await a.js<{ sw: number; cw: number; box: Box } | null>(`(() => { const p = document.querySelector('.bs-wp'); if (!p) return null; const b = p.getBoundingClientRect(); return { sw: p.scrollWidth, cw: p.clientWidth, box: { left: b.left, right: b.right, top: b.top, bottom: b.bottom } } })()`)
  const cards = await a.js<Box[]>(`[...document.querySelectorAll('.bs-wp-card')].map((el) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom } })`)
  if (!page || cards.length !== 4) {
    check(false, `${label}: the page and its four cards measured`)
    return
  }
  check(page.sw <= page.cw, `${label}: nothing scrolls sideways (${page.sw}/${page.cw})`)
  check(cards.every((b) => b.left >= page.box.left - 0.5 && b.right <= page.box.right + 0.5), `${label}: every card is inside the page`)
  let overlap = false
  for (let i = 0; i < cards.length; i++)
    for (let j = i + 1; j < cards.length; j++) {
      const p = cards[i]
      const q = cards[j]
      if (p.left < q.right - 0.5 && q.left < p.right - 0.5 && p.top < q.bottom - 0.5 && q.top < p.bottom - 0.5) overlap = true
    }
  check(!overlap, `${label}: no two cards overlap`)
  const problems = await drawnTextProblems(a, '.bs-wp')
  check(problems.length === 0, `${label}: nothing cut off, text 12 px or larger at 4.5:1${problems.length ? ` (${problems.slice(0, 4).join('; ')})` : ''}`)
  if (SHOTS !== '') await a.shot(path.join(SHOTS, shot))
}

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  const fixture = await buildFixture(root)
  // a last opened figure, so Assemble offers it
  const settingsFile = path.join(root, 'ud-normal', 'settings.json')
  const stored = JSON.parse(fs.readFileSync(settingsFile, 'utf8')) as Record<string, unknown>
  stored['lastOpenedFigureId'] = { [fixture.library]: fixture.figures.review }
  fs.writeFileSync(settingsFile, JSON.stringify(stored))
  if (SHOTS !== '') fs.mkdirSync(SHOTS, { recursive: true })
  const a = await launchRealApp(root)
  await a.size(1280, 800)
  await centreTo(a, 1280)
  await measure(a, 'at 1280 px of centre', 'welcome-1280.png')
  await centreTo(a, 640)
  await measure(a, 'at 640 px of centre', 'welcome-640.png')
  await centreTo(a, 600)
  await measure(a, 'at 600 px of centre', 'welcome-600.png')
  await a.size(1280, 800)
  await a.sleep(400)
  const tabActive = (label: string): Promise<boolean> => a.js<boolean>(`(() => { const t = document.querySelector('[data-label="${label}"]'); return !!t && t.classList.contains('bs-topbar-tab--active') })()`)
  const press = (action: string): Promise<boolean> => a.clickEl(`(b) => b.getAttribute('data-welcome-action') === ${JSON.stringify(action)}`, '[data-welcome-action]')
  const toPrepare = async (): Promise<void> => {
    await a.js(`(() => { const t = document.querySelector('[data-label="Prepare"]'); if (t) t.click() })()`)
    await a.sleep(600)
  }
  check(await press('newFigure'), 'the Assemble card\'s New figure is on the page')
  await a.sleep(800)
  check(await tabActive('Assemble'), 'New figure opens Assemble')
  await a.clickEl(`(b) => (b.textContent || '').trim() === 'Cancel'`, '.bs-new-panel-form button')
  check(await a.waitFor(`[...document.querySelectorAll('a, button')].some((x) => (x.textContent || '').trim() === 'Open last opened figure')`, 6000), 'Assemble offers the last opened figure')
  await a.js(`(() => { const x = [...document.querySelectorAll('a, button')].find((y) => (y.textContent || '').trim() === 'Open last opened figure'); if (x) x.click() })()`)
  check(await a.waitFor(`document.querySelector('[data-tutorial="export-figure"]') !== null`, 8000), 'the figure opens, so Finish ▾ is drawn')
  await toPrepare()
  check(await a.waitFor(WELCOME, 4000), 'Prepare with nothing selected shows the welcome page again')
  check(await press('gallery'), 'the Gallery card\'s Open Gallery is on the page')
  await a.sleep(600)
  check(await tabActive('Gallery'), 'Open Gallery opens Gallery')
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-visual-workflow-map: all checks passed' : `verify-visual-workflow-map: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
