// Prompt 193 (UI-29, FN-1), updated by Prompt 196 (RP-23..RP-27) - the DRAWN title bar and Library window of the REAL built app with a review package open. Title bar: the
// review pill sits inside the bar right after the tabs (no chip, no floating pill) at 1280 and 900 px, resting `View only` (1.5 px attention outline) and, after a display change
// is explored, `View only · Exploring` (attention fill, on-attention ink); the pill's text reads at 4.5:1 in both states, in light and dark (computed colours); every title-bar
// button is inside the window; about 12 characters of the name stay readable; Finish is drawn in a review package. Library ▾: the block `Open now: review package` with
// `Unique identifier (SHA-256)` and the full hash, and the recent list's package entry with its tag. Pictures go to qa-shots/196/. Synthetic package in a temp folder.
// Needs `npm run build` first.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-visual-titlebar-package.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { THEMES, completeTokens, THEME_TOKEN_NAMES, type ThemeDefinition } from '../src/shared/themes'
import { buildFixture, preparePackageSession } from './helpers/qaFixture'
import { buildProblem, contrastRatio, launchRealApp, parseColour, prepareRealApp, type RealApp } from './helpers/realApp'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

const PACKAGE_NAME = 'Western blot review paper'
// Prompt 202: BS196_SHOTS overrides the picture folder (the wave's own look is taken into qa-shots/202)
const PICTURES = process.env['BS196_SHOTS'] ?? path.resolve('qa-shots/196')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-196-visual-'))
prepareRealApp(path.join(root, 'ud-package'))

// the drawn pill: its box, its text, its computed colours (the state is read from the DOM the app drew)
interface Pill {
  present: boolean
  text: string
  title: string
  exploring: boolean
  inside: boolean // inside the title bar's box and left of the actions
  border: string
  borderWidth: string
  fill: string
  colour: string
  buttonText: string
  buttonTitle: string
  buttonInside: boolean
  barScrollWidth: number
  barClientWidth: number
  lastRight: number
  win: number
  chipGone: boolean
  nameTitle: string
  nameText: string
  libHeight: number
  undoHeight: number
  bar: { left: number; top: number; right: number; bottom: number }
  barBg: string
}
const PILL = `(() => {
  const pill = document.querySelector('.bs-review-pill')
  const bar = document.querySelector('.bs-topbar')
  const actions = document.querySelector('.bs-topbar-actions')
  const libBtn = document.querySelector('.bs-topbar-actions [data-tutorial="library-switch"]')
  const undoBtn = document.querySelector('.bs-topbar-actions [aria-label="Undo"]')
  const br = bar.getBoundingClientRect()
  const buttons = [...document.querySelectorAll('.bs-topbar-actions > *')].filter((e) => e.offsetParent)
  const lastRight = buttons.length ? Math.max(...buttons.map((e) => e.getBoundingClientRect().right)) : 0
  const base = { present: !!pill, bar: { left: br.left, top: br.top, right: br.right, bottom: br.bottom }, barBg: getComputedStyle(bar).backgroundColor,
    barScrollWidth: bar.scrollWidth, barClientWidth: bar.clientWidth, lastRight, win: window.innerWidth, chipGone: !document.querySelector('.bs-review-chip'),
    nameTitle: libBtn ? libBtn.getAttribute('aria-label') || '' : '', nameText: libBtn ? libBtn.textContent || '' : '', libHeight: libBtn ? libBtn.getBoundingClientRect().height : 0, undoHeight: undoBtn ? undoBtn.getBoundingClientRect().height : 0 }
  if (!pill) return { ...base, text: '', title: '', exploring: false, inside: false, border: '', borderWidth: '', fill: '', colour: '', buttonText: '', buttonTitle: '', buttonInside: false }
  const r = pill.getBoundingClientRect()
  const s = getComputedStyle(pill)
  const b = pill.querySelector('button')
  const bRect = b ? b.getBoundingClientRect() : null
  // the words the eye reads: the label, and the button's words that are drawn (the full and the short form are both in the DOM, one is hidden)
  const shown = (el) => [...el.querySelectorAll('span')].filter((e) => e.offsetParent && e.children.length === 0).map((e) => e.textContent).join('')
  return { ...base, text: pill.firstElementChild.textContent.replace(/\\s+/g, ' ').trim(), title: pill.getAttribute('title') || '', exploring: pill.classList.contains('bs-review-pill--exploring'),
    inside: r.left >= br.left && r.right <= br.right && r.top >= br.top && r.bottom <= br.bottom && (!actions || r.right <= actions.getBoundingClientRect().left),
    border: s.borderTopColor, borderWidth: s.borderTopWidth, fill: s.backgroundColor, colour: s.color,
    buttonText: b ? shown(b).trim() : '', buttonTitle: b ? b.getAttribute('title') || '' : '',
    buttonInside: bRect ? bRect.left >= r.left && bRect.right <= r.right && bRect.top >= r.top && bRect.bottom <= r.bottom : false }
})()`

// the theme the app paints: the same tokens as state/theme.ts paint() (the app's own function is not reachable from the page)
async function paintTheme(a: RealApp, id: string): Promise<void> {
  const theme = THEMES.find((t) => t.id === id) as ThemeDefinition
  const tokens = completeTokens(theme)
  const pairs = THEME_TOKEN_NAMES.map((n) => [n, tokens[n]])
  await a.js(`(() => { const root = document.documentElement; for (const [n, v] of ${JSON.stringify(pairs)}) root.style.setProperty('--bs-' + n, v); root.style.colorScheme = '${theme.type}'; root.dataset.theme = '${id}' })()`)
  await a.sleep(300)
}

const ORANGE = [234, 88, 12] // the light theme's attention (#ea580c; Prompt 277 SURF-5 darkened it from #f97316, 2.8:1, to reach 3:1 as a mark on the panel)

async function pillAt(a: RealApp, width: number): Promise<Pill> {
  await a.size(width, 800)
  return a.js<Pill>(PILL)
}

function contrastOf(text: string, bg: string): number {
  return contrastRatio(parseColour(text), parseColour(bg))
}

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  fs.mkdirSync(PICTURES, { recursive: true })
  const fixture = await buildFixture(root, PACKAGE_NAME)
  // Prompt 196: the recent list shows a package entry (a seeded entry, as a package opened before would have left it)
  const seeded = JSON.parse(fs.readFileSync(path.join(root, 'ud-package', 'settings.json'), 'utf8'))
  seeded.recentLibraries.push({ path: fixture.packagePath, name: PACKAGE_NAME, lastOpenedAt: '2026-12-09T09:00:00.000Z', kind: 'reviewPackage' })
  fs.writeFileSync(path.join(root, 'ud-package', 'settings.json'), JSON.stringify(seeded))
  await preparePackageSession(fixture)
  const a = await launchRealApp(root)
  const status = await a.js<{ reviewPackage: { name: string } | null }>('window.api.library.getStatus()')
  check(status.reviewPackage?.name === PACKAGE_NAME, `the review package is open view-only ("${status.reviewPackage?.name}")`)

  // ---- the resting pill, light theme, 1280 and 900
  for (const width of [1280, 900]) {
    const p = await pillAt(a, width)
    check(p.present && p.text === 'View only' && !p.exploring, `${width} px resting: the pill reads "View only" in the title bar (got "${p.text}")`)
    check(p.inside, `${width} px resting: the pill is inside the title bar, left of the actions`)
    check(p.chipGone, `${width} px: the title-bar chip is gone`)
    check(p.title === `Review package ${PACKAGE_NAME}: view only. The Library button shows its details.`, `${width} px: the pill's hover title names the package and the Library button (Prompt 203)`)
    // RP-24 amended (Prompt 203): the pill border is 2 px (a 1.5 px border drew as 1 px); the drawn width and the colour are the check
    check(parseFloat(p.borderWidth) === 2 && p.border === `rgb(${ORANGE.join(', ')})`, `${width} px resting: a 2 px attention outline (${p.borderWidth} ${p.border})`)
    const c = contrastOf(p.colour, p.barBg)
    check(c >= 4.5, `${width} px resting: the label reads on the title bar at ${c.toFixed(2)}:1 (${p.colour} on ${p.barBg})`)
    check(p.barScrollWidth <= p.barClientWidth + 1, `${width} px: the title bar does not overflow (${p.barScrollWidth} of ${p.barClientWidth})`)
    check(p.lastRight <= p.win, `${width} px: the right-hand buttons are inside the window (right edge ${Math.round(p.lastRight)} of ${p.win})`)
    check(p.nameTitle === `Review package: ${PACKAGE_NAME}` && p.nameText.trim() === PACKAGE_NAME && Math.abs(p.libHeight - p.undoHeight) < 0.5, `${width} px: the Library button is the glyph and the package name (TB2-4, Prompt 320: the name shows at every width and shrinks first), the name also its accessible name ("${p.nameTitle}"), the height of Undo`)
    if (width === 1280) await a.shot(path.join(PICTURES, 'titlebar-1280-resting-light.png'), { x: 0, y: 0, width: 1280, height: 60 })
    if (width === 900) await a.shot(path.join(PICTURES, 'titlebar-900-resting-light.png'), { x: 0, y: 0, width: 900, height: 60 })
  }

  // ---- explore a display change (Invert on an open image): the pill turns to the exploring state
  await a.size(1280, 800)
  await a.clickEl(`b => (b.textContent || '').trim() === 'Prepare'`)
  await a.sleep(600)
  await a.sleep(2000)
  await a.clickEl(`b => (b.textContent || '').trim().startsWith('Actin loading control')`, '.bs-tree-cell--name, .bs-tree-cell, button, [role=treeitem]')
  await a.sleep(1500)
  await a.clickEl(`b => b.getAttribute('aria-label') === 'Invert'`)
  await a.sleep(600)
  let p = await pillAt(a, 1280)
  check(p.exploring && p.text === 'View only · Exploring', `1280 px exploring: the pill reads "View only · Exploring" (got "${p.text}")`)
  check(p.fill === `rgb(${ORANGE.join(', ')})`, `1280 px exploring: the fill is the attention orange (${p.fill})`)
  const ink = contrastOf(p.colour, p.fill)
  check(ink >= 4.5, `1280 px exploring: the ink on the orange reads at ${ink.toFixed(2)}:1 (${p.colour} on ${p.fill})`)
  check(p.buttonText === "Restore author's settings" && p.buttonTitle === "Restore author's settings" && p.buttonInside, `1280 px exploring: the button is "Restore author's settings", inside the pill (title "${p.buttonTitle}")`)
  check(p.inside, '1280 px exploring: the pill is inside the title bar')
  await a.shot(path.join(PICTURES, 'titlebar-1280-exploring-light.png'), { x: 0, y: 0, width: 1280, height: 60 })
  p = await pillAt(a, 900)
  check(p.exploring && p.inside && p.buttonInside && p.lastRight <= p.win && p.barScrollWidth <= p.barClientWidth + 1, `900 px exploring: the pill and the buttons stay inside the title bar and window (pill "${p.text}"; inside ${p.inside}, button inside ${p.buttonInside}, last right ${Math.round(p.lastRight)} of ${p.win}, bar ${p.barScrollWidth} of ${p.barClientWidth})`)
  check(p.buttonText === 'Restore' || p.buttonText === "Restore author's settings", `900 px exploring: the button text is "${p.buttonText}"`)
  await a.shot(path.join(PICTURES, 'titlebar-900-exploring-light.png'), { x: 0, y: 0, width: 900, height: 60 })

  // ---- dark theme, the same two states
  await paintTheme(a, 'darkModern')
  p = await pillAt(a, 1280)
  const darkInk = contrastOf(p.colour, p.fill)
  check(p.exploring && darkInk >= 4.5, `dark, 1280 px exploring: the ink reads at ${darkInk.toFixed(2)}:1 (${p.colour} on ${p.fill})`)
  await a.shot(path.join(PICTURES, 'titlebar-1280-exploring-dark.png'), { x: 0, y: 0, width: 1280, height: 60 })
  await pillAt(a, 900)
  await a.shot(path.join(PICTURES, 'titlebar-900-exploring-dark.png'), { x: 0, y: 0, width: 900, height: 60 })
  await a.clickEl(`b => (b.getAttribute('title') || '') === "Restore author's settings"`, '.bs-review-pill button')
  await a.sleep(500)
  await pillAt(a, 1280)
  await a.shot(path.join(PICTURES, 'titlebar-1280-resting-dark.png'), { x: 0, y: 0, width: 1280, height: 60 })
  p = await pillAt(a, 900)
  const darkRest = contrastOf(p.colour, p.barBg)
  check(!p.exploring && p.text === 'View only' && darkRest >= 4.5, `dark, 900 px resting after Restore: the label reads at ${darkRest.toFixed(2)}:1 (${p.colour} on ${p.barBg})`)
  check(parseFloat(p.borderWidth) >= 1 && p.inside, 'dark, 900 px resting: the outline is drawn, inside the title bar')
  await a.shot(path.join(PICTURES, 'titlebar-900-resting-dark.png'), { x: 0, y: 0, width: 900, height: 60 })
  await paintTheme(a, 'lightModern')

  // ---- the Library window: the package block, the unique identifier in full, and the recent list's package entry
  await a.size(1280, 800)
  await a.clickEl(`b => b.getAttribute('data-tutorial') === 'library-switch'`, 'button')
  const shown = await a.waitFor(`document.querySelector('.bs-review-details')`, 8000)
  check(shown, 'the Library button opens the Library window with the package block')
  const block = await a.js<{ heading: string; label: string; hash: string; text: string; tagText: string[] }>(`(() => {
    const b = document.querySelector('.bs-review-details')
    const rows = [...document.querySelectorAll('.bs-library-chooser-row')]
    return { heading: b ? b.querySelector('.bs-review-details__heading').textContent : '', label: b ? b.querySelector('.bs-review-details__label').textContent : '',
      hash: b ? b.querySelector('.bs-review-details__hash').textContent : '', text: b ? b.textContent : '',
      tagText: rows.map((r) => (r.querySelector('.bs-library-chooser-row-tag') || {}).textContent || '').filter(Boolean) }
  })()`)
  const sha = await a.js<string>(`window.api.library.getStatus().then((s) => s.reviewPackage.sha256)`)
  check(block.heading === 'Open now: review package', `the block heading reads "Open now: review package" ("${block.heading}")`)
  check(block.label === 'Unique identifier (SHA-256)', `the hash is labelled "Unique identifier (SHA-256)" ("${block.label}")`)
  check(block.hash === sha && /^[0-9a-f]{64}$/.test(block.hash), `the block shows the full hash of the package file (${block.hash.length} characters, equal to the status: ${block.hash === sha})`)
  check(block.tagText.includes('Review package'), 'the recent list shows the package entry with its `Review package` tag')
  await a.shot(path.join(PICTURES, 'library-window-package-block.png'), { x: 0, y: 0, width: 1280, height: 800 })
  await a.clickEl(`b => b.getAttribute('aria-label') === 'Close'`, 'button')
  await a.sleep(400)

  // ---- Finish in a review package (Prompt 193)
  await a.clickEl(`b => (b.textContent || '').trim() === 'Assemble'`)
  await a.sleep(700)
  await a.js(`(() => { const rows = [...document.querySelectorAll('.bs-tree-cell--name')].filter((e) => (e.textContent || '').trim().startsWith('Figure 3')); rows[0].click() })()`)
  await a.sleep(2500)
  const f = await a.js<{ bg: string; color: string; x: number; w: number; h: number } | null>(`(() => { const e = document.querySelector('.bs-figure-grid-finish-main'); if (!e) return null; const s = getComputedStyle(e); const r = e.getBoundingClientRect(); return { bg: s.backgroundColor, color: s.color, x: r.left, w: r.width, h: r.height } })()`)
  check(f !== null, 'a review package: the figure toolbar has the Finish button')
  if (f) {
    const bg = parseColour(f.bg)
    check(bg[3] > 0.9 && contrastRatio(parseColour(f.color), bg) >= 4.5, `a review package: Finish is filled and reads (${f.bg}, text ${f.color})`)
    check(f.w >= 10 && f.h >= 16 && f.x + f.w <= 1280, 'a review package: Finish has a real size and is inside the window')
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
  console.log(failures === 0 ? 'verify-visual-titlebar-package: all checks passed' : `verify-visual-titlebar-package: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
