// Prompt 272 (spec Rev 326 FF-1, RN-2) - the Figures folder and the one-off rename in the REAL built app, on a SYNTHETIC library in a temp folder (never a user's):
//   1. My Figures `Finish ▾ > Save to library · PNG` also writes `<library>/Figures/<figure>/<figure>.pdf` and `.png` (setting on by default);
//   2. Settings > Storage: `Keep a Figures folder in the library` (ticked), `Write all figures now` fills the folder for every figure (progress, then a summary);
//   3. `Give stored files readable names` shows the RN-2 confirmation with the count, `Rename` renames (one stored file was given its old versioned name before
//      the launch), the log is in assets/originals and the image still opens; the rows: 12 px or larger, 4.5:1, nothing cut off.
// Needs `npm run build` first.   npm run verify -- --lane 272 --only figures-folder-app --timeout 300
import { app, dialog } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, drawnTextProblems, launchRealApp, prepareRealApp, showSettingsPage } from './helpers/realApp'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-272-app-'))
prepareRealApp(path.join(root, 'ud-normal'))

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string, detail = ''): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${!cond && detail ? `: ${detail}` : ''}`)
  if (!cond) failures++
}
const d = dialog as unknown as Record<string, unknown>
d.showMessageBox = async () => ({ response: 0, checkboxChecked: false })

const toastHas = (text: string): string => `[...document.querySelectorAll('.bs-toast')].some((e) => (e.textContent || '').includes(${JSON.stringify(text)}))`
function filesUnder(dir: string): string[] {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesUnder(path.join(dir, e.name)) : [path.join(dir, e.name)]))
}

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  const fixture = await buildFixture(root)
  const lib = fixture.library
  const originals = path.join(lib, 'assets', 'originals')
  // one stored file back to the old versioned name, so the one-off rename has something to do
  const readable = fs.readdirSync(originals).find((n) => n.includes(' -- ') && n.toLowerCase().endsWith('.png'))
  check(readable !== undefined, `the fixture's imports have readable stored names (${fs.readdirSync(originals).slice(0, 3).join(', ')})`)
  const oldName = readable ? readable.slice(readable.lastIndexOf(' -- ') + 4) : ''
  if (readable) fs.renameSync(path.join(originals, readable), path.join(originals, oldName))

  const a = await launchRealApp(root)
  if (a.win.isMaximized()) a.win.unmaximize()
  await a.size(1280, 800)

  log.push('1. Finish ▾ > Save to library also writes the Figures folder')
  await a.clickEl(`b => (b.textContent || '').trim() === 'My Figures'`)
  await a.sleep(700)
  await a.js(`(() => { const rows = [...document.querySelectorAll('.bs-tree-cell--name')].filter((e) => (e.textContent || '').trim().startsWith('Figure 2')); rows[0].click() })()`)
  await a.sleep(2500)
  for (let i = 0; i < 3 && !(await a.js<boolean>(`Boolean(document.querySelector('.bs-figure-grid-export-menu'))`)); i++) await a.clickEl(`b => (b.textContent || '').trim() === '▾'`, '.bs-figure-grid-finish-wrap button')
  await a.clickEl(`b => (b.textContent || '').trim() === 'PNG'`, '.bs-figure-grid-finish-format button')
  await a.sleep(300)
  for (let i = 0; i < 3 && !(await a.js<boolean>(`Boolean(document.querySelector('.bs-figure-grid-export-menu'))`)); i++) await a.clickEl(`b => (b.textContent || '').trim() === '▾'`, '.bs-figure-grid-finish-wrap button')
  // Prompt 284 (K-12): the entry no longer names the format (the PNG chip above chose it)
  check(await a.clickEl(`b => b.getAttribute('data-finish-entry') === 'saveLibrary'`, '.bs-figure-grid-export-menu button'), '`Save to library` (PNG) pressed')
  check(await a.waitFor(toastHas('Saved to the library: Exports/'), 60000), 'the save itself is unchanged (toast "Saved to the library: Exports/...", Prompt 307 headline)')
  const figDir = path.join(lib, 'Figures', 'Figure 2 - Quantification')
  const deadline = Date.now() + 60000
  while (Date.now() < deadline && !(fs.existsSync(path.join(figDir, 'Figure 2 - Quantification.pdf')) && fs.existsSync(path.join(figDir, 'Figure 2 - Quantification.png')))) await a.sleep(250)
  check(fs.existsSync(path.join(figDir, 'Figure 2 - Quantification.pdf')) && fs.existsSync(path.join(figDir, 'Figure 2 - Quantification.png')), `Figures/<figure>/ holds the PDF and the PNG (${filesUnder(path.join(lib, 'Figures')).map((f) => path.relative(lib, f)).join(', ')})`)
  check(fs.existsSync(path.join(figDir, '.blotstudio-figure-id')), 'with the hidden id file')
  const pdfHead = fs.existsSync(path.join(figDir, 'Figure 2 - Quantification.pdf')) ? fs.readFileSync(path.join(figDir, 'Figure 2 - Quantification.pdf')).subarray(0, 5).toString() : ''
  check(pdfHead === '%PDF-', 'a real PDF')

  log.push('2. Settings > Storage: the setting and Write all figures now')
  check(await showSettingsPage(a, 'Storage'), 'Settings opened at Storage')
  await a.js(`document.querySelector('[data-settings-row="figures-folder"]')?.scrollIntoView({ block: 'center' })`)
  await a.sleep(400)
  const ticked = await a.js<boolean | null>(`(() => { const box = document.querySelector('[data-settings-row="figures-folder"] input[type="checkbox"]'); return box ? box.checked : null })()`)
  const label = await a.js<string>(`(document.querySelector('[data-settings-row="figures-folder"] label')?.textContent || '').trim()`)
  check(ticked === true && label === 'Keep a Figures folder in the library', `\`Keep a Figures folder in the library\` is on by default (${label}: ${ticked})`)
  const p1 = await drawnTextProblems(a, '[data-settings-row="figures-folder"]')
  check(p1.length === 0, 'the Figures folder row: 12 px or larger, 4.5:1, nothing cut off', p1.join('; '))
  check(await a.clickEl(`b => (b.textContent || '').trim() === 'Write all figures now'`, '[data-settings-row="figures-folder"] button'), '`Write all figures now` pressed')
  check(await a.waitFor(`(document.querySelector('[data-figures-note]')?.textContent || '').startsWith('Wrote ')`, 120000), 'a summary when done')
  const note = await a.js<string>(`(document.querySelector('[data-figures-note]')?.textContent || '').trim()`)
  const pdfs = filesUnder(path.join(lib, 'Figures')).filter((f) => f.endsWith('.pdf'))
  const pngs = filesUnder(path.join(lib, 'Figures')).filter((f) => f.endsWith('.png'))
  check(/^Wrote (\d+) of \1 figures into the Figures folder\.$/.test(note) && pdfs.length >= 2 && pngs.length === pdfs.length, `every figure is in the Figures folder (${note}; ${pdfs.length} PDF, ${pngs.length} PNG)`)

  log.push('3. Give stored files readable names')
  await a.js(`document.querySelector('[data-settings-row="readable-names"]')?.scrollIntoView({ block: 'center' })`)
  check(await a.clickEl(`b => (b.textContent || '').trim() === 'Give stored files readable names'`, '[data-settings-row="readable-names"] button'), 'the button is there')
  check(await a.waitFor(`Boolean(document.querySelector('[data-settings-row="readable-names"] [role="alertdialog"]'))`, 8000), 'a confirmation opens')
  const ask = await a.js<string>(`(document.querySelector('[data-settings-row="readable-names"] [role="alertdialog"] p')?.textContent || '').trim()`)
  check(ask === 'Rename 1 stored files to readable names? OneDrive will sync the renames. The library keeps working during and after.', `the RN-2 confirmation with the count (${ask})`)
  const p2 = await drawnTextProblems(a, '[data-settings-row="readable-names"]')
  check(p2.length === 0, 'the confirmation: 12 px or larger, 4.5:1, nothing cut off', p2.join('; '))
  await a.clickEl(`b => (b.textContent || '').trim() === 'Rename'`, '[data-settings-row="readable-names"] button')
  check(await a.waitFor(`(document.querySelector('[data-rename-note]')?.textContent || '').startsWith('Renamed ')`, 15000), 'a result line')
  const done = await a.js<string>(`(document.querySelector('[data-rename-note]')?.textContent || '').trim()`)
  check(/^Renamed 1 stored files to readable names\. The list of old and new names is in assets\/originals\/rename-log-\d{4}-\d{2}-\d{2} \d{4}\.json\.$/.test(done), `the result (${done})`)
  check(readable !== undefined && fs.existsSync(path.join(originals, readable)) && !fs.existsSync(path.join(originals, oldName)), 'the file has its readable name again')
  check(fs.readdirSync(originals).some((n) => /^rename-log-.*\.json$/.test(n)), 'the rename log is in assets/originals')
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-figures-folder-app: all checks passed' : `verify-figures-folder-app: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
