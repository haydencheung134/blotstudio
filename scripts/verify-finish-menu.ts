// Prompt 188 (spec Rev 291 FN-1..FN-5) - `Finish ▾` and saving into the library, on a SYNTHETIC library in temporary folders (never a user library):
//   the menu entries and what a review package keeps; one label constant; the old Export / Copy buttons and the Verify entry are gone from My Figures; every user-visible `Export` of a
//   figure now says `Save`; `Save to library` writes <library>/Exports/<name>/<name>.<ext> with the passport folder beside it (by the one existing writer), a clash gets ` (2)` and
//   never overwrites; the toast has Show figure / Show passport / Save a copy elsewhere (Prompt 307 names); `Save to another folder` remembers its folder; Verify reads a file inside the library
//   and a whole copied library still verifies; a review package cache copy is refused.
//   Prompt 342 (FX-6): in the REAL built app (needs `npm run build`), after a save elsewhere one press on the arrow, by mouse or keyboard, opens the menu again.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-finish-menu.js
import { app, dialog } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { commitImport } from '../src/main/import/importPipeline'
import { createBlankPanel, getPanelWithContents, insertCropIntoCell } from '../src/main/db/figurePanelRepository'
import { createAnnotation } from '../src/main/db/annotationRepository'
import { sha256Stream } from '../src/main/import/hash'
import { writeFigureExport } from '../src/main/passport/exportWithPassport'
import { verifyPassport } from '../src/main/passport/verifyPassport'
import { freeFolderName, LIBRARY_EXPORTS_FOLDER, prepareLibraryExport } from '../src/main/export/libraryExports'
import { passportReportPath } from '../src/main/ipc/passportIpc'
import { assertOutsideProtected, setProtectedFolder, setViewOnly } from '../src/main/viewOnly'
import { isLayoutVisible } from '../src/shared/figureLayout'
import { VERIFY_ALL_MATCH } from '../src/shared/passport/verifyTypes'
import { PASSPORT_HTML_NAME, PASSPORT_PDF_NAME } from '../src/shared/passport/reportHtml'
import type { ExportLayoutRecord } from '../src/shared/passport/passportTypes'
import { FINISH_ARROW, FINISH_ENTRIES, FINISH_LABEL, FIGURE_SAVE_FORMATS, SAVE_WORD, copyFormatFor, finishDefaultAction, finishEntries, finishEntryLabel } from '../src/renderer/src/components/figures/finishMenu'
import { DEFAULT_SETTINGS } from '../src/shared/appSettingsTypes'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, launchRealApp, prepareRealApp } from './helpers/realApp'

const appRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-342-finish-'))
prepareRealApp(path.join(appRoot, 'ud-normal'))

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const read = (rel: string): string => fs.readFileSync(path.join(process.cwd(), rel), 'utf8')

async function figurePng(w: number, h: number): Promise<Uint8Array> {
  const px = Buffer.alloc(w * h * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px.set([(x * 7 + y * 3) % 256, (x * 11) % 256, (y * 13) % 256, 255], (y * w + x) * 4)
  return new Uint8Array(await sharp(px, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer())
}

function plainChecks(): void {
  log.push('1. the menu as data')
  check(FINISH_LABEL === 'Finish' && FINISH_ARROW === '▾' && SAVE_WORD === 'Save', 'FN-1: the button word is one constant (Finish) and the arrow another')
  // Prompt 284 (K-12) CHANGED THESE CHECKS: Save to library first, then Copy and `Save as` (was `Save to another folder`); the format row above shows the format
  check(FINISH_ENTRIES.filter((e) => e.group !== 'extra').map((e) => e.label).join(' | ') === 'Save to library | Copy | Save as | Create review package | Share', 'FN-1 / IR-17 / K-12: the five entries, in order (one Copy replaces Copy as image and Copy as SVG; Share added by Prompt 273, SH-1)')
  check(finishEntries(false).map((e) => e.id).join() === 'saveLibrary,copyImage,saveElsewhere,createPackage,share,savePassport,exportOpenBlot,exportInteractive,copyLegend', 'an ordinary library: every entry (K-12 order: Save to library, Copy, Save as, Create review package, Share, Get Figure Passport, then (Prompt 300, OB-D1) Export Open Blot package and Export interactive figure (HTML), Copy legend text)')
  // Prompt 236 (IR-2): a review package also shows `Re-draw and compare` (reads only; shown ONLY in a package)
  check(finishEntries(true).map((e) => e.id).join() === 'copyImage,redrawCompare', 'FN-5 / IR-17: in a review package only Copy and `Re-draw and compare` show')
  check(FINISH_ENTRIES.filter((e) => e.inPackage).map((e) => e.id).join() === 'copyImage', 'FN-5 / IR-17: exactly the Copy entry is marked inPackage: true')
  check(finishDefaultAction(false) === 'saveLibrary' && finishDefaultAction(true) === 'copyImage', 'the label part saves to the library; in a package it copies the image')
  // Prompt 269 (PDF-1) CHANGED THIS CHECK: PDF joins the remembered formats (was PNG | SVG | TIFF)
  check(FIGURE_SAVE_FORMATS.join() === 'png,svg,tiff,pdf' && DEFAULT_SETTINGS.figureSaveFormat === 'png' && DEFAULT_SETTINGS.lastFigureSaveFolder === '', 'the remembered format is PNG | SVG | TIFF | PDF, PNG by default; no folder remembered yet')
  const lib = FINISH_ENTRIES.find((e) => e.id === 'saveLibrary')!
  const copyEntry = FINISH_ENTRIES.find((e) => e.id === 'copyImage')!
  check(finishEntryLabel(lib, 'tiff') === 'Save to library' && finishEntryLabel(copyEntry, 'svg') === 'Copy' && copyFormatFor('tiff') === 'png' && copyFormatFor('svg') === 'svg' && copyFormatFor('png') === 'png', 'K-12: no label names the format (the format row and, since Prompt 324 FM-1, the hint at the entry\'s right edge show it); TIFF copies a picture (PNG), SVG copies SVG')
  // Prompt 300 changed this deliberately: spec Rev 337 OB-D1 fixes the words `Export Open Blot package` and `Export interactive figure (HTML)`; every other entry still says Save
  check(FINISH_ENTRIES.every((e) => !/xport/.test(e.label) || e.id === 'exportOpenBlot' || e.id === 'exportInteractive'), 'FN-2: no entry says Export (except the two Open Blot entries the contract names, OB-D1)')

  log.push('2. the source: the old buttons are gone, the words changed')
  const grid = read('src/renderer/src/components/figures/FigureGridCanvas.tsx')
  check(!/Export figure ▾|Copy figure ▾|'Exporting…'|Exported to/.test(grid.replace(/\/\/.*$/gm, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '')), 'FN-1 / FN-2: no `Export figure ▾`, `Copy figure ▾`, `Exporting…` or `Exported to` is shown in My Figures')
  check(!/Verify passport|VerifyPassportDialog|setVerifyingPassport/.test(grid.replace(/\/\/.*$/gm, '')), 'item 6a: `Verify passport` is not in the Finish menu (or anywhere in My Figures); it lives in Settings > Export only')
  // Prompt 278 (BTN-1/BTN-3) CHANGED THIS CHECK: the halves are the shared primary split (`bs-btn bs-btn--primary bs-btn--split-main|arrow`); the old class stays as a marker
  check((grid.match(/className="bs-btn bs-btn--primary bs-btn--split-(main|arrow) bs-figure-grid-toolbar-btn bs-figure-grid-toolbar-btn--primary/g) ?? []).length === 2 && (grid.match(/toolbar-btn--primary/g) ?? []).length === 2 && (grid.match(/bs-btn--primary/g) ?? []).length === 2, 'FN-1: one split button, both halves primary, the only primary control of the toolbar')
  check(/\{FINISH_LABEL\}/.test(grid) && /\{FINISH_ARROW\}/.test(grid), 'FN-1: the button text comes from the constants')
  check(/\{finishEntries\(viewOnly\)\.map/.test(grid), 'FN-5: the menu is the entries filtered by view-only')
  const finishAt = grid.indexOf('bs-figure-grid-finish-wrap"')
  const fieldsetEnd = grid.lastIndexOf('</ViewOnlyFieldset>', finishAt)
  // only code counts between the two (the JSX comment that explains the placement is longer than 300 characters)
  check(finishAt > 0 && fieldsetEnd > 0 && grid.slice(fieldsetEnd, finishAt).replace(/\{\/\*[\s\S]*?\*\/\}/g, '').length < 300, 'FN-5: the button sits outside the greyed toolbar group (a locked figure and a package keep it live)')
  const css = read('src/renderer/src/components/figures/FigureGridCanvas.css')
  // Prompt 278 (BTN-1) CHANGED THIS CHECK: the fill is drawn by the shared `bs-btn--primary` (styles/buttons.css), not the component rule
  const btnCss = read('src/renderer/src/styles/buttons.css')
  check(/\.bs-btn--primary \{[^}]*--bs-btn-bg: var\(--bs-accent-fill\)/.test(btnCss) && !/\.bs-figure-grid-toolbar-btn--primary \{[^}]*background:/.test(css), 'FN-1: the primary style is the accent fill (--bs-accent-fill since Prompt 277, SURF-3)')
  // Prompt 343: the page `save` is titled Export, its rows are in settings/ExportSettings.tsx
  const settings = read('src/renderer/src/components/SettingsModal.tsx') + read('src/renderer/src/components/settings/ExportSettings.tsx')
  // IR-8 (Prompt 239): the passport switch is gone (a passport is always written into the library)
  check(/<SettingsSection page="save">/.test(settings) && /id: 'save', title: 'Export'/.test(read('src/shared/settingsPages.ts')) && !/Write a Figure Passport with every/.test(settings) && !/writeFigurePassport/.test(settings), 'ST-3: the page is titled Export; IR-8: no passport switch any more')
  const tut = read('src/shared/tutorialSteps.ts')
  // Prompt 250 (SP-5): Settings has pages, so the Verify step says `Settings is open at its `Export` page` (Prompt 343: was `Save`)
  check(/Press `Finish`/.test(tut) && !/Export figure/.test(tut) && /Settings is open at its `Export` page/.test(tut), 'FN-2 / item 7: the tutorial step names Finish and Settings > Export')
  check(/id: 'export'[\s\S]{0,200}target: 'export-figure'[\s\S]{0,120}allow: \['export-figure'\]/.test(tut), 'item 7: the step still points at the `export-figure` zone, now on the Finish button (the id is an identifier and stays)')
  // Tutorial.md is a planner file kept out of the repository (.gitignore): a fresh clone skips this one check
  if (fs.existsSync(path.join(process.cwd(), 'Tutorial.md'))) {
    const md = read('Tutorial.md')
    check(/Finish/.test(md) && /Exports\/<figure name>\//.test(md) && !/Export figure/.test(md), 'Tutorial.md: steps 2-3 and the quick reference use the new words and path')
  } else console.log('SKIP: Tutorial.md is not in the repository')

  log.push('3. the toast and the passport IPC (source)')
  const toasts = read('src/renderer/src/components/figures/figureToasts.ts')
  check(/Save a copy elsewhere/.test(toasts), 'FN-4: the toast has `Save a copy elsewhere`')
  const ipc = read('src/main/ipc/passportIpc.ts')
  const inLib = ipc.slice(ipc.indexOf("'passport:writeFigureInLibrary'"), ipc.indexOf("'passport:showExportedFile'"))
  check(/getProjectRoot\(\)/.test(inLib) && /prepareLibraryExport\(root/.test(inLib) && /await writeFigureExport\(/.test(inLib) && !/preparePassport|embedPassport/.test(inLib), 'FN-3: Save to library calls the existing writeFigureExport, not a second writer')
  check(/assertOutsideProtected\(root\)/.test(inLib), 'FN-3 / FN-5: it refuses a review package cache copy')
  check(/exportedThisSession\.add\(target\.filePath\)/.test(inLib) && /outcome: withReport\(outcome\)/.test(inLib) && /reportsThisSession\.add\(reportPath\)/.test(ipc), 'FN-4: Show in folder and Open passport accept the new file and report (IR-8: withReport remembers the library copy\'s report)')
  // code only: a comment may name the old setting (it says the setting is ignored)
  // Prompt 269 CHANGED THIS CHECK: the PDF handler (`passport:writeFigurePdf`) reads Settings > Export `PDF page size` and `Figure background` (not a passport setting); every other handler still reads none
  const pdfAt = ipc.indexOf("'passport:writeFigurePdf'")
  const pdfEnd = ipc.indexOf('ipcMain.handle(', pdfAt)
  const pdfHandler = pdfAt >= 0 ? ipc.slice(pdfAt, pdfEnd) : ''
  const ipcWithoutPdf = pdfAt >= 0 ? ipc.slice(0, pdfAt) + ipc.slice(pdfEnd) : ipc
  check(/libraryPassport: true/.test(ipc) && !/readSettings|writeFigurePassport/.test(ipcWithoutPdf.replace(/\/\/.*$/gm, '').replace(/^import .*$/gm, '')) && !/writeFigurePassport/.test(pdfHandler), 'IR-8: every export of the IPC writes the library copy; no passport setting is read (the PDF reads only its page size and background)')
  const exportIpc = read('src/main/ipc/exportIpc.ts')
  check(/lastFigureSaveFolder/.test(exportIpc) && /writeSettingsPartial\(\{ lastFigureSaveFolder/.test(exportIpc), 'FN-4: the save dialog opens in the last folder and remembers the new one')
}

async function fileChecks(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-188-lib-'))
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-188-src-'))
  const copyRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-188-copy-'))
  const db = openOrCreateProjectDatabase(root)
  let copyDb: typeof db | null = null
  try {
    log.push('4. Save to library: path, passport beside it, clash')
    const scan = path.join(src, 'blot.png')
    await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 80, g: 80, b: 80 } } }).png().toFile(scan)
    const imp = await commitImport(db, root, [{ path: scan, fileSizeBytes: fs.statSync(scan).size, hash: await sha256Stream(scan), mimeType: 'image/png' }], null)
    const fig = createBlankPanel(db, { parentId: null, title: 'Fig: A/B?', numLanes: 2, notes: '', tagNames: [] }).id
    const c0 = getPanelWithContents(db, fig)!
    const groups = new Map(c0.groups.map((g) => [g.id, g]))
    const cell = c0.cells.filter((x) => x.content_type === 'empty' && isLayoutVisible(x, groups)).sort((x, y) => x.column_start - y.column_start)[0]
    const ann = createAnnotation(db, { imageId: imp.imageIds[0], tool: 'rectangle', geometry: { x: 4, y: 4, width: 20, height: 10, rotationDeg: 0 } })
    insertCropIntoCell(db, cell.id, ann.id, 100)
    const crop = getPanelWithContents(db, fig)!.cells.find((x) => x.content_type === 'crop')!
    const layout: ExportLayoutRecord = {
      scale: 3, bleedLeft: 0, bleedTop: 0, widthPx: 90, heightPx: 60,
      crops: [{ cellId: crop.id, rowIndex: 0, columnStart: crop.column_start, rect: { x: 0, y: 0, width: 100, height: crop.frame_height_px ?? 50 }, cellWidth: 100, rendered: true, cropOutputPxPerFigureUnit: 3 }],
      mwLabels: []
    }
    const png = await figurePng(90, 60)

    check(freeFolderName(root, 'nothing') === 'nothing', 'a free name is kept')
    const save = async (name: string, ext: 'png' | 'tif', format: 'png' | 'tiff') => {
      const target = prepareLibraryExport(root, name, ext)
      // IR-8 (Prompt 239): as the IPC does, the passport goes into the library (`libraryPassport`)
      const outcome = await writeFigureExport(db, root, { panelId: fig, filePath: target.filePath, format, data: png, layout, failedCropCells: 0, sourceChangedSinceLock: false, background: 'white', appVersion: '0.2.2', passportOn: true, libraryPassport: true })
      return { target, outcome }
    }
    const first = await save('Fig: A/B?', 'png', 'png')
    check(first.target.shortPath === 'Exports/Fig A B/Fig A B.png', `FN-3: <library>/Exports/<name>/<name>.<ext>, the name made safe (${first.target.shortPath})`)
    check(first.target.filePath === path.join(root, LIBRARY_EXPORTS_FOLDER, 'Fig A B', 'Fig A B.png') && fs.existsSync(first.target.filePath), 'FN-3: the file is there, inside the library folder')
    // IR-8 (Prompt 239): the passport is in <library>/passports/, nothing but the file is in the Exports folder (was: a passport folder beside the file)
    check(first.outcome.state === 'written' && fs.existsSync(path.join(root, 'passports', first.outcome.folderName, 'passport.json')) && fs.readdirSync(first.target.dirPath).join() === 'Fig A B.png', `IR-8: the passport is in the library's passports folder, only the picture is beside it (${first.outcome.state === 'written' ? first.outcome.folderName : first.outcome.state})`)
    const before = fs.readFileSync(first.target.filePath)
    const second = await save('Fig: A/B?', 'png', 'png')
    check(second.target.shortPath === 'Exports/Fig A B (2)/Fig A B (2).png', `FN-3: a name clash gets (2) (${second.target.shortPath})`)
    check(fs.readFileSync(first.target.filePath).equals(before), 'FN-3: the first save is untouched by the second (never an overwrite)')
    const third = await save('Fig: A/B?', 'tif', 'tiff')
    check(third.target.shortPath === 'Exports/Fig A B (3)/Fig A B (3).tif' && third.outcome.state === 'written', `FN-3: the TIFF format goes the same way (${third.target.shortPath})`)
    check(fs.readdirSync(path.join(root, LIBRARY_EXPORTS_FOLDER)).length === 3, 'three saves, three folders')
    // the folder name is not a file that exists already
    let refused = false
    try {
      fs.mkdirSync(path.join(root, LIBRARY_EXPORTS_FOLDER, 'Fig A B'))
    } catch {
      refused = true
    }
    check(refused, 'a folder is never reused (mkdir of an existing one fails)')

    log.push('5. the toast')
    if (first.outcome.state === 'written') {
      const report = passportReportPath(first.outcome.folderPath)
      check(report !== null && [PASSPORT_PDF_NAME, PASSPORT_HTML_NAME].includes(path.basename(report)), `Open passport has a report to open (${report ? path.basename(report) : 'none'})`)
    }
    // figureToasts imports the renderer undo path (needs window.api), so the toast's buttons are checked as source here, as verify-quick-fixes-173 does
    const toastSrc = read('src/renderer/src/components/figures/figureToasts.ts')
    check(toastSrc.includes("exportToastActions(filePath, outcome, api), { label: 'Save a copy elsewhere', onClick: saveCopyElsewhere }"), 'FN-4: the toast is Show figure + Show passport (when one was written) + Save a copy elsewhere (Prompt 307 names)')
    // Prompt 307 (FP-1): the buttons are now `Show figure` / `Show passport` (the passport FOLDER, from the result); `Show passport` only when a passport was written
    check(toastSrc.includes('label: SHOW_FIGURE_LABEL') && toastSrc.includes('label: SHOW_PASSPORT_LABEL') && toastSrc.includes("outcome.state === 'written' && outcome.passportFolder"), 'Show passport only appears when a passport was written')

    log.push('6. Verify reads a file inside the library; a copied library still verifies')
    const v = await verifyPassport(first.target.filePath, { db, projectRoot: root })
    check(v.ok && v.result.summary === VERIFY_ALL_MATCH, `Verify passport on Exports/…/Fig A B.png inside the library: "${v.ok ? v.result.summary : v.reason}"`)
    const vt = await verifyPassport(third.target.filePath, { db, projectRoot: root })
    check(vt.ok && vt.result.differences === 0, `Verify on the TIFF inside the library: ${vt.ok ? vt.result.summary : vt.reason}`)
    db.close()
    fs.cpSync(root, copyRoot, { recursive: true })
    copyDb = openOrCreateProjectDatabase(copyRoot)
    const copied = path.join(copyRoot, LIBRARY_EXPORTS_FOLDER, 'Fig A B', 'Fig A B.png')
    const vc = await verifyPassport(copied, { db: copyDb, projectRoot: copyRoot })
    check(vc.ok && vc.result.summary === VERIFY_ALL_MATCH, `a COPIED library (folder copied elsewhere): its Exports file still verifies against the copy: "${vc.ok ? vc.result.summary : vc.reason}"`)
    // IR-8 (Prompt 239): the passport lives in <library>/passports/, so it travels with the library copy (no longer a folder beside the file)
    check(first.outcome.state === 'written' && fs.existsSync(path.join(copyRoot, 'passports', first.outcome.folderName, 'passport.json')), 'the passport travelled with the library copy (passports folder)')

    log.push('7. a review package is never written into')
    setViewOnly(true)
    setProtectedFolder(root)
    let blocked = false
    try {
      assertOutsideProtected(root)
    } catch {
      blocked = true
    }
    setViewOnly(false)
    setProtectedFolder(null)
    check(blocked, 'FN-5: with a review package open, the library folder (its cache copy) is refused')
  } finally {
    try {
      db.close()
    } catch {
      // already closed above
    }
    copyDb?.close()
    for (const d of [root, src, copyRoot]) fs.rmSync(d, { recursive: true, force: true })
  }
}

// FX-6: the menu's pin must go with the menu, whatever closed it
async function arrowChecks(): Promise<void> {
  log.push('8. the arrow after a save elsewhere (the real app)')
  const problem = buildProblem()
  check(problem === null, `the real app can be started (${problem ?? 'yes'})`)
  if (problem) return
  await buildFixture(appRoot)
  const a = await launchRealApp(appRoot)
  await a.clickEl(`b => (b.textContent || '').trim() === 'Assemble'`)
  await a.sleep(800)
  await a.js(`[...document.querySelectorAll('.bs-tree-cell--name')].find((e) => (e.textContent || '').trim().startsWith('Figure 2')).click()`)
  const ready = `document.querySelector('.bs-figure-grid-canvas')?.dataset.rowCenters && document.querySelector('.bs-figure-grid-finish-arrow') && !document.querySelector('.bs-figure-grid-finish-arrow').disabled`
  check(await a.waitFor(ready, 10000), 'a figure is open')
  await a.sleep(800)
  const open = `document.querySelector('[data-finish-entry="saveElsewhere"]')`
  const closed = `!${open}`
  const answers: string[] = []
  ;(dialog as unknown as { showSaveDialog: () => Promise<{ canceled: boolean; filePath?: string }> }).showSaveDialog = async () => {
    const filePath = path.join(appRoot, `elsewhere ${answers.length + 1}.png`)
    answers.push(filePath)
    return { canceled: false, filePath }
  }
  const press = async (key: string): Promise<void> => {
    await a.js(`document.querySelector('.bs-figure-grid-finish-arrow').focus()`)
    a.win.webContents.sendInputEvent({ type: 'keyDown', keyCode: key })
    a.win.webContents.sendInputEvent({ type: 'char', keyCode: key === 'Enter' ? '\r' : key })
    a.win.webContents.sendInputEvent({ type: 'keyUp', keyCode: key })
  }
  // an element's click without a pointer over it: the menu is opened by the press alone, never by hovering
  const click = (): Promise<unknown> => a.js(`document.querySelector('.bs-figure-grid-finish-arrow').click()`)
  await a.hover(5, 790)
  a.win.webContents.focus()
  for (const [name, again] of [['one click', click], ['Enter on the arrow', () => press('Enter')]] as const) {
    await click()
    check(await a.waitFor(open, 3000), 'the arrow opens the menu')
    const n = answers.length
    await a.js(`${open}.click()`)
    let saved = false
    for (let i = 0; i < 200 && !saved; i++) {
      saved = answers.length === n + 1 && fs.existsSync(answers[n]) && (await a.js<boolean>(`Boolean(${ready})`))
      if (!saved) await a.sleep(100)
    }
    check(saved && (await a.js<boolean>(closed)), 'the figure is saved elsewhere and the menu is closed')
    await again()
    check(await a.waitFor(open, 3000), `FX-6: after it, ${name} opens the menu again`)
    await click()
    check(await a.waitFor(closed, 3000), 'the next press closes it')
  }
  await click()
  await a.waitFor(open, 3000)
  a.win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
  a.win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
  check(await a.waitFor(closed, 3000), 'Escape closes the menu')
  await click()
  check(await a.waitFor(open, 3000), 'FX-6: after Escape too, one click opens it')
}

async function main(): Promise<void> {
  try {
    plainChecks()
    await fileChecks()
    await arrowChecks()
  } catch (error) {
    log.push(`  FAIL page run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-finish-menu: all checks passed' : `verify-finish-menu: ${failures} FAILED`)
  app.exit(failures === 0 ? 0 : 1)
}

// the passport PDF is printed in a hidden window that is closed again; without this Electron quits when that last window closes (exit 0, no output)
app.on('window-all-closed', () => {})
void app.whenReady().then(main)
