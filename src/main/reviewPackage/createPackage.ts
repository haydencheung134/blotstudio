// Prompt 166 (spec 10C RP-1..RP-4, RP-8) - Create review package: ONE `.blotreview` file (a zip) = `library/` (a cut-down library in its final state) +
// `standard/` (each figure as PNG 3x on white and SVG, its Figure Passport pointing at the originals inside the package, SOURCES.txt, README.txt) +
// `manifest.json` (every other file's size and SHA-256), then the package's own SHA-256 in `<name>.blotreview.sha256.txt` beside it.
// Built in a temporary staging folder; the zip is written to a temporary file in the DESTINATION folder and renamed into place when complete, so a failure
// leaves nothing behind. The author's library is only read (SELECTs and file reads); every write goes to the staging copy - except one:
// Prompt 178 (LK-3): the chosen figures are LOCKED in the author's library first (one undo step, through lockFigurePanel's plan), so the package carries them
// locked and what was sent stays as sent. A package that fails takes the lock back (releasePackageLock): nothing is left locked.

import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { ZipFile } from 'yazl'
import type Database from 'better-sqlite3'
import { openOrCreateProjectDatabase } from '../db/connection'
import { lockFiguresForPackage, releasePackageLock, type PackageLock } from '../db/figurePanelRepository'
import { SCHEMA_VERSION } from '../db/schema'
import { sha256Stream } from '../import/hash'
import { writeFigureExport, writeLibraryPassport } from '../passport/exportWithPassport'
import { computeClosure, copyClosureRows, copyOriginals, fillQuantCache, PackageRefusal, removeDerived, type PackedOriginal } from './packageLibrary'
import { localIsoWithOffset } from '../../shared/passport/buildPassport'
import { PASSPORT_SCOPE_TEXT } from '../../shared/passport/reportHtml'
import type { ExportLayoutRecord } from '../../shared/passport/passportTypes'
import { safeFileName } from '../../shared/galleryFileNames'
import {
  REVIEW_PACKAGE_EXTENSION,
  REVIEW_PACKAGE_FORMAT_VERSION,
  REVIEW_PACKAGE_LIBRARY_DIR,
  REVIEW_PACKAGE_MANIFEST,
  REVIEW_PACKAGE_STANDARD_DIR,
  type ReviewFigureRender,
  type ReviewManifest,
  type ReviewManifestFile,
  type ReviewPackageResult
} from '../../shared/reviewPackageTypes'

// ---------------------------------------------------------------- progress (polled by the renderer's job toast)
const progressByJob = new Map<string, { phase: string; done: number; total: number }>()
export function reviewPackageProgress(jobId: string): { phase: string; done: number; total: number } | null {
  return progressByJob.get(jobId) ?? null
}

export interface CreatePackageArgs {
  filePath: string
  albumId: string | null
  figures: Array<Omit<ReviewFigureRender, 'png' | 'layout'> & { png: Uint8Array; layout: ExportLayoutRecord | null }>
  appVersion: string
  jobId?: string
  now?: Date
  // Prompt 169 (RP-2 amendment rev 269) / Prompt 237 (IR-6) - the two Settings > Export choices, read by the IPC; defaults = private (open review off),
  // every channel on. Only exactly `true` includes the names, comments and file paths.
  openReview?: boolean
  everyChannel?: boolean
  // Prompt 178 (LK-3): called once the chosen figures are locked (tests fail the job here)
  onLocked?: () => void
}

// ---------------------------------------------------------------- the plain-words files
// Prompt 237 (IR-6): the README says which privacy choice made the package
export const PRIVATE_LEFT_OUT = 'Private details: left out (no folder paths in file names, no scanner user name, scan comment or raw instrument metadata).'
export const PRIVATE_INCLUDED = 'Private details: included for open review (file names with their folders, scanner user name, scan comment and raw instrument metadata).'
function sourcesText(originals: PackedOriginal[]): string {
  const lines = [
    'Original files in this review package',
    '',
    'Each line: the file name as imported -> its path in this package -> the SHA-256 of that file.',
    'The originals are stored unchanged; open them with any image viewer that reads the format.',
    ''
  ]
  for (const o of originals) {
    const packagePath = `${REVIEW_PACKAGE_LIBRARY_DIR}/assets/originals/${o.storedName}`
    let note = ''
    if (o.kind === 'container-channel') note = ` (channel ${o.channelIndex} of a multi-channel file; the library key is SHA-256("<file sha256>:${o.channelIndex}") = ${o.contentHash})`
    if (o.kind === 'svg-source') note = ' (drawn from an SVG at import; the SVG itself was not kept, so this PNG is the stored original)'
    lines.push(`${o.originalFileName} -> ${packagePath} -> ${o.sha256}${note}`)
    for (const c of o.companions) lines.push(`    companion: ${REVIEW_PACKAGE_LIBRARY_DIR}/assets/originals/${c}`)
  }
  return `${lines.join('\n')}\n`
}

function readmeText(name: string, figureCount: number, imageCount: number, createdAt: string, appVersion: string, openReview: boolean): string {
  return `BlotStudio review package: ${name}

This file holds ${figureCount} figure(s) of a paper and the ${imageCount} original image(s) they were made from, exactly as the author left them
(the final state; no edit history). It was made by BlotStudio ${appVersion} on ${createdAt}.

${openReview ? PRIVATE_INCLUDED : PRIVATE_LEFT_OUT}

There are two ways to read it.

1. With BlotStudio
   Use "Open review package" and choose this .blotreview file. It opens view-only: the figures, the images, the crops, the molecular-weight
   marks and the quantification are shown exactly as the author left them, and nothing can be changed or saved. You may change the display
   (brightness, contrast, colours) to look at an image; that is never saved, and it never changes a measured value: quantification always reads
   the original pixel values, not the display.

2. Without BlotStudio
   A .blotreview file is an ordinary zip file (rename it to .zip if your computer asks). Inside:
     standard/           each figure as a PNG (3x, on white) and an SVG, and its Figure Passport folder: passport.pdf / passport.html
                         (readable), passport.json (machine-readable), legend.txt, and pictures that outline each crop on its source image
     standard/SOURCES.txt  each original file -> where it is in this package -> its SHA-256
     library/            the BlotStudio library itself; library/assets/originals/ holds the original image files, unchanged
     manifest.json       every file in the package with its size and SHA-256

Checking the package
   Compare the SHA-256 of the whole .blotreview file with the identifier the journal's submission system shows for your upload. A copy whose
   SHA-256 differs is not the file that was uploaded. (The <name>.blotreview.sha256.txt written beside the file when it was made is only a
   convenience: whoever sends the package also sends that file, so it cannot vouch for the package by itself.) To compute it:
     Windows:  certutil -hashfile "<file>.blotreview" SHA256
     macOS:    shasum -a 256 "<file>.blotreview"
     Linux:    sha256sum "<file>.blotreview"
   Inside the package, manifest.json lists the SHA-256 of every other file. It is a corruption check: it detects damage and simple changes, so any
   single damaged or changed file can be found. Anyone who can edit the package can also rewrite the manifest, so it does not prove the package was
   never tampered with.
   To check this package without BlotStudio, use the BlotStudio passport verifier page (BlotStudio: Settings > Export > Save offline verifier).

${PASSPORT_SCOPE_TEXT}
`
}

// ---------------------------------------------------------------- manifest + zip
export async function listFiles(root: string): Promise<string[]> {
  const out: string[] = []
  const walk = async (dir: string): Promise<void> => {
    for (const e of await fsp.readdir(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) await walk(p)
      else out.push(path.relative(root, p).split(path.sep).join('/'))
    }
  }
  await walk(root)
  return out.sort()
}

const STORED_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp'])

// Prompt 273: also the share's `.blotshare` and its `.zip` for email (`prefix` = the folder name the zip's entries sit in; `shouldStop` throws to stop between files)
export async function writeZip(stage: string, files: string[], zipPath: string, prefix = '', shouldStop?: () => void): Promise<void> {
  const zip = new ZipFile()
  const out = fs.createWriteStream(zipPath, { flags: 'wx' })
  const done = new Promise<void>((resolve, reject) => {
    out.on('close', () => resolve())
    out.on('error', reject)
    zip.outputStream.on('error', reject)
  })
  zip.outputStream.pipe(out)
  for (const rel of files) zip.addFile(path.join(stage, ...rel.split('/')), `${prefix}${rel}`, { compress: !STORED_EXTENSIONS.has(path.extname(rel).toLowerCase()) })
  zip.end()
  if (!shouldStop) {
    await done
    return
  }
  // a long zip can be stopped: the stream is destroyed and the caller removes the half-written file
  const timer = setInterval(() => {
    try {
      shouldStop()
    } catch (error) {
      out.destroy(error instanceof Error ? error : new Error(String(error)))
    }
  }, 200)
  try {
    await done
  } finally {
    clearInterval(timer)
  }
}

// Two figures may share a title: `<title>`, `<title> (2)`... (case-insensitive, as Windows compares names).
function uniqueNames(titles: string[]): string[] {
  const used = new Set<string>()
  return titles.map((t) => {
    const base = safeFileName(t, 'figure')
    let name = base
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base} (${n})`
    used.add(name.toLowerCase())
    return name
  })
}

// ---------------------------------------------------------------- the whole job
export async function createReviewPackage(author: Database.Database, authorRoot: string, args: CreatePackageArgs): Promise<ReviewPackageResult> {
  const setPhase = (phase: string, done = 0, total = 0): void => {
    if (args.jobId) progressByJob.set(args.jobId, { phase, done, total })
  }
  const target = args.filePath.toLowerCase().endsWith(REVIEW_PACKAGE_EXTENSION) ? args.filePath : `${args.filePath}${REVIEW_PACKAGE_EXTENSION}`
  const destDir = path.dirname(target)
  const packageName = path.basename(target, REVIEW_PACKAGE_EXTENSION)
  const createdAt = localIsoWithOffset(args.now ?? new Date())
  const stage = await fsp.mkdtemp(path.join(os.tmpdir(), 'blotreview-'))
  const tmpZip = path.join(destDir, `.${path.basename(target)}.tmp-${crypto.randomBytes(4).toString('hex')}`)
  const warnings: string[] = []
  let lock: PackageLock | null = null
  try {
    // 0. Prompt 178 (LK-3): lock the chosen figures in the user's library BEFORE anything is copied (before 177's version stamp and the row copy below)
    setPhase('Locking the figures')
    lock = lockFiguresForPackage(author, args.figures.map((f) => f.panelId))
    args.onLocked?.()
    // 1. the cut-down library
    setPhase('Reading the figures')
    const closure = computeClosure(author, args.figures.map((f) => f.panelId), { everyChannel: args.everyChannel !== false })
    const libRoot = path.join(stage, REVIEW_PACKAGE_LIBRARY_DIR)
    const pkg = openOrCreateProjectDatabase(libRoot, { backup: false })
    let originals: PackedOriginal[]
    try {
      // Prompt 169: every problem is collected (binned figures / images from the closure, missing / mismatched originals from the copy) and refused ONCE
      const problems = [...closure.problems]
      if (problems.length === 0) copyClosureRows(author, pkg, closure, args.albumId, { openReview: args.openReview === true })
      const total = closure.imageIds.length
      let copied = 0
      setPhase('Copying original files', 0, total)
      originals = await copyOriginals(author, authorRoot, libRoot, closure.imageIds, () => setPhase('Copying original files', ++copied, total), problems)
      if (problems.length > 0) throw new PackageRefusal(problems.length === 1 ? problems[0] : `${problems.length} problems:\n${problems.join('\n')}`)
      setPhase('Measuring quantification regions')
      await fillQuantCache(pkg, libRoot, closure.imageIds)

      // 2. the standard files: the renderer's PNG (with its passport, sources pointing into library/) and SVG
      const standard = path.join(stage, REVIEW_PACKAGE_STANDARD_DIR)
      await fsp.mkdir(standard)
      const names = uniqueNames(args.figures.map((f) => f.title))
      for (let i = 0; i < args.figures.length; i++) {
        const f = args.figures[i]
        setPhase('Writing the standard files', i, args.figures.length)
        const outcome = await writeFigureExport(pkg, libRoot, {
          panelId: f.panelId,
          filePath: path.join(standard, `${names[i]}.png`),
          format: 'png',
          data: f.png,
          layout: f.layout,
          failedCropCells: f.failedCropCells,
          sourceChangedSinceLock: f.sourceChangedSinceLock,
          background: 'white',
          appVersion: args.appVersion,
          passportOn: true,
          sourcesInPackage: { libraryRoot: libRoot, packageLibraryDir: REVIEW_PACKAGE_LIBRARY_DIR, fromPassportFolder: '../..' }
        })
        if (outcome.state !== 'written') throw new Error(`The passport of "${f.title}" could not be written: ${outcome.state === 'failed' ? outcome.reason : 'off'}`)
        warnings.push(...outcome.warnings.map((w) => `${f.title}: ${w}`))
        if (f.failedCropCells > 0) warnings.push(`${f.title}: ${f.failedCropCells} crop(s) could not be drawn`)
        await fsp.writeFile(path.join(standard, `${names[i]}.svg`), f.svg, 'utf8') // plain: the passport describes the PNG
        // IR-8 (Prompt 239): every export writes its passport into the AUTHOR's library too (`<library>/passports/...`, sources referenced). The package's
        // contents are unchanged; a failure is a warning, never a failed package.
        const libraryCopy = await writeLibraryPassport(author, authorRoot, {
          panelId: f.panelId,
          format: 'png',
          data: f.png,
          exportedFilePath: path.join(standard, `${names[i]}.png`),
          exportedTo: 'review-package',
          layout: f.layout,
          failedCropCells: f.failedCropCells,
          sourceChangedSinceLock: f.sourceChangedSinceLock,
          background: 'white',
          appVersion: args.appVersion
        })
        if (libraryCopy.state === 'failed') warnings.push(`${f.title}: the library copy of its passport was not written (${libraryCopy.reason})`)
      }
      await fsp.writeFile(path.join(standard, 'SOURCES.txt'), sourcesText(originals), 'utf8')
      await fsp.writeFile(path.join(standard, 'README.txt'), readmeText(packageName, closure.figureIds.length, closure.imageIds.length, createdAt, args.appVersion, args.openReview === true), 'utf8')

      // Prompt 177: the package library is at the author's version - a library whose crop = figure upgrade is blocked (v30) must not reach the reviewer as
      // v31, where its cells would be read from their crops; the reviewer's open then upgrades the cache copy exactly as the author's would be (RP-7).
      pkg.pragma(`user_version = ${Number(author.pragma('user_version', { simple: true }))}`)
      const integrity = pkg.pragma('integrity_check', { simple: true })
      if (integrity !== 'ok') throw new Error(`The package library failed its integrity check: ${String(integrity)}`)
      const broken = pkg.prepare('PRAGMA foreign_key_check').all()
      if (broken.length > 0) throw new Error(`The package library has ${broken.length} broken reference(s)`)
      if (pkg.pragma('journal_mode', { simple: true }) !== 'delete') pkg.pragma('journal_mode = DELETE')
    } finally {
      pkg.close()
    }
    await removeDerived(libRoot)
    for (const extra of ['project.sqlite-wal', 'project.sqlite-shm', 'project.sqlite-journal']) {
      if (fs.existsSync(path.join(libRoot, extra))) throw new Error(`The package library left ${extra} behind`)
    }

    // 3. manifest.json: every other file with its size and SHA-256
    const files = await listFiles(stage)
    const entries: ReviewManifestFile[] = []
    for (let i = 0; i < files.length; i++) {
      setPhase('Hashing the package files', i, files.length)
      const p = path.join(stage, ...files[i].split('/'))
      entries.push({ path: files[i], sizeBytes: (await fsp.stat(p)).size, sha256: await sha256Stream(p) })
    }
    const albumName = args.albumId ? ((author.prepare('SELECT name FROM gallery_albums WHERE id = ?').get(args.albumId) as { name: string } | undefined)?.name ?? null) : null
    const manifest: ReviewManifest = {
      packageFormatVersion: REVIEW_PACKAGE_FORMAT_VERSION,
      app: { name: 'BlotStudio', version: args.appVersion },
      schemaVersion: Math.min(SCHEMA_VERSION, Number(author.pragma('user_version', { simple: true }))), // Prompt 177: the package library's own version (the author's)
      createdAt,
      figureCount: closure.figureIds.length,
      imageCount: closure.imageIds.length,
      albumName,
      files: entries
    }
    await fsp.writeFile(path.join(stage, REVIEW_PACKAGE_MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')

    // 4. the zip, in place by ONE rename, then its own hash beside it
    setPhase('Writing the package')
    await writeZip(stage, [REVIEW_PACKAGE_MANIFEST, ...files], tmpZip)
    await fsp.rename(tmpZip, target)
    setPhase('Hashing the package')
    const sha256 = await sha256Stream(target)
    const sizeBytes = (await fsp.stat(target)).size
    try {
      await fsp.writeFile(`${target}.sha256.txt`, `${sha256}  ${path.basename(target)}\n`, 'utf8')
    } catch (error) {
      warnings.push(`The .sha256.txt file was not written: ${error instanceof Error ? error.message : String(error)}`)
    }
    const lockedFigureCount = lock.lockedIds.length
    lock = null // the package is in place: the lock stays
    return { filePath: target, sizeBytes, sha256, figureCount: closure.figureIds.length, imageCount: closure.imageIds.length, warnings, lockedFigureCount }
  } catch (error) {
    await fsp.rm(tmpZip, { force: true }).catch(() => undefined)
    if (lock) {
      try {
        releasePackageLock(author, lock)
      } catch (releaseError) {
        console.error('[review package] could not take the figure lock back', releaseError)
      }
    }
    if (error instanceof PackageRefusal) throw new Error(`Cannot create the review package: ${error.message}`, { cause: error })
    throw error
  } finally {
    if (args.jobId) progressByJob.delete(args.jobId)
    await fsp.rm(stage, { recursive: true, force: true }).catch(() => undefined)
  }
}
