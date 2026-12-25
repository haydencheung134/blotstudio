// Prompt 316 (spec Rev 341 TB-1..TB-3) - the tab icons in the REAL built app on a synthetic library, measured on the drawn result:
//   1. the tabs read Prepare / Assemble / Gallery, in order; each has its own icon LEFT of the label, drawn at 18 px in the small (two-band) form;
//   2. Light and Dark Modern, each tab opened in turn: the open tab's icon bands are painted the band colour (--bs-band), the closed tabs' bands are their text colour
//      (currentColor); the open Gallery icon's back card is --bs-band-soft;
//   3. Motion full: hovering a tab moves its icon (the moving parts' boxes change while the pointer is on it) but the label's box and the tab's box stay within 0.5 px;
//   4. Settings > Appearance > Motion `Off` (and Reduced): hovering moves nothing (icon, label and tab within 0.5 px), the tab still changes colour on hover.
// Needs `npm run build` first. Pictures of the tab bar with BS316_SHOTS=<folder>.
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, launchRealApp, parseColour, prepareRealApp, showSettingsPage, type RealApp } from './helpers/realApp'
import { THEME_TOKEN_NAMES, completeTokens, resolveTheme } from '../src/shared/themes'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

const SHOTS = process.env['BS316_SHOTS'] ?? ''
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-316-tabicons-'))
prepareRealApp(path.join(root, 'ud-normal'))

const TABS = ['uploadAndLabel', 'myFigures', 'gallery'] as const
const LABELS = ['Prepare', 'Assemble', 'Gallery']

// the same painting as the app's own applyTheme (state/theme.ts)
async function setTheme(a: RealApp, id: string): Promise<void> {
  const theme = resolveTheme(id, false)
  const tokens = completeTokens(theme)
  const entries = THEME_TOKEN_NAMES.map((name) => [`--bs-${name}`, tokens[name]])
  await a.js(`(() => { const root = document.documentElement; for (const [k, v] of ${JSON.stringify(entries)}) root.style.setProperty(k, v); root.style.colorScheme = ${JSON.stringify(theme.type)}; root.dataset.theme = ${JSON.stringify(theme.id)} })()`)
  await a.sleep(300)
}

interface TabInfo {
  tab: string
  label: string
  active: boolean
  icon: { left: number; right: number; width: number; height: number; bands: string | null; kind: string | null } | null
  labelLeft: number
  bandFills: string[]
  colour: string
  backFill: string | null
}
const INFO = `[...document.querySelectorAll('.bs-topbar-tab')].map((b) => {
  const svg = b.querySelector('svg.bs-tab-icon')
  const lab = b.querySelector('.bs-topbar-tab-label')
  const r = svg ? svg.getBoundingClientRect() : null
  const back = svg ? svg.querySelector('.bs-tab-icon__back') : null
  return { tab: b.getAttribute('data-tab'), label: (b.textContent || '').trim(), active: b.classList.contains('bs-topbar-tab--active'),
    icon: r ? { left: r.left, right: r.right, width: r.width, height: r.height, bands: svg.getAttribute('data-bands'), kind: svg.getAttribute('data-tab-icon') } : null,
    labelLeft: lab ? lab.getBoundingClientRect().left : -1,
    bandFills: svg ? [...svg.querySelectorAll('.bs-tab-icon__band')].map((e) => getComputedStyle(e).fill) : [],
    colour: svg ? getComputedStyle(svg).color : '', backFill: back ? getComputedStyle(back).fill : null }
})`
const tokenColour = (name: string): string => `(() => { const e = document.createElement('div'); e.style.color = 'var(--bs-${name})'; document.body.appendChild(e); const c = getComputedStyle(e).color; e.remove(); return c })()`
const same = (p: string, q: string): boolean => {
  const x = parseColour(p)
  const y = parseColour(q)
  return Math.abs(x[0] - y[0]) <= 1 && Math.abs(x[1] - y[1]) <= 1 && Math.abs(x[2] - y[2]) <= 1
}

interface Sample {
  parts: number[][]
  label: number[]
  tab: number[]
  bg: string
  colour: string
}
// records every animation frame for 700 ms: the boxes of the hovered tab's moving parts, its label and the tab itself
const SAMPLE = (i: number): string => `(() => {
  window.__bs316 = []
  const b = document.querySelectorAll('.bs-topbar-tab')[${i}]
  const box = (e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height] }
  const t0 = performance.now()
  const tick = () => {
    window.__bs316.push({ parts: [...b.querySelectorAll('.bs-tab-icon__move')].map(box), label: box(b.querySelector('.bs-topbar-tab-label')), tab: box(b), bg: getComputedStyle(b).backgroundColor, colour: getComputedStyle(b).color })
    if (performance.now() - t0 < 700) requestAnimationFrame(tick)
  }
  tick()
  return true
})()`
const delta = (p: number[], q: number[]): number => Math.max(...p.map((v, k) => Math.abs(v - q[k])))

async function hoverRun(a: RealApp, i: number): Promise<{ parts: number; label: number; tab: number; frames: number; bgChanged: boolean }> {
  a.win.webContents.sendInputEvent({ type: 'mouseMove', x: 640, y: 500 })
  await a.sleep(500)
  const c = await a.js<{ x: number; y: number }>(`(() => { const r = document.querySelectorAll('.bs-topbar-tab')[${i}].getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
  await a.js(SAMPLE(i))
  await a.sleep(40)
  a.win.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(c.x), y: Math.round(c.y) })
  await a.sleep(800)
  const s = await a.js<Sample[]>('window.__bs316')
  const first = s[0]
  let parts = 0
  let label = 0
  let tab = 0
  for (const f of s) {
    f.parts.forEach((p, k) => (parts = Math.max(parts, delta(p, first.parts[k]))))
    label = Math.max(label, delta(f.label, first.label))
    tab = Math.max(tab, delta(f.tab, first.tab))
  }
  // TB2-1 (Prompt 320): a closed tab's hover darkens its words and icon (no background), so either the colour or the background changes
  const bgChanged = s.some((f) => f.bg !== first.bg || f.colour !== first.colour)
  a.win.webContents.sendInputEvent({ type: 'mouseMove', x: 640, y: 500 })
  await a.sleep(400)
  return { parts, label, tab, frames: s.length, bgChanged }
}

async function shotBar(a: RealApp, name: string): Promise<void> {
  if (!SHOTS) return
  const w = await a.js<number>(`Math.ceil(document.querySelector('.bs-topbar-tabs').getBoundingClientRect().right + 12)`)
  const h = await a.js<number>(`Math.ceil(document.querySelector('.bs-topbar').getBoundingClientRect().height)`)
  await a.shot(path.join(SHOTS, name), { x: 0, y: 0, width: w, height: h })
}

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  await buildFixture(root)
  const a = await launchRealApp(root)
  await a.size(1280, 800)
  check((await a.js<string>(`document.documentElement.dataset.motion`)) === 'full', 'the app starts with full motion (Follow Windows, no OS preference)')

  log.push('1-2. labels, icons and colours')
  for (const theme of ['lightModern', 'darkModern']) {
    await setTheme(a, theme)
    const band = await a.js<string>(tokenColour('band'))
    const bandSoft = await a.js<string>(tokenColour('band-soft'))
    for (let i = 0; i < 3; i++) {
      await a.clickEl(`(b) => b.getAttribute('data-tab') === ${JSON.stringify(TABS[i])}`, '.bs-topbar-tab')
      const info = await a.js<TabInfo[]>(INFO)
      if (i === 0) {
        check(info.map((t) => t.label).join('|') === LABELS.join('|') && info.map((t) => t.tab).join('|') === TABS.join('|'), `${theme}: the tabs read ${info.map((t) => t.label).join(', ')} (ids ${info.map((t) => t.tab).join(', ')})`)
        check(info.every((t, k) => t.icon !== null && t.icon.kind === TABS[k]), `${theme}: each tab has its own icon`)
        check(info.every((t) => t.icon !== null && t.icon.right <= t.labelLeft + 0.5), `${theme}: each icon sits left of its label`)
        check(info.every((t) => t.icon !== null && Math.abs(t.icon.width - 18) < 0.5 && Math.abs(t.icon.height - 18) < 0.5 && t.icon.bands === '2'), `${theme}: the icons are 18 px, the small two-band form (${info.map((t) => `${t.icon?.width}/${t.icon?.bands}`).join(', ')})`)
      }
      const open = info[i]
      check(open.active, `${theme}: ${LABELS[i]} is the open tab after its click`)
      check(open.bandFills.length >= 2 && open.bandFills.every((f) => same(f, band)), `${theme}: the open ${LABELS[i]} icon's bands are the band colour ${band} (${[...new Set(open.bandFills)].join(', ')})`)
      const closed = info.filter((_, k) => k !== i)
      check(closed.every((t) => t.bandFills.length >= 2 && t.bandFills.every((f) => same(f, t.colour))), `${theme}: the closed tabs' bands are their text colour (${closed.map((t) => `${t.label} ${[...new Set(t.bandFills)].join('/')} vs ${t.colour}`).join('; ')})`)
      const gallery = info[2]
      if (i === 2) check(gallery.backFill !== null && same(gallery.backFill, bandSoft), `${theme}: the open Gallery icon's back card is --bs-band-soft (${gallery.backFill})`)
      else check(gallery.backFill !== null && same(gallery.backFill, gallery.colour), `${theme}: the closed Gallery icon's back card is its text colour, faded (${gallery.backFill})`)
      await shotBar(a, `tabs-${theme}-${TABS[i]}.png`)
    }
  }
  await setTheme(a, 'lightModern')
  await a.clickEl(`(b) => b.getAttribute('data-tab') === 'uploadAndLabel'`, '.bs-topbar-tab')

  log.push('3. hover with full motion')
  for (let i = 0; i < 3; i++) {
    const r = await hoverRun(a, i)
    check(r.frames >= 10, `${LABELS[i]}: ${r.frames} frames sampled`)
    check(r.parts >= 0.5, `${LABELS[i]}: hovering moves the icon (its moving parts shift up to ${r.parts.toFixed(2)} px)`)
    check(r.label < 0.5 && r.tab < 0.5, `${LABELS[i]}: the label and the tab do not move (label ${r.label.toFixed(2)} px, tab ${r.tab.toFixed(2)} px)`)
  }

  log.push('4. Motion Off and Reduced')
  check(await showSettingsPage(a, 'Appearance'), 'Settings > Appearance opens')
  check(await a.clickEl(`(l) => (l.textContent || '').trim() === 'Off'`, '[data-settings-row="motion"] label'), 'Motion: Off can be chosen')
  check((await a.js<string>(`document.documentElement.dataset.motion`)) === 'off', 'Off is applied')
  a.win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
  a.win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
  check(await a.waitFor(`document.querySelector('.bs-settings-modal') === null`, 4000), 'Settings closes')
  for (const mode of ['off', 'reduced']) {
    if (mode === 'reduced') await a.js(`document.documentElement.dataset.motion = 'reduced'`)
    for (let i = 0; i < 3; i++) {
      const r = await hoverRun(a, i)
      check(r.parts < 0.5 && r.label < 0.5 && r.tab < 0.5, `${mode}: hovering ${LABELS[i]} moves nothing (icon ${r.parts.toFixed(2)} px, label ${r.label.toFixed(2)} px, tab ${r.tab.toFixed(2)} px)`)
      // TB2-1 (Prompt 320): the OPEN tab (Prepare here) is the page's colour and does not change on hover; the closed tabs darken
      if (i !== 0) check(r.bgChanged, `${mode}: hovering ${LABELS[i]} still changes its colour`)
    }
  }
  // back to the default, so nothing of this run is left in the temp profile's settings
  await showSettingsPage(a, 'Appearance')
  await a.clickEl(`(l) => (l.textContent || '').trim() === 'Follow Windows'`, '[data-settings-row="motion"] label')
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
  console.log(failures === 0 ? 'verify-visual-tab-icons: all checks passed' : `verify-visual-tab-icons: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
