// Prompt 250 (spec Rev 315 SP-1..SP-5) - Settings as sub-pages, in the REAL built app on a SYNTHETIC library in a temp folder (qaFixture; never a user's). Three phases, each its
// own Electron process on the same temp user-data folder:
//   1. at 1280 x 800 and 1100 x 750: the list entries in today's order, one page shown at a time (its title as heading), every page scrolled to its end with nothing cut off,
//      the selected entry marked (one, not orange, text at 4.5:1), the window within 92 % x 85 % of the app window, the list and `Close` in place; Up / Down / Home / End change
//      the page; reopening shows the last page; Esc closes; the theme picked on the Appearance page applies at once and is stored;
//   2. the app started again: the theme is still applied, and the first open of the new session shows Appearance;
//   3. the Reviewing tour walked to its `Check a saved figure` step: Settings opens at Save, the step points at the `Save` list entry first.
// Also (plain): every `Settings > X` text in src/ names an existing list entry. Pictures of every page in qa-shots/250/ with index.md (BS250_SHOTS overrides).
//   npm run build, then npm run verify -- --lane 250 --only visual-250 --timeout 300
import { app } from 'electron'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, contrastRatio, drawnTextProblems, launchRealApp, parseColour, prepareRealApp, showSettingsPage, type RealApp } from './helpers/realApp'
import { SETTINGS_PAGES, nextSettingsPage, settingsTabTarget } from '../src/shared/settingsPages'
import { TUTORIAL_FLOWS } from '../src/shared/tutorialSteps'
import { RELEASE_IDLE_LABEL, RELEASE_IDLE_NOTE } from '../src/shared/autoRelease'
import { CLEANUP_PAUSED_TEXT } from '../src/shared/storageTypes'

const SHOTS = process.env['BS250_SHOTS'] ?? path.resolve('qa-shots/250')
const phase = process.env['BS250_PHASE'] ?? ''
const lines: string[] = []
let failures = 0
function check(cond: boolean, label: string, detail = ''): void {
  lines.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${!cond && detail ? `: ${detail}` : ''}`)
  if (!cond) failures++
}
const TITLES = SETTINGS_PAGES.map((p) => p.title)
const SIZES = [[1280, 800], [1100, 750]] as const

// ---- plain: the texts --------------------------------------------------------------------------------------------------------------------------------------------------------
function textsPart(): void {
  check(TITLES.join('|') === 'General|Appearance|Save|Signing|Display|Storage|Import|Instrument file formats|Antibody catalogue|Ladders|AI assistants|Tutorial|Keyboard shortcuts|Text prediction', 'SP-2: the fourteen entries in today\'s order and titles (Prompt 337 added Ladders after Antibody catalogue; Prompt 286 added Import, Prompt 298 Signing, Prompt 317 General first)')
  check(nextSettingsPage('general', 'ArrowUp') === 'general' && nextSettingsPage('prediction', 'ArrowDown') === 'prediction' && nextSettingsPage('save', 'End') === 'prediction' && nextSettingsPage('ai', 'Home') === 'general' && nextSettingsPage('ai', 'a') === null, 'SP-2: Up / Down stop at the ends, Home / End, other keys untouched')
  const bad: string[] = []
  const walk = (dir: string): void => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) walk(p)
      else if (/\.(ts|tsx)$/.test(e.name)) {
        for (const m of fs.readFileSync(p, 'utf8').matchAll(/Settings (?:>|&gt;) `?([^\n]{0,40})/g)) {
          const rest = m[1]
          if (!/^[A-Z]/.test(rest)) continue // a menu path that is not a section name
          if (!TITLES.some((t) => rest.startsWith(t) && !/^[A-Za-z]/.test(rest.slice(t.length)))) bad.push(`${path.relative('.', p)}: "Settings > ${rest}"`)
        }
      }
    }
  }
  walk(path.resolve('src'))
  check(bad.length === 0, 'SP-5: every `Settings > X` in src/ names an existing list entry', bad.join('; '))
  const verify = TUTORIAL_FLOWS.find((f) => f.id === 'reviewing')?.steps.find((s) => s.id === 'verify')
  const first = verify?.demo?.[0]
  check(!!first && first.do === 'move' && JSON.stringify(first.to) === JSON.stringify({ zone: settingsTabTarget('save') }) && verify?.demo?.some((x) => x.do === 'click') === true, 'SP-5: the Verify step\'s demo points at the `Save` list entry first, then presses the button on its page')
  check(!!verify?.shows?.some((s) => s.name === 'Save' && s.at !== null) && /`Save` page/.test(verify?.text ?? ''), 'SP-5: the Verify step names the `Save` entry it points at')
}

// ---- phase 1 -----------------------------------------------------------------------------------------------------------------------------------------------------------------
const shots: string[] = []
async function shotModal(a: RealApp, name: string, caption: string): Promise<void> {
  const r = await a.js<{ x: number; y: number; width: number; height: number } | null>(`(() => { const e = document.querySelector('.bs-settings-modal'); if (!e) return null; const b = e.getBoundingClientRect(); return { x: Math.max(0, Math.floor(b.left) - 4), y: Math.max(0, Math.floor(b.top) - 4), width: Math.ceil(b.width) + 8, height: Math.ceil(b.height) + 8 } })()`)
  await a.shot(path.join(SHOTS, name), r ?? undefined)
  shots.push(`- \`${name}\`: ${caption}`)
}
const selectedTitle = (a: RealApp): Promise<string> => a.js<string>(`document.querySelector('.bs-settings-nav [aria-selected="true"]')?.textContent?.trim() ?? ''`)
async function key(a: RealApp, keyCode: string): Promise<void> {
  a.win.webContents.sendInputEvent({ type: 'keyDown', keyCode })
  a.win.webContents.sendInputEvent({ type: 'keyUp', keyCode })
  await a.sleep(250)
}
async function setSize(a: RealApp, w: number, h: number): Promise<void> {
  if (a.win.isMaximized()) a.win.unmaximize()
  await a.size(w, h)
}

async function phase1(): Promise<void> {
  const root = process.env['BS250_ROOT'] ?? ''
  prepareRealApp(path.join(root, 'ud-normal'))
  await app.whenReady()
  const a = await launchRealApp(root)
  await setSize(a, 1280, 800)
  await a.clickEl(`(b) => b.getAttribute('aria-label') === 'Settings'`, 'button')
  check(await a.waitFor(`document.querySelector('.bs-settings-modal') !== null`, 8000), 'Settings opens')
  check((await selectedTitle(a)) === 'Appearance', 'SP-3: the first open of the session shows Appearance', await selectedTitle(a))
  const nav = await a.js<{ titles: string[]; roles: boolean; selected: number; focused: string }>(`(() => { const t = [...document.querySelectorAll('.bs-settings-nav [role="tab"]')]; return { titles: t.map((x) => x.textContent.trim()), roles: document.querySelector('.bs-settings-nav').getAttribute('role') === 'tablist' && document.querySelector('.bs-settings-nav').getAttribute('aria-orientation') === 'vertical', selected: t.filter((x) => x.getAttribute('aria-selected') === 'true').length, focused: document.activeElement?.textContent?.trim() ?? '' } })()`)
  check(nav.titles.join('|') === TITLES.join('|'), 'SP-2: the list shows the ten entries in order', nav.titles.join('|'))
  check(nav.roles && nav.selected === 1, 'SP-2: a vertical tab list with one selected entry')
  check(nav.focused === 'Appearance', 'SP-2: focus starts on the selected entry', nav.focused)
  for (const [w, h] of SIZES) {
    await setSize(a, w, h)
    const box = await a.js<{ mw: number; mh: number; vw: number; vh: number; navW: number; navLeft: number }>(`(() => { const m = document.querySelector('.bs-settings-modal').getBoundingClientRect(); const n = document.querySelector('.bs-settings-nav').getBoundingClientRect(); return { mw: m.width, mh: m.height, vw: innerWidth, vh: innerHeight, navW: n.width, navLeft: n.left - m.left } })()`)
    check(box.mw <= Math.min(880, box.vw * 0.92) + 1 && box.mw >= Math.min(880, box.vw * 0.92) - 1 && box.mh <= box.vh * 0.85 + 1, `SP-1 ${w} x ${h}: the window is ${Math.round(box.mw)} x ${Math.round(box.mh)} (880 px or 92 %, at most 85 % high)`)
    check(Math.abs(box.navW - 200) <= 1, `SP-1 ${w} x ${h}: the list strip is 200 px wide`, String(box.navW))
    const navProblems = await drawnTextProblems(a, '.bs-settings-nav')
    check(navProblems.length === 0, `${w} x ${h}: the list's text is 12 px or larger, reads at 4.5:1 and is not cut off`, navProblems.join('; '))
    for (const p of SETTINGS_PAGES) {
      check(await showSettingsPage(a, p.title), `${w} x ${h}: ${p.title}: the entry shows its page`)
      const st = await a.js<{ panels: number; id: string; heading: string; hidden: number }>(`(() => { const s = [...document.querySelectorAll('.bs-settings-body .bs-settings-section')]; return { panels: s.length, id: s[0]?.id ?? '', heading: s[0]?.querySelector('h3')?.textContent ?? '', hidden: [...document.querySelectorAll('.bs-settings-body [id^="bs-settings-"]')].length } })()`)
      check(st.panels === 1 && st.id === p.elementId && st.heading === p.title, `${w} x ${h}: ${p.title}: one page shown, id ${p.elementId}, heading "${p.title}"`, JSON.stringify(st))
      const look = await a.js<{ selBg: string; selFg: string; otherBg: string; scrollEnd: boolean; wide: boolean; closeIn: boolean; navTop: number }>(`(async () => {
        const body = document.querySelector('.bs-settings-body'); body.scrollTop = body.scrollHeight; await new Promise((r) => setTimeout(r, 150))
        const sel = document.querySelector('.bs-settings-nav [aria-selected="true"]'); const other = document.querySelector('.bs-settings-nav [aria-selected="false"]')
        const close = [...document.querySelectorAll('.bs-settings-footer button')].find((b) => b.textContent.trim() === 'Close').getBoundingClientRect(); const m = document.querySelector('.bs-settings-modal').getBoundingClientRect()
        return { selBg: getComputedStyle(sel).backgroundColor, selFg: getComputedStyle(sel).color, otherBg: getComputedStyle(other).backgroundColor, scrollEnd: Math.abs(body.scrollTop + body.clientHeight - body.scrollHeight) <= 1, wide: body.scrollWidth <= body.clientWidth + 1, closeIn: close.top >= m.top && close.bottom <= m.bottom && close.bottom <= innerHeight, navTop: document.querySelector('.bs-settings-nav').getBoundingClientRect().top }
      })()`)
      check(look.scrollEnd && look.wide && look.closeIn, `${w} x ${h}: ${p.title}: scrolled to its end, nothing wider than the page, Close in place`, JSON.stringify(look))
      const [r, g, b] = parseColour(look.selBg)
      const orange = r > 200 && g > 90 && g < 190 && b < 90
      check(look.selBg !== look.otherBg && !orange && contrastRatio(parseColour(look.selFg), parseColour(look.selBg)) >= 4.5, `${w} x ${h}: ${p.title}: the selected entry is marked (${look.selBg}), not orange, text at 4.5:1`)
      const problems = (await drawnTextProblems(a, '.bs-settings-body')).filter((x) => !x.includes('is not inside the window'))
      check(problems.length === 0, `${w} x ${h}: ${p.title}: text 12 px or larger, 4.5:1, not cut off (scrolled to the end)`, problems.join('; '))
      await shotModal(a, `${w}-${SETTINGS_PAGES.indexOf(p) + 1}-${p.id}.png`, `${p.title} at ${w} x ${h}, scrolled to its end`)
    }
  }
  await setSize(a, 1280, 800)
  // keyboard
  await showSettingsPage(a, 'Display')
  await a.js(`document.querySelector('.bs-settings-nav [aria-selected="true"]').focus()`)
  await key(a, 'Down')
  const afterDown = await selectedTitle(a)
  await key(a, 'Up')
  await key(a, 'Up')
  const afterUp = await selectedTitle(a)
  await key(a, 'End')
  const afterEnd = await selectedTitle(a)
  const focusEnd = await a.js<string>(`document.activeElement?.textContent?.trim() ?? ''`)
  await key(a, 'Home')
  const afterHome = await selectedTitle(a)
  check(afterDown === 'Storage' && afterUp === 'Signing' && /* Prompt 298: `Signing` sits between Save and Display */ afterEnd === 'Text prediction' && focusEnd === 'Text prediction' && afterHome === 'General' /* Prompt 317: General is the first entry */, 'SP-2: Down, Up, End and Home move through the list, show the page and take the focus', [afterDown, afterUp, afterEnd, focusEnd, afterHome].join(', '))
  check((await a.js<string>(`document.querySelector('.bs-settings-body .bs-settings-section')?.id ?? ''`)) === 'bs-settings-general', 'SP-2: the page follows the keys (Home: General, Prompt 317)')
  await key(a, 'Tab')
  check(await a.js<boolean>(`!!document.querySelector('.bs-settings-body')?.contains(document.activeElement)`), 'SP-2: Tab moves from the list into the page')
  // Prompt 260 (W-3): a page chosen with the mouse takes the focus; the ring is not left on `Appearance`
  await showSettingsPage(a, 'Display')
  const ring = await a.js<{ active: string; appearanceOutline: string; appearanceFocused: boolean }>(`(() => { const t = [...document.querySelectorAll('.bs-settings-nav [role="tab"]')].find((x) => x.textContent.trim() === 'Appearance'); return { active: document.activeElement?.textContent?.trim() ?? '', appearanceOutline: getComputedStyle(t).outlineStyle, appearanceFocused: t.matches(':focus-visible') } })()`)
  check(ring.active === 'Display' && ring.appearanceOutline === 'none' && !ring.appearanceFocused, 'W-3: after another page is chosen with the mouse the focus ring is not on Appearance', JSON.stringify(ring))
  // Prompt 258 (OC-4): Settings > Storage `Release the library when idle`: the six choices, 5 min by default (no key in settings.json), its note; a choice is stored at once
  check(await showSettingsPage(a, 'Storage'), 'Storage shows its page')
  const rel = await a.js<{ label: string; options: string[]; value: string; note: boolean } | null>(`(() => { const row = document.querySelector('#bs-settings-storage [data-settings-row="release-idle"]'); const sel = row?.querySelector('select'); if (!row || !sel) return null; return { label: row.querySelector('label').firstChild.textContent.trim(), options: [...sel.options].map((o) => o.textContent.trim()), value: sel.options[sel.selectedIndex].textContent.trim(), note: [...document.querySelectorAll('#bs-settings-storage .bs-settings-note')].some((p) => p.textContent.trim() === ${JSON.stringify(RELEASE_IDLE_NOTE)}) } })()`)
  check(!!rel && rel.label === RELEASE_IDLE_LABEL && rel.options.join('|') === 'Off|2 min|5 min|10 min|15 min|30 min' && rel.value === '5 min' && rel.note, 'OC-4: Storage has `Release the library when idle` (Off, 2, 5, 10, 15, 30 min; 5 min by default) with its note', JSON.stringify(rel))
  await a.js(`(() => { const sel = document.querySelector('#bs-settings-storage [data-settings-row="release-idle"] select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, '0'); sel.dispatchEvent(new Event('change', { bubbles: true })) })()`)
  await a.sleep(600)
  const storedRelease = JSON.parse(fs.readFileSync(path.join(root, 'ud-normal', 'settings.json'), 'utf8').replace(/^\uFEFF/, '')) as { releaseWhenIdleMinutes?: number }
  check(storedRelease.releaseWhenIdleMinutes === 0, 'OC-4: choosing Off is stored at once (releaseWhenIdleMinutes = 0)', String(storedRelease.releaseWhenIdleMinutes))
  // Prompt 259 (Z-1): `Clean-up of old versions is paused while another copy of the library is in its folder.` only while a project*.sqlite copy is in the folder
  const paused = `[...document.querySelectorAll('#bs-settings-storage .bs-settings-note')].find((p) => p.textContent.trim() === ${JSON.stringify(CLEANUP_PAUSED_TEXT)})`
  check(await a.js<boolean>(`!${paused}`), 'Z-1: no clean-up line without a copy in the library folder')
  const libPath = (await a.js<{ currentPath: string | null }>('window.api.library.getStatus()')).currentPath ?? ''
  const copy = path.join(libPath, 'project-Z1-PC.sqlite')
  fs.copyFileSync(path.join(libPath, 'project.sqlite'), copy)
  const reopenStorage = async (): Promise<void> => {
    await a.clickEl(`(b) => (b.textContent || '').trim() === 'Close'`, '.bs-settings-footer button')
    await a.waitFor(`document.querySelector('.bs-settings-modal') === null`, 4000)
    await a.clickEl(`(b) => b.getAttribute('aria-label') === 'Settings'`, 'button')
    await a.waitFor(`document.querySelector('.bs-settings-modal') !== null`, 8000)
    await showSettingsPage(a, 'Storage')
    await a.sleep(500)
  }
  await reopenStorage()
  const z1 = await a.js<{ after: string; colour: string; noteColour: string; size: string } | null>(`(() => { const p = ${paused}; if (!p) return null; const prev = p.previousElementSibling; const other = document.querySelector('#bs-settings-storage .bs-settings-cache-limit .bs-settings-note'); return { after: prev?.className ?? '', colour: getComputedStyle(p).color, noteColour: other ? getComputedStyle(other).color : '', size: getComputedStyle(p).fontSize } })()`)
  check(!!z1 && z1.after.includes('bs-settings-cache-limit') && z1.colour === z1.noteColour, 'Z-1: with a project*.sqlite copy in the folder the line shows under the cache limit block, in the secondary text style', JSON.stringify(z1))
  const [zr, zg, zb] = parseColour(z1?.colour ?? 'rgb(0, 0, 0)')
  check(!(zr > 200 && zg > 90 && zg < 190 && zb < 90), 'Z-1: the line is not orange', z1?.colour ?? '')
  const zProblems = (await drawnTextProblems(a, '#bs-settings-storage [data-cleanup-paused]')).filter((x) => !x.includes('is not inside the window'))
  check(zProblems.length === 0, 'Z-1: the line is 12 px or larger, 4.5:1, not cut off', zProblems.join('; '))
  await shotModal(a, 'z1-cleanup-paused.png', 'Storage with another copy of the library in its folder: the clean-up line under the cache limit')
  fs.rmSync(copy, { force: true })
  await reopenStorage()
  check(await a.js<boolean>(`!${paused}`), 'Z-1: the copy gone: no line')
  // reopen: the last page
  await showSettingsPage(a, 'Storage')
  await key(a, 'Escape')
  check(await a.waitFor(`document.querySelector('.bs-settings-modal') === null`, 4000), 'SP-4: Esc closes Settings')
  await a.clickEl(`(b) => b.getAttribute('aria-label') === 'Settings'`, 'button')
  await a.waitFor(`document.querySelector('.bs-settings-modal') !== null`, 8000)
  check((await selectedTitle(a)) === 'Storage', 'SP-3: reopening shows the page shown last (Storage)', await selectedTitle(a))
  // the AI assistants page (the only AI entry point in the app is Settings itself)
  check(await showSettingsPage(a, 'AI assistants'), 'the AI assistants entry shows its page')
  check(await a.js<boolean>(`!!document.querySelector('#bs-settings-ai input[type=checkbox]') && [...document.querySelectorAll('#bs-settings-ai button')].some((b) => b.textContent.trim() === 'Copy configuration')`), 'SP-4: the AI assistants page holds its controls (access switch, Copy configuration)')
  // the theme applies live and is stored
  await showSettingsPage(a, 'Appearance')
  const bgBefore = await a.js<string>(`getComputedStyle(document.documentElement).getPropertyValue('--bs-bg-panel').trim()`)
  check(await a.clickEl(`(l) => (l.textContent || '').trim() === 'Dark Modern'`, '.bs-settings-body label'), 'Appearance: Dark Modern picked')
  const bgAfter = await a.js<string>(`getComputedStyle(document.documentElement).getPropertyValue('--bs-bg-panel').trim()`)
  check(bgAfter !== bgBefore && bgAfter !== '', `SP-4: the theme applies at once (panel ${bgBefore} -> ${bgAfter})`)
  await a.sleep(500)
  const stored = JSON.parse(fs.readFileSync(path.join(root, 'ud-normal', 'settings.json'), 'utf8').replace(/^\uFEFF/, '')) as { theme?: string }
  check(stored.theme === 'darkModern', 'SP-4: the theme is stored (settings.json theme = darkModern)', String(stored.theme))
  await shotModal(a, 'dark-appearance.png', 'Appearance after picking Dark Modern (applied at once)')
  fs.writeFileSync(path.join(root, 'bg.txt'), bgAfter)
  await a.clickEl(`(b) => (b.textContent || '').trim() === 'Close'`, '.bs-settings-footer button')
}

// ---- phase 2: after a restart ------------------------------------------------------------------------------------------------------------------------------------------------
async function phase2(): Promise<void> {
  const root = process.env['BS250_ROOT'] ?? ''
  prepareRealApp(path.join(root, 'ud-normal'))
  await app.whenReady()
  const a = await launchRealApp(root)
  await setSize(a, 1280, 800)
  const bg = await a.js<string>(`getComputedStyle(document.documentElement).getPropertyValue('--bs-bg-panel').trim()`)
  check(bg === fs.readFileSync(path.join(root, 'bg.txt'), 'utf8'), 'SP-4: after a restart the theme picked on the Appearance page is still applied', bg)
  await a.clickEl(`(b) => b.getAttribute('aria-label') === 'Settings'`, 'button')
  await a.waitFor(`document.querySelector('.bs-settings-modal') !== null`, 8000)
  check((await selectedTitle(a)) === 'Appearance', 'SP-3: the first open of the new session shows Appearance', await selectedTitle(a))
  check(await a.js<boolean>(`[...document.querySelectorAll('#bs-settings-appearance label')].find((l) => l.textContent.trim() === 'Dark Modern')?.querySelector('input').checked === true`), 'Dark Modern is the ticked theme')
  await a.clickEl(`(b) => (b.textContent || '').trim() === 'Close'`, '.bs-settings-footer button')
}

// ---- phase 3: the tour step that opens Settings ------------------------------------------------------------------------------------------------------------------------------
class Stop extends Error {}
async function phase3(): Promise<void> {
  const root = process.env['BS250_ROOT'] ?? ''
  const userData = path.join(root, 'ud-normal')
  prepareRealApp(userData)
  await app.whenReady()
  const { TourDriver, walkTour } = await import('./helpers/tourDriver')
  const a = await launchRealApp(root)
  await setSize(a, 1280, 800)
  const flow = TUTORIAL_FLOWS.find((f) => f.id === 'reviewing')!
  check(await a.clickEl(`(b) => b.getAttribute('title') === 'A guided tour on a sample library of made-up blots'`, 'button'), 'the tour picker opens')
  const row = await a.js<{ x: number; y: number } | null>(`(() => { const b = [...document.querySelectorAll('.bs-tutorial-flow-list button')].find((x) => x.querySelector('strong')?.textContent === ${JSON.stringify(flow.title)}); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
  if (row) {
    a.win.webContents.sendInputEvent({ type: 'mouseDown', x: Math.round(row.x), y: Math.round(row.y), button: 'left', clickCount: 1 })
    a.win.webContents.sendInputEvent({ type: 'mouseUp', x: Math.round(row.x), y: Math.round(row.y), button: 'left', clickCount: 1 })
  }
  check(await a.waitFor(`(document.querySelector('.bs-tutorial-card-kicker')?.textContent ?? '') === 'Step 1 of ${flow.steps.length}'`, 30000), 'the Reviewing tour starts')
  const d = new TourDriver(a, (ok, label) => check(ok !== false, `tour: ${label}`), { userData, shots: null, tag: '250' })
  let reached = false
  try {
    await walkTour(d, 'reviewing', {
      chain: false,
      lastShot: false,
      stepTimeoutMs: 30000,
      beforeInput: async (step) => {
        if (step.id !== 'verify') return
        reached = true
        check(await a.waitFor(`document.querySelector('.bs-settings-modal') !== null`, 10000), 'the Verify step opens Settings')
        check((await selectedTitle(a)) === 'Save', 'SP-3: Settings opens at its Save page from the tour step', await selectedTitle(a))
        check(await a.js<boolean>(`!!document.querySelector('#bs-settings-export [data-tutorial="verify-passport"]') && !!document.querySelector('[data-tutorial="${settingsTabTarget('save')}"][aria-selected="true"]')`), 'the step\'s list entry and its button are on screen')
        await shotModal(a, 'tour-verify-step.png', 'the Reviewing tour\'s `Check a saved figure` step: Settings open at its Save page')
        const shot = path.join(SHOTS, 'tour-verify-step-window.png')
        await a.shot(shot)
        shots.push('- `tour-verify-step-window.png`: the same step, the whole window (card, ring, Settings)')
        throw new Stop('enough')
      }
    })
  } catch (error) {
    if (!(error instanceof Stop)) throw error
  }
  check(reached, 'the walk reached the Verify step')
}

// ---- parent ------------------------------------------------------------------------------------------------------------------------------------------------------------------
async function child(): Promise<void> {
  try {
    if (phase === '1') await phase1()
    else if (phase === '2') await phase2()
    else await phase3()
  } catch (error) {
    check(false, `phase ${phase} failed`, error instanceof Error ? error.stack ?? error.message : String(error))
  }
  fs.writeFileSync(process.env['BS250_OUT'] ?? '', lines.join('\n') + '\n')
  if (shots.length > 0) fs.appendFileSync(path.join(process.env['BS250_ROOT'] ?? '', 'shots.txt'), shots.join('\n') + '\n')
  app.exit(0)
}

async function parent(): Promise<void> {
  textsPart()
  const problem = buildProblem()
  if (problem) return check(false, problem)
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-250-settings-'))
  try {
    await buildFixture(root)
    fs.mkdirSync(SHOTS, { recursive: true })
    for (const p of ['1', '2', '3']) {
      const out = path.join(root, `phase-${p}.txt`)
      const env: NodeJS.ProcessEnv = { ...process.env, BS250_PHASE: p, BS250_ROOT: root, BS250_OUT: out, BS250_SHOTS: SHOTS }
      delete env['ELECTRON_RUN_AS_NODE']
      lines.push(` phase ${p}`)
      const run = spawnSync(process.execPath, [process.argv[1]], { env, cwd: path.resolve('.'), windowsHide: true, timeout: 240000, stdio: 'ignore' })
      if (fs.existsSync(out)) {
        const text = fs.readFileSync(out, 'utf8').trimEnd()
        lines.push(text)
        failures += text.split('\n').filter((l) => l.includes('FAIL')).length
      } else check(false, `phase ${p} wrote no result`, `exit ${run.status}`)
    }
    const list = fs.existsSync(path.join(root, 'shots.txt')) ? fs.readFileSync(path.join(root, 'shots.txt'), 'utf8').trimEnd() : ''
    fs.writeFileSync(path.join(SHOTS, 'index.md'), `# Prompt 250 - Settings as sub-pages\n\nMade by scripts/verify-visual-250.ts on a synthetic library (a temp folder).\n\n${list}\n`)
  } finally {
    try {
      fs.rmSync(root, { recursive: true, force: true })
    } catch {
      // a lock on the temp folder: it is in the OS temp folder
    }
  }
}

app.on('window-all-closed', () => undefined)
if (phase) void child()
else {
  void app.whenReady().then(async () => {
    try {
      await parent()
    } catch (error) {
      check(false, 'the run failed', error instanceof Error ? error.stack ?? error.message : String(error))
    }
    console.log(lines.join('\n'))
    console.log(failures === 0 ? 'verify-visual-250: all checks passed' : `verify-visual-250: ${failures} FAILED`)
    app.exit(failures === 0 ? 0 : 1)
  })
}
