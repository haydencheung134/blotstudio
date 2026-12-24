// Prompt 269 (spec Rev 326 PDF-1, PDF-2) - `Save · PDF` in the REAL built app, on a SYNTHETIC library in a temp folder (never a user's); the Save dialog is answered by the test:
//   - `Finish ▾`: the Format row offers PDF; with it chosen the entry reads `Save to library · PDF`; pressing it writes `<library>/Exports/<figure>/<figure>.pdf`:
//     one page, the figure's text as text, one image object per crop cell (the chart stays vector: no picture for it), Creator `BlotStudio <version>`;
//   - the Gallery: the ticked figures (the fixture's two), `Save to folder ▾` > `As one PDF file` -> one PDF, one page per figure;
//   - Settings > Save shows `PDF page size` (Figure size / A4 portrait), its words 12 px or larger, 4.5:1, not cut off.
// Needs `npm run build` first.   npm run verify -- --lane 269 --only verify-figure-pdf-app --timeout 300
import { app, dialog } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, drawnTextProblems, launchRealApp, prepareRealApp, type RealApp, showSettingsPage } from './helpers/realApp'
import { mediaBoxes, pdfImageSizes, pdfInfo, pdfObjects, pdfText } from './helpers/pdfRead'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-269-app-'))
prepareRealApp(path.join(root, 'ud-normal')) // buildFixture writes this folder's settings.json (the fixture library is the last one opened)

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string, detail = ''): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${!cond && detail ? `: ${detail}` : ''}`)
  if (!cond) failures++
}

let saveAnswer = ''
const d = dialog as unknown as Record<string, unknown>
d.showSaveDialog = async () => ({ canceled: false, filePath: saveAnswer })
d.showMessageBox = async () => ({ response: 0, checkboxChecked: false })

const toastHas = (text: string): string => `[...document.querySelectorAll('.bs-toast')].some((e) => (e.textContent || '').includes(${JSON.stringify(text)}))`
async function openMenu(a: RealApp): Promise<boolean> {
  for (let i = 0; i < 3; i++) {
    if (await a.js<boolean>(`Boolean(document.querySelector('.bs-figure-grid-export-menu'))`)) return true
    await a.clickEl(`b => (b.textContent || '').trim() === '▾'`, '.bs-figure-grid-finish-wrap button')
  }
  return a.js<boolean>(`Boolean(document.querySelector('.bs-figure-grid-export-menu'))`)
}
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
  const a = await launchRealApp(root)
  if (a.win.isMaximized()) a.win.unmaximize()
  await a.size(1280, 800)

  log.push('1. Finish ▾ > Format PDF > Save to library · PDF')
  await a.clickEl(`b => (b.textContent || '').trim() === 'My Figures'`)
  await a.sleep(700)
  await a.js(`(() => { const rows = [...document.querySelectorAll('.bs-tree-cell--name')].filter((e) => (e.textContent || '').trim().startsWith('Figure 2')); rows[0].click() })()`)
  await a.sleep(2500)
  check(await openMenu(a), 'the Finish menu opens')
  const chips = await a.js<string[]>(`[...document.querySelectorAll('.bs-figure-grid-finish-format button')].map((b) => (b.textContent || '').trim())`)
  check(chips.join(',') === 'PNG,SVG,TIFF,PDF', `the Format row offers PNG, SVG, TIFF and PDF (${chips.join(', ')})`)
  const rowProblems = await drawnTextProblems(a, '.bs-figure-grid-finish-format')
  check(rowProblems.length === 0, 'the Format row with PDF: 12 px or larger, 4.5:1, nothing cut off', rowProblems.join('; '))
  await a.clickEl(`b => (b.textContent || '').trim() === 'PDF'`, '.bs-figure-grid-finish-format button')
  await a.sleep(300)
  if (!(await openMenu(a))) await openMenu(a)
  const entries = await a.js<string[]>(`[...document.querySelectorAll('.bs-figure-grid-export-menu button[data-finish-entry]')].map((b) => (b.textContent || '').trim())`)
  // Prompt 284 (K-12) changed this check: the entries no longer name the format; the format row shows PDF chosen
  const chosen = await a.js<string>(`(document.querySelector('.bs-figure-grid-finish-format [aria-checked="true"]')?.textContent || '').trim()`)
  check(entries.includes('Save to library') && entries.includes('Save as') && chosen === 'PDF', `PDF is chosen in the format row (${chosen}; ${entries.join(' | ')})`)
  await a.clickEl(`b => b.getAttribute('data-finish-entry') === 'saveLibrary'`, '.bs-figure-grid-export-menu button')
  check(await a.waitFor(toastHas('Saved to the library: Exports/'), 60000), 'the toast "Saved to the library: Exports/..." appears (Prompt 307 headline)')
  const pdfs = filesUnder(path.join(lib, 'Exports')).filter((f) => f.endsWith('.pdf'))
  check(pdfs.length === 1 && path.basename(pdfs[0]) === 'Figure 2 - Quantification.pdf', `Exports holds the PDF (${pdfs.map((f) => path.relative(lib, f)).join(', ')})`)
  if (pdfs.length === 1) {
    const bytes = fs.readFileSync(pdfs[0])
    const objs = pdfObjects(bytes)
    const boxes = mediaBoxes(objs)
    const text = pdfText(objs).replace(/\s+/g, '')
    const images = pdfImageSizes(objs)
    log.push(`     (${bytes.length} bytes; page ${boxes.map((b) => `${(b[2] - b[0]).toFixed(1)} x ${(b[3] - b[1]).toFixed(1)} pt`).join(', ')}; images ${images.join(', ') || 'none'}; text "${text.slice(0, 80)}")`)
    check(boxes.length === 1, `one page (${boxes.length})`)
    check(text.length > 0, 'the figure\'s words are text in the PDF')
    check(images.length >= 1 && images.length <= 2, `one picture for the one crop cell (an SMask at most); the chart is not a picture (${images.join(', ')})`)
    const info = pdfInfo(bytes)
    check(info.Title === 'Figure 2 - Quantification' && /^BlotStudio \d+\.\d+\.\d+/.test(info.Creator ?? '') && /^[0-9a-f-]{36}$/.test(info.Keywords ?? ''), `Title, Creator, Keywords (${info.Title} | ${info.Creator} | ${info.Keywords})`)
    check(fs.existsSync(path.join(lib, 'passports', 'Figure 2 - Quantification', 'passport.json')), 'its passport is in the library')
  }

  log.push('2. Gallery: the ticked figures -> As one PDF file')
  await a.clickEl(`b => (b.textContent || '').trim() === 'Gallery'`)
  await a.sleep(2500)
  const ticked = await a.js<number>(`(() => { const boxes = [...document.querySelectorAll('.bs-gallery-check')].slice(0, 3); boxes.forEach((b) => b.click()); return boxes.length })()`)
  await a.sleep(500)
  saveAnswer = path.join(root, 'gallery.pdf')
  await a.clickEl(`b => b.getAttribute('aria-label') === 'Save to folder'`, '.bs-gallery-selbar button') // Prompt 287 (I-24): an icon and the word Save; the name stays
  await a.sleep(300)
  check(await a.clickEl(`b => (b.textContent || '').trim() === 'As one PDF file'`, '.bs-gallery-selbar button'), '`As one PDF file` is in the Save menu')
  check(await a.waitFor(toastHas('as one PDF'), 90000), 'the toast "Saved N figures as one PDF" appears')
  const gpdf = fs.existsSync(saveAnswer) ? fs.readFileSync(saveAnswer) : null
  const pages = gpdf ? mediaBoxes(pdfObjects(gpdf)).length : 0
  // the fixture has two figures (three pages from three figures are checked by verify-figure-pdf through the same writer)
  check(ticked >= 2 && pages === ticked, `every ticked figure is one page (${ticked} ticked, ${pages} pages, ${gpdf?.length ?? 0} bytes)`)

  log.push('3. Settings > Save > PDF page size')
  await a.clickEl(`b => (b.title || '') === 'Settings'`)
  check(await showSettingsPage(a, 'Save'), 'Settings opened at Save')
  await a.js(`document.querySelector('[data-settings-row="pdf-page-size"]')?.scrollIntoView({ block: 'center' })`)
  await a.sleep(400)
  const labels = await a.js<string[]>(`[...document.querySelectorAll('[data-settings-row="pdf-page-size"] label')].map((l) => (l.textContent || '').trim())`)
  check(labels.join('|') === 'Figure size|A4 portrait', `PDF page size: Figure size / A4 portrait (${labels.join(', ')})`)
  const checkedNow = await a.js<boolean>(`Boolean(document.querySelectorAll('[data-settings-row="pdf-page-size"] input')[0]?.checked)`)
  check(checkedNow, 'Figure size is chosen by default')
  const sp = await drawnTextProblems(a, '[data-settings-row="pdf-page-size"]')
  check(sp.length === 0, 'the row: 12 px or larger, 4.5:1, nothing cut off', sp.join('; '))
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-figure-pdf-app: all checks passed' : `verify-figure-pdf-app: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
