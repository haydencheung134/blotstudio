// Prompt 276 (spec Rev 328 MOT-3, MOT-2), Prompt 338 (Rev 354 AS-1, AS-2), Prompt 344 (Rev 358 ST-6) - Settings > Appearance > `Speed` and `Follow Windows` in the REAL built app, on a
// SYNTHETIC library in a temp folder (never a user's):
//   - `Speed` sits under `Theme`: Off / Fades only / Standard / Relaxed (a new profile's) / Slow, the switch under it; words 12 px or larger, 4.5:1, nothing cut off;
//   - each choice is applied at once (data-motion and data-animation-speed on <html>, the expected token values) and saved as `motion` + `animationSpeed`; the hover, picture and icon
//     tokens stay; the page reloaded keeps it (the mirror) and the saved setting is read back;
//   - Off: a right-click menu opens and every element of the page has computed transition and animation durations of 0;
//   - Fades only: no transition of transform remains anywhere and no duration is over 120 ms (loading indicators and carets excepted);
//   - the switch: on and greyed at Off and Fades only; on again with a speed chosen from there; off stores `full`, which moves also while Windows asks for less; on follows Windows, live;
//   - the preview crosses its track at the chosen speed, fades at Fades only, stands still at Off;
//   - switching the theme turns transitions off for that moment (data-theme-switching, gone by the next frame).
// Needs `npm run build` first.   npm run verify -- --lane 276 --only verify-motion-setting --timeout 300
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, chooseSpeed, clickSettingsSwitch, drawnTextProblems, launchRealApp, prepareRealApp, settingsSwitch, showSettingsPage, type RealApp } from './helpers/realApp'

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
const savedPair = (a: RealApp, want: string): Promise<boolean> => a.waitFor(`window.api.fileNav.readSettings().then((s) => s.motion + ' ' + s.animationSpeed === ${JSON.stringify(want)})`, 5000)
const speedNow = (a: RealApp): Promise<string> => a.js<string>(`document.querySelector('[data-settings-row="speed"] input:checked')?.closest('label').textContent.trim() ?? ''`)
// the preview straight after a choice: which animation plays, for how long
const preview = (a: RealApp): Promise<{ name: string; ms: number; atEnd: boolean }> =>
  a.js(`(() => { const e = document.querySelector('.bs-speed-preview__way'); const s = getComputedStyle(e); return { name: s.animationName, ms: Math.round(parseFloat(s.animationDuration) * 1000), atEnd: e.classList.contains('bs-speed-preview__way--played') } })()`)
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
const TOKENS = ['exit', 'fast', 'base', 'max', 'fold', 'outline', 'hover', 'quick', 'steady', 'illustration', 'highlight']
const tokensMs = (a: RealApp): Promise<string> =>
  a.js<string>(`(() => { const s = getComputedStyle(document.documentElement); return ${JSON.stringify(TOKENS)}.map((n) => { const v = s.getPropertyValue('--bs-dur-' + n).trim(); return Math.round(parseFloat(v) * (v.endsWith('ms') ? 1 : 1000)) }).join(' ') })()`)
const FIXED = '90 120 200 420 600'
const SPEEDS = { standard: `90 120 160 200 200 320 ${FIXED}`, relaxed: `162 360 480 600 360 960 ${FIXED}`, slow: `270 720 960 1200 600 1920 ${FIXED}` }
const REDUCED_MS = '90 120 120 120 120 120 90 120 120 120 600'
const WINDOWS_NOTE = 'Only fades when Animation effects are turned off in Windows.'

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

  log.push('1. Settings > Appearance > Speed')
  check(await showSettingsPage(a, 'Appearance'), 'Settings opened at Appearance')
  const groups = await a.js<string[]>(`[...document.querySelectorAll('[role="radiogroup"]')].map((g) => g.getAttribute('aria-label'))`)
  check(groups.join('|') === 'Theme|Animation speed|Editor background', `Speed is one choice, right under Theme (${groups.join(', ')})`)
  const labels = await a.js<string[]>(`[...document.querySelectorAll('[data-settings-row="speed"] label')].map((l) => (l.textContent || '').trim())`)
  check(labels.join('|') === 'Off|Fades only|Standard|Relaxed|Slow', `the choices (${labels.join(', ')})`)
  check((await speedNow(a)) === 'Relaxed' && (await tokensMs(a)) === SPEEDS.relaxed && (await motionAttr(a)) === 'full', `a new profile is Relaxed, with full motion (${await speedNow(a)}, ${await tokensMs(a)})`)
  let sw = await settingsSwitch(a, 'Follow Windows')
  check(sw?.on === true && !sw.disabled && sw.note === WINDOWS_NOTE, `Follow Windows is on by default (${JSON.stringify(sw)})`)
  check(!(await preview(a)).atEnd, 'the preview rests at its start')
  for (const row of ['speed', 'follow-windows']) {
    const tp = await drawnTextProblems(a, `[data-settings-row="${row}"]`)
    check(tp.length === 0, `the row ${row}: 12 px or larger, 4.5:1, nothing cut off`, tp.join('; '))
  }
  for (const [label, id, ms] of [['Slow', 'slow', 960], ['Standard', 'standard', 160], ['Relaxed', 'relaxed', 480], ['Slow', 'slow', 960]] as const) {
    check((await chooseSpeed(a, label)) && (await tokensMs(a)) === SPEEDS[id], `${label} is applied at once (${await tokensMs(a)})`)
    const p = await preview(a)
    check(p.name === 'bs-speed-preview-move' && p.ms === ms && p.atEnd, `... and the preview moves for ${ms} ms (${JSON.stringify(p)})`)
    check(await savedPair(a, `follow ${id}`), `${label} is saved as motion = follow, animationSpeed = ${id}`)
  }

  log.push('2. Off')
  check(await chooseSpeed(a, 'Off'), 'Off can be chosen')
  check((await motionAttr(a)) === 'off', `Off is applied at once (${await motionAttr(a)})`)
  check(await savedPair(a, 'off slow'), 'Off is saved as motion = off; the speed stays stored')
  check((await a.js<string>(`String(parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--bs-dur-base')))`)) === '0', 'Off: --bs-dur-base is 0')
  sw = await settingsSwitch(a, 'Follow Windows')
  check(sw?.on === true && sw.disabled && /^0( 0)*$/.test(await tokensMs(a)), `Off wins over Slow; the switch is shown on and greyed (${JSON.stringify(sw)}, ${await tokensMs(a)})`)
  check((await preview(a)).name === 'none', 'Off: the preview does not move')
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

  log.push('3. Fades only')
  check(await showSettingsPage(a, 'Appearance'), 'Settings opened at Appearance again')
  check((await speedNow(a)) === 'Off', 'the reopened Settings shows Off (read back from the saved setting)')
  check(await chooseSpeed(a, 'Fades only'), 'Fades only can be chosen')
  check((await motionAttr(a)) === 'reduced', `Fades only is applied at once (${await motionAttr(a)})`)
  const fade = await preview(a)
  check(fade.name === 'bs-speed-preview-fade' && fade.ms <= 120, `Fades only: the preview fades (${JSON.stringify(fade)})`)
  check(await savedPair(a, 'reduced slow'), 'Fades only is saved as motion = reduced; the speed stays stored')
  sw = await settingsSwitch(a, 'Follow Windows')
  check(sw?.on === true && sw.disabled, `Fades only: the switch is shown on and greyed (${JSON.stringify(sw)})`)
  check((await tokensMs(a)) === REDUCED_MS, `Fades only wins over Slow: nothing over 120 ms (${await tokensMs(a)})`)
  const reducedMoving = await a.js<Moving[]>(SCAN)
  const moves = reducedMoving.filter((m) => m.kind === 'transition' && /^(transform|all|translate|scale|rotate)$/.test(m.prop))
  check(moves.length === 0, 'Fades only: no transform transition remains', moves.slice(0, 5).map((m) => `${m.el} ${m.prop}`).join('; '))
  const long = reducedMoving.filter((m) => m.ms > 120 && !LONG_OK.test(m.prop))
  check(long.length === 0, 'Fades only: nothing is over 120 ms (loading indicators and carets excepted)', long.slice(0, 5).map((m) => `${m.el} ${m.kind} ${m.prop} ${m.ms}ms`).join('; '))

  log.push('4. Follow Windows')
  check(await chooseSpeed(a, 'Slow'), 'a speed chosen from Fades only')
  check((await savedPair(a, 'follow slow')) && (await motionAttr(a)) === 'full' && (await tokensMs(a)) === SPEEDS.slow, `it follows Windows and moves again (${await motionAttr(a)})`)
  sw = await settingsSwitch(a, 'Follow Windows')
  check(sw?.on === true && !sw.disabled, `... and the switch is live and on (${JSON.stringify(sw)})`)
  check(await chooseSpeed(a, 'Standard'), 'Standard for the time limits below')
  const fullMoving = await a.js<Moving[]>(SCAN)
  const fullMoves = fullMoving.filter((m) => m.kind === 'transition' && m.prop === 'transform')
  check(fullMoves.length > 0 && fullMoves.every((m) => m.ms <= 200), `full motion: transform transitions are back, none over 200 ms (${fullMoves.length}: ${[...new Set(fullMoves.map((m) => m.el + ' ' + m.ms + 'ms'))].slice(0, 4).join('; ')})`)
  const fullLong = fullMoving.filter((m) => m.kind === 'transition' && m.ms > 200)
  check(fullLong.length === 0, 'full motion: no transition is over 200 ms', fullLong.slice(0, 5).map((m) => `${m.el} ${m.prop} ${m.ms}ms`).join('; '))
  await emulate(a, 'reduce')
  check((await motionAttr(a)) === 'reduced', `Follow Windows with reduced motion emulated: Reduced, live (${await motionAttr(a)})`)
  sw = await settingsSwitch(a, 'Follow Windows')
  check(sw?.on === true && !sw.disabled && sw.note === `${WINDOWS_NOTE} They are turned off now.`, `... and the switch says why, live (${JSON.stringify(sw)})`)
  const followMoving = await a.js<Moving[]>(SCAN)
  const followMoves = followMoving.filter((m) => m.kind === 'transition' && /^(transform|all|translate|scale|rotate)$/.test(m.prop))
  check(followMoves.length === 0, 'Follow Windows + reduced motion: no transform transition remains', followMoves.slice(0, 5).map((m) => `${m.el} ${m.prop}`).join('; '))
  check((await clickSettingsSwitch(a, 'Follow Windows')) && (await motionAttr(a)) === 'full' && (await tokensMs(a)) === SPEEDS.standard, `the switch off: everything moves although Windows asks for less (${await motionAttr(a)})`)
  check(await savedPair(a, 'full standard'), 'the switch off is saved as motion = full')
  sw = await settingsSwitch(a, 'Follow Windows')
  check(sw?.on === false && !sw.disabled && sw.note === WINDOWS_NOTE, `the switch shows off (${JSON.stringify(sw)})`)
  check((await chooseSpeed(a, 'Relaxed')) && (await savedPair(a, 'full relaxed')), 'another speed leaves the switch off')
  await a.win.webContents.reload()
  await new Promise<void>((resolve) => a.win.webContents.once('did-finish-load', () => resolve()))
  await a.sleep(2500)
  check((await motionAttr(a)) === 'full', `the page reloaded keeps full motion (${await motionAttr(a)})`)
  check((await chooseSpeed(a, 'Off')) && (await chooseSpeed(a, 'Standard')) && (await savedPair(a, 'follow standard')) && (await motionAttr(a)) === 'reduced', 'Off, then a speed: the switch is on again, so Windows is followed')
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
