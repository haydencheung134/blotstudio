// Prompt 197 (WM-3, WM-4) - in the REAL built app, with no image open: the workflow map shows three boxes (Import and Label, My Figures, Gallery), an arrow out to a lighter Review box,
// and no way to hide it. Measured on the drawn result at three centre widths (1280, 640, 600 px; the window is resized so the centre is the wanted width): no box, name or line
// overflows (scrollWidth <= clientWidth), no two boxes overlap, every box is inside the map, the row is one row at 1280 and 640 and stacked (arrows down) at 600. Review is drawn
// dashed and the other boxes solid; the box border and the arrow stroke are the same width; every name is at least 4.5:1 against its background. Each box opens its place: Import and
// Label focuses the Import strip; My Figures and Gallery switch tab; Review opens My Figures and focuses Finish ▾ (a figure is opened first so Finish is drawn).
// Synthetic library in a temp folder. BS197_SHOTS=<folder>: also save the map at each width. Needs `npm run build` first.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-visual-workflow-map.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, contrastRatio, launchRealApp, parseColour, prepareRealApp, type RealApp } from './helpers/realApp'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const SHOTS = process.env['BS197_SHOTS'] ?? ''

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-197-wm-'))
prepareRealApp(path.join(root, 'ud-normal'))

interface Box { left: number; right: number; top: number; bottom: number; sw: number; cw: number }
const BOX = (sel: string): string => `[...document.querySelectorAll(${JSON.stringify(sel)})].map((el) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, sw: el.scrollWidth, cw: el.clientWidth } })`
// drawn style of each box: its border style and width, its name's colour and the colour behind it (the nearest opaque background)
const DRAWN = `[...document.querySelectorAll('.bs-workflow-map__box')].map((el) => {
  const cs = getComputedStyle(el)
  const name = el.querySelector('.bs-workflow-map__name')
  const ink = getComputedStyle(name).color
  let node = el
  let bg = 'rgb(255, 255, 255)'
  while (node) { const c = getComputedStyle(node).backgroundColor; if (c && !/rgba\\(0, 0, 0, 0\\)|transparent/.test(c)) { bg = c; break } node = node.parentElement }
  return { style: cs.borderTopStyle, width: cs.borderTopWidth, ink, bg }
})`
const ARROW_STROKE = `(() => { const p = [...document.querySelectorAll('.bs-workflow-map__arrow--right path')][0]; return p ? getComputedStyle(p).strokeWidth : '' })()`
// the centre's width: the frame that wraps the map (the empty centre)
const CENTRE = `(() => { const f = document.querySelector('.bs-workflow-map-frame'); return f ? f.getBoundingClientRect().width : 0 })()`

async function centreTo(a: RealApp, wanted: number): Promise<void> {
  const now = await a.js<number>(CENTRE)
  const winWidth = await a.js<number>('window.innerWidth')
  await a.size(Math.round(winWidth + (wanted - now)), 800)
  await a.sleep(400)
}

async function measure(a: RealApp, label: string, shot: string, expectStacked: boolean): Promise<void> {
  check(await a.waitFor(`document.querySelectorAll('.bs-workflow-map__box').length === 4`, 8000), `${label}: the map shows three boxes and Review (four boxes)`)
  await a.sleep(400)
  const centre = await a.js<number>(CENTRE)
  check(Math.abs(centre - Number(label.match(/\d+/)?.[0] ?? 0)) <= 2, `${label}: the centre measures ${Math.round(centre)} px`)
  const map = await a.js<Box | null>(`(() => { const m = document.querySelector('.bs-workflow-map'); if (!m) return null; const b = m.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, sw: m.scrollWidth, cw: m.clientWidth } })()`)
  const boxes = await a.js<Box[]>(BOX('.bs-workflow-map__box'))
  const names = await a.js<Box[]>(BOX('.bs-workflow-map__name'))
  const lines = await a.js<Box[]>(BOX('.bs-workflow-map__line'))
  if (!map || boxes.length !== 4) {
    check(false, `${label}: four boxes measured`)
    return
  }
  check(boxes.every((b) => b.sw <= b.cw), `${label}: no box overflows (${boxes.map((b) => `${b.sw}/${b.cw}`).join(' ')})`)
  check(names.every((b) => b.sw <= b.cw) && lines.every((b) => b.sw <= b.cw), `${label}: no name or line overflows its box`)
  check(boxes.every((b) => b.left >= map.left && b.right <= map.right + 1 && b.top >= map.top && b.bottom <= map.bottom + 1), `${label}: every box is inside the map`)
  let overlap = false
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const p = boxes[i]
      const q = boxes[j]
      if (p.left < q.right - 0.5 && q.left < p.right - 0.5 && p.top < q.bottom - 0.5 && q.top < p.bottom - 0.5) overlap = true
    }
  check(!overlap, `${label}: no two boxes overlap`)
  const stacked = boxes[1].top >= boxes[0].bottom - 1
  check(stacked === expectStacked, `${label}: ${expectStacked ? 'stacked (the boxes sit one under another, arrows down, Review last)' : 'one row (the boxes sit side by side)'}`)
  const drawn = await a.js<{ style: string; width: string; ink: string; bg: string }[]>(DRAWN)
  check(drawn.length === 4 && drawn.slice(0, 3).every((d) => d.style === 'solid') && drawn[3].style === 'dashed', `${label}: the three boxes are solid and Review is dashed (${drawn.map((d) => d.style).join(' ')})`)
  const stroke = await a.js<string>(ARROW_STROKE)
  check(drawn.every((d) => d.width === stroke) && stroke !== '', `${label}: box borders and arrow strokes are one width (${drawn[0]?.width}, arrow ${stroke})`)
  const ratios = drawn.map((d) => contrastRatio(parseColour(d.ink), parseColour(d.bg)))
  check(ratios.every((r) => r >= 4.5), `${label}: every box name is at least 4.5:1 against its background (${ratios.map((r) => r.toFixed(1)).join(' ')})`)
  if (SHOTS !== '') await a.shot(path.join(SHOTS, shot))
}

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  const fixture = await buildFixture(root)
  // open the review figure at launch (lastOpenedFigureId is read by My Figures), so Finish ▾ is drawn when My Figures is opened
  const settingsFile = path.join(root, 'ud-normal', 'settings.json')
  const stored = JSON.parse(fs.readFileSync(settingsFile, 'utf8')) as Record<string, unknown>
  stored['lastOpenedFigureId'] = { [fixture.library]: fixture.figures.review }
  fs.writeFileSync(settingsFile, JSON.stringify(stored))
  const a = await launchRealApp(root)
  await a.size(1280, 800)
  await centreTo(a, 1280)
  await measure(a, 'at 1280 px of centre', 'map-1280.png', false)
  await centreTo(a, 640)
  await measure(a, 'at 640 px of centre', 'map-640.png', false)
  await centreTo(a, 600)
  await measure(a, 'at 600 px of centre', 'map-600.png', true)
  await a.size(1280, 800)
  await a.sleep(400)
  // no way to hide it
  check(!(await a.js<boolean>(`[...document.querySelectorAll('button')].some((b) => /Hide this/.test(b.textContent || ''))`)), 'there is no Hide this link')
  // each box opens its place
  const tabActive = (label: string): Promise<boolean> => a.js<boolean>(`(() => { const t = document.querySelector('[data-label="${label}"]'); return !!t && t.classList.contains('bs-topbar-tab--active') })()`)
  const clickBox = (step: string): Promise<boolean> => a.js<boolean>(`(() => { const b = document.querySelector('[data-workflow-step="${step}"]'); if (!b) return false; b.click(); return true })()`)
  const toImport = async (): Promise<void> => {
    await a.js(`(() => { const t = document.querySelector('[data-label="Import and Label"]'); if (t) t.click() })()`)
    await a.sleep(800)
  }
  check(await a.waitFor(`document.querySelector('[data-workflow-step="figures"]') !== null`, 4000), 'the map is on screen before the tab clicks')
  check(await clickBox('figures'), 'the My Figures box is on the map')
  await a.sleep(800)
  check(await tabActive('My Figures'), 'the My Figures box opens My Figures')
  check(await a.waitFor(`[...document.querySelectorAll('a')].some((x) => x.textContent === 'Open last opened figure')`, 6000), 'My Figures offers the last opened figure')
  await a.js(`(() => { const x = [...document.querySelectorAll('a')].find((y) => y.textContent === 'Open last opened figure'); if (x) x.click() })()`)
  check(await a.waitFor(`document.querySelector('[data-tutorial="export-figure"]') !== null`, 8000), 'the figure opens, so Finish ▾ is drawn')
  await toImport()
  check(await clickBox('gallery'), 'the Gallery box is on the map')
  await a.sleep(600)
  check(await tabActive('Gallery'), 'the Gallery box opens Gallery')
  await toImport()
  check(await clickBox('review'), 'the Review box is on the map')
  await a.sleep(800)
  check(await tabActive('My Figures'), 'the Review box opens My Figures')
  const finishFocused = await a.js<boolean>(`(() => { const z = document.querySelector('[data-tutorial="export-figure"]'); return !!z && !!document.activeElement && z.contains(document.activeElement) })()`)
  check(finishFocused, 'the Review box focuses Finish ▾ (a figure is open, so the control is drawn)')
  await toImport()
  check(await clickBox('import'), 'the Import and Label box is on the map')
  await a.sleep(600)
  check(await tabActive('Import and Label'), 'the Import and Label box opens Import and Label')
  const stripFocused = await a.js<boolean>(`(() => { const z = document.querySelector('[data-tutorial="import-strip"]'); return !!z && !!document.activeElement && z.contains(document.activeElement) })()`)
  check(stripFocused, 'the Import and Label box focuses the Import strip')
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
