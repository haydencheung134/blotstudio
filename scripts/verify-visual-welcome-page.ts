// Prompt 317 (spec Rev 341 HM-1, HM-2, WP-1..WP-5) - the Home button and the welcome page in the REAL built app on a synthetic library (two launches of the same profile):
//   launch 1 (`Show the welcome page at start` On, the default):
//     1. the app starts on the welcome page: no tab selected, Home pressed; Home is the first control of the strip, left of the tabs, in the strip's icon-button style;
//     2. the contract's texts (lead, cards, Finish card with the real Finish entries, find row, buttons) and a greeting line from the user's groups;
//     3. 1100 x 700 and 1600 x 900, Light and Dark Modern: nothing scrolls sideways or is cut off, text 12 px or larger at 4.5:1; one row of cards at 1600, Finish on its
//        own row at 1100; one primary button (`Start the tutorial`). Pictures with BS317_SHOTS=<folder>;
//     4. every button lands in its place: Open Gallery and the Finish card's button (Gallery), New figure (Assemble + the New figure form), Import images (Prepare + the
//        open dialog), Start the tutorial (the tour picker), the magnifier (the search), Open shared file (its file dialog), Connect an AI assistant (Settings > AI
//        assistants); Home brings the page back each time; clicking a tab leaves it;
//     5. Motion full: hovering a card moves its illustration; Motion Off: hovering moves nothing (no transform change);
//     6. Settings > General: both switches On by default; `Playful greetings` Off = `Welcome to BlotStudio.`; `Show the welcome page at start` turned Off (stored);
//   launch 2 (the switch Off): the app starts on Prepare (no welcome page); Home still shows it; in a tutorial Home is disabled and the page is gone.
// Needs `npm run build` first.
import { app, dialog } from 'electron'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, drawnTextProblems, launchRealApp, prepareRealApp, showSettingsPage, type RealApp } from './helpers/realApp'
import { THEME_TOKEN_NAMES, completeTokens, resolveTheme } from '../src/shared/themes'
import { GREETING_GROUPS, PLAIN_GREETING } from '../src/shared/welcomeGreetings'
import { FINISH_ENTRIES } from '../src/renderer/src/components/figures/finishMenu'
// the entries the Finish card shows (WelcomeIllustrations.tsx WELCOME_FINISH_IDS); their words must be the menu's
const WELCOME_FINISH_IDS = ['saveLibrary', 'copyImage', 'share', 'createPackage', 'exportInteractive'] as const

const phase = process.env['BS317_PHASE'] ?? ''
const lines: string[] = []
let failures = 0
function check(cond: boolean, label: string, detail = ''): void {
  lines.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${!cond && detail ? `: ${detail}` : ''}`)
  if (!cond) failures++
}
const SHOTS = process.env['BS317_SHOTS'] ?? ''

async function setTheme(a: RealApp, id: string): Promise<void> {
  const theme = resolveTheme(id, false)
  const tokens = completeTokens(theme)
  const entries = THEME_TOKEN_NAMES.map((name) => [`--bs-${name}`, tokens[name]])
  await a.js(`(() => { const root = document.documentElement; for (const [k, v] of ${JSON.stringify(entries)}) root.style.setProperty(k, v); root.style.colorScheme = ${JSON.stringify(theme.type)}; root.dataset.theme = ${JSON.stringify(theme.id)} })()`)
  await a.sleep(300)
}

const welcomeShown = (a: RealApp): Promise<boolean> => a.js<boolean>(`(() => { const e = document.querySelector('[data-testid="welcome-page"]'); return !!e && e.offsetParent !== null })()`)
const activeTabs = (a: RealApp): Promise<string[]> => a.js<string[]>(`[...document.querySelectorAll('.bs-topbar-tab--active')].map((e) => e.getAttribute('data-tab'))`)
const homePressed = (a: RealApp): Promise<boolean> => a.js<boolean>(`document.querySelector('[data-testid="topbar-home"]')?.getAttribute('aria-pressed') === 'true'`)
const clickAction = (a: RealApp, id: string): Promise<boolean> => a.clickEl(`(b) => b.getAttribute('data-welcome-action') === ${JSON.stringify(id)}`, '[data-welcome-action]')
async function pressHome(a: RealApp): Promise<boolean> {
  await a.clickEl(`(b) => b.getAttribute('data-testid') === 'topbar-home'`, 'button')
  return a.waitFor(`(() => { const e = document.querySelector('[data-testid="welcome-page"]'); return !!e && e.offsetParent !== null })()`, 4000)
}
async function key(a: RealApp, keyCode: string): Promise<void> {
  a.win.webContents.sendInputEvent({ type: 'keyDown', keyCode })
  a.win.webContents.sendInputEvent({ type: 'keyUp', keyCode })
  await a.sleep(300)
}

// the boxes of a card's moving illustration parts and of its title, every frame for 600 ms while the pointer goes onto the card
async function hoverCard(a: RealApp, card: string): Promise<{ parts: number; title: number; frames: number; transforms: boolean }> {
  a.win.webContents.sendInputEvent({ type: 'mouseMove', x: 5, y: 300 })
  await a.sleep(400)
  const c = await a.js<{ x: number; y: number }>(`(() => { const r = document.querySelector('[data-welcome-card="${card}"] .bs-wp-card-body').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 8 } })()`)
  await a.js(`(() => {
    window.__bs317 = []
    const card = document.querySelector('[data-welcome-card="${card}"]')
    const box = (e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height] }
    const t0 = performance.now()
    const tick = () => {
      window.__bs317.push({ parts: [...card.querySelectorAll('.bs-wp-move')].map(box), title: box(card.querySelector('.bs-wp-card-title')), tf: [...card.querySelectorAll('.bs-wp-move')].map((e) => getComputedStyle(e).transform) })
      if (performance.now() - t0 < 600) requestAnimationFrame(tick)
    }
    tick()
  })()`)
  await a.sleep(30)
  a.win.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(c.x), y: Math.round(c.y) })
  await a.sleep(700)
  const s = await a.js<Array<{ parts: number[][]; title: number[]; tf: string[] }>>('window.__bs317')
  const d = (p: number[], q: number[]): number => Math.max(...p.map((v, k) => Math.abs(v - q[k])))
  let parts = 0
  let title = 0
  let transforms = false
  for (const f of s) {
    f.parts.forEach((p, k) => (parts = Math.max(parts, d(p, s[0].parts[k]))))
    title = Math.max(title, d(f.title, s[0].title))
    if (f.tf.some((t, k) => t !== s[0].tf[k])) transforms = true
  }
  a.win.webContents.sendInputEvent({ type: 'mouseMove', x: 5, y: 300 })
  await a.sleep(300)
  return { parts, title, frames: s.length, transforms }
}

async function launch1(a: RealApp, dialogCalls: string[]): Promise<void> {
  lines.push(' 1. the start')
  check(await a.waitFor(`(() => { const e = document.querySelector('[data-testid="welcome-page"]'); return !!e && e.offsetParent !== null })()`, 8000), 'HM-2: the app starts on the welcome page (the default `Show the welcome page at start` On)')
  check((await activeTabs(a)).length === 0, 'HM-1: no tab is selected while it shows', (await activeTabs(a)).join(','))
  check(await homePressed(a), 'HM-1: Home shows pressed while the page shows')
  const strip = await a.js<{ homeRight: number; firstTabLeft: number; firstInStrip: boolean; homeLabel: string | null; homeTitle: string | null; same: boolean; sizes: string }>(`(() => {
    const home = document.querySelector('[data-testid="topbar-home"]'); const tab = document.querySelector('.bs-topbar-tab'); const bin = document.querySelector('[aria-label="Recycle Bin"]')
    const bar = document.querySelector('.bs-topbar'); const firstBtn = bar.querySelector('button')
    const h = home.getBoundingClientRect(); const b = bin.getBoundingClientRect()
    const cls = (e) => ['bs-btn', 'bs-btn--sm', 'bs-topbar-history-btn', 'bs-topbar-icon-btn'].every((c) => e.classList.contains(c))
    return { homeRight: h.right, firstTabLeft: tab.getBoundingClientRect().left, firstInStrip: firstBtn === home, homeLabel: home.getAttribute('aria-label'), homeTitle: home.getAttribute('title'),
      same: cls(home) && cls(bin) && Math.abs(h.height - b.height) < 0.5 && getComputedStyle(home).borderRadius === getComputedStyle(bin).borderRadius && !!home.querySelector('svg.bs-topbar-icon') && (home.textContent || '').trim() === '', sizes: h.width + 'x' + h.height + ' / ' + b.width + 'x' + b.height }
  })()`)
  check(strip.firstInStrip && strip.homeRight <= strip.firstTabLeft + 0.5, 'HM-1: Home is the first control of the strip, left of the tabs')
  check(strip.homeLabel === 'Home' && strip.homeTitle === 'Home', 'HM-1: aria-label and tooltip `Home`', `${strip.homeLabel} / ${strip.homeTitle}`)
  check(strip.same, 'HM-1: icon only, the same button classes, height and corners as the strip\'s Recycle Bin button', strip.sizes)

  lines.push(' 2. the texts')
  const t = await a.js<{ greeting: string; lead: string; cards: string[]; texts: string[]; buttons: string[]; finish: string[]; find: string; footer: string; primaries: string[] }>(`(() => {
    const q = (s) => document.querySelector(s); const all = (s) => [...document.querySelectorAll(s)]
    return { greeting: q('[data-testid="welcome-greeting"]').textContent.trim(), lead: q('.bs-wp-lead').textContent.trim(),
      cards: all('.bs-wp-card-title').map((e) => e.textContent.replace(/\\s+/g, ' ').trim()), texts: all('.bs-wp-card-text').map((e) => e.textContent.trim()),
      buttons: all('[data-welcome-action]').map((e) => (e.getAttribute('aria-label') || e.textContent).trim()), finish: all('.bs-wp-finish-list li').map((e) => e.textContent.trim()),
      find: q('.bs-wp-find h2').textContent.trim() + ' ' + q('.bs-wp-find p').textContent.trim(), footer: q('.bs-wp-footer').textContent.replace(/\\s+/g, ' ').trim(),
      primaries: all('.bs-wp .bs-btn--primary').map((e) => e.textContent.trim()) }
  })()`)
  const allLines = GREETING_GROUPS.flatMap((g) => [...g.lines])
  check(allLines.includes(t.greeting) || t.greeting === PLAIN_GREETING, 'WP-3: the title is a line of the user\'s groups', t.greeting)
  check(GREETING_GROUPS[0].lines.includes(t.greeting), 'WP-3: the first start of a profile greets with a FIRST VISIT line', t.greeting)
  check(t.lead === 'Every panel stays linked to its original scan, and the scan is never changed.', 'WP-1: the lead line word for word', t.lead)
  check(t.cards.join('|') === '1 Prepare|2 Assemble|3 Gallery|Share and publish', 'WP-2: the cards 1 Prepare, 2 Assemble, 3 Gallery and Share and publish', t.cards.join('|'))
  check(t.texts.join('|') === 'Crop scans, mark kDa sizes and quantify the bands.|Drop crops into a grid. Labels follow. Then Finish to save.|Search, compare and star every finished figure.|Copy, save, share or publish it. Let readers explore it.', 'WP-2: the one-line texts word for word', t.texts.join('|'))
  check(t.buttons.join('|') === 'Start the tutorial|Import images|New figure|Open Gallery|Open Gallery to send a figure|Search library|Open shared file|Connect an AI assistant', 'WP-1, WP-2: the buttons', t.buttons.join('|'))
  const realFinish = WELCOME_FINISH_IDS.map((id) => FINISH_ENTRIES.find((e) => e.id === id)?.label)
  check(t.finish.join('|') === realFinish.join('|') && t.finish.length === 5, 'WP-2: the Finish card lists real Finish menu entries with their words', t.finish.join('|'))
  check(t.find === 'Lost a blot? Find it fast. Press Ctrl+Shift+F or the magnifier in the top bar and type what you remember. A protein, a tag, a scribbled note: it is all searchable.', 'WP-2: the find row word for word', t.find)
  check(/^BlotStudio · Version \d+\.\d+\.\d+/.test(t.footer), 'WP-2: footer `BlotStudio · Version <version>`', t.footer)
  check(t.primaries.join('|') === 'Start the tutorial', 'WP-5: one standout (the only primary button is Start the tutorial)', t.primaries.join('|'))
  check(await a.js<boolean>(`[...document.querySelectorAll('[data-welcome-card] svg.bs-tab-icon')].map((s) => s.getAttribute('data-tab-icon')).join() === 'uploadAndLabel,myFigures,gallery'`), 'WP-2: each step card shows its tab icon (TB-2)')
  check(await a.js<boolean>(`!!document.querySelector('.bs-wp-header svg[data-mascot="smile"]')`), 'WP-1: the mascot in the header')

  lines.push(' 3. layout, light and dark')
  for (const theme of ['lightModern', 'darkModern']) {
    await setTheme(a, theme)
    for (const [w, h] of [[1100, 700], [1600, 900]] as const) {
      await a.size(w, h)
      const problems = await drawnTextProblems(a, '.bs-wp')
      check(problems.length === 0, `${theme} ${w} x ${h}: nothing cut off or sideways, text 12 px or larger at 4.5:1`, problems.slice(0, 6).join('; '))
      const lay = await a.js<{ sameRow: boolean; below: boolean; overflow: string[] }>(`(() => {
        const g = document.querySelector('.bs-wp-make').getBoundingClientRect(); const f = document.querySelector('.bs-wp-finish').getBoundingClientRect(); const page = document.querySelector('.bs-wp').getBoundingClientRect()
        const overflow = [...document.querySelectorAll('.bs-wp-page *')].filter((e) => e.getBoundingClientRect().width > 0 && (e.getBoundingClientRect().right > page.right + 0.5 || e.getBoundingClientRect().left < page.left - 0.5)).map((e) => e.className && e.className.baseVal !== undefined ? e.className.baseVal : e.className).slice(0, 5)
        return { sameRow: Math.abs(g.top - f.top) < 40 && f.left >= g.right - 1, below: f.top >= g.bottom - 1, overflow }
      })()`)
      check(lay.overflow.length === 0, `${theme} ${w} x ${h}: every part of the page is inside the window`, lay.overflow.join(', '))
      check(w >= 1280 ? lay.sameRow : lay.below, `${theme} ${w} x ${h}: ${w >= 1280 ? 'the cards and Finish in one row' : 'Finish on its own row below the cards'}`)
      if (SHOTS) await a.shot(path.join(SHOTS, `welcome-${theme}-${w}x${h}.png`))
    }
  }
  await setTheme(a, 'lightModern')
  await a.size(1280, 800)

  lines.push(' 4. every button lands in its place')
  check(await clickAction(a, 'gallery'), 'Open Gallery pressed')
  check(!(await welcomeShown(a)) && (await activeTabs(a)).join() === 'gallery', 'Open Gallery: the Gallery tab, the page gone', (await activeTabs(a)).join())
  check(await pressHome(a), 'Home brings the welcome page back')
  check((await activeTabs(a)).length === 0, 'no tab selected again')
  check(await clickAction(a, 'finishGallery'), 'Open Gallery to send a figure pressed')
  check((await activeTabs(a)).join() === 'gallery' && !(await welcomeShown(a)), 'Open Gallery to send a figure: the Gallery tab')
  await pressHome(a)
  check(await clickAction(a, 'newFigure'), 'New figure pressed')
  check(await a.waitFor(`(() => { const f = document.querySelector('.bs-new-panel-form'); return !!f && f.offsetParent !== null })()`, 5000) && (await activeTabs(a)).join() === 'myFigures', 'New figure: Assemble with the New figure form', (await activeTabs(a)).join())
  await a.clickEl(`(b) => (b.textContent || '').trim() === 'Cancel'`, '.bs-new-panel-form button')
  await pressHome(a)
  const before = dialogCalls.length
  check(await clickAction(a, 'import'), 'Import images pressed')
  await a.sleep(600)
  check((await activeTabs(a)).join() === 'uploadAndLabel' && !(await welcomeShown(a)), 'Import images: the Prepare tab', (await activeTabs(a)).join())
  check(dialogCalls.length === before + 1, 'Import images: the open dialog was asked for', String(dialogCalls.length - before))
  await pressHome(a)
  check(await clickAction(a, 'tutorial'), 'Start the tutorial pressed')
  check(await a.waitFor(`!!document.querySelector('[role="dialog"][aria-label="Start the tutorial?"]')`, 4000), 'Start the tutorial: the tour picker opens')
  await a.clickEl(`(b) => (b.textContent || '').trim() === 'Cancel'`, '[role="dialog"] button')
  check(await a.waitFor(`!document.querySelector('[role="dialog"][aria-label="Start the tutorial?"]')`, 3000) && (await welcomeShown(a)), 'Cancel: back on the welcome page')
  check(await clickAction(a, 'search'), 'the magnifier pressed')
  check(await a.waitFor(`!!document.querySelector('.bs-lsearch[role="dialog"]')`, 3000), 'the magnifier: the library search opens')
  await key(a, 'Escape')
  check(await a.waitFor(`!document.querySelector('.bs-lsearch[role="dialog"]')`, 3000), 'the search closes')
  const beforeShare = dialogCalls.length
  check(await clickAction(a, 'openShared'), 'Open shared file pressed')
  await a.sleep(600)
  check(dialogCalls.length === beforeShare + 1, 'Open shared file: its file dialog was asked for', String(dialogCalls.length - beforeShare))
  check(await clickAction(a, 'connectAi'), 'Connect an AI assistant pressed')
  check(await a.waitFor(`document.querySelector('.bs-settings-nav [aria-selected="true"]')?.getAttribute('data-settings-page') === 'ai'`, 4000), 'Connect an AI assistant: Settings at AI assistants')
  await key(a, 'Escape')
  await a.waitFor(`document.querySelector('.bs-settings-modal') === null`, 3000)
  check(await welcomeShown(a), 'the page is still there after Settings closes')
  await a.clickEl(`(b) => b.getAttribute('data-tab') === 'myFigures'`, '.bs-topbar-tab')
  check(!(await welcomeShown(a)) && (await activeTabs(a)).join() === 'myFigures' && !(await homePressed(a)), 'clicking a tab leaves the welcome page (Home no longer pressed)')
  await pressHome(a)

  lines.push(' 5. hover motion')
  check((await a.js<string>(`document.documentElement.dataset.motion`)) === 'full', 'the app runs with full motion')
  for (const card of ['uploadAndLabel', 'myFigures', 'gallery', 'finish']) {
    const r = await hoverCard(a, card)
    check(r.frames >= 10 && r.parts >= 0.5 && r.title < 0.5, `Motion full: hovering the ${card} card moves its illustration (${r.parts.toFixed(2)} px), its title stays (${r.title.toFixed(2)} px)`)
  }
  check(await showSettingsPage(a, 'Appearance'), 'Settings > Appearance opens')
  await a.clickEl(`(l) => (l.textContent || '').trim() === 'Off'`, '[data-settings-row="motion"] label')
  await key(a, 'Escape')
  await a.waitFor(`document.querySelector('.bs-settings-modal') === null`, 3000)
  for (const card of ['uploadAndLabel', 'myFigures', 'gallery', 'finish']) {
    const r = await hoverCard(a, card)
    check(!r.transforms && r.parts < 0.5, `Motion Off: hovering the ${card} card changes no transform (${r.parts.toFixed(2)} px)`)
  }
  await showSettingsPage(a, 'Appearance')
  await a.clickEl(`(l) => (l.textContent || '').trim() === 'Follow Windows'`, '[data-settings-row="motion"] label')

  lines.push(' 6. Settings > General')
  check(await showSettingsPage(a, 'General'), 'Settings > General opens')
  const sw = await a.js<{ start: boolean | null; playful: boolean | null }>(`(() => { const c = (r) => { const i = document.querySelector('[data-settings-row="' + r + '"] input'); return i ? i.checked : null }; return { start: c('welcome-at-start'), playful: c('playful-greetings') } })()`)
  check(sw.start === true && sw.playful === true, 'both switches are On by default', JSON.stringify(sw))
  await a.clickEl(`(l) => l.getAttribute('data-settings-row') === 'playful-greetings'`, 'label')
  await key(a, 'Escape')
  await a.waitFor(`document.querySelector('.bs-settings-modal') === null`, 3000)
  check((await a.js<string>(`document.querySelector('[data-testid="welcome-greeting"]').textContent.trim()`)) === PLAIN_GREETING, 'Playful greetings Off: the title is `Welcome to BlotStudio.`')
  await showSettingsPage(a, 'General')
  await a.clickEl(`(l) => l.getAttribute('data-settings-row') === 'playful-greetings'`, 'label')
  await a.clickEl(`(l) => l.getAttribute('data-settings-row') === 'welcome-at-start'`, 'label')
  await a.sleep(500)
  const stored = await a.js<{ showWelcomeAtStart: boolean; playfulGreetings: boolean; welcomeGreetings?: { launches: number } }>('window.api.fileNav.readSettings()')
  check(stored.showWelcomeAtStart === false && stored.playfulGreetings === true, '`Show the welcome page at start` Off is stored; Playful greetings back On', JSON.stringify({ s: stored.showWelcomeAtStart, p: stored.playfulGreetings }))
  check((stored.welcomeGreetings?.launches ?? 0) === 1, 'the greeting memory is in app settings (one launch so far)', JSON.stringify(stored.welcomeGreetings ?? null))
  await key(a, 'Escape')
}

async function launch2(a: RealApp): Promise<void> {
  lines.push(' 7. the second launch, the switch Off')
  await a.sleep(1200)
  check(!(await welcomeShown(a)) && (await activeTabs(a)).join() === 'uploadAndLabel', 'the app starts on Prepare (no welcome page)', (await activeTabs(a)).join())
  check(await pressHome(a), 'Home still shows the welcome page')
  lines.push(' 8. in a tutorial')
  check(await clickAction(a, 'tutorial'), 'Start the tutorial pressed')
  await a.waitFor(`!!document.querySelector('[role="dialog"][aria-label="Start the tutorial?"]')`, 4000)
  check(await a.clickEl(`(b) => b.getAttribute('aria-pressed') === 'true'`, '.bs-tutorial-flow-list button'), 'the first tour row starts the tour')
  check(await a.waitFor(`window.api.library.getStatus().then((s) => !!s.tutorial)`, 60000), 'the tutorial runs')
  check(await a.waitFor(`(() => { const h = document.querySelector('[data-testid="topbar-home"]'); return !!h && h.disabled })()`, 20000), 'HM-2: Home is disabled during the tutorial, like the Library button')
  check(await a.js<boolean>(`(() => { const h = document.querySelector('[data-testid="topbar-home"]'); const l = document.querySelector('[data-tutorial="library-switch"]'); return h.getAttribute('title') === l.getAttribute('title') && h.dataset.shaded === 'true' })()`), 'Home has the Library button\'s shaded look and tooltip')
  check(!(await welcomeShown(a)), 'the welcome page is not shown in the tutorial')
}

async function child(): Promise<void> {
  const root = process.env['BS317_ROOT'] ?? ''
  const out = process.env['BS317_OUT'] ?? ''
  const dialogCalls: string[] = []
  // the native file dialogs are answered `cancelled` and counted (the real dialog would wait for a person)
  ;(dialog as unknown as { showOpenDialog: (...args: unknown[]) => Promise<{ canceled: boolean; filePaths: string[] }> }).showOpenDialog = async () => {
    dialogCalls.push('open')
    return { canceled: true, filePaths: [] }
  }
  try {
    const a = await launchRealApp(root)
    await a.size(1280, 800)
    if (phase === '1') await launch1(a, dialogCalls)
    else await launch2(a)
    a.win.destroy()
  } catch (error) {
    check(false, 'the run failed', error instanceof Error ? error.stack ?? error.message : String(error))
  }
  fs.writeFileSync(out, lines.join('\n') + '\n')
  app.exit(0)
}

async function parent(): Promise<void> {
  const problem = buildProblem()
  if (problem) return check(false, `the real app can be started: ${problem}`)
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-317-welcome-'))
  try {
    await buildFixture(root)
    if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true })
    for (const p of ['1', '2']) {
      const out = path.join(root, `phase-${p}.txt`)
      const env: NodeJS.ProcessEnv = { ...process.env, BS317_PHASE: p, BS317_ROOT: root, BS317_OUT: out, BS_WELCOME_AT_START: 'on' }
      delete env['ELECTRON_RUN_AS_NODE']
      lines.push(`launch ${p}`)
      const run = spawnSync(process.execPath, [process.argv[1]], { env, cwd: path.resolve('.'), windowsHide: true, timeout: 200000, stdio: 'ignore' })
      if (fs.existsSync(out)) {
        const text = fs.readFileSync(out, 'utf8').trimEnd()
        lines.push(text)
        failures += text.split('\n').filter((l) => l.includes('FAIL')).length
      } else check(false, `launch ${p} wrote no result`, `exit ${run.status}`)
    }
  } finally {
    try {
      fs.rmSync(root, { recursive: true, force: true })
    } catch {
      // a lock on the temp folder: it is in the OS temp folder
    }
  }
}

app.on('window-all-closed', () => undefined)
if (phase) {
  prepareRealApp(path.join(process.env['BS317_ROOT'] ?? '', 'ud-normal'))
  void app.whenReady().then(child)
} else {
  void app.whenReady().then(async () => {
    try {
      await parent()
    } catch (error) {
      check(false, 'the run failed', error instanceof Error ? error.stack ?? error.message : String(error))
    }
    console.log(lines.join('\n'))
    console.log(failures === 0 ? 'verify-visual-welcome-page: all checks passed' : `verify-visual-welcome-page: ${failures} FAILED`)
    app.exit(failures === 0 ? 0 : 1)
  })
}
