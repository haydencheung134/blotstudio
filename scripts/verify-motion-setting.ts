// Prompt 276 (spec Rev 328 MOT-3, MOT-2) - Settings > Appearance > Motion in the REAL built app, on a SYNTHETIC library in a temp folder (never a user's):
//   - `Motion` sits under `Theme`: `Follow Windows` (chosen by default) / `Reduced` / `Off`; its words 12 px or larger, 4.5:1, nothing cut off;
//   - each choice is applied at once (data-motion on <html>) and saved as `motion` (follow / reduced / off); the page reloaded keeps it (the mirror) and the saved
//     setting is read back;
//   - Off: a right-click menu opens and every element of the page has computed transition and animation durations of 0;
//   - Reduced: no transition of transform remains anywhere and no duration is over 120 ms (loading indicators and carets excepted);
//   - Follow Windows with emulated reduced motion: Reduced (no transform transition); with no preference: full motion (the tree triangle turns in 120 ms);
//   - Prompt 338 (spec Rev 354 AS-1, AS-2): `Animation speed` under Motion: a new profile is Relaxed; Standard / Relaxed / Slow give the expected token values at once and are
//     saved; the hover, picture and icon tokens stay; Reduced, Off and Windows' reduced motion win and grey the row with a line saying why;
//   - switching the theme turns transitions off for that moment (data-theme-switching, gone by the next frame).
// Needs `npm run build` first.   npm run verify -- --lane 276 --only verify-motion-setting --timeout 300
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, drawnTextProblems, launchRealApp, prepareRealApp, type RealApp, showSettingsPage } from './helpers/realApp'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-276-motion-'))
process.env['BS_ANIMATION_SPEED'] = 'default' // Prompt 338: no stored choice and not the tests' Standard: what a new profile gets
prepareRealApp(path.join(root, 'ud-normal'))

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string, detail = ''): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${!cond && detail ? `: ${detail}` : ''}`)
  if (!cond) failures++
}

const motionAttr = (a: RealApp): Promise<string> => a.js<string>(`document.documentElement.dataset.motion || ''`)
const savedMotion = (a: RealApp): Promise<string> => a.js<string>(`window.api.fileNav.readSettings().then((s) => s.motion)`)
async function choose(a: RealApp, label: string): Promise<boolean> {
  return a.clickEl(`(l) => (l.textContent || '').trim() === ${JSON.stringify(label)}`, '[data-settings-row="motion"] label')
}
async function emulate(a: RealApp, value: 'reduce' | 'no-preference'): Promise<void> {
  const dbg = a.win.webContents.debugger
  if (!dbg.isAttached()) dbg.attach('1.3')
  await dbg.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value }] })
  await a.sleep(300)
}
// every element (and ::before / ::after) of the page: its transitions and animations with a duration above 0
const SCAN = `(() => {
  const ms = (v) => v.split(',').map((d) => (d.trim().endsWith('ms') ? parseFloat(d) : parseFloat(d) * 1000))
  const out = []
  for (const e of document.querySelectorAll('*')) {
    for (const pseudo of [null, '::before', '::after']) {
      const s = getComputedStyle(e, pseudo)
      const props = s.transitionProperty.split(',').map((p) => p.trim())
      const tds = ms(s.transitionDuration)
      props.forEach((p, i) => { const d = tds[i % tds.length]; if (d > 0) out.push({ kind: 'transition', prop: p, ms: d, el: (e.className && e.className.baseVal === undefined ? String(e.className) : e.tagName) + (pseudo || '') }) })
      if (s.animationName !== 'none') {
        const names = s.animationName.split(',').map((n) => n.trim())
        const ads = ms(s.animationDuration)
        names.forEach((n, i) => { const d = ads[i % ads.length]; if (n !== 'none' && d > 0) out.push({ kind: 'animation', prop: n, ms: d, el: String(e.className && e.className.baseVal === undefined ? e.className : e.tagName) + (pseudo || '') }) })
      }
    }
  }
  return out
})()`
interface Moving { kind: string; prop: string; ms: number; el: string }
const LONG_OK = /bs-lsearch-spin|bs-gallery-shimmer|caret-blink|fake-cursor-blink/ // loading indicators and carets (not movement, not capped)

// Prompt 338: the durations a script and the CSS get, in ms (the computed values, so a calc() that is not finished fails here), and the row's look
const TOKENS = ['exit', 'fast', 'base', 'max', 'fold', 'crop', 'outline', 'hover', 'quick', 'steady', 'illustration', 'highlight']
const tokensMs = (a: RealApp): Promise<string> =>
  a.js<string>(`(() => { const s = getComputedStyle(document.documentElement); return ${JSON.stringify(TOKENS)}.map((n) => { const v = s.getPropertyValue('--bs-dur-' + n).trim(); return Math.round(parseFloat(v) * (v.endsWith('ms') ? 1 : 1000)) }).join(' ') })()`)
const FIXED = '90 120 200 420 600'
const SPEEDS = { standard: `90 120 160 200 200 260 320 ${FIXED}`, relaxed: `162 360 480 600 360 780 960 ${FIXED}`, slow: `270 720 960 1200 600 1560 1920 ${FIXED}` }
const REDUCED_MS = '90 120 120 120 120 120 120 90 120 120 120 600'
const speedRow = (a: RealApp): Promise<{ checked: string; disabled: boolean; note: string }> =>
  a.js(`(() => { const row = document.querySelector('[data-settings-row="animation-speed"]'); const inputs = [...row.querySelectorAll('input')]; return { checked: inputs.find((i) => i.checked)?.closest('label').textContent.trim() ?? '', disabled: inputs.every((i) => i.disabled), note: document.querySelector('[data-animation-speed-note]').textContent.trim() } })()`)
const chooseSpeed = (a: RealApp, label: string): Promise<boolean> => a.clickEl(`(l) => (l.textContent || '').trim() === ${JSON.stringify(label)}`, '[data-settings-row="animation-speed"] label')
const SPEED_NOTE = 'How long movements take. Hover colours, dragging and the image itself never wait.'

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
  await emulate(a, 'no-preference')

  log.push('1. Settings > Appearance > Motion')
  check(await showSettingsPage(a, 'Appearance'), 'Settings opened at Appearance')
  const order = await a.js<{ theme: number; motion: number }>(`(() => { const all = [...document.querySelectorAll('[role="radiogroup"]')]; return { theme: all.findIndex((g) => g.getAttribute('aria-label') === 'Theme'), motion: all.findIndex((g) => g.getAttribute('aria-label') === 'Motion') } })()`)
  check(order.theme >= 0 && order.motion === order.theme + 1, `Motion is right under Theme (${JSON.stringify(order)})`)
  const labels = await a.js<string[]>(`[...document.querySelectorAll('[data-settings-row="motion"] label')].map((l) => (l.textContent || '').trim())`)
  check(labels.join('|') === 'Follow Windows|Reduced|Off', `the choices: Follow Windows / Reduced / Off (${labels.join(', ')})`)
  check(await a.js<boolean>(`Boolean(document.querySelectorAll('[data-settings-row="motion"] input')[0]?.checked)`), 'Follow Windows is chosen by default')
  check((await motionAttr(a)) === 'full', `Follow Windows, no OS preference: full motion (${await motionAttr(a)})`)
  const tp = await drawnTextProblems(a, '[data-settings-row="motion"]')
  check(tp.length === 0, 'the row: 12 px or larger, 4.5:1, nothing cut off', tp.join('; '))

  log.push('1b. Animation speed')
  const groups = await a.js<string[]>(`[...document.querySelectorAll('[role="radiogroup"]')].map((g) => g.getAttribute('aria-label'))`)
  check(groups.indexOf('Animation speed') === groups.indexOf('Motion') + 1, `Animation speed is right under Motion (${groups.join(', ')})`)
  let row = await speedRow(a)
  check(row.checked === 'Relaxed' && !row.disabled && row.note === SPEED_NOTE, `a new profile is Relaxed, with its line (${JSON.stringify(row)})`)
  check((await tokensMs(a)) === SPEEDS.relaxed, `Relaxed: the tokens in ms (${await tokensMs(a)})`)
  const sp = await drawnTextProblems(a, '[data-settings-row="animation-speed"]')
  check(sp.length === 0, 'the speed row: 12 px or larger, 4.5:1, nothing cut off', sp.join('; '))
  for (const [label, id] of [['Slow', 'slow'], ['Standard', 'standard'], ['Relaxed', 'relaxed'], ['Slow', 'slow']] as const) {
    check((await chooseSpeed(a, label)) && (await tokensMs(a)) === SPEEDS[id], `${label} is applied at once (${await tokensMs(a)})`)
    check(await a.waitFor(`window.api.fileNav.readSettings().then((s) => s.animationSpeed === '${id}')`, 5000), `${label} is saved as animationSpeed = ${id}`)
  }

  log.push('2. Off')
  check(await choose(a, 'Off'), 'Off can be chosen')
  check((await motionAttr(a)) === 'off', `Off is applied at once (${await motionAttr(a)})`)
  check(await a.waitFor(`window.api.fileNav.readSettings().then((s) => s.motion === 'off')`, 5000), `Off is saved as motion = off (${await savedMotion(a)})`)
  check((await a.js<string>(`String(parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--bs-dur-base')))`)) === '0', 'Off: --bs-dur-base is 0')
  row = await speedRow(a)
  check(row.disabled && row.checked === 'Slow' && row.note === 'Motion is off, so the speed has no effect.' && /^0( 0)*$/.test(await tokensMs(a)), `Off wins over Slow, and the speed row is greyed and says why (${JSON.stringify(row)}, ${await tokensMs(a)})`)
  await a.win.webContents.reload()
  await new Promise<void>((resolve) => a.win.webContents.once('did-finish-load', () => resolve()))
  await a.sleep(2500)
  check((await motionAttr(a)) === 'off', `the page reloaded keeps Off (${await motionAttr(a)})`)
  // a right-click menu opens: no duration anywhere
  const opened = await a.js<boolean>(`(() => { const row = document.querySelector('.bs-tree-row'); if (!row) return false; const r = row.getBoundingClientRect(); row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 20, clientY: r.top + 5, button: 2 })); return true })()`)
  await a.sleep(400)
  const menu = await a.js<boolean>(`Boolean(document.querySelector('.bs-context-menu'))`)
  check(opened && menu, `a right-click menu opens (row ${opened}, menu ${menu})`)
  const menuDur = await a.js<string[]>(`[...document.querySelectorAll('.bs-context-menu, .bs-context-menu *')].map((e) => getComputedStyle(e).transitionDuration + '/' + getComputedStyle(e).animationDuration).filter((d) => !/^(0s(, 0s)*)\\/(0s(, 0s)*)$/.test(d))`)
  check(menuDur.length === 0, 'Off: the open menu has computed transition-duration 0 (and animation-duration 0)', menuDur.slice(0, 5).join('; '))
  const offMoving = await a.js<Moving[]>(SCAN)
  check(offMoving.length === 0, `Off: no element of the page has a transition or animation duration above 0 (${offMoving.length})`, offMoving.slice(0, 6).map((m) => `${m.el} ${m.kind} ${m.prop} ${m.ms}ms`).join('; '))
  await a.js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
  await a.sleep(300)
  if (await a.js<boolean>(`Boolean(document.querySelector('.bs-context-menu'))`)) await a.js(`document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`)

  log.push('3. Reduced')
  check(await showSettingsPage(a, 'Appearance'), 'Settings opened at Appearance again')
  check(await a.js<boolean>(`Boolean(document.querySelectorAll('[data-settings-row="motion"] input')[2]?.checked)`), 'the reopened Settings shows Off (read back from the saved setting)')
  check(await choose(a, 'Reduced'), 'Reduced can be chosen')
  check((await motionAttr(a)) === 'reduced', `Reduced is applied at once (${await motionAttr(a)})`)
  check(await a.waitFor(`window.api.fileNav.readSettings().then((s) => s.motion === 'reduced')`, 5000), 'Reduced is saved as motion = reduced')
  row = await speedRow(a)
  check(row.disabled && row.checked === 'Slow' && row.note === 'Motion is reduced, so the speed has no effect.', `Reduced greys the speed row and says why (${JSON.stringify(row)})`)
  check((await tokensMs(a)) === REDUCED_MS, `Reduced wins over Slow: nothing over 120 ms (${await tokensMs(a)})`)
  const reducedMoving = await a.js<Moving[]>(SCAN)
  const moves = reducedMoving.filter((m) => m.kind === 'transition' && /^(transform|all|translate|scale|rotate)$/.test(m.prop))
  check(moves.length === 0, 'Reduced: no transform transition remains', moves.slice(0, 5).map((m) => `${m.el} ${m.prop}`).join('; '))
  const long = reducedMoving.filter((m) => m.ms > 120 && !LONG_OK.test(m.prop))
  check(long.length === 0, 'Reduced: nothing is over 120 ms (loading indicators and carets excepted)', long.slice(0, 5).map((m) => `${m.el} ${m.kind} ${m.prop} ${m.ms}ms`).join('; '))

  log.push('4. Follow Windows')
  check(await choose(a, 'Follow Windows'), 'Follow Windows can be chosen')
  check(await a.waitFor(`window.api.fileNav.readSettings().then((s) => s.motion === 'follow')`, 5000), 'Follow Windows is saved as motion = follow')
  check((await motionAttr(a)) === 'full', `Follow Windows, no OS preference: full motion (${await motionAttr(a)})`)
  row = await speedRow(a)
  check(!row.disabled && row.checked === 'Slow' && row.note === SPEED_NOTE && (await tokensMs(a)) === SPEEDS.slow, `full motion again: the speed row is live and still Slow (${JSON.stringify(row)})`)
  check(await chooseSpeed(a, 'Standard'), 'Standard for the time limits below')
  const fullMoving = await a.js<Moving[]>(SCAN)
  const fullMoves = fullMoving.filter((m) => m.kind === 'transition' && m.prop === 'transform')
  check(fullMoves.length > 0 && fullMoves.every((m) => m.ms <= 200), `full motion: transform transitions are back, none over 200 ms (${fullMoves.length}: ${[...new Set(fullMoves.map((m) => m.el + ' ' + m.ms + 'ms'))].slice(0, 4).join('; ')})`)
  const fullLong = fullMoving.filter((m) => m.kind === 'transition' && m.ms > 200)
  check(fullLong.length === 0, 'full motion: no transition is over 200 ms', fullLong.slice(0, 5).map((m) => `${m.el} ${m.prop} ${m.ms}ms`).join('; '))
  await emulate(a, 'reduce')
  check((await motionAttr(a)) === 'reduced', `Follow Windows with reduced motion emulated: Reduced, live (${await motionAttr(a)})`)
  row = await speedRow(a)
  check(row.disabled && row.note === 'Motion is reduced, so the speed has no effect.', `... and the speed row follows, live (${JSON.stringify(row)})`)
  const followMoving = await a.js<Moving[]>(SCAN)
  const followMoves = followMoving.filter((m) => m.kind === 'transition' && /^(transform|all|translate|scale|rotate)$/.test(m.prop))
  check(followMoves.length === 0, 'Follow Windows + reduced motion: no transform transition remains', followMoves.slice(0, 5).map((m) => `${m.el} ${m.prop}`).join('; '))
  await emulate(a, 'no-preference')
  check((await motionAttr(a)) === 'full', `the emulation lifted: full motion again (${await motionAttr(a)})`)

  log.push('5. a theme switch has no transitions')
  const switching = await a.js<{ during: boolean; after: boolean }>(`(async () => {
    const pick = (name) => [...document.querySelectorAll('[role="radiogroup"][aria-label="Theme"] label')].find((l) => (l.textContent || '').trim() === name)?.querySelector('input')
    const dark = pick('Dark Modern') || [...document.querySelectorAll('[role="radiogroup"][aria-label="Theme"] input')][1]
    dark.click()
    const during = document.documentElement.hasAttribute('data-theme-switching')
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    const after = document.documentElement.hasAttribute('data-theme-switching')
    const light = pick('Light Modern') || [...document.querySelectorAll('[role="radiogroup"][aria-label="Theme"] input')][0]
    light.click()
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    return { during, after }
  })()`)
  check(switching.during && !switching.after, `transitions are off while the theme changes and back by the next frame (${JSON.stringify(switching)})`)
  const themeOff = await a.js<number>(`(() => { document.documentElement.dataset.themeSwitching = ''; const n = [...document.querySelectorAll('*')].filter((e) => getComputedStyle(e).transitionDuration.split(',').some((d) => parseFloat(d) > 0)).length; delete document.documentElement.dataset.themeSwitching; return n })()`)
  check(themeOff === 0, `during a theme switch no element has a transition (${themeOff})`)
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-motion-setting: all checks passed' : `verify-motion-setting: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
