// Prompt 269 (spec Rev 326 PDF-1..PDF-4) - `Save · PDF` (My Figures) and `Save as PDF` (Gallery): one PDF file, one figure per page, from each figure's SVG export,
// printed by the passport report's HTML-to-PDF path (a hidden sandboxed window, JavaScript off, every non-`file:` request cancelled; writeReport.ts). Text stays
// text (Chromium embeds the fonts), lines, shapes, borders and charts stay vector; each crop is the SVG export's picture of it (the 300 dpi PNG's pixels), never
// upsampled. Every figure gets its passport in the library (IR-8) as for every other save; the PDF's Title / Creator / Keywords say what it is (PDF-3).
// Built in a temporary file and renamed into place; nothing is left behind on a failure.
import crypto from 'node:crypto'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type Database from 'better-sqlite3'
import { printHtmlToPdfBuffer } from '../passport/writeReport'
import { preparePassport, type PreparedPassport } from '../passport/writePassport'
import { PASSPORT_LIBRARY_DIR, type ExportLayoutRecord } from '../../shared/passport/passportTypes'
import type { PdfPageSize } from '../../shared/appSettingsTypes'
import type { PassportOutcome } from '../passport/exportWithPassport'
import type { Signer } from '../signing/keyStore'
import { signSidecar } from '../signing/sign'
import { sidecarNameOf } from '../../shared/openblot/signatureTypes'
import {
  PDF_PAGE_TIMEOUT_MS,
  PDF_TOO_LARGE_TEXT,
  buildFigurePdfHtml,
  extractDataImages,
  fontSubstitutions,
  isTooLargeForPage,
  pdfEmbeddedFontFamilies,
  pdfErrorText,
  pdfFontNote,
  pdfPageLayout,
  setPdfInfo,
  svgFontFamilies,
  svgSizeUnits
} from './figurePdfCore'

export interface FigurePdfPage {
  panelId: string
  svg: string // exportPanelToSvg's text, exactly as rendered
  layout: ExportLayoutRecord | null
  failedCropCells: number
  sourceChangedSinceLock: boolean
}

export interface FigurePdfArgs {
  filePath: string
  title: string // PDF Title: the figure (or album) name
  pages: FigurePdfPage[]
  pageSize: PdfPageSize
  background: 'transparent' | 'white'
  appVersion: string
  jobId?: string
  pageTimeoutMs?: number // verify scripts only: a short time limit
  maxPageInches?: number // verify scripts only: the too-large message without a huge figure
  noPassport?: boolean // Prompt 272 (FF-1): the library's Figures folder copy is not a save of its own: no passport is prepared or written
  signer?: Signer | null // Wave 296 OB-S5 (Prompt 298): `<file>.signature.json` beside the PDF and signature.json in each library passport
}

export interface FigurePdfResult {
  outcomes: PassportOutcome[] // one per page, in page order
  fontNotes: string[] // PDF-4: `Font <name> is not on this computer; the PDF uses <name>.`
  pageCount: number
  sizeBytes: number
}

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

export async function writeFiguresPdf(db: Database.Database, projectRoot: string, args: FigurePdfArgs): Promise<FigurePdfResult> {
  if (args.pages.length === 0) throw new Error(pdfErrorText('there is no figure to save'))
  // the page rule first: a figure too large for one page is refused before anything is written
  const laid = args.pages.map((p) => {
    const size = svgSizeUnits(p.svg)
    if (!size) throw new Error(pdfErrorText('the figure could not be drawn'))
    const layout = pdfPageLayout(size.width, size.height, args.pageSize)
    if (isTooLargeForPage(layout, args.maxPageInches)) throw new Error(PDF_TOO_LARGE_TEXT)
    return layout
  })
  const fileName = path.basename(args.filePath)
  // PDF-3: the passports are prepared first (their ids go into Keywords) and finished after the PDF is in place; a passport that cannot be prepared is reported, not fatal
  const prepared: (PreparedPassport | { failed: string })[] = []
  for (const page of args.noPassport ? [] : args.pages) {
    try {
      prepared.push(
        await preparePassport(db, projectRoot, {
          panelId: page.panelId,
          destFolder: path.join(projectRoot, PASSPORT_LIBRARY_DIR),
          baseName: fileName.slice(0, fileName.length - path.extname(fileName).length),
          exportedFileName: fileName,
          format: 'pdf',
          background: args.background,
          layout: page.layout,
          failedCropCells: page.failedCropCells,
          sourceChangedSinceLock: page.sourceChangedSinceLock,
          appVersion: args.appVersion,
          jobId: args.jobId,
          sourcesInLibrary: { libraryRoot: projectRoot },
          ...(args.signer ? { signer: args.signer } : {})
        })
      )
    } catch (error) {
      prepared.push({ failed: reasonOf(error) })
    }
  }
  const abortAll = async (): Promise<void> => {
    for (const p of prepared) if ('abort' in p) await p.abort()
  }
  const work = await fsp.mkdtemp(path.join(os.tmpdir(), 'bs-figure-pdf-'))
  const tempPdf = path.join(path.dirname(args.filePath), `.${fileName}.tmp-${crypto.randomBytes(4).toString('hex')}`)
  let pdf: Uint8Array
  try {
    const pages = []
    for (let i = 0; i < args.pages.length; i++) {
      const extracted = extractDataImages(args.pages[i].svg, (n, ext) => `p${i + 1}-img${n + 1}.${ext}`)
      for (const f of extracted.files) await fsp.writeFile(path.join(work, f.name), f.data)
      pages.push({ svg: extracted.svg, layout: laid[i] })
    }
    const htmlPath = path.join(work, 'figure.html')
    await fsp.writeFile(htmlPath, buildFigurePdfHtml(pages, { title: args.title, background: args.background }), 'utf8')
    let printed: Buffer
    try {
      printed = await printHtmlToPdfBuffer(htmlPath, (args.pageTimeoutMs ?? PDF_PAGE_TIMEOUT_MS) * args.pages.length, {
        printBackground: args.background === 'white',
        preferCSSPageSize: true,
        margins: { top: 0, bottom: 0, left: 0, right: 0 }
      })
    } catch (error) {
      throw new Error(/timed out/.test(reasonOf(error)) ? PDF_TOO_LARGE_TEXT : pdfErrorText(reasonOf(error)), { cause: error })
    }
    const keywords = prepared.map((p) => ('json' in p ? p.json.passportId : '')).filter((id) => id !== '').join(', ')
    pdf = setPdfInfo(new Uint8Array(printed), { title: args.title, creator: `BlotStudio ${args.appVersion}`, keywords })
    await fsp.writeFile(tempPdf, pdf)
    await fsp.rename(tempPdf, args.filePath)
    // a sidecar that cannot be written leaves the PDF as saved (logged, as a passport failure is)
    if (args.signer) {
      try {
        await fsp.writeFile(path.join(path.dirname(args.filePath), sidecarNameOf(fileName)), signSidecar(pdf, args.signer), 'utf8')
      } catch (error) {
        console.warn(`[signing] no signature for ${fileName}: ${reasonOf(error)}`)
      }
    }
  } catch (error) {
    await fsp.rm(tempPdf, { force: true }).catch(() => undefined)
    await abortAll()
    const reason = reasonOf(error)
    throw new Error(reason.startsWith('PDF could not be written') ? reason : pdfErrorText(reason), { cause: error })
  } finally {
    await fsp.rm(work, { recursive: true, force: true }).catch(() => undefined)
  }
  // the fonts Chromium could not find: the requested family is missing among the embedded ones
  const requested = [...new Set(args.pages.flatMap((p) => svgFontFamilies(p.svg)))]
  const fontNotes = fontSubstitutions(requested, pdfEmbeddedFontFamilies(pdf)).map((s) => pdfFontNote(s.requested, s.used))
  const outcomes: PassportOutcome[] = []
  for (let i = 0; i < prepared.length; i++) {
    const p = prepared[i]
    if (!('json' in p)) {
      console.warn(`[passport] not written (${fileName}): ${p.failed}`)
      outcomes.push({ state: 'failed', reason: p.failed })
      continue
    }
    try {
      const result = await p.finalize(args.filePath, undefined, { name: 'figure.svg', data: args.pages[i].svg })
      outcomes.push({ state: 'written', folderName: result.folderName, folderPath: result.folderPath, sizeBytes: result.sizeBytes, replaced: result.replaced, warnings: result.warnings, libraryFolder: `${PASSPORT_LIBRARY_DIR}/${result.folderName}` })
    } catch (error) {
      console.warn(`[passport] not written (${fileName}): ${reasonOf(error)}`)
      outcomes.push({ state: 'failed', reason: reasonOf(error) })
    }
  }
  return { outcomes, fontNotes, pageCount: args.pages.length, sizeBytes: pdf.length }
}
