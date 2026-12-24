// Prompt 273 (spec Rev 326 SH-2, SH-3, SH-10) - making a share folder: an EDITABLE copy of a figure, a folder, an image or a set, for someone with their own
// library. The folder `<name> - shared <YYYY-MM-DD>/` holds:
//   <name>.pdf            every shared figure, one per page (absent when no figure is shared)
//   Figures/<figure>.png  each figure (the renderer's 3x PNG, 300 dpi)
//   Raw files/            each original under its file name as imported (names left out: the readable RN-1 part), companions beside it; clashes get ` (2)`
//   Passport/<figure>/    each figure's full passport (Get Figure Passport)
//   <name>.blotshare      a zip: `library/` (the cut-down library: the review package closure, ONE function with options: editable, every channel, names)
//                         + `share.json` (share format version 1; every raw file's name, size and SHA-256: the originals are NOT inside, they are referred to)
//   README.txt            plain words
// Built in a temporary folder in the destination, renamed into place when complete (a failure or `Cancel` leaves nothing). Free space is checked first.
// The author's library is only read; nothing is locked (a review package locks its figures; a share does not).
import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type Database from 'better-sqlite3'
import { openOrCreateProjectDatabase } from '../db/connection'
import { SCHEMA_VERSION } from '../db/schema'
import { sha256Stream } from '../import/hash'
import { writeFigureExport, writePassportOnly } from '../passport/exportWithPassport'
import { writeFiguresPdf } from '../export/figurePdf'
import { copyClosureRows, copyOriginals, PackageRefusal, removeDerived, type PackedOriginal } from '../reviewPackage/packageLibrary'
import { listFiles, writeZip } from '../reviewPackage/createPackage'
import { readablePart } from '../storage/originalFiles'
import { closureSetCount, droppedLines, missingImages, rawFilesSize, resolveShareTarget, shareClosure } from './shareContents'
import { localIsoWithOffset } from '../../shared/passport/buildPassport'
import { safeFileName } from '../../shared/galleryFileNames'
import type { ExportLayoutRecord } from '../../shared/passport/passportTypes'
import type { PdfPageSize } from '../../shared/appSettingsTypes'
import {
  SHARE_CANCELLED_TEXT,
  SHARE_EXTENSION,
  SHARE_FIGURES_DIR,
  SHARE_FORMAT_VERSION,
  SHARE_JSON,
  SHARE_LIBRARY_DIR,
  SHARE_PASSPORT_DIR,
  SHARE_RAW_DIR,
  SHARE_README,
  shareCountsText,
  shareFolderBaseName,
  shareMissingText,
  type ShareManifest,
  type ShareRawFile,
  type ShareResult,
  type ShareTarget
} from '../../shared/shareTypes'

// ---------------------------------------------------------------- progress and Cancel (polled by the renderer's progress line)
const progressByJob = new Map<string, { phase: string; done: number; total: number }>()
const cancelled = new Set<string>()
export function shareProgress(jobId: string): { phase: string; done: number; total: number } | null {
  return progressByJob.get(jobId) ?? null
}
export function cancelShare(jobId: string): void {
  cancelled.add(jobId)
}
export class ShareCancelled extends Error {
  constructor() {
    super(SHARE_CANCELLED_TEXT)
  }
}

export interface ShareFigureInput {
  panelId: string
  title: string
  png: Uint8Array
  svg: string
  layout: ExportLayoutRecord | null
  failedCropCells: number
  sourceChangedSinceLock: boolean
}

export interface CreateShareArgs {
  target: ShareTarget
  folder: string // the `Save to` folder (the share folder is made inside it)
  figures: ShareFigureInput[] // drawn by the renderer, one per figure of the share (a figure not drawn is still in the library, with no PNG / PDF page)
  includeNames: boolean
  everyChannel: boolean
  zip: boolean
  withoutMissing: boolean
  appVersion: string
  pdfPageSize: PdfPageSize
  background: 'transparent' | 'white'
  jobId?: string
  now?: Date
  onPhase?: (phase: string) => void // verify scripts: cancel or fail at a phase
  freeBytes?: (dir: string) => Promise<number> // verify scripts: a full disk
}

// ---------------------------------------------------------------- sizes and free space
export function formatShareBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`
}

async function freeBytesOf(dir: string): Promise<number> {
  const s = await fsp.statfs(dir)
  return Number(s.bavail) * Number(s.bsize)
}

const FIGURE_ALLOWANCE = 512 * 1024 // PNG, PDF page and passport report of one figure (an estimate for the dialog and the space check)

// SH-2: what the dialog shows. `everyChannel` is the tick box.
export function previewShare(db: Database.Database, root: string, target: ShareTarget, everyChannel: boolean): {
  name: string
  figures: Array<{ id: string; title: string }>
  figureCount: number
  imageCount: number
  setCount: number
  sizeBytes: number
  missing: Array<{ imageId: string; name: string }>
  dropped: string[]
  problems: string[]
} {
  const resolved = resolveShareTarget(db, target)
  const closure = shareClosure(db, resolved, everyChannel)
  const missing = missingImages(db, root, closure.imageIds)
  const present = closure.imageIds.filter((id) => !missing.some((m) => m.imageId === id))
  const figures = closure.figureIds.map((id) => ({ id, title: (db.prepare('SELECT name FROM filesystem_items WHERE id = ?').get(id) as { name: string } | undefined)?.name ?? 'figure' }))
  // the passports keep a copy of each source their figure shows (FP-7)
  const passportSources = closure.figureIds.length > 0 ? rawFilesSize(db, root, shareClosure(db, { ...resolved, imageIds: [] }, false).imageIds.filter((id) => present.includes(id))) : 0
  return {
    name: resolved.name,
    figures,
    figureCount: closure.figureIds.length,
    imageCount: closure.imageIds.length,
    setCount: closureSetCount(closure),
    sizeBytes: rawFilesSize(db, root, present) + passportSources + FIGURE_ALLOWANCE * closure.figureIds.length,
    missing,
    dropped: missing.length > 0 ? droppedLines(db, closure.figureIds, missing) : [],
    problems: closure.problems
  }
}

// ---------------------------------------------------------------- the plain-words file
function readmeText(name: string, counts: string, createdAt: string, appVersion: string, hasPdf: boolean, includeNames: boolean): string {
  return `${name}: shared from BlotStudio

This folder is an editable copy of ${counts}, shared from a BlotStudio library on ${createdAt} (BlotStudio ${appVersion}).
${includeNames ? 'Names, comments and file paths are included.' : 'Private details are left out: no folder paths in file names, no scanner user name, scan comment or raw instrument metadata.'}

To add it to your own BlotStudio library
   Open BlotStudio, then double-click "${name}${SHARE_EXTENSION}", or use "Open shared file", or drag this whole folder onto the window.
   Everything arrives as ordinary items of your library: the figures, images, crops, molecular-weight marks and quantification, ready to edit.
   Keep the folder together: the ${SHARE_EXTENSION} file refers to the files in "${SHARE_RAW_DIR}" (by their SHA-256) and does not hold them itself.

Without BlotStudio
${hasPdf ? `   ${name}.pdf            every figure, one per page\n` : ''}   ${SHARE_FIGURES_DIR}/              each figure as a PNG picture (300 dpi)
   ${SHARE_RAW_DIR}/            the original image files, unchanged; open them with any program that reads their format
   ${SHARE_PASSPORT_DIR}/             each figure's Figure Passport: where every panel comes from (passport.pdf / passport.html to read)
   The PDF, the pictures and the raw files open without BlotStudio.

${SHARE_JSON} inside the ${SHARE_EXTENSION} file (a zip) lists every raw file with its size and SHA-256.
`
}

// `Title.png`, `Title (2).png`... case-insensitive (as Windows compares names)
function uniqueName(used: Set<string>, base: string, ext: string): string {
  let name = `${base}${ext}`
  for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base} (${n})${ext}`
  used.add(name.toLowerCase())
  return name
}

// ---------------------------------------------------------------- the whole job
export async function createShare(author: Database.Database, authorRoot: string, args: CreateShareArgs): Promise<ShareResult> {
  const jobId = args.jobId ?? crypto.randomUUID()
  cancelled.delete(jobId)
  const setPhase = (phase: string, done = 0, total = 0): void => {
    progressByJob.set(jobId, { phase, done, total })
    args.onPhase?.(phase)
    if (cancelled.has(jobId)) throw new ShareCancelled()
  }
  const now = args.now ?? new Date()
  const createdAt = localIsoWithOffset(now)
  const destDir = path.resolve(args.folder)
  if (!fs.existsSync(destDir) || !fs.statSync(destDir).isDirectory()) throw new Error(`The folder "${destDir}" does not exist.`)
  const resolved = resolveShareTarget(author, args.target)
  const safeName = safeFileName(resolved.name, 'Shared')
  const warnings: string[] = []
  let tmpDir: string | null = null
  let tmpZip: string | null = null
  let libStage: string | null = null
  try {
    // a refusal (PackageRefusal) reaches the user with its own words
    setPhase('Reading what to share')
    const firstClosure = shareClosure(author, resolved, args.everyChannel)
    if (firstClosure.problems.length > 0) throw new PackageRefusal(firstClosure.problems.length === 1 ? firstClosure.problems[0] : `${firstClosure.problems.length} problems:\n${firstClosure.problems.join('\n')}`)
    if (firstClosure.figureIds.length === 0 && firstClosure.imageIds.length === 0) throw new PackageRefusal(`There is nothing to share in "${resolved.name}".`)
    // SH-10: missing stored files are refused unless `Share without them` was chosen
    const missing = missingImages(author, authorRoot, firstClosure.imageIds)
    if (missing.length > 0 && !args.withoutMissing) throw new PackageRefusal(`${shareMissingText(missing.length)}\n${missing.map((m) => m.name).join('\n')}`)
    const leftOut = missing.length > 0 ? droppedLines(author, firstClosure.figureIds, missing) : []
    const closure = missing.length > 0 ? shareClosure(author, resolved, args.everyChannel, new Set(missing.map((m) => m.imageId))) : firstClosure
    if (closure.figureIds.length === 0 && closure.imageIds.length === 0) throw new PackageRefusal(`There is nothing left to share in "${resolved.name}" without the missing images.`)

    // the share folder's name: `<name> - shared <date>`, ` (2)` when it is taken
    const base = shareFolderBaseName(safeName, now)
    let folderName = base
    for (let n = 2; fs.existsSync(path.join(destDir, folderName)) || fs.existsSync(path.join(destDir, `${folderName}.zip`)); n++) folderName = `${base} (${n})`
    const finalDir = path.join(destDir, folderName)

    // free space first: the raw files, the passports' source copies, the figures; twice that with the zip
    const estimate = previewShare(author, authorRoot, args.target, args.everyChannel).sizeBytes
    const needed = (estimate + 1024 * 1024) * (args.zip ? 2 : 1)
    const free = await (args.freeBytes ?? freeBytesOf)(destDir)
    if (free < needed) throw new PackageRefusal(`Not enough free space: ${resolved.name} needs ${formatShareBytes(needed)}; ${formatShareBytes(free)} is free.`)

    tmpDir = path.join(destDir, `.${folderName}.tmp-${crypto.randomBytes(4).toString('hex')}`)
    await fsp.mkdir(tmpDir)

    // 1. Raw files/: each original under its file name (names left out: the readable part), companions beside it
    const rawDir = path.join(tmpDir, SHARE_RAW_DIR)
    await fsp.mkdir(rawDir)
    const usedRaw = new Set<string>()
    let copied = 0
    setPhase('Copying the raw files', 0, closure.imageIds.length)
    const problems: string[] = []
    const originals: PackedOriginal[] = await copyOriginals(
      author,
      authorRoot,
      tmpDir,
      closure.imageIds,
      () => setPhase('Copying the raw files', ++copied, closure.imageIds.length),
      problems,
      {
        dir: rawDir,
        nameOf: (originalFileName, storedName) => {
          const ext = path.extname(storedName).toLowerCase()
          const stem = args.includeNames ? safeFileName(path.basename(originalFileName, path.extname(originalFileName)), 'image') : readablePart(originalFileName) || 'image'
          return uniqueName(usedRaw, stem, ext)
        }
      }
    )
    if (problems.length > 0) throw new PackageRefusal(problems.length === 1 ? problems[0] : `${problems.length} problems:\n${problems.join('\n')}`)
    const rawFiles: ShareRawFile[] = []
    for (const o of originals) {
      const entry = async (name: string): Promise<{ path: string; sizeBytes: number; sha256: string }> => {
        const p = path.join(rawDir, name)
        return { path: `${SHARE_RAW_DIR}/${name}`, sizeBytes: (await fsp.stat(p)).size, sha256: name === o.storedName ? o.sha256 : await sha256Stream(p) }
      }
      const companions = []
      for (const c of o.companions) companions.push(await entry(c))
      rawFiles.push({ ...(await entry(o.storedName)), imageId: o.imageId, contentHash: o.contentHash, kind: o.kind, channelIndex: o.channelIndex, companions })
    }

    // 2. the cut-down library: the review package closure, editable, the names choice; no originals (they are in Raw files/)
    setPhase('Writing the library')
    libStage = await fsp.mkdtemp(path.join(os.tmpdir(), 'blotshare-'))
    const libRoot = path.join(libStage, SHARE_LIBRARY_DIR)
    const lib = openOrCreateProjectDatabase(libRoot, { backup: false })
    let counts: Record<string, number>
    try {
      counts = copyClosureRows(author, lib, closure, null, { openReview: args.includeNames, editable: true })
      lib.pragma(`user_version = ${Number(author.pragma('user_version', { simple: true }))}`)
      const integrity = lib.pragma('integrity_check', { simple: true })
      if (integrity !== 'ok') throw new Error(`The shared library failed its integrity check: ${String(integrity)}`)
      const broken = lib.prepare('PRAGMA foreign_key_check').all()
      if (broken.length > 0) throw new Error(`The shared library has ${broken.length} broken reference(s)`)
      if (lib.pragma('journal_mode', { simple: true }) !== 'delete') lib.pragma('journal_mode = DELETE')
    } finally {
      lib.close()
    }
    await removeDerived(libRoot)
    await fsp.rm(path.join(libRoot, 'assets', 'originals'), { recursive: true, force: true })
    for (const extra of ['project.sqlite-wal', 'project.sqlite-shm', 'project.sqlite-journal']) await fsp.rm(path.join(libRoot, extra), { force: true })

    // 3. the figures: PNG, passport, then one PDF
    const figureById = new Map(args.figures.map((f) => [String(f.panelId), f]))
    const drawn = closure.figureIds.map((id) => figureById.get(id)).filter((f): f is ShareFigureInput => f !== undefined)
    for (const id of closure.figureIds) if (!figureById.has(id)) warnings.push('A figure was not drawn: it is in the shared library but has no PNG or PDF page.')
    const usedFigureNames = new Set<string>()
    const figureEntries: ShareManifest['figures'] = []
    if (drawn.length > 0) {
      await fsp.mkdir(path.join(tmpDir, SHARE_FIGURES_DIR))
      await fsp.mkdir(path.join(tmpDir, SHARE_PASSPORT_DIR))
    }
    for (let i = 0; i < drawn.length; i++) {
      const f = drawn[i]
      setPhase('Writing the figures', i, drawn.length)
      const figName = uniqueName(usedFigureNames, safeFileName(f.title, 'figure'), '')
      await writeFigureExport(author, authorRoot, {
        panelId: f.panelId,
        filePath: path.join(tmpDir, SHARE_FIGURES_DIR, `${figName}.png`),
        format: 'png',
        data: f.png,
        layout: f.layout,
        failedCropCells: f.failedCropCells,
        sourceChangedSinceLock: f.sourceChangedSinceLock,
        background: args.background,
        appVersion: args.appVersion,
        passportOn: false
      })
      if (f.failedCropCells > 0) warnings.push(`${f.title}: ${f.failedCropCells} crop(s) could not be drawn`)
      // the full passport (with its source copies), into Passport/<figure>/
      const work = path.join(tmpDir, SHARE_PASSPORT_DIR, `.work-${i}`)
      await fsp.mkdir(work)
      const passport = await writePassportOnly(author, authorRoot, { panelId: f.panelId, folder: work, layout: f.layout, failedCropCells: f.failedCropCells, sourceChangedSinceLock: f.sourceChangedSinceLock, appVersion: args.appVersion })
      if (passport.state === 'written') await fsp.rename(passport.folderPath, path.join(tmpDir, SHARE_PASSPORT_DIR, figName))
      else warnings.push(`${f.title}: its passport was not written (${passport.state === 'failed' ? passport.reason : 'off'})`)
      await fsp.rm(work, { recursive: true, force: true })
      figureEntries.push({ id: f.panelId, name: f.title, png: `${SHARE_FIGURES_DIR}/${figName}.png`, passport: `${SHARE_PASSPORT_DIR}/${figName}/` })
    }
    if (drawn.length > 0) {
      setPhase('Writing the PDF')
      const pdf = await writeFiguresPdf(author, authorRoot, {
        filePath: path.join(tmpDir, `${safeName}.pdf`),
        title: resolved.name,
        pages: drawn.map((f) => ({ panelId: f.panelId, svg: f.svg, layout: f.layout, failedCropCells: f.failedCropCells, sourceChangedSinceLock: f.sourceChangedSinceLock })),
        pageSize: args.pdfPageSize,
        background: args.background,
        appVersion: args.appVersion,
        noPassport: true // the share's own Passport/ folder is the record
      })
      warnings.push(...pdf.fontNotes)
    }

    // 4. share.json, then the .blotshare zip (library/ + share.json)
    setPhase('Writing the shared file')
    const manifest: ShareManifest = {
      shareId: crypto.randomUUID(),
      shareFormatVersion: SHARE_FORMAT_VERSION,
      app: { name: 'BlotStudio', version: args.appVersion },
      schemaVersion: Math.min(SCHEMA_VERSION, Number(author.pragma('user_version', { simple: true }))),
      createdAt,
      sourceLibraryName: path.basename(authorRoot),
      name: resolved.name,
      chosen: args.target.kind,
      includesNames: args.includeNames,
      everyChannel: args.everyChannel,
      counts: {
        figures: closure.figureIds.length,
        images: closure.imageIds.length,
        imageSets: closure.setIds.length,
        crops: counts.annotations ?? 0,
        folders: (author.prepare(`SELECT COUNT(*) AS n FROM filesystem_items WHERE type = 'folder' AND id IN (${closure.filesystemIds.map(() => '?').join(',') || "''"})`).get(...closure.filesystemIds) as { n: number }).n
      },
      figures: figureEntries,
      rawFiles,
      leftOut
    }
    await fsp.writeFile(path.join(libStage, SHARE_JSON), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
    const libFiles = (await listFiles(libRoot)).map((f) => `${SHARE_LIBRARY_DIR}/${f}`)
    await writeZip(libStage, [SHARE_JSON, ...libFiles], path.join(tmpDir, `${safeName}${SHARE_EXTENSION}`))
    await fsp.writeFile(path.join(tmpDir, SHARE_README), readmeText(resolved.name, shareCountsText(closure.figureIds.length, closure.imageIds.length, closure.setIds.length), createdAt, args.appVersion, drawn.length > 0, args.includeNames), 'utf8')

    // 5. the zip for email (the whole folder, inside a folder of the same name), then both into place
    let zipPath: string | null = null
    const folderFiles = await listFiles(tmpDir)
    if (args.zip) {
      setPhase('Making the .zip file')
      tmpZip = path.join(destDir, `.${folderName}.zip.tmp-${crypto.randomBytes(4).toString('hex')}`)
      await writeZip(tmpDir, folderFiles, tmpZip, `${folderName}/`, () => {
        if (cancelled.has(jobId)) throw new ShareCancelled()
      })
    }
    setPhase('Finishing')
    await fsp.rename(tmpDir, finalDir)
    tmpDir = null
    if (tmpZip) {
      zipPath = path.join(destDir, `${folderName}.zip`)
      await fsp.rename(tmpZip, zipPath)
      tmpZip = null
    }
    let sizeBytes = 0
    for (const f of folderFiles) sizeBytes += (await fsp.stat(path.join(finalDir, ...f.split('/')))).size
    return { folderPath: finalDir, folderName, zipPath, figureCount: closure.figureIds.length, imageCount: closure.imageIds.length, setCount: closure.setIds.length, sizeBytes, warnings }
  } finally {
    progressByJob.delete(jobId)
    cancelled.delete(jobId)
    if (tmpZip) await fsp.rm(tmpZip, { force: true }).catch(() => undefined)
    if (tmpDir) await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined)
    if (libStage) await fsp.rm(libStage, { recursive: true, force: true }).catch(() => undefined)
  }
}
