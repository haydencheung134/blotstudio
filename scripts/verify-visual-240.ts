// Prompt 240 (spec Rev 310 IR-17, IR-18, IR-19; Rev 309 version) in the REAL built app, on a SYNTHETIC library in a temp folder (never a user's), at 1280 x 800 and a non-maximised 1100 x 750:
//   - `Finish ▾` lists one `Copy` entry (no `Copy as image` / `Copy as SVG`); Prompt 284: after `Save to library`, in the format chosen in the row above; Copy runs (toast `Copied PNG / SVG to clipboard`);
//   - the crop tool selector has a small ▾ right of its text (12 px or larger, 4.5:1, inside the window): a click on it opens the shape list, a quick click on the text arms the tool
//     as before (the list stays closed), and a click on ▾ never switches the tool;
//   - in My Figures one click on a folder row opens it and one more closes it; Shift / Ctrl clicks only select; a figure row still opens on its click;
//   - the start page shows the version in package.json.
// Pictures go to qa-shots/240/ (BS240_SHOTS overrides) with index.md. Needs `npm run build` first.
//   npm run verify -- --lane 240 --only visual-240 --timeout 300
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, drawnTextProblems, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { createFolder, moveItem, renameItem } from '../src/main/db/filesystemRepository'

const SHOTS = process.env['BS240_SHOTS'] ?? path.resolve('qa-shots/240')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-240-visual-'))
prepareRealApp(path.join(root, 'ud-normal'))
// the packaged app reports package.json's version; a test run reports Electron's, so the test says what the packaged app would (the version is the app's own, never faked in the app)
const PACKAGE_VERSION = (JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8')) as { version: string }).version
app.getVersion = () => PACKAGE_VERSION

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string, detail = ''): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${!cond && detail ? `: ${detail}` : ''}`)
  if (!cond) failures++
}
const shots: string[] = []
const FOLDER = 'Experiment 1'

async function shotOf(a: RealApp, name: string, selector: string, caption: string, pad = 8): Promise<void> {
  const rect = await a.js<{ x: number; y: number; width: number; height: number } | null>(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; const b = e.getBoundingClientRect(); return { x: Math.max(0, Math.floor(b.left) - ${pad}), y: Math.max(0, Math.floor(b.top) - ${pad}), width: Math.min(window.innerWidth, Math.ceil(b.width) + ${pad * 2}), height: Math.min(window.innerHeight, Math.ceil(b.height) + ${pad * 2}) } })()`)
  await a.shot(path.join(SHOTS, name), rect ?? undefined)
  shots.push(`- \`${name}\`: ${caption}`)
}
async function sizeTo(a: RealApp, w: number, h: number): Promise<void> {
  if (a.win.isMaximized()) a.win.unmaximize()
  await a.size(w, h)
}
const toastHas = (text: string): string => `[...document.querySelectorAll('.bs-toast')].some((e) => (e.textContent || '').includes(${JSON.stringify(text)}))`
const clickReal = (a: RealApp, selector: string, index: number, mods = ''): Promise<boolean> =>
  a.js<boolean>(`(() => { const e = document.querySelectorAll(${JSON.stringify(selector)})[${index}]; if (!e) return false; e.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1${mods} })); return true })()`)
// a plain click is the press itself: the arrow toggles a pinned menu, so press until it is open (at most three times)
async function openMenu(a: RealApp): Promise<boolean> {
  for (let i = 0; i < 3; i++) {
    if (await a.js<boolean>(`Boolean(document.querySelector('.bs-figure-grid-export-menu'))`)) return true
    await a.clickEl(`b => (b.textContent || '').trim() === '▾'`, '.bs-figure-grid-finish-wrap button')
  }
  return a.js<boolean>(`Boolean(document.querySelector('.bs-figure-grid-export-menu'))`)
}
const closeMenu = async (a: RealApp): Promise<void> => {
  await a.js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
  await a.sleep(300)
}
const entryTexts = (a: RealApp): Promise<string[]> => a.js<string[]>(`[...document.querySelectorAll('.bs-figure-grid-export-menu [data-finish-entry]')].map((b) => (b.textContent || '').trim())`)

async function finishPart(a: RealApp): Promise<void> {
  await a.clickEl(`b => (b.textContent || '').trim() === 'Assemble'`)
  await a.sleep(700)
  await a.js(`(() => { const rows = [...document.querySelectorAll('.bs-tree-cell--name')].filter((e) => (e.textContent || '').trim().startsWith('Figure 3')); rows[0].click() })()`)
  await a.sleep(2500)
  for (const [w, h] of [[1280, 800], [1100, 750]] as const) {
    log.push(`1. Finish list at ${w} x ${h}`)
    await sizeTo(a, w, h)
    check(await openMenu(a), `${w}: the Finish menu opens`)
    const texts = await entryTexts(a)
    // Prompt 284 (K-12) changed these checks: the format row above the entries decides the format; no entry names it, and Save to library comes first
    const chosen = (): Promise<string> => a.js<string>(`(document.querySelector('.bs-figure-grid-finish-format [aria-checked="true"]')?.textContent || '').trim()`)
    // Prompt 300 (OB-D1) added the two Open Blot entries right after Get Figure Passport
    check(texts.join(' | ') === 'Save to library | Copy | Save as | Create review package | Share | Get Figure Passport | Export Open Blot package | Export interactive figure (HTML) | Copy legend text', `${w}: the list (${texts.join(' | ')})`)
    check(!texts.some((t) => /Copy as/.test(t)), `${w}: no \`Copy as image\` or \`Copy as SVG\``)
    const mp = await drawnTextProblems(a, '[data-finish-entry="copyImage"]')
    check(mp.length === 0, `${w}: the \`Copy\` entry is 12 px or larger, reads at 4.5:1 and is not cut off`, mp.join('; '))
    await shotOf(a, `finish-list-${w}.png`, '.bs-figure-grid-export-menu', `the \`Finish ▾\` list at ${w} x ${h}: the format row, then Save to library, Copy, Save as`)
    if (w === 1280) {
      // the format row decides what Copy does
      await a.clickEl(`b => (b.textContent || '').trim() === 'SVG'`, '.bs-figure-grid-finish-format button')
      await a.sleep(500)
      check((await chosen()) === 'SVG', `${w}: SVG is chosen in the format row`)
      check(await a.clickEl(`b => b.getAttribute('data-finish-entry') === 'copyImage'`, '.bs-figure-grid-export-menu button'), `${w}: \`Copy\` (SVG) pressed`)
      check(await a.waitFor(toastHas('Copied SVG to clipboard'), 30000), `${w}: the app says it copied SVG`)
      await openMenu(a)
      await a.clickEl(`b => (b.textContent || '').trim() === 'TIFF'`, '.bs-figure-grid-finish-format button')
      await a.sleep(500)
      check((await chosen()) === 'TIFF', `${w}: TIFF is chosen in the format row`)
      check(await a.clickEl(`b => b.getAttribute('data-finish-entry') === 'copyImage'`, '.bs-figure-grid-export-menu button'), `${w}: \`Copy\` (TIFF) pressed`)
      check(await a.waitFor(toastHas('Copied PNG to clipboard'), 30000), `${w}: TIFF copies a picture (the app says it copied PNG)`)
      await openMenu(a)
      await a.clickEl(`b => (b.textContent || '').trim() === 'PNG'`, '.bs-figure-grid-finish-format button')
      await a.sleep(500)
      check((await chosen()) === 'PNG', `${w}: back to PNG`)
    }
    await closeMenu(a)
  }
}

async function cropPart(a: RealApp): Promise<void> {
  await a.clickEl(`b => b.getAttribute('data-tutorial') === 'tab-uploadAndLabel' || (b.textContent || '').trim() === 'Prepare'`)
  await a.sleep(700)
  await a.js(`(() => { const e = document.querySelector('[data-tree-name="Actin loading control.png"] .bs-tree-name') || document.querySelector('[data-tree-name="Actin loading control.png"]'); if (e) e.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })) })()`)
  check(await a.waitFor(`document.querySelector('[data-tutorial="crop-tool"] .bs-tool-picker__more')`, 15000), 'an image is open: the crop tool selector has a ▾', (await a.js<string[]>(`[...document.querySelectorAll('[data-tree-name]')].map((e) => e.getAttribute('data-tree-name'))`)).join(' | '))
  for (const [w, h] of [[1280, 800], [1100, 750]] as const) {
    log.push(`2. crop tool ▾ at ${w} x ${h}`)
    await sizeTo(a, w, h)
    const geo = await a.js<{ fontPx: number; inside: boolean; right: boolean; text: string; w: number; h: number } | null>(`(() => { const m = document.querySelector('[data-tutorial="crop-tool"] .bs-tool-picker__more'); const e = document.querySelector('[data-tutorial="crop-tool"] .bs-tool-picker__entry'); if (!m || !e) return null; const b = m.getBoundingClientRect(); const eb = e.getBoundingClientRect(); return { fontPx: parseFloat(getComputedStyle(m).fontSize), inside: b.left >= 0 && b.right <= window.innerWidth && b.top >= 0 && b.bottom <= window.innerHeight, right: b.left >= eb.right - 1, text: m.textContent.trim(), w: b.width, h: b.height } })()`)
    check(geo !== null && geo.text === '▾' && geo.fontPx >= 12 && geo.inside && geo.right && geo.h >= 20, `${w}: the ▾ sits right of the text, inside the window, ${geo?.fontPx} px`, JSON.stringify(geo))
    const prob = await drawnTextProblems(a, '[data-tutorial="crop-tool"] .bs-tool-picker__more')
    check(prob.length === 0, `${w}: the ▾ reads at 4.5:1 and is not cut off`, prob.join('; '))
    const state = (): Promise<{ open: boolean; active: boolean }> => a.js(`({ open: !!document.querySelector('.bs-tool-picker__list'), active: !!document.querySelector('[data-tutorial="crop-tool"] .bs-tool-picker--active') })`)
    check(JSON.stringify(await state()) === '{"open":false,"active":false}', `${w}: at the start the list is closed and the tool is off`)
    // a click on the ▾ opens the shape list and does not switch the tool
    check(await a.clickEl(`() => true`, '[data-tutorial="crop-tool"] .bs-tool-picker__more'), `${w}: the ▾ pressed`)
    check(await a.waitFor(`document.querySelectorAll('.bs-tool-picker__list [data-tool-row]').length >= 3`, 4000), `${w}: the ▾ opens the shape list`)
    const rows = await a.js<string[]>(`[...document.querySelectorAll('.bs-tool-picker__list [data-tool-row]')].map((r) => r.getAttribute('data-tool-row'))`)
    check(['twoLineRect', 'lineCrop', 'rectangle'].every((r) => rows.includes(r)), `${w}: the list holds the three shapes (${rows.join(', ')})`)
    check((await state()).active === false, `${w}: the ▾ did not switch the tool on`)
    await shotOf(a, `crop-arrow-open-${w}.png`, '.bs-tool-picker__list', `the crop tool's shape list opened by the ▾ at ${w} x ${h}`, 120)
    await a.js(`(document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
    await a.sleep(400)
    check(!(await state()).open, `${w}: Esc closes the list`)
    // the quick click on the text keeps its native behaviour: the tool arms, the list stays closed; again turns it off
    await a.js(`document.querySelector('[data-tutorial="crop-tool"] .bs-tool-picker__entry').click()`)
    await a.sleep(500)
    const armed = await state()
    check(armed.active && !armed.open, `${w}: a quick click on the text arms the tool and leaves the list closed`, JSON.stringify(armed))
    await a.clickEl(`() => true`, '[data-tutorial="crop-tool"] .bs-tool-picker__more')
    await a.sleep(500)
    check((await state()).active === true && (await state()).open, `${w}: a click on the ▾ with the tool armed opens the list and does not switch it off`, JSON.stringify(await state()))
    await a.js(`(document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
    await a.sleep(400)
    await a.js(`document.querySelector('[data-tutorial="crop-tool"] .bs-tool-picker__entry').click()`)
    await a.sleep(500)
    check(!(await state()).active, `${w}: a second quick click on the text turns the tool off again`, JSON.stringify(await state()))
    await shotOf(a, `crop-arrow-closed-${w}.png`, '[data-tutorial="crop-tool"]', `the crop tool selector with its ▾ at ${w} x ${h}`)
  }
}

async function folderPart(a: RealApp): Promise<void> {
  await sizeTo(a, 1280, 800)
  await a.clickEl(`b => (b.textContent || '').trim() === 'Assemble'`)
  await a.sleep(900)
  const rowIndex = (name: string): Promise<number> => a.js<number>(`[...document.querySelectorAll('.bs-panel-list-row')].findIndex((r) => (r.querySelector('.bs-tree-cell--name')?.textContent || '').trim().startsWith(${JSON.stringify(name)}))`)
  const childShown = async (): Promise<boolean> => (await rowIndex('Figure 2')) >= 0
  for (const [w, h] of [[1280, 800], [1100, 750]] as const) {
    log.push(`3. one click opens a folder in My Figures at ${w} x ${h}`)
    await sizeTo(a, w, h)
    const fi = await rowIndex(FOLDER)
    check(fi >= 0, `${w}: the folder row \`${FOLDER}\` is listed`)
    const closed0 = !(await childShown())
    // make sure it starts closed (an earlier pass may have left it open)
    if (!closed0) await clickReal(a, '.bs-panel-list-row', fi)
    await a.sleep(400)
    check(!(await childShown()), `${w}: the folder starts closed (its figure is not listed)`)
    let i = await rowIndex(FOLDER)
    await clickReal(a, '.bs-panel-list-row', i)
    await a.sleep(500)
    check(await childShown(), `${w}: ONE click on the folder row opens it`)
    await shotOf(a, `folder-open-${w}.png`, '.bs-panel-list', `My Figures at ${w} x ${h}: one click opened the folder`, 4)
    i = await rowIndex(FOLDER)
    await clickReal(a, '.bs-panel-list-row', i)
    await a.sleep(500)
    check(!(await childShown()), `${w}: one more click closes it`)
    i = await rowIndex(FOLDER)
    await clickReal(a, '.bs-panel-list-row', i, ', shiftKey: true')
    await a.sleep(400)
    check(!(await childShown()), `${w}: a Shift click only selects (the folder stays closed)`)
    i = await rowIndex(FOLDER)
    await clickReal(a, '.bs-panel-list-row', i, ', ctrlKey: true')
    await a.sleep(400)
    check(!(await childShown()), `${w}: a Ctrl click only selects (the folder stays closed)`)
    // a double click (detail 2 on the second click) must not toggle twice
    i = await rowIndex(FOLDER)
    await a.js(`(() => { const e = document.querySelectorAll('.bs-panel-list-row')[${i}]; e.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })); e.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 })) })()`)
    await a.sleep(500)
    check(await childShown(), `${w}: a double click opens it once (the second click does not toggle again)`)
    i = await rowIndex(FOLDER)
    await clickReal(a, '.bs-panel-list-row', i)
    await a.sleep(400)
  }
  // a figure row still opens on its click
  const f3 = await rowIndex('Figure 3')
  await clickReal(a, '.bs-panel-list-row', f3)
  check(await a.waitFor(`!!document.querySelector('.bs-figure-grid-finish-wrap')`, 10000), 'a figure row still opens its figure on one click')
}

async function startPage(a: RealApp): Promise<void> {
  log.push('0. the start page shows the version')
  await sizeTo(a, 1280, 800)
  // the welcome page is on the empty canvas (Prompt 322 WN-1; the workflow map before): the first thing the app shows (nothing is open yet); its footer is the version line
  let shown = await a.waitFor(`document.querySelector('[data-workflow-version]')`, 4000)
  if (!shown) {
    await a.clickEl(`b => b.getAttribute('data-tutorial') === 'tab-uploadAndLabel' || (b.textContent || '').trim() === 'Prepare'`)
    shown = await a.waitFor(`document.querySelector('[data-workflow-version]')`, 4000)
  }
  const version = await a.js<string>(`document.querySelector('[data-workflow-version]')?.textContent?.trim() ?? ''`)
  check(shown && version.endsWith(`Version ${PACKAGE_VERSION}`) && /^\d+\.\d+\.\d+$/.test(PACKAGE_VERSION), `the start page reads "${version}" (package.json ${PACKAGE_VERSION})`)
  if (version) await shotOf(a, 'start-page-version.png', '[data-testid="welcome-page"]', `the start page: BlotStudio · Version ${PACKAGE_VERSION}`, 12)
}

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  const fixture = await buildFixture(root)
  const lib = fixture.library
  // a folder in My Figures with the chart figure inside it (the fixture has none)
  const db = openOrCreateProjectDatabase(lib)
  try {
    const folder = createFolder(db, null)
    renameItem(db, folder.id, FOLDER)
    moveItem(db, fixture.figures.chart, folder.id)
  } finally {
    db.close()
  }
  const a = await launchRealApp(root)
  await startPage(a)
  await finishPart(a)
  await cropPart(a)
  await folderPart(a)
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  if (shots.length > 0) {
    fs.mkdirSync(SHOTS, { recursive: true })
    fs.writeFileSync(path.join(SHOTS, 'index.md'), `# Prompt 240 - one Copy entry, crop tool ▾, one-click folders, version 0.3.0\n\nMade by scripts/verify-visual-240.ts on a synthetic library (a temp folder), at 1280 x 800 and a non-maximised 1100 x 750.\n\n${shots.join('\n')}\n`)
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-visual-240: all checks passed' : `verify-visual-240: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
