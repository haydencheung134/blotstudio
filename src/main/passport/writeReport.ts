// Prompt 163 (spec 10B, FP-9) - `passport.html` + `passport.pdf`. The HTML comes from the pure generator (shared/passport/reportHtml.ts); the PDF is printed
// from that SAME file, loaded by `file://` from the passport's temporary folder so its relative images (`../<figure>`, `source/...`) resolve. The printing
// window is hidden, sandboxed, without node integration, with JavaScript OFF, in its own in-memory session that refuses every request that is not `file:`
// (no network). A4 portrait, 12 mm margins, backgrounds on. Timeout 30 s; the window is always destroyed.
import { BrowserWindow, session } from 'electron'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildPassportHtml, PASSPORT_HTML_NAME, PASSPORT_PDF_NAME } from '../../shared/passport/reportHtml'
import type { PassportJson } from '../../shared/passport/passportTypes'

export const PDF_TIMEOUT_MS = 30_000
const MARGIN_INCHES = 12 / 25.4
const PARTITION = 'passport-report' // no `persist:` prefix = in memory only

let sessionReady = false
function reportSession(): Electron.Session {
  const s = session.fromPartition(PARTITION)
  if (!sessionReady) {
    s.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !details.url.startsWith('file:') }))
    s.setPermissionRequestHandler((_wc, _permission, callback) => callback(false))
    sessionReady = true
  }
  return s
}

export async function printHtmlToPdf(htmlPath: string, pdfPath: string, timeoutMs = PDF_TIMEOUT_MS): Promise<void> {
  const pdf = await printHtmlToPdfBuffer(htmlPath, timeoutMs, { pageSize: 'A4', landscape: false, printBackground: true, margins: { top: MARGIN_INCHES, bottom: MARGIN_INCHES, left: MARGIN_INCHES, right: MARGIN_INCHES } })
  await fsp.writeFile(pdfPath, pdf)
}

// Prompt 269 (PDF-2): the same hidden, sandboxed, file-only window, with the caller's print options (the figure PDF: CSS page sizes, no margins). Returns the bytes.
export async function printHtmlToPdfBuffer(htmlPath: string, timeoutMs: number, printOptions: Electron.PrintToPDFOptions): Promise<Buffer> {
  const win = new BrowserWindow({
    show: false,
    width: 900,
    height: 1200,
    webPreferences: { sandbox: true, nodeIntegration: false, contextIsolation: true, javascript: false, webSecurity: true, session: reportSession(), spellcheck: false }
  })
  win.setMenuBarVisibility(false) // Prompt 195 (KB-1): no menu bar on any window the app makes
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  let timer: NodeJS.Timeout | undefined
  try {
    const job = (async (): Promise<Buffer> => {
      await win.loadURL(pathToFileURL(htmlPath).href)
      return win.webContents.printToPDF(printOptions)
    })()
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`timed out after ${Math.round(timeoutMs / 1000)} s`)), timeoutMs)
    })
    job.catch(() => undefined) // a late failure after the timeout is not an unhandled rejection
    return await Promise.race([job, timeout])
  } finally {
    if (timer) clearTimeout(timer)
    if (!win.isDestroyed()) win.destroy()
  }
}

// Writes the report into `folder` (the passport's temporary folder). Returns the files written and a warning for a PDF that could not be printed; the HTML
// failing to write is an error (the caller's passport then fails like any other write).
export async function writePassportReport(folder: string, json: PassportJson, options: { pdfTimeoutMs?: number } = {}): Promise<{ reportFiles: string[]; warning: string | null }> {
  const htmlPath = path.join(folder, PASSPORT_HTML_NAME)
  await fsp.writeFile(htmlPath, buildPassportHtml(json), 'utf8')
  try {
    await printHtmlToPdf(htmlPath, path.join(folder, PASSPORT_PDF_NAME), options.pdfTimeoutMs ?? PDF_TIMEOUT_MS)
    return { reportFiles: [PASSPORT_HTML_NAME, PASSPORT_PDF_NAME], warning: null }
  } catch (error) {
    await fsp.rm(path.join(folder, PASSPORT_PDF_NAME), { force: true }).catch(() => undefined)
    return { reportFiles: [PASSPORT_HTML_NAME], warning: `PDF not written: ${error instanceof Error ? error.message : String(error)}` }
  }
}
