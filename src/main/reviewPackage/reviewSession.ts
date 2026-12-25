// Prompt 167 (spec 10C RP-5 / RP-6) - the review package session: `Open review package` unpacks the file into `<userData>/review-packages/<sha12>/` and opens
// its `library/` through the normal library-opening path, VIEW-ONLY. Like switching libraries (section 0.5), an already-open library is not hot-swapped: the
// app relaunches, and the launch flow opens the package for that ONE run (a small `open.json` beside the caches, consumed at launch), without touching
// `lastOpenedLibraryPath` / the recent libraries. `Close package` (or simply quitting) returns to the previous library; the cache copy is deleted on close,
// and any left-over cache folder is swept at the next launch. The author's library and the package file are never written.
import { app } from 'electron'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { closeProject, isProjectOpen, openProjectAt } from '../project/currentProject'
import { relaunchApplication } from '../library/libraryActions'
import { recordReviewPackageOpened } from '../settings/appSettings'
import { setDerivedCacheRoot, setProtectedFolder, setViewOnly } from '../viewOnly'
import { SCHEMA_VERSION } from '../db/schema'
import { ReviewPackageRefusal, unpackReviewPackage, type UnpackedPackage } from './openPackage'
import { checkPackageDatabase } from './packageDbCheck'
import { endTutorialSession, isTutorialActive } from '../tutorial/tutorialSession'
import type { ReviewPackageSession } from '../../shared/libraryTypes'

interface PendingOpen extends ReviewPackageSession {
  cacheDir: string
  libraryRoot: string
}

let active: PendingOpen | null = null
let tutorialOwned = false // Prompt 311 (TU-R1)

export function reviewCacheBase(): string {
  return path.join(app.getPath('userData'), 'review-packages')
}
const pendingFile = (): string => path.join(reviewCacheBase(), 'open.json')

export function activeReviewPackage(): ReviewPackageSession | null {
  if (!active) return null
  return { name: active.name, fileName: active.fileName, sha256: active.sha256, altered: active.altered, madeWith: active.madeWith, migratedFromSchema: active.migratedFromSchema }
}

// Prompt 236 (IR-2): the folder the open package was unpacked into (its `standard/` holds the PNGs `Re-draw and compare` reads); null when no package is open
export function activeReviewCacheDir(): string | null {
  return active?.cacheDir ?? null
}

// Q-2 (Prompt 242): the caches the app builds while the package is open, OUTSIDE its unpacked copy: `<cache base>/<copy>.caches/`, deleted when the package closes
// (and, being another folder of the cache base, swept at the next launch)
export const derivedCacheDirOf = (cacheDir: string): string => `${path.resolve(cacheDir)}.caches`

function start(p: PendingOpen, protect: string = reviewCacheBase()): void {
  setDerivedCacheRoot(p.libraryRoot, derivedCacheDirOf(p.cacheDir))
  openProjectAt(p.libraryRoot, { viewOnly: true }) // older schema: the normal migrations run here, on the cache copy only
  setProtectedFolder(protect)
  active = p
  tutorialOwned = false
}

// Prompt 311 (spec Rev 338 TU-R1): the `Review a figure` tour's sample package (already unpacked by the tutorial into its own temp folder) opens view-only in this
// process; the tutorial has closed its sample library first. It never goes on the recent list, and its unpacked copy and caches sit inside the tutorial's session
// folder (Exit and the next launch's sweep remove them).
export function startTutorialReviewPackage(unpacked: UnpackedPackage): void {
  start(
    { name: unpacked.name, fileName: path.basename(unpacked.packagePath), sha256: unpacked.sha256, altered: unpacked.altered, madeWith: unpacked.manifest.app?.version ?? null, migratedFromSchema: null, cacheDir: unpacked.cacheDir, libraryRoot: unpacked.libraryRoot },
    path.dirname(unpacked.cacheDir)
  )
  tutorialOwned = true
}

// Prompt 311 (TU-R1): the open package is the tour's own sample (closing it ends the tutorial)
export function isTutorialReviewPackage(): boolean {
  return active !== null && tutorialOwned
}

// The launch flow: a package chosen in the previous run opens now (once); every other cache folder is removed.
export async function consumePendingReviewPackage(): Promise<boolean> {
  let pending: PendingOpen | null
  try {
    pending = JSON.parse(await fsp.readFile(pendingFile(), 'utf8')) as PendingOpen
  } catch {
    pending = null
  }
  await fsp.rm(pendingFile(), { force: true }).catch(() => undefined)
  try {
    for (const entry of await fsp.readdir(reviewCacheBase())) {
      const dir = path.join(reviewCacheBase(), entry)
      if (pending && path.resolve(dir) === path.resolve(pending.cacheDir)) continue
      await fsp.rm(dir, { recursive: true, force: true }).catch(() => undefined)
    }
  } catch {
    // no cache folder yet
  }
  if (!pending || !fs.existsSync(path.join(pending.libraryRoot, 'project.sqlite'))) return false
  // Prompt 237 (IR-7): checked again at launch (the cache copy sat on disk across the relaunch); a refusal opens nothing and removes the copy
  const checked = checkPackageDatabase(path.join(pending.libraryRoot, 'project.sqlite'))
  if (!checked.ok) {
    console.warn(`[review package] refused at launch: ${checked.kind === 'unsafe' ? checked.reason : `schema ${checked.schemaVersion}`}`)
    await fsp.rm(pending.cacheDir, { recursive: true, force: true }).catch(() => undefined)
    return false
  }
  start(pending)
  return true
}

export async function openReviewPackageFile(packagePath: string): Promise<{ ok: true } | { ok: false; reason: string }> {
  let unpacked
  try {
    unpacked = await unpackReviewPackage(packagePath, reviewCacheBase())
  } catch (error) {
    return { ok: false, reason: error instanceof ReviewPackageRefusal || error instanceof Error ? error.message : String(error) }
  }
  const pending: PendingOpen = {
    name: unpacked.name,
    fileName: path.basename(packagePath),
    sha256: unpacked.sha256,
    altered: unpacked.altered,
    madeWith: unpacked.manifest.app?.version ?? null,
    migratedFromSchema: null,
    cacheDir: unpacked.cacheDir,
    libraryRoot: unpacked.libraryRoot
  }
  if (unpacked.schemaVersion < SCHEMA_VERSION) pending.migratedFromSchema = unpacked.schemaVersion
  // Prompt 196 (RP-27): the package goes on the recent list (its `.blotreview` path, never the cache copy); lastOpenedLibraryPath is not touched
  await recordReviewPackageOpened({ path: packagePath, name: unpacked.name }).catch(() => undefined)
  return openPrepared(pending)
}

// Prompt 274 (SH-4 `Look inside`): a share's library, already copied into the review cache with its raw files (addShare.ts prepareLookInside), opens view-only the
// same way as a package (the relaunch when a library is open). It is not put on the recent list (that list holds `.blotreview` files).
export async function openShareLookInside(prepared: { cacheDir: string; libraryRoot: string; sha256: string }, info: { name: string; fileName: string; madeWith: string | null; migratedFromSchema: number | null }): Promise<{ ok: true } | { ok: false; reason: string }> {
  return openPrepared({ name: info.name, fileName: info.fileName, sha256: prepared.sha256, altered: [], madeWith: info.madeWith, migratedFromSchema: info.migratedFromSchema, cacheDir: prepared.cacheDir, libraryRoot: prepared.libraryRoot })
}

async function openPrepared(pending: PendingOpen): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (isProjectOpen()) {
    if (isTutorialActive()) await endTutorialSession() // Prompt 181: a package opened during the tutorial ends it (sample deleted, settings put back)
    await fsp.writeFile(pendingFile(), JSON.stringify(pending), 'utf8')
    closeProject()
    await relaunchApplication()
    return { ok: true } // unreachable in practice: the app relaunches
  }
  start(pending)
  return { ok: true }
}

// Prompt 196 (RP-27): a recent-list entry opens its `.blotreview` file again (no picker). A file that no longer exists gets a sentence, not a raw error.
export async function openReviewPackagePath(packagePath: string): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (!fs.existsSync(packagePath)) return { ok: false, reason: 'Could not open that review package: the file no longer exists.' }
  return openReviewPackageFile(packagePath)
}

// The package closes: the cache library is closed, view-only ends and the cache copy is deleted (separate from the relaunch so the verify script drives it).
export async function endReviewSession(): Promise<void> {
  const closing = active
  closeProject()
  setViewOnly(false)
  setProtectedFolder(null)
  setDerivedCacheRoot(null)
  active = null
  tutorialOwned = false
  if (closing) {
    await fsp.rm(closing.cacheDir, { recursive: true, force: true }).catch(() => undefined)
    await fsp.rm(derivedCacheDirOf(closing.cacheDir), { recursive: true, force: true }).catch(() => undefined)
  }
}

export async function closeReviewPackage(): Promise<void> {
  await endReviewSession()
  await relaunchApplication() // back to the previous library (lastOpenedLibraryPath was never changed)
}
