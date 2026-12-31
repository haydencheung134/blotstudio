// Prompt 239 (spec Rev 310 IR-8, IR-4) - the passport is written into the library with every export, in the REAL built app, on a SYNTHETIC library in a temp folder
// (never a user's). The Save / Open dialogs are answered by the test, which also counts them (no prompt may appear for the passport):
//   - Settings > Export has no `Write a Figure Passport` switch (only its note and `Verify passport`), at 1280 x 800 and a non-maximised 1100 x 750;
//   - `Finish ▾` lists `Get Figure Passport` (no `Save Figure Passport only`);
//   - `Save to library`: no dialog at all; a new passport in `<library>/passports/<figure>/` (Q-5, Prompt 242: one folder per figure, replaced) (passport.json / .html / .pdf, no `source/`), the Exports folder
//      holds only the picture; `Save to another folder`: only the file's own save dialog; only the picture appears in that folder (the "Desktop"); Copy: a new
//      library passport (exportedTo clipboard); a review package made by the fixture wrote its library copy too;
//   - `Verify passport` on a passport whose panel was decoded by an older decoder shows `Decoder updated since export (...)` (picture).
// Pictures go to qa-shots/239/ (BS239_SHOTS overrides) with index.md. Needs `npm run build` first.
//   npm run verify -- --lane 239 --only passport-in-library --timeout 300
import { app, dialog } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, drawnTextProblems, launchRealApp, prepareRealApp, type RealApp, showSettingsPage } from './helpers/realApp'
import { libraryPassportFolders, listFiles } from './helpers/passportLibrary'
import type { PassportJson } from '../src/shared/passport/passportTypes'

const SHOTS = process.env['BS239_SHOTS'] ?? path.resolve('qa-shots/239')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-239-visual-'))
prepareRealApp(path.join(root, 'ud-normal'))

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string, detail = ''): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${!cond && detail ? `: ${detail}` : ''}`)
  if (!cond) failures++
}
const readJson = (p: string): PassportJson => JSON.parse(fs.readFileSync(p, 'utf8')) as PassportJson
const shots: string[] = []

// every dialog the app asks for is counted and answered here
const asked: string[] = []
let saveAnswer = ''
let openAnswer = ''
const d = dialog as unknown as Record<string, unknown>
d.showSaveDialog = async () => {
  asked.push('save')
  return { canceled: false, filePath: saveAnswer }
}
d.showOpenDialog = async () => {
  asked.push('open')
  return { canceled: false, filePaths: [openAnswer] }
}
d.showMessageBox = async () => {
  asked.push('message')
  return { response: 0, checkboxChecked: false }
}

// the arrow toggles a pinned menu, so a press may close a menu an earlier step left pinned: press until it is open (at most three times)
async function openMenu(a: RealApp): Promise<boolean> {
  for (let i = 0; i < 3; i++) {
    if (await a.js<boolean>(`Boolean(document.querySelector('.bs-figure-grid-export-menu'))`)) return true
    await a.clickEl(`b => (b.textContent || '').trim() === '▾'`, '.bs-figure-grid-finish-wrap button')
  }
  return a.js<boolean>(`Boolean(document.querySelector('.bs-figure-grid-export-menu'))`)
}
const menuItem = (a: RealApp, starts: string): Promise<boolean> => a.clickEl(`b => (b.textContent || '').trim().startsWith(${JSON.stringify(starts)})`, '.bs-figure-grid-export-menu button')
const toastHas = (text: string): string => `[...document.querySelectorAll('.bs-toast')].some((e) => (e.textContent || '').includes(${JSON.stringify(text)}))`
async function waitUntil(test: () => boolean, ms: number): Promise<boolean> {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    if (test()) return true
    await new Promise((r) => setTimeout(r, 250))
  }
  return test()
}
async function shotOf(a: RealApp, name: string, selector: string, caption: string): Promise<void> {
  const rect = await a.js<{ x: number; y: number; width: number; height: number } | null>(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; const b = e.getBoundingClientRect(); return { x: Math.max(0, Math.floor(b.left) - 8), y: Math.max(0, Math.floor(b.top) - 8), width: Math.min(window.innerWidth - Math.max(0, Math.floor(b.left) - 8), Math.ceil(b.width) + 16), height: Math.min(window.innerHeight - Math.max(0, Math.floor(b.top) - 8), Math.ceil(b.height) + 16) } })()`)
  await a.shot(path.join(SHOTS, name), rect ?? undefined)
  shots.push(`- \`${name}\`: ${caption}`)
}
async function sizeTo(a: RealApp, w: number, h: number): Promise<void> {
  if (a.win.isMaximized()) a.win.unmaximize()
  await a.size(w, h)
}

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  const fixture = await buildFixture(root)
  const lib = fixture.library
  log.push('0. the fixture made a review package: its library copy is in the library')
  const fromPackage = libraryPassportFolders(lib)
  check(fromPackage.length === 1 && readJson(path.join(lib, 'passports', fromPackage[0], 'passport.json')).exportedTo === 'review-package', `one library copy, exportedTo review-package (${fromPackage.join(', ')})`)

  const a = await launchRealApp(root)
  await a.clickEl(`b => (b.textContent || '').trim() === 'Assemble'`)
  await a.sleep(700)
  await a.js(`(() => { const rows = [...document.querySelectorAll('.bs-tree-cell--name')].filter((e) => (e.textContent || '').trim().startsWith('Figure 3')); rows[0].click() })()`)
  await a.sleep(2500)

  for (const [w, h] of [[1280, 800], [1100, 750]] as const) {
    log.push(`1. Settings > Export and the Finish list at ${w} x ${h}`)
    await sizeTo(a, w, h)
    await a.clickEl(`b => (b.title || '') === 'Settings'`)
    check(await showSettingsPage(a, 'Export'), `${w}: Settings opened at Export`)
    await a.js(`document.querySelector('#bs-settings-export').scrollIntoView({ block: 'start' })`)
    await a.sleep(400)
    const section = await a.js<{ text: string; boxes: string[] }>(`(() => { const s = document.querySelector('#bs-settings-export'); return { text: s.textContent || '', boxes: [...s.querySelectorAll('label')].map((l) => (l.textContent || '').trim()) } })()`)
    check(!/Write a Figure Passport/.test(section.text), `${w}: no passport switch in Settings > Export (${section.boxes.join(' | ')})`)
    check(/passports folder/.test(section.text) && /Verify passport/.test(section.text), `${w}: the note says where the passports go; Verify passport is there`)
    const sp = (await drawnTextProblems(a, '#bs-settings-export')).filter((p) => !p.includes('is not inside the window')) // Prompt 343: the page scrolls
    check(sp.length === 0, `${w}: Settings > Export text is 12 px or larger, reads at 4.5:1 and is not cut off`, sp.join('; '))
    await shotOf(a, `settings-save-${w}.png`, '#bs-settings-export', `Settings > Export at ${w} x ${h}: no passport switch; the note and \`Verify passport\``)
    await a.clickEl(`b => (b.textContent || '').trim() === 'Close'`)
    await a.sleep(500)

    check(await openMenu(a), `${w}: the Finish menu opens`)
    const entries = await a.js<string[]>(`[...document.querySelectorAll('.bs-figure-grid-export-menu button')].map((b) => (b.textContent || '').trim())`)
    check(entries.includes('Get Figure Passport') && !entries.some((e) => /Passport only/.test(e)), `${w}: the list has Get Figure Passport (${entries.join(' | ')})`)
    // only the entry this prompt changed is held to the drawn-text rules (the format chips below the list are older and noted in the report)
    const mp = await drawnTextProblems(a, '[data-finish-entry="savePassport"]')
    check(mp.length === 0, `${w}: \`Get Figure Passport\` is 12 px or larger, reads at 4.5:1 and is not cut off`, mp.join('; '))
    await shotOf(a, `finish-menu-${w}.png`, '.bs-figure-grid-export-menu', `the \`Finish ▾\` list at ${w} x ${h}`)
    await a.js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
    await a.sleep(300)
  }
  await sizeTo(a, 1280, 800)

  log.push('2. Save to library: no dialog, one library folder, nothing beside the picture')
  asked.length = 0
  // Q-5 (Prompt 242): one library passport per figure, replaced - a save shows as a NEW passport id in passports/ and never two folders of one figure (was: one more folder)
  const passportIds = (): string[] => libraryPassportFolders(lib).flatMap((f) => {
    try {
      return [readJson(path.join(lib, 'passports', f, 'passport.json')).passportId]
    } catch {
      return []
    }
  })
  const onePerFigure = (): boolean => {
    const figs = libraryPassportFolders(lib).map((f) => readJson(path.join(lib, 'passports', f, 'passport.json')).figure.id)
    return new Set(figs).size === figs.length
  }
  const newPassport = (before: string[]): boolean => passportIds().some((id) => !before.includes(id))
  const before = passportIds()
  if (!(await openMenu(a))) await openMenu(a)
  check(await menuItem(a, 'Save to library'), 'Save to library was pressed')
  check(await a.waitFor(toastHas('Saved to'), 60000), 'the toast "Saved to ..." appears')
  check(await waitUntil(() => newPassport(before), 20000), 'a new passport in passports/')
  check(onePerFigure(), `one folder per figure (${libraryPassportFolders(lib).join(' | ')})`)
  check(asked.length === 0, `no dialog or question appeared (${asked.join(', ') || 'none'})`)
  check(await a.js<boolean>(toastHas('passport in passports/')), 'the toast says the passport is in the library (Prompt 307 words: `Saved to the library: Exports/...; passport in passports/...`)')
  const exportsDir = path.join(lib, 'Exports')
  const exported = fs.existsSync(exportsDir) ? listFiles(exportsDir) : []
  check(exported.length === 1 && exported[0].endsWith('.png'), `Exports holds only the picture (${exported.join(', ')})`)
  const newest = (): string => {
    const all = libraryPassportFolders(lib).map((f) => ({ f, at: Date.parse(readJson(path.join(lib, 'passports', f, 'passport.json')).exportedAt) }))
    return all.sort((x, y) => y.at - x.at)[0].f
  }
  const savedFolder = path.join(lib, 'passports', newest())
  const savedFiles = listFiles(savedFolder)
  check(['passport.json', 'passport.html', 'passport.pdf'].every((f) => savedFiles.includes(f)) && !savedFiles.some((f) => f.startsWith('source/')), `passport.json / html / pdf, no source/ (${savedFiles.join(', ')})`)
  const savedJson = readJson(path.join(savedFolder, 'passport.json'))
  const refsOk = savedJson.sources.every((s) => s.libraryPath && s.file && fs.existsSync(path.resolve(savedFolder, s.file.fileName)) && s.status === 'matches')
  check(refsOk && savedJson.exportedFile?.libraryPath?.startsWith('Exports/') === true, 'its sources are the library originals (referenced, matching); the file is named by its library path')

  log.push('3. Save to another folder: only the file dialog, only the picture in that folder')
  const desktop = path.join(root, 'Desktop')
  fs.mkdirSync(desktop)
  saveAnswer = path.join(desktop, 'Figure 3.png')
  asked.length = 0
  const before2 = passportIds()
  await openMenu(a)
  check(await menuItem(a, 'Save as'), 'Save as (was `Save to another folder`, renamed by Prompt 284) was pressed')
  check(await waitUntil(() => fs.existsSync(saveAnswer) && newPassport(before2), 60000), 'the picture is written and a new library passport replaces the figure\'s folder')
  check(onePerFigure(), 'still one folder per figure')
  await a.sleep(500)
  check(asked.join() === 'save', `only the file's own save dialog was asked (${asked.join(', ')})`)
  check(fs.readdirSync(desktop).join() === 'Figure 3.png', `only the picture appears in the chosen folder (${fs.readdirSync(desktop).join(', ')})`)

  log.push('4. Copy writes the library copy too')
  const before3 = passportIds()
  await openMenu(a)
  check(await menuItem(a, 'Copy'), 'Copy (was `Copy · PNG`: Prompt 284 moved the format into the format row) was pressed')
  check(await waitUntil(() => newPassport(before3), 60000), 'a new library passport after Copy')
  check(onePerFigure(), 'still one folder per figure')
  check(readJson(path.join(lib, 'passports', newest(), 'passport.json')).exportedTo === 'clipboard' && asked.join() === 'save', 'it is the Copy (exportedTo clipboard); still no new dialog')

  log.push('5. Verify: the decoder line')
  const crafted = path.join(lib, 'passports', 'zz older decoder')
  fs.cpSync(savedFolder, crafted, { recursive: true })
  const cj = readJson(path.join(crafted, 'passport.json'))
  for (const p of cj.panels) {
    p.decoder = { id: 'sharp', version: '0.32.0' }
    if (p.cropPixels) p.cropPixels.sha256 = '0'.repeat(64)
  }
  fs.writeFileSync(path.join(crafted, 'passport.json'), JSON.stringify(cj, null, 2))
  openAnswer = path.join(crafted, 'passport.json')
  for (const [w, h] of [[1280, 800], [1100, 750]] as const) {
    await sizeTo(a, w, h)
    await a.clickEl(`b => (b.title || '') === 'Settings'`)
    await showSettingsPage(a, 'Export')
    await a.js(`document.querySelector('#bs-settings-export').scrollIntoView({ block: 'start' })`)
    check(await a.clickEl(`b => (b.textContent || '').trim() === 'Verify passport'`), `${w}: Verify passport was pressed`)
    check(await a.waitFor(`[...document.querySelectorAll('.bs-verify .bs-verify-row-status')].some((e) => (e.textContent || '').startsWith('Decoder updated since export (sharp decoder 0.32.0 -> '))`, 30000), `${w}: a panel says Decoder updated since export (sharp decoder 0.32.0 -> today)`)
    const summary = await a.js<string>(`(document.querySelector('.bs-verify-summary') || {}).textContent || ''`)
    check(summary === 'Everything matches', `${w}: not counted as a difference ("${summary}")`)
    await a.js(`(() => { const rows = [...document.querySelectorAll('.bs-verify-row')]; const r = rows.find((e) => (e.textContent || '').includes('Decoder updated')); if (r) r.scrollIntoView({ block: 'center' }) })()`)
    // the new row is held to the drawn-text rules (the window's older headings and green status words are noted in the report)
    const vp = await drawnTextProblems(a, '.bs-verify-row--decoder-updated')
    check(vp.length === 0, `${w}: the decoder row is 12 px or larger, reads at 4.5:1 and is not cut off`, vp.join('; '))
    await shotOf(a, `verify-decoder-${w}.png`, '.bs-verify', `Verify passport at ${w} x ${h}: a panel read by an older decoder says \`Decoder updated since export (...)\`; not counted`)
    await a.clickEl(`b => (b.textContent || '').trim() === 'Close'`, '.bs-verify button')
    await a.sleep(400)
    await a.clickEl(`b => (b.textContent || '').trim() === 'Close'`)
    await a.sleep(400)
  }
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
    fs.writeFileSync(path.join(SHOTS, 'index.md'), `# Prompt 239 - passport always into the library; Get Figure Passport; decoder versions\n\nMade by scripts/verify-passport-in-library.ts on a synthetic library (light theme).\n\n${shots.join('\n')}\n`)
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-passport-in-library: all checks passed' : `verify-passport-in-library: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
