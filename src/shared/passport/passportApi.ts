// Prompt 161 (spec 10B) - the renderer's Figure Passport IPC surface. The renderer renders the figure as before and hands the bytes + what it measured to
// main, which writes the image (with the embedded copy when the setting is on) and then the passport folder. Copy as (clipboard) never comes here.

import type { ExportLayoutRecord, PassportFormat } from './passportTypes'
import type { PassportVerifyOutcome } from './verifyTypes'

export type PassportOutcomeDto =
  | { state: 'off' }
  // UI-31: reportPath = the readable report (PDF, else HTML) of a My Figures export. IR-8 (Prompt 239): libraryFolder = `passports/<folder>` when the passport is the library copy
  // Prompt 307 (FP-1): passportFolder = the passport folder's full path, for the toast's `Show passport` (main accepts only a folder it wrote this session)
  | { state: 'written'; folderName: string; sizeBytes: number; replaced: boolean; warnings: string[]; reportPath?: string; libraryFolder?: string; passportFolder?: string }
  | { state: 'failed'; reason: string }

export interface FigureFileExportRequest {
  jobId: string
  panelId: string
  format: PassportFormat
  data: ArrayBuffer | string // PNG bytes / SVG text, exactly as rendered
  layout: ExportLayoutRecord
  failedCropCells: number
  sourceChangedSinceLock: boolean
  background?: 'transparent' | 'white' // BG-2 (Prompt 268): the figure PNG's background as drawn (a PNG only; absent = white, SVG and TIFF ignore it)
}

// Prompt 269 (PDF-1): one PDF of one or more figures (one per page, in this order). `library` = `<library>/Exports/<name>/<name>.pdf`; `file` = a path from export:showSaveDialog.
export interface FigurePdfRequest {
  jobId: string
  title: string
  target: 'file' | 'library'
  filePath?: string
  figureName?: string
  pages: { panelId: string; svg: string; layout: ExportLayoutRecord; failedCropCells: number; sourceChangedSinceLock: boolean }[]
}
export interface FigurePdfResultDto {
  filePath: string
  shortPath: string | null // `Exports/<name>/<name>.pdf` for a library save
  outcomes: PassportOutcomeDto[] // one passport per page
  fontNotes: string[]
  pageCount: number
}

export interface PassportProgressDto {
  phase: string
  done: number
  total: number
}

export interface PassportApi {
  // My Figures `Export ▾`: writes the file at `filePath` (from export:showSaveDialog) and, when the setting is on, its passport.
  writeFigureFile(request: FigureFileExportRequest & { filePath: string }): Promise<PassportOutcomeDto>
  // Prompt 188 (FN-3) `Finish ▾` > `Save to library`: no dialog; main writes `<library>/Exports/<name>/<name>.<ext>` (+ the passport folder) and returns where, in full and short (`Exports/<name>/<name>.<ext>`).
  writeFigureInLibrary(request: FigureFileExportRequest & { figureName: string }): Promise<{ filePath: string; shortPath: string; outcome: PassportOutcomeDto }>
  // Prompt 269 (PDF-1): `Save · PDF` and the Gallery's `Save as PDF`; throws `PDF could not be written: ...` (PDF-4)
  writeFigurePdf(request: FigurePdfRequest): Promise<FigurePdfResultDto>
  // Gallery `Save to folder`: a never-overwriting free name in a folder picked this session; returns the name used.
  writeFigureInFolder(request: FigureFileExportRequest & { folder: string; fileName: string }): Promise<{ fileName: string; passport: PassportOutcomeDto }>
  // IR-8 (Prompt 239) Copy: the library copy of the passport of the figure just copied (`off` in an open review package)
  writeForCopy(request: FigureFileExportRequest): Promise<PassportOutcomeDto>
  // `Get Figure Passport` (IR-8): asks for a folder; writes the FULL passport (with `source/` copies); null = cancelled.
  exportPassportOnly(request: { jobId: string; panelId: string; layout: ExportLayoutRecord; failedCropCells: number; sourceChangedSinceLock: boolean }): Promise<PassportOutcomeDto | null>
  // `Copy legend text`: puts the FP-6 text on the clipboard (no file).
  copyLegendText(panelId: string, layout: ExportLayoutRecord | null): Promise<void>
  progress(jobId: string): Promise<PassportProgressDto | null>
  // Prompt 165 (FP-10) `Verify passport`: the picker (an exported PNG / SVG / TIFF or a passport.json; null = cancelled), then the read-only check of that path
  pickVerifyInput(): Promise<string | null>
  verify(filePath: string): Promise<PassportVerifyOutcome>
  // UI-31 (Prompt 173) - the export toast's buttons. Both accept only a path this session exported / wrote (main keeps the list).
  showExportedFile(filePath: string): Promise<void> // Explorer / Finder with the file selected
  openReport(reportPath: string): Promise<string> // the readable passport report with the default app; '' = opened, else the reason it could not be
  showPassportFolder(folder: string): Promise<string> // Prompt 307 (FP-1) `Show passport`: File Explorer on a passport folder this session wrote; '' = shown, else the reason
  // Prompt 243 (IR-11) Settings `Save offline verifier`: the save dialog, then the page written there; null = cancelled
  saveOfflineVerifier(): Promise<{ ok: true; filePath: string } | { ok: false; reason: string } | null>
}
