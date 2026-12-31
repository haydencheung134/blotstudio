// Prompt 161 (spec 10B) - Figure Passport IPC. IR-8 (Prompt 239): there is no setting any more - every export writes its passport into the library
// (`<library>/passports/...`, writeFigureExport's `libraryPassport`), Copy too (writeLibraryPassport); `Get Figure Passport` writes the full one to a chosen folder. All hashing / copying happens here in main, streamed and
// async, so the renderer stays usable; the renderer polls `passport:progress` for its progress toast.
import { app, BrowserWindow, clipboard, dialog, ipcMain, shell } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { getProjectDb, getProjectRoot } from '../project/currentProject'
import { figureLegendText, writeFigureExport, writeLibraryPassport, writePassportOnly } from '../passport/exportWithPassport'
import { passportProgress } from '../passport/writePassport'
import { verifyPassport } from '../passport/verifyPassport'
import { assertOutsideProtected } from '../viewOnly'
import { assertBareFileName, freeFileName } from '../gallery/copyBatches'
import { wasFolderPicked } from './galleryIpc'
import type { FigureFileExportRequest, FigurePdfRequest, FigurePdfResultDto, PassportOutcomeDto } from '../../shared/passport/passportApi'
import type { PassportVerifyOutcome } from '../../shared/passport/verifyTypes'
import type { ExportLayoutRecord } from '../../shared/passport/passportTypes'
import { asMwUnit } from '../../shared/mwUnits'
import { prepareLibraryExport } from '../export/libraryExports'
import { PASSPORT_HTML_NAME, PASSPORT_PDF_NAME } from '../../shared/passport/reportHtml'
import { writeFiguresPdf } from '../export/figurePdf'
import { exportSigner } from './signingIpc'
import { readSettings } from '../settings/appSettings'
import { normalizeFigureBackground, normalizePdfPageSize } from '../../shared/appSettingsTypes'

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

// The layout comes from the renderer: keep only well-formed numbers / strings.
export function cleanLayout(value: unknown): ExportLayoutRecord | null {
  if (!value || typeof value !== 'object') return null
  const l = value as Partial<ExportLayoutRecord>
  return {
    scale: num(l.scale) || 1,
    bleedLeft: num(l.bleedLeft),
    bleedTop: num(l.bleedTop),
    widthPx: num(l.widthPx),
    heightPx: num(l.heightPx),
    crops: (Array.isArray(l.crops) ? l.crops : []).map((c) => ({
      cellId: String(c.cellId),
      rowIndex: num(c.rowIndex),
      columnStart: num(c.columnStart),
      rect: { x: num(c.rect?.x), y: num(c.rect?.y), width: num(c.rect?.width), height: num(c.rect?.height) },
      cellWidth: num(c.cellWidth),
      rendered: c.rendered !== false,
      ...(num(c.cropOutputPxPerFigureUnit) > 0 ? { cropOutputPxPerFigureUnit: num(c.cropOutputPxPerFigureUnit) } : {})
    })),
    mwLabels: (Array.isArray(l.mwLabels) ? l.mwLabels : []).map((m) => {
      const units = Array.isArray(m.units) ? m.units : []
      const values = (Array.isArray(m.valuesKda) ? m.valuesKda : []).map((value, i) => ({ value, unit: asMwUnit(units[i]) })).filter((v) => typeof v.value === 'number' && Number.isFinite(v.value))
      return { annotationId: String(m.annotationId), valuesKda: values.map((v) => v.value), units: values.map((v) => v.unit) }
    })
  }
}

const dataOf = (format: string, data: ArrayBuffer | string): Uint8Array | string => (format === 'svg' ? String(data) : new Uint8Array(data as ArrayBuffer))

// Prompt 165 (FP-10): Verify reads only what the user picked in this session's picker (the renderer never names a path of its own).
const pickedForVerify = new Set<string>()

// UI-31 (Prompt 173): the export toast's `Show in folder` / `Open passport` act only on a file this session exported and on a report it wrote (the renderer never names a path of its own).
const exportedThisSession = new Set<string>()
const reportsThisSession = new Set<string>()
const passportFoldersThisSession = new Set<string>() // Prompt 307 (FP-1): the folders `Show passport` may show

// The readable report of a passport folder (IR-8: the library copy's folder): the PDF when it was written, else the HTML (FP-9); null when neither exists.
export function passportReportPath(folder: string): string | null {
  for (const name of [PASSPORT_PDF_NAME, PASSPORT_HTML_NAME]) if (fs.existsSync(path.join(folder, name))) return path.join(folder, name)
  return null
}

// IR-8: the passport is always written (the old `writeFigurePassport` setting is ignored); writeFigureExport puts it into the library
const ALWAYS = { passportOn: true, libraryPassport: true } as const

// The DTO the renderer gets: the folder's path stays in main; its readable report is remembered for the toast's `Open passport`
const withReport = (outcome: PassportOutcomeDto & { folderPath?: string }): PassportOutcomeDto => {
  if (outcome.state !== 'written' || !outcome.folderPath) return outcome
  const { folderPath, ...rest } = outcome
  passportFoldersThisSession.add(folderPath)
  const reportPath = passportReportPath(folderPath)
  if (!reportPath) return { ...rest, passportFolder: folderPath }
  reportsThisSession.add(reportPath)
  return { ...rest, reportPath, passportFolder: folderPath }
}

// GA-1 (Prompt 186): the formats `Save to folder` (the Gallery) can write: PNG, SVG and TIFF. Anything else is PNG. (`writeFigureFile` has its own list; the review package never goes through here.)
export function folderFormatOf(format: unknown): 'png' | 'svg' | 'tiff' {
  return format === 'svg' ? 'svg' : format === 'tiff' ? 'tiff' : 'png'
}

// BG-2 (Prompt 268): what the passport records. SVG has no background; a TIFF is always white; a PNG is what the renderer drew (`transparent` only when it says so).
export function backgroundOf(format: 'png' | 'svg' | 'tiff', request: { background?: unknown }): 'transparent' | 'white' {
  if (format === 'svg') return 'transparent'
  return format === 'png' && request.background === 'transparent' ? 'transparent' : 'white'
}

export function registerPassportIpc(): void {
  ipcMain.handle('passport:writeFigureFile', async (_event, request: FigureFileExportRequest & { filePath: string }): Promise<PassportOutcomeDto> => {
    const format = request.format === 'svg' ? 'svg' : request.format === 'tiff' ? 'tiff' : 'png' // 'tiff': FA-1, My Figures only (the Gallery writes below stay PNG / SVG)
    assertOutsideProtected(String(request.filePath)) // Prompt 167
    const outcome = await writeFigureExport(getProjectDb(), getProjectRoot(), {
      panelId: String(request.panelId),
      filePath: String(request.filePath),
      format,
      data: dataOf(format, request.data),
      layout: cleanLayout(request.layout),
      failedCropCells: num(request.failedCropCells),
      sourceChangedSinceLock: request.sourceChangedSinceLock === true,
      background: backgroundOf(format, request), // EX-2 / BG-2: the PNG's background as drawn; the TIFF is always white; SVG has no background
      appVersion: app.getVersion(),
      ...ALWAYS,
      jobId: String(request.jobId),
      signer: await exportSigner() // OB-S5 (Prompt 298)
    })
    exportedThisSession.add(String(request.filePath))
    return withReport(outcome)
  })

  // Prompt 188 (FN-3) - `Finish ▾` > `Save to library`: no dialog. The library folder is main's own (getProjectRoot); the file goes in `Exports/<name>/` and is written by the SAME
  // writeFigureExport as `Save to another folder`, so the passport (folder + embedded copy) is exactly the same.
  ipcMain.handle('passport:writeFigureInLibrary', async (_event, request: FigureFileExportRequest & { figureName: string }): Promise<{ filePath: string; shortPath: string; outcome: PassportOutcomeDto }> => {
    const format = request.format === 'svg' ? 'svg' : request.format === 'tiff' ? 'tiff' : 'png'
    const root = getProjectRoot()
    assertOutsideProtected(root) // a review package's cache copy is never written into (view only)
    let target
    try {
      target = prepareLibraryExport(root, String(request.figureName ?? ''), format === 'tiff' ? 'tif' : format)
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error)
      throw new Error(`Could not create the Exports folder inside the library (is the library folder read-only, or locked by a sync program?): ${why}`, { cause: error })
    }
    const outcome = await writeFigureExport(getProjectDb(), root, {
      panelId: String(request.panelId),
      filePath: target.filePath,
      format,
      data: dataOf(format, request.data),
      layout: cleanLayout(request.layout),
      failedCropCells: num(request.failedCropCells),
      sourceChangedSinceLock: request.sourceChangedSinceLock === true,
      background: backgroundOf(format, request),
      appVersion: app.getVersion(),
      ...ALWAYS,
      jobId: String(request.jobId),
      signer: await exportSigner() // OB-S5 (Prompt 298)
    })
    exportedThisSession.add(target.filePath)
    return { filePath: target.filePath, shortPath: target.shortPath, outcome: withReport(outcome) }
  })

  ipcMain.handle('passport:showExportedFile', (_event, filePath: string) => {
    if (!exportedThisSession.has(String(filePath))) throw new Error('That file was not exported in this session')
    shell.showItemInFolder(String(filePath))
  })

  ipcMain.handle('passport:openReport', async (_event, reportPath: string): Promise<string> => {
    if (!reportsThisSession.has(String(reportPath))) return 'That report was not written in this session.'
    if (!fs.existsSync(String(reportPath))) return 'The passport report is no longer there.'
    return shell.openPath(String(reportPath)) // '' when it opened
  })

  // Prompt 307 (FP-1) `Show passport`: a FOLDER this session wrote, opened in File Explorer; nothing inside it is opened or run
  ipcMain.handle('passport:showPassportFolder', async (_event, folder: string): Promise<string> => {
    const p = String(folder)
    if (!passportFoldersThisSession.has(p)) return 'That passport was not written in this session.'
    if (!fs.existsSync(p) || !fs.statSync(p).isDirectory()) return 'The passport folder is no longer there.'
    return shell.openPath(p)
  })

  ipcMain.handle('passport:writeFigureInFolder', async (_event, request: FigureFileExportRequest & { folder: string; fileName: string }) => {
    const folder = String(request.folder)
    if (!wasFolderPicked(folder)) throw new Error('That folder was not chosen')
    assertOutsideProtected(folder) // Prompt 167
    assertBareFileName(String(request.fileName))
    const fileName = freeFileName(folder, String(request.fileName))
    // GA-1 (Prompt 186): `Save to folder` also offers TIFF - the same encoder and passport as `as TIFF` (writeFigureExport). The clipboard copy stays PNG and the review package (createPackage.ts,
    // which calls writeFigureExport itself, not this handler) stays PNG / SVG.
    const format = folderFormatOf(request.format)
    const passport = await writeFigureExport(getProjectDb(), getProjectRoot(), {
      panelId: String(request.panelId),
      filePath: path.join(folder, fileName),
      format,
      data: dataOf(format, request.data),
      layout: cleanLayout(request.layout),
      failedCropCells: num(request.failedCropCells),
      sourceChangedSinceLock: request.sourceChangedSinceLock === true,
      background: backgroundOf(format, request), // BG-2: as above
      appVersion: app.getVersion(),
      ...ALWAYS,
      jobId: String(request.jobId),
      signer: await exportSigner() // OB-S5 (Prompt 298)
    })
    return { fileName, passport: withReport(passport) }
  })

  // IR-8 (Prompt 239): Copy (`Finish ▾`) writes the library copy of the passport too, after the clipboard holds the picture. Nothing in an open review package
  // (its library is a view-only cache copy): `off`.
  ipcMain.handle('passport:writeForCopy', async (_event, request: FigureFileExportRequest): Promise<PassportOutcomeDto> => {
    const root = getProjectRoot()
    try {
      assertOutsideProtected(root)
    } catch {
      return { state: 'off' }
    }
    const format = request.format === 'svg' ? 'svg' : 'png'
    const outcome = await writeLibraryPassport(getProjectDb(), root, {
      panelId: String(request.panelId),
      format,
      data: dataOf(format, request.data),
      exportedFilePath: null,
      exportedTo: 'clipboard',
      layout: cleanLayout(request.layout),
      failedCropCells: num(request.failedCropCells),
      sourceChangedSinceLock: request.sourceChangedSinceLock === true,
      background: backgroundOf(format, request),
      appVersion: app.getVersion(),
      jobId: String(request.jobId),
      signer: await exportSigner()
    })
    return withReport(outcome)
  })

  // Prompt 269 (PDF-1..PDF-4): `Save · PDF` (My Figures: a chosen file, or the library's Exports folder) and the Gallery's `Save as PDF` (a chosen file): one PDF, one
  // figure per page in the order given, each figure's passport into the library. Page size and background are Settings > Export, read here at the moment of saving.
  ipcMain.handle('passport:writeFigurePdf', async (_event, request: FigurePdfRequest): Promise<FigurePdfResultDto> => {
    const root = getProjectRoot()
    let filePath: string
    let shortPath: string | null = null
    if (request.target === 'library') {
      assertOutsideProtected(root)
      try {
        const target = prepareLibraryExport(root, String(request.figureName ?? ''), 'pdf')
        filePath = target.filePath
        shortPath = target.shortPath
      } catch (error) {
        const why = error instanceof Error ? error.message : String(error)
        throw new Error(`Could not create the Exports folder inside the library (is the library folder read-only, or locked by a sync program?): ${why}`, { cause: error })
      }
    } else {
      filePath = String(request.filePath)
      assertOutsideProtected(filePath)
    }
    const settings = await readSettings()
    const result = await writeFiguresPdf(getProjectDb(), root, {
      filePath,
      title: String(request.title ?? ''),
      pages: (Array.isArray(request.pages) ? request.pages : []).map((p) => ({
        panelId: String(p.panelId),
        svg: String(p.svg),
        layout: cleanLayout(p.layout),
        failedCropCells: num(p.failedCropCells),
        sourceChangedSinceLock: p.sourceChangedSinceLock === true
      })),
      pageSize: normalizePdfPageSize(settings.pdfPageSize),
      background: normalizeFigureBackground(settings.figureBackground),
      appVersion: app.getVersion(),
      jobId: String(request.jobId),
      signer: await exportSigner()
    })
    exportedThisSession.add(filePath)
    return { filePath, shortPath, outcomes: result.outcomes.map((o) => withReport(o)), fontNotes: result.fontNotes, pageCount: result.pageCount }
  })

  ipcMain.handle('passport:exportOnly', async (_event, request: { jobId: string; panelId: string; layout: ExportLayoutRecord; failedCropCells: number; sourceChangedSinceLock: boolean }): Promise<PassportOutcomeDto | null> => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const options = { title: 'Get Figure Passport: choose a folder for the full passport', properties: ['openDirectory' as const, 'createDirectory' as const] }
    const picked = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (picked.canceled || picked.filePaths.length === 0) return null
    assertOutsideProtected(picked.filePaths[0]) // Prompt 167
    return withReport(await writePassportOnly(getProjectDb(), getProjectRoot(), {
      panelId: String(request.panelId),
      folder: picked.filePaths[0],
      layout: cleanLayout(request.layout),
      failedCropCells: num(request.failedCropCells),
      sourceChangedSinceLock: request.sourceChangedSinceLock === true,
      appVersion: app.getVersion(),
      jobId: String(request.jobId),
      signer: await exportSigner()
    }))
  })

  ipcMain.handle('passport:copyLegendText', async (_event, panelId: string, layout: ExportLayoutRecord | null) => {
    clipboard.writeText(await figureLegendText(getProjectDb(), getProjectRoot(), String(panelId), cleanLayout(layout), app.getVersion()))
  })

  ipcMain.handle('passport:pickVerifyInput', async (): Promise<string | null> => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const options = {
      title: 'Verify passport: choose a saved figure or its passport.json',
      properties: ['openFile' as const],
      filters: [{ name: 'Saved figure, passport or Open Blot package', extensions: ['png', 'svg', 'tif', 'tiff', 'pdf', 'json', 'zip'] }] // 'pdf': OB-S6 (Prompt 298), its sidecar signature; 'zip': an .openblot.zip (OB-D4, Prompt 300)
    }
    const picked = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (picked.canceled || picked.filePaths.length === 0) return null
    pickedForVerify.add(picked.filePaths[0])
    return picked.filePaths[0]
  })

  ipcMain.handle('passport:verify', async (_event, filePath: string): Promise<PassportVerifyOutcome> => {
    if (!pickedForVerify.has(String(filePath))) return { ok: false, reason: 'That file was not chosen' }
    let db = null
    let root = null
    try {
      db = getProjectDb()
      root = getProjectRoot()
    } catch {
      // no library open: the file checks only
    }
    return verifyPassport(String(filePath), { db, projectRoot: root })
  })

  ipcMain.handle('passport:progress', (_event, jobId: string) => passportProgress(String(jobId)))
}
