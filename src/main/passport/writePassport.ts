// Prompt 161 (spec 10B, FP-2 / FP-7 / FP-8 / FP-11) - writing a Figure Passport folder.
//   1. prepare: collect the facts (one read), make a TEMPORARY sibling folder, copy every distinct source original into `source/` (streamed, hashed while it
//      copies), hash each crop's native pixels, build the JSON. The embedded copy (FP-4) is available from here, BEFORE the image file is written.
//   2. the caller writes the image file (with the embedded copy).
//   3. finalize: the marked-up `_crops.png` pictures, the exported file's SHA-256 + size, passport.json, legend.txt, then ONE rename of the temporary folder into
//      place (replacing an older passport of the SAME figure only; otherwise ` (2)`, ` (3)`...). Any failure removes the temporary folder: never a half folder.
// Nothing here touches the library database (read-only) or the exported image file.

import { signPassportFolder } from '../signing/sign'
import type { Signer } from '../signing/keyStore'
import crypto from 'node:crypto'
import { sharedFromOf } from '../share/sharedFrom'
import { passportSharedFrom } from '../../shared/passport/passportTypes'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import sharp from 'sharp'
import type Database from 'better-sqlite3'
import { collectFigureFacts, type FigureFacts, type SourceFileFacts } from './collectFacts'
import { writePassportReport } from './writeReport'
import { displayBitmapCached } from '../display/displayEngine'
import { getImage } from '../db/imageRepository'
import { sha256Stream } from '../import/hash'
import { channelKeyHash } from '../import/formats/channelIndex'
import { safeFileName } from '../../shared/galleryFileNames'
import { buildPassport, embeddedCopy, legendFileText, localIsoWithOffset, passportJsonText } from '../../shared/passport/buildPassport'
import { PASSPORT_CROPS_DIR, PASSPORT_JSON_NAME, PASSPORT_LEGEND_NAME, PASSPORT_SOURCE_DIR, PASSPORT_TIFF_PREVIEW_NAME, type ExportLayoutRecord, type PassportFormat, type PassportJson, type PassportSource } from '../../shared/passport/passportTypes'
import { nativePath } from '../storage/longPath'

// ---------------------------------------------------------------- progress (polled by the renderer's progress toast)
export interface PassportProgress {
  phase: string
  done: number
  total: number
}
const progressByJob = new Map<string, PassportProgress>()
export function passportProgress(jobId: string): PassportProgress | null {
  return progressByJob.get(jobId) ?? null
}
function setProgress(jobId: string | undefined, p: PassportProgress | null): void {
  if (!jobId) return
  if (p === null) progressByJob.delete(jobId)
  else progressByJob.set(jobId, p)
}

// ---------------------------------------------------------------- folder naming (FP-2)
export function passportFolderName(base: string, n: number): string {
  return n === 1 ? `${base} passport` : `${base} passport (${n})`
}

function figureIdInFolder(dir: string): string | null {
  try {
    const json = JSON.parse(fs.readFileSync(path.join(dir, PASSPORT_JSON_NAME), 'utf8')) as { figure?: { id?: unknown } }
    return typeof json.figure?.id === 'string' ? json.figure.id : null
  } catch {
    return null
  }
}

// The folder this export goes to: the first free `<base> passport[ (n)]`, or an existing one that holds a passport of the SAME figure (replaced).
export function choosePassportFolder(destFolder: string, base: string, figureId: string): { name: string; replace: boolean } {
  for (let n = 1; ; n++) {
    const name = passportFolderName(base, n)
    const full = path.join(destFolder, name)
    if (!fs.existsSync(full)) return { name, replace: false }
    if (fs.statSync(full).isDirectory() && figureIdInFolder(full) === figureId) return { name, replace: true }
  }
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await fsp.rename(from, to)
      return
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (attempt >= 4 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw error
      await sleep(100 * (attempt + 1)) // Windows: an indexer / antivirus may hold a handle for a moment
    }
  }
}

async function folderSize(dir: string): Promise<number> {
  let total = 0
  for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name)
    total += entry.isDirectory() ? await folderSize(p) : (await fsp.stat(p)).size
  }
  return total
}

// ---------------------------------------------------------------- source copies (FP-7)
async function copyAndHash(src: string, dest: string, onBytes: (n: number) => void): Promise<{ sha256: string; size: number }> {
  const hash = crypto.createHash('sha256')
  let size = 0
  const tap = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      hash.update(chunk)
      size += chunk.length
      onBytes(chunk.length)
      cb(null, chunk)
    }
  })
  await pipeline(fs.createReadStream(src), tap, fs.createWriteStream(dest, { flags: 'wx' }))
  return { sha256: hash.digest('hex'), size }
}

const nn = (i: number): string => String(i).padStart(2, '0')
const stemOf = (name: string): string => {
  const ext = path.extname(name)
  return ext ? name.slice(0, -ext.length) : name
}

// Prompt 166 (RP-3): a passport inside a review package does NOT copy its sources - the originals are already in the package's `library/`. Each source is hashed
// in place; `file.fileName` is the path from the passport folder (`standard/<name> passport/`) to that original, and `packagePath` its path in the package.
export interface SourcesInPackage {
  libraryRoot: string // the package's library folder on disk
  packageLibraryDir: string // its path inside the package (`library`)
  fromPassportFolder: string // the package root seen from a passport folder (`../..`)
}

// IR-8 (Prompt 239): the LIBRARY copy of a passport (`<library>/passports/<folder>/`) does not copy its sources either: each is the library's own original, hashed in
// place; `file.fileName` is the path from the passport folder (`../../assets/originals/...`) and `libraryPath` its path inside the library.
export interface SourcesInLibrary {
  libraryRoot: string
}
const FROM_LIBRARY_PASSPORT_FOLDER = '../..'

// Q-5 (Prompt 242, Rev 312; IR-8 amended): ONE library passport per figure, `<library>/passports/<figure name>/` (no date). The figure is recognised by the
// figure id in a folder's passport.json, never by the name: the folder of the same figure is replaced; another figure with the same name gets ` (2)`, ` (3)`...
// Every other folder of the same figure (an older name after a rename, wave 236's dated `<name> <YYYY-MM-DD HHMMSS>` folders) is removed once the new one is in
// place; folders of other figures (deleted ones too) and anything else in `passports/` are left alone. No Recycle Bin (the user asked for a plain overwrite).
export function libraryPassportFolderBase(figureName: string): string {
  return safeFileName(figureName, 'figure')
}

// The folders in `passports/` that hold a passport of `figureId` (hidden temp / aside folders excluded).
export function libraryFoldersOfFigure(passportsDir: string, figureId: string): string[] {
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(passportsDir, { withFileTypes: true })
  } catch {
    return []
  }
  return entries.filter((e) => e.isDirectory() && !e.name.startsWith('.') && figureIdInFolder(path.join(passportsDir, e.name)) === figureId).map((e) => e.name)
}

// Where the figure's library passport goes: `<name>` or the first ` (n)` that is free or already holds this figure (replaced), plus the figure's other folders.
export function chooseLibraryPassportFolder(passportsDir: string, figureName: string, figureId: string): { name: string; replace: boolean; others: string[] } {
  const base = libraryPassportFolderBase(figureName)
  const mine = libraryFoldersOfFigure(passportsDir, figureId)
  for (let n = 1; ; n++) {
    const name = n === 1 ? base : `${base} (${n})`
    const full = path.join(passportsDir, name)
    if (!fs.existsSync(full)) return { name, replace: false, others: mine }
    if (mine.includes(name)) return { name, replace: true, others: mine.filter((m) => m !== name) }
  }
}

// One into-place step at a time per figure (Copy writes its library copy without waiting, so two can overlap).
const swapQueue = new Map<string, Promise<unknown>>()
function oneAtATime<T>(key: string, run: () => Promise<T>): Promise<T> {
  const before = swapQueue.get(key) ?? Promise.resolve()
  const next = before.then(run, run)
  const tail = next.catch(() => undefined)
  swapQueue.set(key, tail)
  void tail.then(() => {
    if (swapQueue.get(key) === tail) swapQueue.delete(key)
  })
  return next
}

async function hashInPlace(p: string, onBytes: (n: number) => void): Promise<{ sha256: string; size: number }> {
  const size = (await fsp.stat(p)).size
  const sha256 = await sha256Stream(p)
  onBytes(size)
  return { sha256, size }
}

async function copySources(tempDir: string, sources: SourceFileFacts[], jobId: string | undefined, inPackage?: SourcesInPackage, inLibrary?: SourcesInLibrary): Promise<Array<Omit<PassportSource, 'panels'>>> {
  const sizes = await Promise.all(sources.flatMap((s) => [s.storedPath, ...s.companionPaths]).map(async (p) => (p ? (await fsp.stat(p)).size : 0)))
  const total = sizes.reduce((a, b) => a + b, 0)
  let done = 0
  const tick = (n: number): void => {
    done += n
    setProgress(jobId, { phase: inPackage || inLibrary ? 'Hashing source files' : 'Copying source files', done, total })
  }
  const out: Array<Omit<PassportSource, 'panels'>> = []
  for (let i = 0; i < sources.length; i++) {
    const s = sources[i]
    const index = i + 1
    const stem = safeFileName(stemOf(s.originalFileName), `image${nn(index)}`)
    const base: Omit<PassportSource, 'panels'> = {
      index,
      imageId: s.imageId,
      originalFileName: s.originalFileName,
      status: 'missing',
      statusNote: 'The original file is missing from the library.',
      contentHash: s.contentHash,
      contentHashKind: s.kind,
      channelIndex: s.channelIndex,
      file: null,
      companions: [],
      cropsPicture: null
    }
    if (!s.storedPath) {
      out.push(base)
      continue
    }
    // the copy is named after the original file; an SVG import's stored bytes are the PNG drawn from it
    const ext = s.kind === 'svg-source' ? '.png' : path.extname(s.storedPath).toLowerCase() || path.extname(s.originalFileName)
    const packagePathOf = (p: string): string => `${inPackage!.packageLibraryDir}/${path.relative(inPackage!.libraryRoot, p).split(path.sep).join('/')}`
    const libraryPathOf = (p: string): string => path.relative(inLibrary!.libraryRoot, p).split(path.sep).join('/')
    const inPlace = inPackage !== undefined || inLibrary !== undefined
    const referenceOf = (p: string): string => (inPackage ? `${inPackage.fromPassportFolder}/${packagePathOf(p)}` : `${FROM_LIBRARY_PASSPORT_FOLDER}/${libraryPathOf(p)}`)
    const fileName = inPlace ? referenceOf(s.storedPath) : `${PASSPORT_SOURCE_DIR}/${nn(index)}_${stem}${ext}`
    const copied = inPlace ? await hashInPlace(s.storedPath, tick) : await copyAndHash(s.storedPath, path.join(tempDir, fileName), tick)
    const companions = []
    for (const c of s.companionPaths) {
      const cName = inPlace ? referenceOf(c) : `${PASSPORT_SOURCE_DIR}/${nn(index)}_${stem}${path.extname(c).toLowerCase()}`
      const cc = inPlace ? await hashInPlace(c, tick) : await copyAndHash(c, path.join(tempDir, cName), tick)
      companions.push({ fileName: cName, sizeBytes: cc.size, sha256: cc.sha256 })
    }
    let status: PassportSource['status']
    let statusNote: string | null = null
    if (s.kind === 'file') {
      status = copied.sha256 === s.contentHash ? 'matches' : 'differs'
      if (status === 'differs') statusNote = 'The copied file does not match the SHA-256 the library recorded at import.'
    } else if (s.kind === 'container-channel') {
      status = channelKeyHash(copied.sha256, s.channelIndex ?? 0) === s.contentHash ? 'matches' : 'differs'
      statusNote = `One channel (index ${s.channelIndex}) of a multi-channel file: the library key is SHA-256("<file sha256>:${s.channelIndex}").`
    } else {
      status = 'not-checkable'
      statusNote = 'Drawn from an SVG at import; the SVG was not kept, so the library hash (of the SVG) cannot be checked against this PNG.'
    }
    out.push({
      ...base,
      status,
      statusNote,
      file: { fileName, sizeBytes: copied.size, sha256: copied.sha256 },
      companions,
      cropsPicture: `${inLibrary ? PASSPORT_CROPS_DIR : PASSPORT_SOURCE_DIR}/${nn(index)}_${stem}_crops.png`,
      ...(inPackage ? { packagePath: packagePathOf(s.storedPath) } : {}),
      ...(inLibrary ? { libraryPath: libraryPathOf(s.storedPath) } : {})
    })
  }
  return out
}

// ---------------------------------------------------------------- the marked-up picture (FP-7): whole image through its display settings, P<n> outlines
export const CROPS_PICTURE_MAX_EDGE = 2000

const xmlEscape = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export async function writeCropsPicture(
  projectRoot: string,
  image: { id: string; mime_type: string; content_hash: string; pixel_format: string | null },
  orientation: number,
  display: { min: number; max: number; gamma: number; inverted: boolean },
  outlines: Array<{ label: string; corners: Array<{ x: number; y: number }> }>,
  outPath: string
): Promise<void> {
  const bitmap = await displayBitmapCached(projectRoot, { ...image, orientation }, 'full', display, new Map(), orientation)
  const scale = Math.min(1, CROPS_PICTURE_MAX_EDGE / Math.max(bitmap.width, bitmap.height))
  const w = Math.max(1, Math.round(bitmap.width * scale))
  const h = Math.max(1, Math.round(bitmap.height * scale))
  const font = Math.max(14, Math.round(Math.max(w, h) / 55))
  const pad = Math.round(font * 0.35)
  const parts: string[] = []
  for (const o of outlines) {
    const pts = o.corners.map((p) => `${(p.x * scale).toFixed(2)},${(p.y * scale).toFixed(2)}`).join(' ')
    // dark under-stroke + light stroke: visible on dark and light images
    parts.push(`<polygon points="${pts}" fill="none" stroke="#000000" stroke-opacity="0.85" stroke-width="${Math.max(3, font / 6).toFixed(1)}" stroke-linejoin="round"/>`)
    parts.push(`<polygon points="${pts}" fill="none" stroke="#ffd400" stroke-width="${Math.max(1.5, font / 12).toFixed(1)}" stroke-linejoin="round"/>`)
  }
  for (const o of outlines) {
    // the label pill sits at the outline's top-left corner, kept inside the picture
    const top = o.corners.reduce((a, b) => (b.y < a.y || (b.y === a.y && b.x < a.x) ? b : a))
    const textW = Math.round(font * 0.62 * o.label.length) + pad * 2
    const textH = font + pad * 2
    const x = Math.min(Math.max(0, top.x * scale), Math.max(0, w - textW))
    const y = Math.min(Math.max(0, top.y * scale - textH - 2), Math.max(0, h - textH))
    parts.push(`<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${textW}" height="${textH}" rx="${Math.round(textH / 2)}" fill="#111111" fill-opacity="0.9" stroke="#ffffff" stroke-width="1"/>`)
    parts.push(`<text x="${(x + textW / 2).toFixed(1)}" y="${(y + textH / 2).toFixed(1)}" font-family="Arial, Helvetica, sans-serif" font-size="${font}" font-weight="bold" fill="#ffffff" text-anchor="middle" dominant-baseline="central">${xmlEscape(o.label)}</text>`)
  }
  const overlay = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${parts.join('')}</svg>`)
  await sharp(Buffer.from(bitmap.rgba.buffer, bitmap.rgba.byteOffset, bitmap.rgba.byteLength), { raw: { width: bitmap.width, height: bitmap.height, channels: 4 } })
    .resize(w, h, { fit: 'fill' })
    .composite([{ input: overlay, top: 0, left: 0 }])
    .removeAlpha()
    .png()
    .toFile(nativePath(outPath))
}

// ---------------------------------------------------------------- prepare / finalize
export interface PassportRequest {
  panelId: string
  destFolder: string // the folder the passport folder goes into (the exported file's folder)
  baseName: string // `<file name without extension>` (or the figure's safe name for a passport-only export)
  exportedFileName: string | null // name only; null = passport-only
  format: PassportFormat | null
  background: 'transparent' | 'white' | null
  layout: ExportLayoutRecord | null
  failedCropCells: number
  sourceChangedSinceLock: boolean
  appVersion: string
  jobId?: string
  now?: Date
  passportId?: string
  // verify scripts only: throw at this step so the temporary-folder cleanup can be checked ('swap': after the old library passport was moved aside, Q-5)
  failAt?: 'finalize' | 'swap'
  pdfTimeoutMs?: number // verify scripts only: the PDF timeout (default 30 s, Prompt 163)
  sourcesInPackage?: SourcesInPackage // Prompt 166: a passport inside a review package (sources hashed in place, not copied)
  // IR-8 (Prompt 239): the library copy - `destFolder` is `<library>/passports`, the sources are referenced; Q-5 (Prompt 242): the folder is `<figure name>`, replaced
  sourcesInLibrary?: SourcesInLibrary
  exportedTo?: 'clipboard' | 'review-package'
  // Wave 296 OB-S5 (Prompt 298): `Sign everything I export` is on and a key exists: signature.json over the folder's files (the library copy and Get Figure Passport only)
  signer?: Signer | null
}

export interface PassportResult {
  folderName: string
  folderPath: string
  sizeBytes: number
  replaced: boolean
  warnings: string[]
  json: PassportJson
}

export interface PreparedPassport {
  json: PassportJson
  embeddedText: string // FP-4: the JSON for the image file (no exported-file hash / size)
  // previewPng: FA-1 (Prompt 175) - for a TIFF export, the PNG of the same pixels the readable report shows (PASSPORT_TIFF_PREVIEW_NAME)
  // picture (IR-8): a picture of the figure written into the folder for the readable report (`figure.png` / `figure.svg`; the library copy's exported file is elsewhere)
  finalize: (exportedFilePath: string | null, previewPng?: Uint8Array, picture?: { name: string; data: Uint8Array | string }) => Promise<PassportResult>
  abort: () => Promise<void>
}

function sourceWarnings(json: PassportJson): string[] {
  return json.sources.filter((s) => s.status === 'missing' || s.status === 'differs').map((s) => `${s.originalFileName}: ${s.status === 'missing' ? 'missing from the library' : 'differs from the library hash'}`)
}

export async function preparePassport(db: Database.Database, projectRoot: string, req: PassportRequest): Promise<PreparedPassport> {
  setProgress(req.jobId, { phase: 'Reading the figure', done: 0, total: 0 })
  const tempDir = path.join(req.destFolder, `.${req.baseName} passport.tmp-${crypto.randomBytes(4).toString('hex')}`)
  let cleaned = false
  const abort = async (): Promise<void> => {
    setProgress(req.jobId, null)
    if (cleaned) return
    cleaned = true
    await fsp.rm(tempDir, { recursive: true, force: true }).catch(() => undefined)
  }
  try {
    const facts: FigureFacts = await collectFigureFacts(db, projectRoot, req.panelId, { layout: req.layout, hashCrops: true })
    await fsp.mkdir(path.join(tempDir, req.sourcesInLibrary ? PASSPORT_CROPS_DIR : PASSPORT_SOURCE_DIR), { recursive: true })
    const sources = await copySources(tempDir, facts.sources, req.jobId, req.sourcesInPackage, req.sourcesInLibrary)
    const now = req.now ?? new Date()
    const json = buildPassport({
      passportId: req.passportId ?? crypto.randomUUID(),
      appVersion: req.appVersion,
      exportedAt: localIsoWithOffset(now),
      figure: { ...facts.figure, sourceChangedSinceLock: req.sourceChangedSinceLock },
      format: req.format,
      background: req.background,
      failedCropCells: req.failedCropCells,
      exportedFileName: req.exportedFileName,
      layout: req.layout,
      cells: facts.cells,
      images: facts.images,
      cropFacts: facts.cropFacts,
      sources
    })
    if (req.exportedTo) json.exportedTo = req.exportedTo
    // Prompt 274 (SH-6): a figure or source image added from a share says where from (optional fields; older verifiers ignore them)
    const figureShared = sharedFromOf(db, req.panelId)
    if (figureShared) json.sharedFrom = passportSharedFrom(figureShared)
    for (const source of json.sources) {
      const s = sharedFromOf(db, source.imageId)
      if (s) source.sharedFrom = passportSharedFrom(s)
    }
    const finalize = async (exportedFilePath: string | null, previewPng?: Uint8Array, picture?: { name: string; data: Uint8Array | string }): Promise<PassportResult> => {
      try {
        setProgress(req.jobId, { phase: 'Drawing the marked-up sources', done: 0, total: json.sources.length })
        const notes: string[] = []
        for (const source of json.sources) {
          if (!source.cropsPicture) continue
          const panels = json.panels.filter((p) => p.image.id === source.imageId)
          const first = panels[0]
          const image = getImage(db, source.imageId)
          if (!first || !image) continue
          const outlines = panels.filter((p) => p.orientation.code === first.orientation.code && p.crop.derived?.corners).map((p) => ({ label: p.panel, corners: p.crop.derived!.corners! }))
          if (panels.some((p) => p.orientation.code !== first.orientation.code)) notes.push(`${source.originalFileName}: panels locked at another orientation are not outlined`)
          try {
            await writeCropsPicture(projectRoot, image, first.orientation.code, first.display, outlines, path.join(tempDir, source.cropsPicture))
          } catch (error) {
            source.cropsPicture = null
            notes.push(`${source.originalFileName}: marked-up picture not drawn (${error instanceof Error ? error.message : String(error)})`)
          }
        }
        if (req.failAt === 'finalize') throw new Error('forced failure (test)')
        if (exportedFilePath && json.exportedFile) {
          setProgress(req.jobId, { phase: 'Hashing the exported file', done: 0, total: 0 })
          json.exportedFile = { name: json.exportedFile.name, sizeBytes: (await fsp.stat(exportedFilePath)).size, sha256: await sha256Stream(exportedFilePath) }
          // IR-8: an exported file inside the library (`Save to library`) is named by its library path, so Verify of the library copy finds it
          const inLib = req.sourcesInLibrary ? path.relative(req.sourcesInLibrary.libraryRoot, exportedFilePath) : null
          if (inLib && !inLib.startsWith('..') && !path.isAbsolute(inLib)) json.exportedFile.libraryPath = inLib.split(path.sep).join('/')
        }
        if (previewPng) await fsp.writeFile(path.join(tempDir, PASSPORT_TIFF_PREVIEW_NAME), previewPng)
        if (picture) {
          await fsp.writeFile(path.join(tempDir, picture.name), typeof picture.data === 'string' ? picture.data : Buffer.from(picture.data.buffer, picture.data.byteOffset, picture.data.byteLength), typeof picture.data === 'string' ? 'utf8' : undefined)
          json.figurePicture = picture.name
        }
        // FP-9 (Prompt 163): the readable report, written into the temporary folder BEFORE the rename (the PDF from the same HTML); a PDF failure is a warning
        if (notes.length > 0) json.warnings = [...notes]
        setProgress(req.jobId, { phase: 'Writing the readable report', done: 0, total: 0 })
        const report = await writePassportReport(tempDir, json, { pdfTimeoutMs: req.pdfTimeoutMs })
        json.reportFiles = report.reportFiles
        if (report.warning) {
          json.warnings = [...(json.warnings ?? []), report.warning]
          notes.push(report.warning)
        }
        await fsp.writeFile(path.join(tempDir, PASSPORT_JSON_NAME), passportJsonText(json), 'utf8')
        await fsp.writeFile(path.join(tempDir, PASSPORT_LEGEND_NAME), legendFileText(json), 'utf8')
        if (req.signer) {
          // the signature is the folder's last file; a failure to sign is a warning, the passport is still written
          try {
            await signPassportFolder(tempDir, json.passportId, req.signer)
          } catch (error) {
            notes.push(`The passport folder was not signed: ${error instanceof Error ? error.message : String(error)}`)
          }
        }
        const sizeBytes = await folderSize(tempDir)
        // into place: replace only a passport of the same figure (beside the file: `<base> passport`; in the library: `<figure name>`, Q-5). The old folder is
        // renamed aside, the new one renamed in, then the old one deleted; on any error the old one is put back, so a failed write keeps the previous passport.
        const place = async (): Promise<PassportResult> => {
          const target = req.sourcesInLibrary ? chooseLibraryPassportFolder(req.destFolder, json.figure.name, json.figure.id) : { ...choosePassportFolder(req.destFolder, req.baseName, json.figure.id), others: [] as string[] }
          const finalPath = path.join(req.destFolder, target.name)
          if (target.replace) {
            const old = path.join(req.destFolder, `.${req.baseName} passport.old-${crypto.randomBytes(4).toString('hex')}`)
            await renameWithRetry(finalPath, old)
            try {
              if (req.failAt === 'swap') throw new Error('forced failure during the swap (test)')
              await renameWithRetry(tempDir, finalPath)
            } catch (error) {
              await renameWithRetry(old, finalPath).catch(() => undefined)
              throw error
            }
            await fsp.rm(old, { recursive: true, force: true }).catch(() => undefined)
          } else {
            if (req.failAt === 'swap') throw new Error('forced failure during the swap (test)')
            await renameWithRetry(tempDir, finalPath)
          }
          // Q-5: the figure's other library folders (an older name, wave 236's dated folders) go once the new passport is whole and in place
          for (const other of target.others) await fsp.rm(path.join(req.destFolder, other), { recursive: true, force: true }).catch(() => undefined)
          cleaned = true
          setProgress(req.jobId, null)
          return { folderName: target.name, folderPath: finalPath, sizeBytes, replaced: target.replace || target.others.length > 0, warnings: [...sourceWarnings(json), ...notes], json }
        }
        return req.sourcesInLibrary ? await oneAtATime(`${req.destFolder}|${json.figure.id}`, place) : await place()
      } catch (error) {
        await abort()
        // Q-5 DEFAULT: a failed library passport says that the figure's previous one is still there
        if (req.sourcesInLibrary && libraryFoldersOfFigure(req.destFolder, json.figure.id).length > 0) {
          throw new Error(`${error instanceof Error ? error.message : String(error)} (the previous passport is kept)`, { cause: error })
        }
        throw error
      }
    }
    return { json, embeddedText: passportJsonText(embeddedCopy(json)), finalize, abort }
  } catch (error) {
    await abort()
    throw error
  }
}
