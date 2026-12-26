// Prompt 330B - the MW ladder window's look in the REAL built app, on a synthetic library, light and dark theme: the title list (`▾`) is a solid card
// (an opaque background, a border, the raised shadow) under the window's title bar, the ladder strip with its value pills is the content when the list is
// closed, and `Done` is the blue primary button (the accent fill, the on-accent text). A damaged rule in MwLadderPanel.css had dropped the list's rule and
// left Done with none. BS330B_SHOTS=<folder>: also save the pictures (not part of the checks).  Needs `npm run build` first.
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { completeTokens, resolveTheme, THEME_TOKEN_NAMES } from '../src/shared/themes'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const SHOTS = process.env['BS330B_SHOTS'] ?? ''
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-330b-'))
prepareRealApp(path.join(root, 'ud-normal'))

async function setTheme(a: RealApp, id: string): Promise<void> {
  const theme = resolveTheme(id, false)
  const tokens = completeTokens(theme)
  const entries = THEME_TOKEN_NAMES.map((name) => [`--bs-${name}`, tokens[name]])
  await a.js(`(() => { const root = document.documentElement; for (const [k, v] of ${JSON.stringify(entries)}) root.style.setProperty(k, v); root.style.colorScheme = ${JSON.stringify(theme.type)}; root.dataset.theme = ${JSON.stringify(theme.id)} })()`)
  await a.sleep(400)
}

async function clickAt(a: RealApp, x: number, y: number): Promise<void> {
  const px = Math.round(x)
  const py = Math.round(y)
  a.win.webContents.sendInputEvent({ type: 'mouseMove', x: px, y: py })
  a.win.webContents.sendInputEvent({ type: 'mouseDown', x: px, y: py, button: 'left', clickCount: 1 })
  a.win.webContents.sendInputEvent({ type: 'mouseUp', x: px, y: py, button: 'left', clickCount: 1 })
  await a.sleep(450)
}

const alphaOf = (c: string): number => {
  const m = c.match(/rgba?\(([^)]*)\)/)
  if (!m) return c === 'transparent' ? 0 : -1
  const parts = m[1].split(/[ ,/]+/).filter(Boolean)
  return parts.length >= 4 ? Number(parts[3]) : 1
}

interface Look {
  doneBg: string; doneFg: string; accentFill: string; onAccent: string; doneClass: string
  picker: null | { bg: string; borderW: number; shadow: string; top: number; layerPos: string; ownPos: string; rows: number; rowText: string }
  titleBottom: number; values: number; strip: boolean
}
const LOOK = `(() => {
  const panel = document.querySelector('.bs-mw-ladder-panel')
  const done = panel && panel.querySelector('.bs-ladder-done')
  const probe = document.createElement('div'); probe.style.background = 'var(--bs-accent-fill)'; probe.style.color = 'var(--bs-on-accent)'; document.body.appendChild(probe)
  const accentFill = getComputedStyle(probe).backgroundColor; const onAccent = getComputedStyle(probe).color; probe.remove()
  const pk = document.querySelector('.bs-ladder-picker')
  const bar = panel && panel.querySelector('.bs-draggable-floating-panel-titlebar')
  const vals = panel ? [...panel.querySelectorAll('.bs-ladder-value')].filter((v) => { const r = v.getBoundingClientRect(); return r.width > 0 && r.height > 0 }) : []
  const strip = !!panel && !!panel.querySelector('.bs-ladder-reference-viewport') && panel.querySelector('.bs-ladder-reference-viewport').getBoundingClientRect().height > 20
  const ps = pk && getComputedStyle(pk)
  return {
    doneBg: done ? getComputedStyle(done).backgroundColor : '', doneFg: done ? getComputedStyle(done).color : '', accentFill, onAccent, doneClass: done ? done.className : '',
    picker: pk ? { bg: ps.backgroundColor, borderW: parseFloat(ps.borderTopWidth) + parseFloat(ps.borderLeftWidth), shadow: ps.boxShadow, top: pk.getBoundingClientRect().top,
      layerPos: pk.parentElement ? getComputedStyle(pk.parentElement).position : '', ownPos: ps.position, rows: pk.querySelectorAll('.bs-ladder-picker-row').length,
      rowText: (pk.querySelector('.bs-ladder-picker-row') || {}).textContent || '' } : null,
    titleBottom: bar ? bar.getBoundingClientRect().bottom : 0, values: vals.length, strip
  }
})()`

async function themeChecks(a: RealApp, theme: string): Promise<void> {
  await setTheme(a, theme)
  const closed = await a.js<Look>(LOOK)
  check(closed.picker === null, `${theme}: the title list is closed at first`)
  check(closed.values >= 5 && closed.strip, `${theme}: closed list: the ladder strip and its value pills are the content (${closed.values} pills, strip ${closed.strip})`)
  check(closed.doneClass.includes('bs-btn--primary'), `${theme}: Done is the primary button (${closed.doneClass})`)
  check(closed.doneBg === closed.accentFill && alphaOf(closed.doneBg) === 1, `${theme}: Done's fill is the accent fill (${closed.doneBg} vs ${closed.accentFill})`)
  check(closed.doneFg === closed.onAccent, `${theme}: Done's text is the on-accent colour (${closed.doneFg} vs ${closed.onAccent})`)
  if (SHOTS) await a.shot(path.join(SHOTS, `ladder-closed-${theme}.png`))
  const at = await a.centerOf('.bs-mw-ladder-panel .bs-ladder-title-picker')
  if (at) await clickAt(a, at.x, at.y)
  check(await a.waitFor(`!!document.querySelector('.bs-ladder-picker')`, 4000), `${theme}: the ▾ opens the title list`)
  await a.sleep(300)
  const open = await a.js<Look>(LOOK)
  const p = open.picker
  check(!!p && alphaOf(p.bg) === 1, `${theme}: the list has a solid background (${p?.bg})`)
  check(!!p && p.borderW >= 1, `${theme}: the list has a border (${p?.borderW} px)`)
  check(!!p && p.shadow !== 'none' && p.shadow !== '', `${theme}: the list has the raised shadow (${p?.shadow})`)
  // the list sits in its own fixed layer (Prompt 220), static inside it; on its own (the chooser) it is absolute
  check(!!p && ((p.layerPos === 'fixed' && p.ownPos === 'static') || p.ownPos === 'absolute'), `${theme}: the list is placed (layer ${p?.layerPos}, own ${p?.ownPos})`)
  check(!!p && p.top >= open.titleBottom - 2, `${theme}: the list sits under the title bar (list top ${p?.top}, title bar bottom ${open.titleBottom})`)
  check(!!p && p.rows >= 3 && p.rowText.trim().length > 0, `${theme}: the list's rows are there (${p?.rows}, first ${JSON.stringify(p?.rowText)})`)
  if (SHOTS) await a.shot(path.join(SHOTS, `ladder-list-open-${theme}.png`))
  const back = await a.centerOf('.bs-mw-ladder-panel .bs-ladder-title-picker')
  if (back) await clickAt(a, back.x, back.y)
  check(await a.waitFor(`!document.querySelector('.bs-ladder-picker')`, 4000), `${theme}: the ▾ closes the list again`)
  await a.sleep(300)
}

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true })
  await buildFixture(root)
  const a = await launchRealApp(root)
  await a.size(1280, 800)
  check(await a.waitFor(`document.querySelectorAll('.bs-tree-row').length > 0`), 'the navigator lists the library')
  await a.js(`(() => {
    const r = [...document.querySelectorAll('.bs-tree-row')].find((x) => ((x.querySelector('.bs-tree-name') || x.querySelector('.bs-tree-cell--name') || {}).textContent || '').trim().startsWith('Actin loading control'))
    const t = r && (r.querySelector('.bs-tree-name') || r.querySelector('.bs-tree-cell--name'))
    if (t) t.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window, detail: 1 }))
  })()`)
  check(await a.waitFor(`!!document.querySelector('.bs-image-canvas')`, 8000), 'an image is open')
  await a.sleep(900)
  const mw = await a.centerOf('[data-tutorial="mw-marker"] button')
  if (mw) await clickAt(a, mw.x, mw.y)
  await a.sleep(600)
  if (await a.js<boolean>(`!!document.querySelector('.bs-ladder-chooser')`)) {
    await a.js(`(() => { const b = document.querySelector('.bs-ladder-chooser .bs-ladder-picker-row') || document.querySelector('.bs-ladder-chooser button'); if (b) b.click() })()`)
    await a.sleep(700)
  }
  check(await a.waitFor(`!!document.querySelector('.bs-mw-ladder-panel .bs-ladder-value')`, 6000), 'the ladder window is open with its values')
  for (const theme of ['lightModern', 'darkModern']) await themeChecks(a, theme)
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-ladder-panel-look: all checks passed' : `verify-ladder-panel-look: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
