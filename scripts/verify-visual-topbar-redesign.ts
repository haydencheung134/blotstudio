// Prompt 320 (spec Rev 343 TB2-1..TB2-4) - the top bar redesign in the REAL built app on a synthetic library, measured on the drawn result:
//   1. TB2-1 folder tabs, at 1100 x 700 and 1600 x 900, Light and Dark Modern, each tab opened in turn: the open tab has the page colour (--bs-bg-panel) and the outline
//      (--bs-topbar-edge) on its sides and top, and NO line under it (the drawn pixels on the page's top edge under the tab are the page colour, while the same row beside
//      the tabs is the outline); closed tabs have no background and no outline, and their words read at 4.5:1 or more on the strip (--bs-topbar-strip);
//   2. TB2-2 the right group in the contract's order: My library, the save status, a divider, Undo, Redo, a divider, Search, Clipboard, Recycle Bin, Settings, `Cite` (a
//      word), `?`; Home is the first thing at the left, before the tabs;
//   3. TB2-4 nothing overlaps, nothing runs out of the bar or the window; below 1280 px the save status is hidden, from 1280 px it shows;
//   4. the closed-tab grey on the strip is 4.5:1 or more in all four themes (token values).
// Pictures of the window with BS320_SHOTS=<folder>. Needs `npm run build` first.
//   npm run verify -- --lane 320 --only visual-topbar-redesign --timeout 300
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, contrastRatio, launchRealApp, parseColour, prepareRealApp, type RealApp } from './helpers/realApp'
import { THEMES, THEME_TOKEN_NAMES, completeTokens, resolveTheme } from '../src/shared/themes'
import { SAVE_STATUS_MIN_WIDTH, TOPBAR_RIGHT_ORDER } from '../src/shared/tabLabels'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

const SHOTS = process.env['BS320_SHOTS'] ?? ''
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-320-topbar-'))
prepareRealApp(path.join(root, 'ud-normal'))

const TABS = ['uploadAndLabel', 'myFigures', 'gallery'] as const
const LABELS = ['Prepare', 'Assemble', 'Gallery']
const RIGHT: string[] = [...TOPBAR_RIGHT_ORDER]

const hexRgb = (hex: string): [number, number, number, number] => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16), 1]

// the same painting as the app's own applyTheme (state/theme.ts)
async function setTheme(a: RealApp, id: string): Promise<void> {
  const theme = resolveTheme(id, false)
  const tokens = completeTokens(theme)
  const entries = THEME_TOKEN_NAMES.map((name) => [`--bs-${name}`, tokens[name]])
  await a.js(`(() => { const root = document.documentElement; for (const [k, v] of ${JSON.stringify(entries)}) root.style.setProperty(k, v); root.style.colorScheme = ${JSON.stringify(theme.type)}; root.dataset.theme = ${JSON.stringify(theme.id)} })()`)
  await a.sleep(300)
}

interface Box { l: number; r: number; t: number; b: number }
interface Bar {
  header: Box
  tabs: Array<{ label: string; active: boolean; box: Box; bg: string; colour: string; borderTop: string; borderTopW: number; borderBottomW: number }>
  homeFirst: boolean
  order: string[]
  boxes: Array<{ name: string; box: Box }>
  overflow: boolean
  saveDisplay: string
  win: number
  stripCss: string
}
const BAR = `(() => {
  const box = (e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom } }
  const header = document.querySelector('.bs-topbar')
  const tabs = [...document.querySelectorAll('.bs-topbar-tab')].map((b) => { const cs = getComputedStyle(b); const bs = getComputedStyle(b.classList.contains('bs-topbar-tab--active') ? (document.querySelector('.bs-topbar-tab-shape') || b) : b); /* wave 326 FR-2: the open tab's background and outline are the sliding shape's */ return { label: (b.textContent || '').trim(), active: b.classList.contains('bs-topbar-tab--active'), box: box(b),
    bg: bs.backgroundColor, colour: cs.color, borderTop: bs.borderTopColor, borderTopW: parseFloat(bs.borderTopWidth), borderBottomW: parseFloat(bs.borderBottomWidth) } })
  const start = document.querySelector('.bs-topbar-start')
  const first = start ? [...start.children].find((e) => e.getBoundingClientRect().width > 0) : null
  const name = (e) => {
    if (e.matches('.bs-save-indicator')) return 'saved'
    if (e.matches('.bs-topbar-divider')) return 'divider'
    if (e.getAttribute('data-tutorial') === 'library-switch') return 'library'
    if (e.getAttribute('data-history-split')) return e.getAttribute('data-history-split')
    return e.getAttribute('aria-label') || (e.textContent || '').trim() || e.className
  }
  const actions = document.querySelector('.bs-topbar-actions')
  const kids = [...actions.children].filter((e) => getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().width > 0).sort((p, q) => p.getBoundingClientRect().left - q.getBoundingClientRect().left)
  const ind = document.querySelector('.bs-save-indicator')
  const parts = [...(first ? [{ name: 'Home', box: box(first) }] : []), ...[...document.querySelectorAll('.bs-topbar-tab')].map((t) => ({ name: (t.textContent || '').trim(), box: box(t) })), ...kids.map((e) => ({ name: name(e), box: box(e) }))]
  return { header: box(header), tabs, homeFirst: !!first && first.getAttribute('data-testid') === 'topbar-home', order: kids.map(name), boxes: parts,
    overflow: header.scrollWidth > header.clientWidth + 1, saveDisplay: ind ? getComputedStyle(ind).display : 'missing', win: window.innerWidth, stripCss: getComputedStyle(header).backgroundColor }
})()`
const tokenColour = (name: string): string => `(() => { const e = document.createElement('div'); e.style.color = 'var(--bs-${name})'; document.body.appendChild(e); const c = getComputedStyle(e).color; e.remove(); return c })()`
const near = (p: number[], q: number[], tol = 6): boolean => Math.abs(p[0] - q[0]) <= tol && Math.abs(p[1] - q[1]) <= tol && Math.abs(p[2] - q[2]) <= tol

// the drawn colour at one CSS pixel (capturePage is in device pixels: BGRA)
async function pixel(a: RealApp, x: number, y: number): Promise<number[]> {
  const rx = Math.max(0, Math.floor(x))
  const ry = Math.max(0, Math.floor(y))
  const img = await a.win.webContents.capturePage({ x: rx, y: ry, width: 1, height: 1 })
  const bmp = img.toBitmap()
  return [bmp[2], bmp[1], bmp[0]]
}

async function run(): Promise<void> {
  log.push('4. token contrast, all four themes')
  for (const theme of THEMES) {
    const t = completeTokens(theme)
    const c = contrastRatio(hexRgb(t['fg-muted']), hexRgb(t['topbar-strip']))
    check(c >= 4.5, `${theme.name}: the closed tab grey ${t['fg-muted']} on the strip ${t['topbar-strip']} reads at ${c.toFixed(2)}:1`)
    const h = contrastRatio(hexRgb(t.fg), hexRgb(t['topbar-strip']))
    check(h > c, `${theme.name}: hover is darker (${h.toFixed(2)}:1)`)
  }

  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  await buildFixture(root)
  const a = await launchRealApp(root)
  // one save through the app's own save path, so the save status has words
  check(await a.clickEl(`(b) => b.getAttribute('aria-label') === 'Undo'`, '.bs-topbar button'), 'the Undo button is pressed (one save)')
  await a.sleep(1200)

  for (const theme of ['lightModern', 'darkModern']) {
    await setTheme(a, theme)
    const panel = parseColour(await a.js<string>(tokenColour('bg-panel')))
    const edge = parseColour(await a.js<string>(tokenColour('topbar-edge')))
    const strip = parseColour(await a.js<string>(tokenColour('topbar-strip')))
    for (const [w, h] of [[1100, 700], [1600, 900]]) {
      await a.size(w, h)
      for (let i = 0; i < 3; i++) {
        const tag = `${theme} ${w}x${h} ${LABELS[i]} open`
        await a.clickEl(`(b) => b.getAttribute('data-tab') === ${JSON.stringify(TABS[i])}`, '.bs-topbar-tab')
        a.win.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(w / 2), y: h - 40 })
        await a.sleep(500)
        const bar = await a.js<Bar>(BAR)
        check(near(parseColour(bar.stripCss), strip, 1), `${tag}: the strip is --bs-topbar-strip (${bar.stripCss})`)
        const open = bar.tabs[i]
        check(open.active && bar.tabs.filter((t) => t.active).length === 1, `${tag}: it is the one open tab`)
        check(near(parseColour(open.bg), panel, 1) && near(parseColour(open.borderTop), edge, 1) && open.borderTopW >= 1 && open.borderBottomW === 0, `${tag}: page colour and the outline on top, none at the bottom (${open.bg}, ${open.borderTop} ${open.borderTopW}/${open.borderBottomW})`)
        // the drawn page edge: under the open tab it is the page colour (the tab joins the page); beside the tabs it is the outline
        const lineY = bar.header.b - 0.5
        const under = await pixel(a, (open.box.l + open.box.r) / 2, lineY)
        const beside = await pixel(a, bar.tabs[2].box.r + 40, lineY)
        check(near(under, panel) && !near(under, edge, 3), `${tag}: no line under the open tab (drawn ${under.join(',')} = page ${panel.slice(0, 3).join(',')})`)
        check(near(beside, edge), `${tag}: the page's top edge beside the tabs is the outline (drawn ${beside.join(',')}, edge ${edge.slice(0, 3).join(',')})`)
        const closed = bar.tabs.filter((_, k) => k !== i)
        for (const t of closed) {
          const bg = parseColour(t.bg)
          const ratio = contrastRatio(parseColour(t.colour), strip)
          check(bg[3] === 0 && parseColour(t.borderTop)[3] === 0, `${tag}: closed ${t.label} has no background and no outline (${t.bg}, ${t.borderTop})`)
          check(ratio >= 4.5, `${tag}: closed ${t.label} reads at ${ratio.toFixed(2)}:1 on the strip (${t.colour})`)
        }
        if (i === 0) {
          const want = w < SAVE_STATUS_MIN_WIDTH ? RIGHT.filter((n) => n !== 'saved') : RIGHT
          check(bar.order.join('|') === want.join('|'), `${theme} ${w}x${h}: the right group in the contract's order (${bar.order.join(' | ')})`)
          check(bar.homeFirst && bar.boxes[0].name === 'Home' && bar.boxes[0].box.r <= bar.tabs[0].box.l, `${theme} ${w}x${h}: Home is first, left of the tabs`)
          check(w < SAVE_STATUS_MIN_WIDTH ? bar.saveDisplay === 'none' : bar.saveDisplay !== 'none', `${theme} ${w}x${h}: the save status is ${w < SAVE_STATUS_MIN_WIDTH ? 'hidden' : 'shown'} (${bar.saveDisplay})`)
          const sorted = [...bar.boxes].sort((p, q) => p.box.l - q.box.l)
          const overlaps = sorted.filter((p, k) => k > 0 && p.box.l < sorted[k - 1].box.r - 0.5).map((p) => p.name)
          check(overlaps.length === 0, `${theme} ${w}x${h}: nothing overlaps (${overlaps.join(', ') || 'none'})`)
          const out = bar.boxes.filter((p) => p.box.r > bar.win + 0.5 || p.box.l < -0.5 || p.box.t < bar.header.t - 0.5 || p.box.b > bar.header.b + 1.5).map((p) => p.name)
          check(!bar.overflow && out.length === 0, `${theme} ${w}x${h}: nothing runs out of the bar or the window (${out.join(', ') || 'none'})`)
        }
        if (SHOTS) await a.shot(path.join(SHOTS, `topbar-${theme}-${w}x${h}-${TABS[i]}.png`))
      }
    }
  }
  a.win.destroy()
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-visual-topbar-redesign: all checks passed' : `verify-visual-topbar-redesign: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
