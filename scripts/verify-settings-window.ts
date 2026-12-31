// Prompt 343 (spec Rev 358 ST-1..ST-11, settings mock-up 2) - the Settings window in the REAL built app on a synthetic library in a temp folder. Three phases, each its own process:
//   1. the thirteen pages in their order and groups, one window size on all of them, nothing cut off at the default and at a small app window, light and dark; the X, Esc, the
//      arrow keys; `Find a setting` (hits under their page, pages without one greyed, a control used from the results, Ladders and shortcuts, no hit, Esc twice); a switch, a
//      segmented choice, the cache limit and a confirmation do what they say; AI assistants shows only its switch while off;
//   2. a tour started from Tutorials (the confirmation has the tour's name, then its first step);
//   3. in a review package: the tours are greyed with the reason; what writes into the library is not offered.
// BS343_SHOTS=<folder>: also save a picture of every page, light and dark.  Needs `npm run build` first.   npm run verify -- --only settings-window
import { app } from 'electron'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { SETTINGS_PAGES } from '../src/shared/settingsPages'
import { TUTORIAL_FLOWS, TUTORIAL_IN_PACKAGE } from '../src/shared/tutorialSteps'
import { setTheme } from './helpers/ladderKit'
import { buildFixture, preparePackageSession } from './helpers/qaFixture'
import { buildProblem, clickSettingsChoice, clickSettingsSwitch, closeSettings, drawnTextProblems, launchRealApp, prepareRealApp, settingsSwitch, showSettingsPage, type RealApp } from './helpers/realApp'

const SHOTS = process.env['BS343_SHOTS'] ?? ''
const phase = process.env['BS343_PHASE'] ?? ''
const root = process.env['BS343_ROOT'] ?? ''
const lines: string[] = []
let failures = 0
function check(cond: boolean, label: string, detail: unknown = ''): void {
  lines.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${!cond && detail !== '' ? `: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`)
  if (!cond) failures++
}
const LIST = 'General|Appearance|Keyboard shortcuts|Tutorials|[Images]|Import|Display|Ladders|Antibodies|[Figures]|Export|Signing|Text prediction|[Library]|Storage|AI assistants'
const MODAL = '.bs-settings-modal:not(.bs-motion-ghost)'
const isOpen = (a: RealApp): Promise<boolean> => a.js<boolean>(`document.querySelector('${MODAL}') !== null`)
const title = (a: RealApp): Promise<string> => a.js<string>(`document.querySelector('.bs-settings-page-title').textContent`)
const stored = (): Record<string, unknown> => JSON.parse(fs.readFileSync(path.join(root, 'ud-normal', 'settings.json'), 'utf8').replace(/^\uFEFF/, '')) as Record<string, unknown>
async function press(a: RealApp, keyCode: string): Promise<void> {
  a.win.webContents.sendInputEvent({ type: 'keyDown', keyCode })
  a.win.webContents.sendInputEvent({ type: 'keyUp', keyCode })
  await a.sleep(250)
}
async function shotModal(a: RealApp, name: string): Promise<void> {
  if (!SHOTS) return
  const r = await a.js<{ x: number; y: number; width: number; height: number }>(`(() => { const b = document.querySelector('${MODAL}').getBoundingClientRect(); return { x: Math.floor(b.left), y: Math.floor(b.top), width: Math.ceil(b.width), height: Math.ceil(b.height) } })()`)
  await a.shot(path.join(SHOTS, `${name}.png`), r)
}

interface Found { page: string; rows: string[] }
async function find(a: RealApp, text: string): Promise<Found[]> {
  await a.js(`(() => { const i = document.querySelector('.bs-settings-find'); i.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(text)}); i.dispatchEvent(new Event('input', { bubbles: true })) })()`)
  await a.sleep(300)
  return a.js<Found[]>(`[...document.querySelectorAll('.bs-settings-body [data-settings-section]')].filter((s) => s.offsetParent).map((s) => ({ page: s.querySelector('.bs-settings-crumb')?.textContent ?? '', rows: [...s.querySelectorAll('[data-find]')].filter((r) => r.offsetParent).map((r) => (r.querySelector('.bs-settings-row-label') ?? r).textContent.trim()) }))`)
}
const greyed = (a: RealApp): Promise<string[]> => a.js<string[]>(`[...document.querySelectorAll('.bs-settings-nav [role="tab"]')].filter((t) => t.disabled).map((t) => t.textContent)`)

async function pages(a: RealApp): Promise<void> {
  const list = await a.js<string>(`[...document.querySelector('.bs-settings-nav').children].map((e) => e.getAttribute('role') === 'tab' ? e.textContent : '[' + e.textContent + ']').join('|')`)
  check(list === LIST, 'ST-3: thirteen pages in order, in three groups', list)
  check((await title(a)) === 'Appearance', 'ST-3: the first page is Appearance', await title(a))
  check((await a.js<number>(`document.querySelectorAll('.bs-settings-footer').length`)) === 0, 'ST-2: no `Close` button at the bottom')
  for (const theme of ['lightModern', 'darkModern']) {
    await setTheme(a, theme)
    for (const [w, h, width, height] of [[1280, 800, 1088, 712], [800, 600, 752, 512]] as const) {
      await a.size(w, h)
      for (const p of SETTINGS_PAGES) {
        const at = `${theme} ${w} x ${h}: ${p.title}`
        check(await showSettingsPage(a, p.title), `${at}: shown`)
        const s = await a.js<{ box: number[]; ids: string[]; title: string; wide: number; level: number; x: boolean; text: number }>(`(() => {
          const m = document.querySelector('${MODAL}'), b = m.getBoundingClientRect(), body = document.querySelector('.bs-settings-body'), x = document.querySelector('.bs-settings-x').getBoundingClientRect()
          const mid = (e) => { const r = e.getBoundingClientRect(); return r.top + r.height / 2 }
          return { box: [b.left, b.top, b.width, b.height].map(Math.round), ids: [...body.querySelectorAll('.bs-settings-section')].map((e) => e.id), title: document.querySelector('.bs-settings-page-title').textContent, wide: Math.max(0, ...[body, ...body.querySelectorAll('.bs-ladder-table')].map((e) => e.scrollWidth - e.clientWidth)),
            level: Math.abs(mid(document.querySelector('.bs-settings-title')) - mid(document.querySelector('.bs-settings-page-title'))), x: x.right <= b.right && x.top >= b.top && b.right - x.right < 24 && x.top - b.top < 24, text: Math.max(0, ...[...body.querySelectorAll('.bs-settings-row')].map((r) => r.getBoundingClientRect().width)) }
        })()`)
        check(s.box.join() === [(w - width) / 2, (h - height) / 2, width, height].join(), `${at}: the window is ${width} x ${height} in the middle, as on every page`, s.box)
        check(s.ids.join() === p.elementId && s.title === p.title && s.level <= 1, `${at}: one page, its title on the line of \`Settings\``, s)
        check(s.wide <= 0 && s.x && s.text <= 720, `${at}: nothing wider than the page, the X at the top right, rows at most 720 px`, s)
        const problems = (await drawnTextProblems(a, MODAL)).filter((x) => !x.includes('is not inside the window'))
        check(problems.length === 0, `${at}: text 12 px or larger, 4.5:1, not cut off`, problems.join('; '))
        await shotModal(a, `${theme === 'darkModern' ? 'dark' : 'light'}-${w}-${p.id}`)
      }
    }
  }
  await setTheme(a, 'lightModern')
  await a.size(1280, 800)
}

async function closing(a: RealApp): Promise<void> {
  const x = await a.js<{ title: string; name: string }>(`(() => { const e = document.querySelector('.bs-settings-x'); return { title: e.title, name: e.getAttribute('aria-label') } })()`)
  check(x.title === 'Close (Esc)' && x.name === 'Close', 'ST-2: the X says `Close (Esc)`', x)
  check(await closeSettings(a), 'ST-2: the X closes the window')
  await showSettingsPage(a, 'Import')
  await a.js(`document.querySelector('.bs-settings-nav [aria-selected="true"]').focus()`)
  const walked: string[] = []
  for (const k of ['Up', 'Down', 'Down', 'End', 'Down', 'Home', 'Up']) {
    await press(a, k)
    walked.push(await title(a))
  }
  check(walked.join('|') === 'Tutorials|Import|Display|AI assistants|AI assistants|General|General', 'ST-3: Up, Down, Home and End walk the list across the groups', walked)
  await press(a, 'Tab')
  check(await a.js<boolean>(`document.querySelector('.bs-settings-body').contains(document.activeElement)`), 'Tab goes from the list into the page')
  await a.js(`document.querySelector('.bs-settings-x').focus()`)
  await press(a, 'Tab')
  check(await a.js<boolean>(`document.activeElement === document.querySelector('.bs-settings-find')`), 'Tab stays in the window: from the X to the search')
}

async function finding(a: RealApp): Promise<void> {
  await showSettingsPage(a, 'General')
  let found = await find(a, 'pdf')
  check(found.length === 1 && found[0].page === 'Export' && found[0].rows.join('|') === 'PDF page|Keep a Figures folder in the library', 'ST-5: `pdf` finds two rows, under a link to Export', found)
  check((await title(a)) === 'Results for “pdf”', 'ST-5: the title says so', await title(a))
  check((await greyed(a)).join('|') === SETTINGS_PAGES.map((p) => p.title).filter((t) => t !== 'Export').join('|'), 'ST-5: the pages without a hit are greyed', await greyed(a))
  check(await a.js<boolean>(`document.activeElement === document.querySelector('.bs-settings-find')`), 'ST-5: the cursor stays in the search')
  await shotModal(a, 'find-pdf')
  check(await clickSettingsChoice(a, 'PDF page', 'A4 portrait'), 'ST-5: a control in the results is used')
  await a.sleep(400)
  check(stored().pdfPageSize === 'a4', 'ST-5: and its choice is stored', stored().pdfPageSize)
  await clickSettingsChoice(a, 'PDF page', 'Figure size')
  found = await find(a, 'portrait')
  check(found.length === 1 && found[0].rows.join() === 'PDF page', 'ST-5: the words in a control are found', found)
  found = await find(a, 'review PACKAGES')
  check(found.some((f) => f.page === 'Export' && f.rows.includes('Include every channel')), 'ST-5: a group\'s name finds its rows, in any case', found)
  found = await find(a, 'antibodies')
  check(found.some((f) => f.page === 'Antibodies' && f.rows.length === 3), 'ST-5: a page\'s name finds all of its rows', found)
  found = await find(a, 'SM0243')
  check(found.length === 1 && found[0].page === 'Ladders' && found[0].rows.join() === 'On this page', 'ST-5: a ladder\'s code leads to Ladders', found)
  found = await find(a, 'ctrl+shift+f')
  check(found.length === 1 && found[0].page === 'Keyboard shortcuts' && found[0].rows.length === 1, 'ST-5: a shortcut is found by its keys', found)
  found = await find(a, 'zzz')
  check(found.length === 0 && (await a.js<string>(`document.querySelector('.bs-settings-none')?.textContent ?? ''`)) === 'No setting matches. Try a shorter word.' && (await greyed(a)).length === 13, 'ST-5: nothing found says what to try', found)
  await shotModal(a, 'find-none')
  await press(a, 'Escape')
  const after = await a.js<{ value: string; focus: boolean }>(`(() => { const i = document.querySelector('.bs-settings-find'); return { value: i?.value ?? 'gone', focus: document.activeElement === i } })()`)
  check(after.value === '' && after.focus && (await title(a)) === 'General' && (await greyed(a)).length === 0, 'ST-5: Esc empties the search and shows the page again', after)
  await press(a, 'Escape')
  check(await a.waitFor(`document.querySelector('${MODAL}') === null`, 4000), 'ST-5: a second Esc closes the window')
  await showSettingsPage(a, 'General')
  await find(a, 'histogram')
  await a.clickEl(`() => true`, '.bs-settings-section:not([hidden]) .bs-settings-crumb')
  check((await title(a)) === 'Display' && (await a.js<string>(`document.querySelector('.bs-settings-find').value`)) === '', 'ST-5: the link above a result opens its page and empties the search', await title(a))
  await find(a, 'file')
  await a.js(`document.querySelector('.bs-settings-nav [role="tab"]:not(:disabled)').focus()`)
  await press(a, 'Down')
  const second = await a.js<{ text: string; off: boolean }>(`({ text: document.activeElement.textContent, off: document.activeElement.disabled === true })`)
  check(!second.off && (await title(a)).startsWith('Results'), 'ST-5: while searching the arrow keys walk the pages with a hit', second)
  await press(a, 'Escape')
}

async function rows(a: RealApp): Promise<void> {
  await showSettingsPage(a, 'Display')
  const last = await settingsSwitch(a, 'Histogram')
  check(last?.on === true && last.disabled && last.note.endsWith('At least one control stays on.'), 'ST-11: the last control in the Display panel cannot be turned off, and says why', last)
  await a.clickEl(`(l) => l.textContent.startsWith('Brightness and Contrast')`, '.bs-settings-body label')
  check((await settingsSwitch(a, 'Brightness and Contrast'))?.on === true && (await settingsSwitch(a, 'Histogram'))?.disabled === false, 'ST-4: a click on a row\'s text turns its switch')
  await clickSettingsSwitch(a, 'Brightness and Contrast')

  await showSettingsPage(a, 'Import')
  await clickSettingsSwitch(a, 'Experimental formats')
  await a.sleep(400)
  check(stored().experimentalInstrumentFormats === true, 'ST-9: `Experimental formats` is stored at once', stored().experimentalInstrumentFormats)
  await clickSettingsSwitch(a, 'Experimental formats')

  await showSettingsPage(a, 'Export')
  await clickSettingsSwitch(a, 'Keep a Figures folder in the library')
  check(await a.js<boolean>(`[...document.querySelectorAll('.bs-settings-body button')].find((b) => b.textContent.trim() === 'Write all').disabled`), 'ST-8: without a Figures folder `Write all` is greyed')
  await clickSettingsSwitch(a, 'Keep a Figures folder in the library')

  await showSettingsPage(a, 'Storage')
  check(await a.waitFor(`/^This library: [0-9.]+ [KMG]?B$/.test(document.querySelector('.bs-settings-group-title').textContent)`, 8000), 'ST-11: Storage names the size of the library')
  await clickSettingsChoice(a, 'Cache size limit', 'Set a limit')
  await a.sleep(400)
  check(stored().cacheLimitGb === 2 && (await a.js<string>(`document.querySelector('#bs-cache-limit').value`)) === '2', 'ST-11: `Set a limit` starts at the automatic value', stored().cacheLimitGb)
  await clickSettingsChoice(a, 'Cache size limit', 'Automatic')
  await a.sleep(400)
  check(stored().cacheLimitGb === null && (await a.js<boolean>(`document.querySelector('#bs-cache-limit') === null`)), 'ST-11: Automatic again', stored().cacheLimitGb)

  await showSettingsPage(a, 'AI assistants')
  const off = await a.js<number>(`document.querySelectorAll('.bs-settings-body [data-find]').length`)
  check(off === 1 && (await settingsSwitch(a, 'Let AI assistants read my libraries'))?.on === false, 'ST-11: AI assistants shows only the access switch while it is off', off)
  await clickSettingsSwitch(a, 'Let AI assistants read my libraries')
  const heads = await a.js<string>(`[...document.querySelectorAll('.bs-settings-body .bs-settings-group-title')].map((h) => h.textContent).join('|')`)
  check(heads === 'What they can see|What they can suggest|Connect', 'ST-11: on, it shows what they can see, suggest, and how to connect', heads)
  for (const [w, h] of [[1280, 800], [800, 600]] as const) {
    await a.size(w, h)
    const problems = (await drawnTextProblems(a, MODAL)).filter((x) => !x.includes('is not inside the window'))
    check(problems.length === 0, `AI assistants with access on at ${w} x ${h}: nothing cut off`, problems.join('; '))
    await shotModal(a, `ai-on-${w}`)
  }
  await a.js(`(() => { const b = document.querySelector('.bs-settings-body'); b.scrollTop = b.scrollHeight })()`)
  await a.size(1280, 800)
  await a.js(`(() => { const b = document.querySelector('.bs-settings-body'); b.scrollTop = b.scrollHeight })()`)
  await shotModal(a, 'ai-on-end')
  await clickSettingsSwitch(a, 'Let AI assistants read my libraries')
}

async function phase1(): Promise<void> {
  prepareRealApp(path.join(root, 'ud-normal'))
  await app.whenReady()
  const a = await launchRealApp(root)
  await a.size(1280, 800)
  await a.clickEl(`(b) => b.getAttribute('aria-label') === 'Settings'`, 'button')
  check(await a.waitFor(`document.querySelector('${MODAL}') !== null`, 8000), 'Settings opens')
  await pages(a)
  await closing(a)
  await finding(a)
  if (!(await isOpen(a))) await showSettingsPage(a, 'Display')
  await rows(a)
}

async function phase2(): Promise<void> {
  prepareRealApp(path.join(root, 'ud-normal'))
  await app.whenReady()
  const a = await launchRealApp(root)
  await a.size(1280, 800)
  await showSettingsPage(a, 'Tutorials')
  const tours = await a.js<string[]>(`[...document.querySelectorAll('.bs-settings-body .bs-settings-row')].map((r) => r.querySelector('.bs-settings-row-label').textContent + '|' + r.querySelector('.bs-settings-row-note').textContent + '|' + r.querySelectorAll('select').length + '|' + r.querySelector('button').textContent)`)
  check(tours.join('\n') === TUTORIAL_FLOWS.map((f, i) => `${f.title}|${f.summary}|${i === 0 ? 1 : 0}|Start`).join('\n'), 'ST-7: one row per tour, `Start at` only for The basics', tours)
  const flow = TUTORIAL_FLOWS.find((f) => f.id === 'drawing')!
  await a.clickEl(`() => true`, `[data-settings-row="tour-drawing"] button`)
  check(await a.waitFor(`document.querySelector('${MODAL}') === null && document.querySelector('.bs-tutorial-flow-list') !== null`, 5000), 'ST-7: `Start` closes Settings and asks first')
  const chosen = await a.js<string>(`[...document.querySelectorAll('.bs-tutorial-flow-list button[aria-pressed="true"]')].map((b) => b.querySelector('strong').textContent).join()`)
  check(chosen === flow.title, 'ST-7: with the tour of that row marked', chosen)
  await a.clickEl(`() => true`, '.bs-tutorial-flow-list button[aria-pressed="true"]')
  check(await a.waitFor(`(document.querySelector('.bs-tutorial-card-kicker')?.textContent ?? '') === 'Step 1 of ${flow.steps.length}'`, 40000), 'ST-7: the tour starts at its first step')
}

async function phase3(): Promise<void> {
  prepareRealApp(path.join(root, 'ud-package'))
  await app.whenReady()
  const a = await launchRealApp(root)
  await a.size(1280, 800)
  check(await showSettingsPage(a, 'Tutorials'), 'Settings opens in a review package')
  const s = await a.js<{ buttons: number; off: number; text: string }>(`(() => { const b = [...document.querySelectorAll('.bs-settings-body .bs-settings-row button, .bs-settings-body select')]; return { buttons: b.length, off: b.filter((x) => x.disabled).length, text: document.querySelector('.bs-settings-body').innerText } })()`)
  check(s.buttons === TUTORIAL_FLOWS.length + 1 && s.off === s.buttons && s.text.includes(TUTORIAL_IN_PACKAGE), 'ST-7: in a review package every tour is greyed, with the reason', s)
  await shotModal(a, 'package-tutorials')
  await showSettingsPage(a, 'Export')
  const exportText = await a.js<string>(`document.querySelector('.bs-settings-body').innerText`)
  check(!/Figures folder/.test(exportText) && /Verify passport/.test(exportText), 'ST-1: in a review package no Figures folder is offered')
  await showSettingsPage(a, 'Import')
  const watch = await settingsSwitch(a, 'Import new files automatically')
  check(watch?.disabled === true && watch.note === 'Watching a folder is not available in a review package.', 'ST-1: watching a folder is greyed with its reason', watch)
  await showSettingsPage(a, 'Storage')
  check(!(await a.js<string>(`document.querySelector('.bs-settings-body').innerText`)).includes('Readable file names'), 'ST-1: and no renaming of stored files')
}

async function child(): Promise<void> {
  try {
    await (phase === '1' ? phase1 : phase === '2' ? phase2 : phase3)()
  } catch (error) {
    check(false, `phase ${phase} failed`, error instanceof Error ? (error.stack ?? error.message) : String(error))
  }
  fs.writeFileSync(process.env['BS343_OUT'] ?? '', lines.join('\n') + '\n')
  app.exit(0)
}

async function parent(): Promise<void> {
  const problem = buildProblem()
  if (problem) return check(false, problem)
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-343-settings-'))
  try {
    const fixture = await buildFixture(folder)
    await preparePackageSession(fixture)
    if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true })
    for (const p of ['1', '2', '3']) {
      const out = path.join(folder, `phase-${p}.txt`)
      const env: NodeJS.ProcessEnv = { ...process.env, BS343_PHASE: p, BS343_ROOT: folder, BS343_OUT: out }
      delete env['ELECTRON_RUN_AS_NODE']
      const run = spawnSync(process.execPath, [process.argv[1]], { env, cwd: path.resolve('.'), windowsHide: true, timeout: 200000, stdio: 'ignore' })
      lines.push(` phase ${p}`)
      if (fs.existsSync(out)) {
        const text = fs.readFileSync(out, 'utf8').trimEnd()
        lines.push(text)
        failures += text.split('\n').filter((l) => l.startsWith('  FAIL')).length
      } else check(false, `phase ${p} wrote no result (exit ${run.status})`)
    }
  } finally {
    try {
      fs.rmSync(folder, { recursive: true, force: true })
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
      check(false, 'the run failed', error instanceof Error ? (error.stack ?? error.message) : String(error))
    }
    console.log(lines.join('\n'))
    console.log(failures === 0 ? 'verify-settings-window: all checks passed' : `verify-settings-window: ${failures} FAILED`)
    app.exit(failures === 0 ? 0 : 1)
  })
}
