// IR-8 (Prompt 239, spec Rev 310): the app's exports pass `libraryPassport`: the passport then goes into `<library>/passports/<figure name>/` (one per figure, replaced: Q-5, Prompt 242; sources
// referenced, never copied; no prompt, no switch) and NOTHING is written beside the exported file. Without it (the review package's standard files and the
// older verify scripts) the folder goes beside the file as before. `Get Figure Passport` (writePassportOnly) writes the FULL passport with `source/` copies.
// Prompt 161 (spec 10B, FP-1 / FP-4 / FP-11) - one figure FILE export with its passport. The image is ALWAYS written: a passport that cannot be prepared,
// embedded or finished is reported (`Figure saved; passport not written: <reason>`) and never removes or alters the image file. With the setting off the
// bytes are written exactly as the renderer made them (no metadata, no folder). Electron-free so the verify scripts can drive it.

import fsp from 'node:fs/promises'
import path from 'node:path'
import type Database from 'better-sqlite3'
import fs from 'node:fs'
import { preparePassport, type PreparedPassport, type SourcesInPackage } from './writePassport'
import { collectFigureFacts } from './collectFacts'
import { buildPassport, legendFileText, localIsoWithOffset } from '../../shared/passport/buildPassport'
import { embedPassportInPng, embedPassportInSvg, setPngDensity } from '../../shared/passport/embedCodecs'
import { embedPassportInTiff } from '../../shared/passport/tiffPassport'
import { figurePngToTiff } from '../export/figureTiff'
import { safeFileName } from '../../shared/galleryFileNames'
import { signPng, signSidecar, signSvg } from '../signing/sign'
import type { Signer } from '../signing/keyStore'
import { sidecarNameOf } from '../../shared/openblot/signatureTypes'
import { PASSPORT_JSON_NAME, PASSPORT_LIBRARY_DIR, type ExportLayoutRecord, type PassportFormat, type PassportJson, type PassportPanel } from '../../shared/passport/passportTypes'

export type PassportOutcome =
  | { state: 'off' }
  // folderPath: where the folder is (main only; the IPC turns it into the report path); libraryFolder: `passports/<folder>` for a library copy (the toast says where)
  | { state: 'written'; folderName: string; folderPath: string; sizeBytes: number; replaced: boolean; warnings: string[]; libraryFolder?: string }
  | { state: 'failed'; reason: string }

export interface FigureExportArgs {
  panelId: string
  filePath: string // absolute; chosen in the save dialog, or a free name in a picked folder
  format: PassportFormat
  data: Uint8Array | string // PNG bytes / SVG text, exactly as rendered (for 'tiff': the PNG bytes, re-encoded here, FA-1)
  layout: ExportLayoutRecord | null
  failedCropCells: number
  sourceChangedSinceLock: boolean
  background: 'transparent' | 'white'
  appVersion: string
  passportOn: boolean
  jobId?: string
  failAt?: 'finalize' | 'swap' // verify scripts only ('swap': Q-5, after the old library passport was moved aside)
  pdfTimeoutMs?: number // verify scripts only (Prompt 163): force the PDF timeout path
  sourcesInPackage?: SourcesInPackage // Prompt 166: the passport of a review package's standard file (sources hashed in place)
  libraryPassport?: true // IR-8 (Prompt 239): the passport goes into `<projectRoot>/passports/` (every export of the app passes it)
  // Wave 296 OB-S5 (Prompt 298): `Sign everything I export` on and a key: PNG / SVG carry a signature, a TIFF gets `<file>.signature.json`, the library passport folder
  // its signature.json. Absent / null: the bytes are exactly as before.
  signer?: Signer | null
}

// IR-8: a failed passport is logged in main as well as shown in the toast
function logPassportFailure(where: string, reason: string): void {
  console.warn(`[passport] not written (${where}): ${reason}`)
}

// The figure picture the library copy keeps for its readable report (its exported file is somewhere else, or on the clipboard).
function figurePictureOf(format: PassportFormat | null, data: Uint8Array | string): { name: string; data: Uint8Array | string } | undefined {
  if (format === 'svg' && typeof data === 'string') return { name: 'figure.svg', data }
  if (typeof data !== 'string') return { name: 'figure.png', data }
  return undefined
}

const libraryFolderOf = (name: string): string => `${PASSPORT_LIBRARY_DIR}/${name}`

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

async function writeImage(filePath: string, data: Uint8Array | string): Promise<void> {
  await fsp.writeFile(filePath, typeof data === 'string' ? data : Buffer.from(data.buffer, data.byteOffset, data.byteLength), typeof data === 'string' ? 'utf8' : undefined)
}

// OB-S5: the signature is the last step before the file is written (PNG / SVG inside the file; a TIFF beside it, after it is written). No signer: untouched.
function signedImage(format: PassportFormat, data: Uint8Array | string, passportId: string | null, signer: Signer | null | undefined): Uint8Array | string {
  if (!signer) return data
  try {
    if (format === 'svg' && typeof data === 'string') return signSvg(data, passportId, signer)
    if (format === 'png' && typeof data !== 'string') return signPng(data, passportId, signer)
  } catch (error) {
    console.warn(`[signing] the file is saved unsigned: ${reasonOf(error)}`) // a key that cannot be read never stops an export
  }
  return data
}
async function writeSidecarIfSigned(format: PassportFormat, filePath: string, data: Uint8Array | string, signer: Signer | null | undefined): Promise<void> {
  if (!signer || format !== 'tiff' || typeof data === 'string') return
  try {
    await fsp.writeFile(sidecarPathOf(filePath), signSidecar(data, signer), 'utf8')
  } catch (error) {
    console.warn(`[signing] no signature for ${path.basename(filePath)}: ${reasonOf(error)}`)
  }
}
export const sidecarPathOf = (filePath: string): string => path.join(path.dirname(filePath), sidecarNameOf(path.basename(filePath)))
const writeSignedImage = async (args: FigureExportArgs, data: Uint8Array | string, passportId: string | null): Promise<void> => {
  const out = signedImage(args.format, data, passportId, args.signer)
  await writeImage(args.filePath, out)
  await writeSidecarIfSigned(args.format, args.filePath, out, args.signer)
}

export async function writeFigureExport(db: Database.Database, projectRoot: string, args: FigureExportArgs): Promise<PassportOutcome> {
  // FA-1 (Prompt 175): a TIFF is the figure PNG re-encoded (same pixels); everything after this treats it like any other exported file
  const png = args.format === 'tiff' && typeof args.data !== 'string' ? args.data : null
  // Prompt 192 (PD-1): a figure PNG carries its 300 dpi (a pHYs chunk; the pixels are not touched). Every figure PNG file passes here (Save to library, Save to another folder, Gallery Save to folder,
  // the review package); the clipboard copy does not, and a TIFF / SVG is left as it was.
  const image: Uint8Array | string = png ? new Uint8Array(await figurePngToTiff(png)) : typeof args.data !== 'string' && args.format === 'png' ? setPngDensity(args.data) : args.data
  if (!args.passportOn) {
    await writeSignedImage(args, image, null)
    return { state: 'off' }
  }
  const fileName = path.basename(args.filePath)
  const inLibrary = args.libraryPassport === true && !args.sourcesInPackage
  let prepared: PreparedPassport
  try {
    prepared = await preparePassport(db, projectRoot, {
      panelId: args.panelId,
      destFolder: inLibrary ? path.join(projectRoot, PASSPORT_LIBRARY_DIR) : path.dirname(args.filePath),
      baseName: fileName.slice(0, fileName.length - path.extname(fileName).length),
      exportedFileName: fileName,
      format: args.format,
      background: args.background,
      layout: args.layout,
      failedCropCells: args.failedCropCells,
      sourceChangedSinceLock: args.sourceChangedSinceLock,
      appVersion: args.appVersion,
      jobId: args.jobId,
      failAt: args.failAt,
      pdfTimeoutMs: args.pdfTimeoutMs,
      sourcesInPackage: args.sourcesInPackage,
      ...(inLibrary ? { sourcesInLibrary: { libraryRoot: projectRoot } } : {}),
      ...(args.signer && inLibrary ? { signer: args.signer } : {})
    })
  } catch (error) {
    await writeSignedImage(args, image, null)
    logPassportFailure(fileName, reasonOf(error))
    return { state: 'failed', reason: reasonOf(error) }
  }
  let embedded: Uint8Array | string
  try {
    embedded = typeof image === 'string' ? embedPassportInSvg(image, prepared.embeddedText) : png ? embedPassportInTiff(image, prepared.embeddedText) : embedPassportInPng(image, prepared.embeddedText)
  } catch (error) {
    await prepared.abort()
    await writeSignedImage(args, image, null)
    logPassportFailure(fileName, reasonOf(error))
    return { state: 'failed', reason: reasonOf(error) }
  }
  try {
    await writeSignedImage(args, embedded, prepared.json.passportId)
  } catch (error) {
    await prepared.abort()
    throw error // the export itself failed, exactly as before this prompt
  }
  try {
    // the library copy keeps its own picture of the figure (a TIFF: the PNG of the same pixels); beside the file a TIFF keeps its preview as before
    const result = inLibrary ? await prepared.finalize(args.filePath, undefined, figurePictureOf(args.format === 'tiff' ? 'png' : args.format, png ?? image)) : await prepared.finalize(args.filePath, png ?? undefined)
    return { state: 'written', folderName: result.folderName, folderPath: result.folderPath, sizeBytes: result.sizeBytes, replaced: result.replaced, warnings: result.warnings, ...(inLibrary ? { libraryFolder: libraryFolderOf(result.folderName) } : {}) }
  } catch (error) {
    logPassportFailure(fileName, reasonOf(error))
    return { state: 'failed', reason: reasonOf(error) }
  }
}

// IR-8 (Prompt 239): the library copy of a passport for an export that writes no file the passport can sit beside: Copy (the clipboard) and a review package's
// standard PNG (`exportedFilePath` = that file, hashed; the package keeps its own passport, unchanged). Never throws: a failure is the outcome.
export async function writeLibraryPassport(
  db: Database.Database,
  projectRoot: string,
  args: {
    panelId: string
    format: PassportFormat
    data: Uint8Array | string // the picture that was copied / packed (PNG bytes or SVG text): kept as the report's figure picture
    exportedFilePath: string | null
    exportedTo: 'clipboard' | 'review-package'
    layout: ExportLayoutRecord | null
    failedCropCells: number
    sourceChangedSinceLock: boolean
    background: 'transparent' | 'white'
    appVersion: string
    jobId?: string
    signer?: Signer | null // OB-S5 (Prompt 298): the library copy gets its signature.json
  }
): Promise<PassportOutcome> {
  try {
    const nameRow = db.prepare('SELECT name FROM filesystem_items WHERE id = ?').get(args.panelId) as { name: string } | undefined
    const prepared = await preparePassport(db, projectRoot, {
      panelId: args.panelId,
      destFolder: path.join(projectRoot, PASSPORT_LIBRARY_DIR),
      baseName: safeFileName(nameRow?.name ?? 'figure'),
      exportedFileName: args.exportedFilePath ? path.basename(args.exportedFilePath) : null,
      format: args.format,
      background: args.background,
      layout: args.layout,
      failedCropCells: args.failedCropCells,
      sourceChangedSinceLock: args.sourceChangedSinceLock,
      appVersion: args.appVersion,
      jobId: args.jobId,
      sourcesInLibrary: { libraryRoot: projectRoot },
      exportedTo: args.exportedTo,
      ...(args.signer ? { signer: args.signer } : {})
    })
    const result = await prepared.finalize(args.exportedFilePath, undefined, figurePictureOf(args.format, args.data))
    return { state: 'written', folderName: result.folderName, folderPath: result.folderPath, sizeBytes: result.sizeBytes, replaced: result.replaced, warnings: result.warnings, libraryFolder: libraryFolderOf(result.folderName) }
  } catch (error) {
    logPassportFailure(args.exportedTo, reasonOf(error))
    return { state: 'failed', reason: reasonOf(error) }
  }
}

// ---------------------------------------------------------------- IR-8: does a full passport match the latest library copy of the same figure?
// The facts that make a figure what it is, per panel: the cell, the source, the crop geometry, the display numbers and the crop pixels. Times, ids, report
// files, the export format and the source copies are not part of it.
function panelFingerprint(p: PassportPanel): string {
  return JSON.stringify([p.panel, p.cellId, p.image.id, p.image.contentHash, p.orientation.code, p.crop.frame, p.crop.frameHeightPx, p.crop.fromLockSnapshot, p.display.min, p.display.max, p.display.gamma, p.display.inverted, p.cropPixels?.sha256 ?? null, p.label, p.mwValuesShownKda, ...(p.mwValuesShownUnits ? [p.mwValuesShownUnits] : [])])
}
export function figureFingerprint(json: PassportJson): string {
  return JSON.stringify([json.figure.id, json.figure.name, json.figure.lockedAt, json.panels.map(panelFingerprint)])
}

// The newest library copy (`<library>/passports/*/passport.json`) of `figureId`, read only.
export function latestLibraryCopy(projectRoot: string, figureId: string): { folderName: string; json: PassportJson } | null {
  const dir = path.join(projectRoot, PASSPORT_LIBRARY_DIR)
  let entries: string[]
  try {
    entries = fs.readdirSync(dir).filter((e) => !e.startsWith('.'))
  } catch {
    return null
  }
  let best: { folderName: string; json: PassportJson; at: number } | null = null
  for (const entry of entries) {
    try {
      const json = JSON.parse(fs.readFileSync(path.join(dir, entry, PASSPORT_JSON_NAME), 'utf8')) as PassportJson
      if (json?.figure?.id !== figureId || !Array.isArray(json.panels)) continue
      const at = Date.parse(json.exportedAt)
      if (!Number.isFinite(at)) continue
      if (!best || at > best.at) best = { folderName: entry, json, at }
    } catch {
      // not a passport folder
    }
  }
  return best ? { folderName: best.folderName, json: best.json } : null
}

// When the figure has not been edited since its last library copy and its facts are the same, the copy it matches (IR-8 DEFAULT: a line in passport.json).
function matchingLibraryCopy(db: Database.Database, projectRoot: string, json: PassportJson): PassportJson['libraryCopy'] | undefined {
  const latest = latestLibraryCopy(projectRoot, json.figure.id)
  if (!latest) return undefined
  const edited = db.prepare('SELECT last_edited_at FROM filesystem_items WHERE id = ?').get(json.figure.id) as { last_edited_at: string | null } | undefined
  const editedAt = edited?.last_edited_at ? Date.parse(edited.last_edited_at) : NaN
  if (Number.isFinite(editedAt) && editedAt > Date.parse(latest.json.exportedAt)) return undefined
  if (figureFingerprint(latest.json) !== figureFingerprint(json)) return undefined
  return { folder: libraryFolderOf(latest.folderName), passportId: latest.json.passportId, exportedAt: latest.json.exportedAt }
}

// `Get Figure Passport` (IR-8, was `Save Figure Passport only`): the FULL passport of the figure as it is now (passport.json / html / pdf AND `source/` copies,
// FP-7), no image file (`exportedFile` = null), into a folder the user chose; `libraryCopy` names the library copy it matches when the figure has not changed.
export async function writePassportOnly(
  db: Database.Database,
  projectRoot: string,
  args: { panelId: string; folder: string; layout: ExportLayoutRecord | null; failedCropCells: number; sourceChangedSinceLock: boolean; appVersion: string; jobId?: string; signer?: Signer | null }
): Promise<PassportOutcome> {
  const nameRow = db.prepare('SELECT name FROM filesystem_items WHERE id = ?').get(args.panelId) as { name: string } | undefined
  try {
    const prepared = await preparePassport(db, projectRoot, {
      panelId: args.panelId,
      destFolder: args.folder,
      baseName: safeFileName(nameRow?.name ?? 'figure'),
      exportedFileName: null,
      format: null,
      background: null,
      layout: args.layout,
      failedCropCells: args.failedCropCells,
      sourceChangedSinceLock: args.sourceChangedSinceLock,
      appVersion: args.appVersion,
      jobId: args.jobId,
      ...(args.signer ? { signer: args.signer } : {}) // OB-S5 (Prompt 298): Get Figure Passport's folder gets its signature.json
    })
    const match = matchingLibraryCopy(db, projectRoot, prepared.json)
    if (match) prepared.json.libraryCopy = match
    const result = await prepared.finalize(null)
    return { state: 'written', folderName: result.folderName, folderPath: result.folderPath, sizeBytes: result.sizeBytes, replaced: result.replaced, warnings: result.warnings }
  } catch (error) {
    logPassportFailure('Get Figure Passport', reasonOf(error))
    return { state: 'failed', reason: reasonOf(error) }
  }
}

// `Copy legend text`: the FP-6 text of the figure as it is now (facts only; no pixels read, nothing copied or written).
export async function figureLegendText(db: Database.Database, projectRoot: string, panelId: string, layout: ExportLayoutRecord | null, appVersion: string): Promise<string> {
  return legendFileText(await figureLegendPassport(db, projectRoot, panelId, layout, appVersion))
}

// Prompt 300: the legend-only passport itself (no crop hashing, no file written): the deposit dialog reads its legend, proteins and antibodies
export async function figureLegendPassport(db: Database.Database, projectRoot: string, panelId: string, layout: ExportLayoutRecord | null, appVersion: string): Promise<PassportJson> {
  const facts = await collectFigureFacts(db, projectRoot, panelId, { layout, hashCrops: false })
  const json = buildPassport({
    passportId: 'legend-only',
    appVersion,
    exportedAt: localIsoWithOffset(new Date()),
    figure: { ...facts.figure, sourceChangedSinceLock: false },
    format: null,
    background: null,
    failedCropCells: 0,
    exportedFileName: null,
    layout,
    cells: facts.cells,
    images: facts.images,
    cropFacts: facts.cropFacts,
    sources: facts.sources.map((s, i) => ({
      index: i + 1,
      imageId: s.imageId,
      originalFileName: s.originalFileName,
      status: s.storedPath ? 'matches' : 'missing',
      statusNote: null,
      contentHash: s.contentHash,
      contentHashKind: s.kind,
      channelIndex: s.channelIndex,
      file: null,
      companions: [],
      cropsPicture: null
    }))
  })
  return json
}
