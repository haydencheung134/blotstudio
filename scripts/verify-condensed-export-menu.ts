// Prompt 284 (spec Rev 330 K-12) in the REAL built app on a SYNTHETIC library in a temp folder (never a user's): the condensed export menus. The folder and file
// dialogs are answered by the test.
//   - Gallery figure right-click: the first row is the format row `PNG SVG TIFF PDF` (a segmented control, right-aligned, the remembered format chosen); then Copy,
//     Save as; no entry names a format; a click on TIFF keeps the menu open and makes TIFF the remembered format; `Save as` then writes a TIFF; Up / Down reach the
//     row and Left / Right change the format;
//   - My Figures `Finish ▾`: the same row first, right-aligned; then Save to library, Copy, Save as, a divider, the rest; no entry names a format; a click on TIFF
//     keeps the menu open; `Save as` writes a TIFF.
// Needs `npm run build` first.   npm run verify -- --lane 284 --only verify-condensed-export-menu --timeout 300
import { app, dialog } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, drawnTextProblems, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-284-menus-'))
prepareRealApp(path.join(root, 'ud-normal'))

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string, detail = ''): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${!cond && detail ? `: ${detail}` : ''}`)
  if (!cond) failures++
}

const outFolder = path.join(root, 'out-gallery')
fs.mkdirSync(outFolder, { recursive: true })
let saveAnswer = ''
const d = dialog as unknown as Record<string, unknown>
d.showOpenDialog = async () => ({ canceled: false, filePaths: [outFolder] })
d.showSaveDialog = async () => ({ canceled: false, filePath: saveAnswer })
d.showMessageBox = async () => ({ response: 0, checkboxChecked: false })

const FORMAT_WORDS = /\b(PNG|SVG|TIFF|PDF)\b/
interface Row {
  formats: string[]
  checked: string
  rightGap: number
  leftGap: number
  first: boolean
}
// the format row inside `menu`: its words, the chosen one, its gap to the menu's right and left edge, and whether it is the menu's first row
const rowOf = (a: RealApp, menu: string): Promise<Row | null> =>
  a.js<Row | null>(`(() => {
    const m = document.querySelector(${JSON.stringify(menu)}); const row = m && m.querySelector('[data-format-row]'); if (!row) return null
    const seg = row.querySelector('.bs-format-row-seg').getBoundingClientRect(), mr = m.getBoundingClientRect()
    const firstRow = [...m.querySelectorAll('[data-format-row], button[data-finish-entry], .bs-context-menu-item')][0]
    return { formats: [...row.querySelectorAll('button')].map((b) => (b.textContent || '').trim()), checked: (row.querySelector('[aria-checked="true"]')?.textContent || '').trim(), rightGap: Math.round(mr.right - seg.right), leftGap: Math.round(seg.left - mr.left), first: firstRow === row }
  })()`)
const remembered = (a: RealApp): Promise<string> => a.js<string>(`window.api.fileNav.readSettings().then((s) => s.figureSaveFormat)`)
async function key(a: RealApp, keyCode: string): Promise<void> {
  a.win.webContents.sendInputEvent({ type: 'keyDown', keyCode })
  a.win.webContents.sendInputEvent({ type: 'keyUp', keyCode })
  await a.sleep(200)
}
async function openFinish(a: RealApp): Promise<boolean> {
  for (let i = 0; i < 3; i++) {
    if (await a.js<boolean>(`Boolean(document.querySelector('.bs-figure-grid-export-menu'))`)) return true
    await a.clickEl(`b => (b.textContent || '').trim() === '▾'`, '.bs-figure-grid-finish-wrap button')
  }
  return a.js<boolean>(`Boolean(document.querySelector('.bs-figure-grid-export-menu'))`)
}
const tifsIn = (dir: string): string[] => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /\.tif$/i.test(f)) : [])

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
  a.win.focus()
  a.win.webContents.focus()

  log.push('1. Gallery right-click')
  await a.clickEl(`b => (b.textContent || '').trim() === 'Gallery'`)
  check(await a.waitFor(`document.querySelectorAll('.bs-gallery-card[data-figure-id]').length >= 1`, 20000), 'the Gallery shows the fixture figures')
  const openCardMenu = (): Promise<boolean> =>
    a.js<boolean>(`(() => { const c = document.querySelector('.bs-gallery-card[data-figure-id]'); const r = c.getBoundingClientRect(); c.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 30, clientY: r.top + 30 })); return true })()`).then(async (ok) => { await a.sleep(300); return ok && (await a.js<boolean>(`Boolean(document.querySelector('.bs-context-menu'))`)) })
  check(await openCardMenu(), 'the right-click menu opens')
  await a.sleep(300)
  let row = await rowOf(a, '.bs-context-menu')
  check(row !== null && row.first && row.formats.join(' ') === 'PNG SVG TIFF PDF', `the first row is the format row PNG SVG TIFF PDF (${JSON.stringify(row)})`)
  check(row !== null && row.rightGap <= 14 && row.leftGap > row.rightGap + 16, `the row is right-aligned (gaps left ${row?.leftGap} / right ${row?.rightGap} px)`)
  check(row?.checked === (await remembered(a)).toUpperCase(), `the row shows the remembered format (${row?.checked})`)
  const labels = await a.js<string[]>(`[...document.querySelectorAll('.bs-context-menu .bs-context-menu-item')].map((b) => (b.textContent || '').trim())`)
  check(labels[0] === 'Copy' && labels[1] === 'Save as', `then Copy, Save as (${labels.join(' | ')})`)
  check(!labels.some((l) => FORMAT_WORDS.test(l)), 'no entry names a format')
  check(await a.js<boolean>(`(() => { const m = document.querySelector('.bs-context-menu'); const kids = [...m.children]; const i = kids.findIndex((k) => k.getAttribute && k.getAttribute('data-menu-label') === 'Save as'); return Boolean(kids[i + 1] && kids[i + 1].classList.contains('bs-context-menu-divider')) })()`), 'a divider after Save as')
  const tp = await drawnTextProblems(a, '.bs-context-menu')
  check(tp.length === 0, 'the menu\'s words: 12 px or larger, 4.5:1, nothing cut off', tp.join('; '))
  await a.clickEl(`b => (b.textContent || '').trim() === 'TIFF'`, '.bs-context-menu [data-format-row] button')
  row = await rowOf(a, '.bs-context-menu')
  check(row !== null && row.checked === 'TIFF', `a click on TIFF keeps the menu open and chooses TIFF (${row?.checked ?? 'menu closed'})`)
  check(await a.waitFor(`window.api.fileNav.readSettings().then((s) => s.figureSaveFormat === 'tiff')`, 4000), 'TIFF is the remembered format')
  // keyboard: Up / Down reach the row (one stop), Left / Right change the format
  await a.js(`document.querySelector('.bs-context-menu [data-menu-label="Copy"]').focus()`)
  await key(a, 'Up')
  const onRow = await a.js<string>(`(document.activeElement && document.activeElement.closest('[data-format-row]') ? document.activeElement.textContent : '') || ''`)
  check(onRow.trim() === 'TIFF', `Up from Copy reaches the format row's chosen format (${onRow || 'not on the row'})`)
  await key(a, 'Right')
  row = await rowOf(a, '.bs-context-menu')
  check(row?.checked === 'PDF', `Right chooses the next format (${row?.checked})`)
  await key(a, 'Left')
  row = await rowOf(a, '.bs-context-menu')
  check(row?.checked === 'TIFF', `Left goes back (${row?.checked})`)
  await key(a, 'Down')
  const afterDown = await a.js<string>(`(document.activeElement && document.activeElement.getAttribute('data-menu-label')) || ''`)
  check(afterDown === 'Copy', `Down leaves the row for Copy (${afterDown})`)
  await a.clickEl(`b => b.getAttribute('data-menu-label') === 'Save as'`, '.bs-context-menu button')
  check(await waitFiles(a, () => tifsIn(outFolder).length > 0, 60000), `Save as wrote a TIFF (${tifsIn(outFolder).join(', ')})`)

  log.push('2. My Figures Finish ▾')
  await a.clickEl(`b => (b.textContent || '').trim() === 'My Figures'`)
  await a.sleep(800)
  await a.js(`(() => { const rows = [...document.querySelectorAll('.bs-tree-cell--name')].filter((e) => (e.textContent || '').trim().startsWith('Figure 2')); rows[0] && rows[0].click() })()`)
  await a.sleep(2500)
  check(await openFinish(a), 'the Finish menu opens')
  row = await rowOf(a, '.bs-figure-grid-export-menu')
  check(row !== null && row.first && row.formats.join(' ') === 'PNG SVG TIFF PDF', `the first row is the format row (${JSON.stringify(row)})`)
  check(row?.checked === 'TIFF', `it shows the format chosen in the Gallery: one remembered format (${row?.checked})`)
  // back to PNG, so the click on TIFF below is a change
  await a.clickEl(`b => (b.textContent || '').trim() === 'PNG'`, '.bs-figure-grid-export-menu [data-format-row] button')
  check(row !== null && row.rightGap <= 14 && row.leftGap > row.rightGap + 16, `the row is right-aligned (gaps left ${row?.leftGap} / right ${row?.rightGap} px)`)
  const entries = await a.js<Array<{ id: string; text: string }>>(`[...document.querySelectorAll('.bs-figure-grid-export-menu button[data-finish-entry]')].map((b) => ({ id: b.getAttribute('data-finish-entry'), text: (b.textContent || '').trim() }))`)
  check(entries.slice(0, 3).map((e) => e.text).join(' | ') === 'Save to library | Copy | Save as', `Save to library, Copy, Save as first (${entries.map((e) => e.text).join(' | ')})`)
  check(!entries.some((e) => FORMAT_WORDS.test(e.text)), 'no entry names a format')
  const dividerAfterSaveAs = await a.js<boolean>(`(() => { const b = document.querySelector('.bs-figure-grid-export-menu [data-finish-entry="saveElsewhere"]'); const li = b && b.closest('li'); return Boolean(li && li.nextElementSibling && li.nextElementSibling.getAttribute('role') === 'separator') })()`)
  check(dividerAfterSaveAs, 'a divider after Save as')
  const fp = await drawnTextProblems(a, '.bs-figure-grid-export-menu')
  check(fp.length === 0, 'the menu\'s words: 12 px or larger, 4.5:1, nothing cut off', fp.join('; '))
  await a.clickEl(`b => (b.textContent || '').trim() === 'TIFF'`, '.bs-figure-grid-export-menu [data-format-row] button')
  row = await rowOf(a, '.bs-figure-grid-export-menu')
  check(row !== null && row.checked === 'TIFF', `a click on TIFF keeps the menu open and chooses TIFF (${row?.checked ?? 'menu closed'})`)
  const fileOut = path.join(root, 'finish-out')
  fs.mkdirSync(fileOut, { recursive: true })
  saveAnswer = path.join(fileOut, 'Figure 2.tif')
  if (!(await a.js<boolean>(`Boolean(document.querySelector('.bs-figure-grid-export-menu'))`))) await openFinish(a)
  await a.clickEl(`b => b.getAttribute('data-finish-entry') === 'saveElsewhere'`, '.bs-figure-grid-export-menu button')
  check(await waitFiles(a, () => tifsIn(fileOut).length > 0, 60000), `Save as wrote a TIFF (${tifsIn(fileOut).join(', ')})`)
  if (tifsIn(fileOut).length > 0) {
    const head = fs.readFileSync(path.join(fileOut, tifsIn(fileOut)[0])).subarray(0, 4).toString('hex')
    check(head === '49492a00' || head === '4d4d002a', `the file is a TIFF (${head})`)
  }
}

async function waitFiles(a: RealApp, ok: () => boolean, ms: number): Promise<boolean> {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    if (ok()) return true
    await a.sleep(300)
  }
  return ok()
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-condensed-export-menu: all checks passed' : `verify-condensed-export-menu: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
