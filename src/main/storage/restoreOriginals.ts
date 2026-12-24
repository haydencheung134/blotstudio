// Prompt 256 (spec Rev 319 RS-1..RS-3) - put a missing stored original back from the same original file.
// An image's stored file (assets/originals, section 8.3.4.2) can be gone while its database row stays (the sweep of another copy of the database deleted it,
// RS-4; or it was deleted by hand). A file whose SHA-256 equals the row's content_hash IS that original: Restore writes it back under the name the resolver
// looks for, then rebuilds its previews and caches as an import would. No database row changes (no undo step, no history row), so crops, display, regions,
// figures and locks stay exactly as they are. Restoring never overwrites a file: an image whose stored file is present is never touched.
import type Database from 'better-sqlite3'
import fs from 'node:fs/promises'
import fsSync from 'node:fs'
import path from 'node:path'
import { readHeader } from '../import/importPipeline'
import { detectImageMimeType, MIME_SNIFF_LENGTH } from '../import/fileSignature'
import { sha256Stream } from '../import/hash'
import { rasterizeSvgToPng } from '../import/rasterizeSvg'
import { prepareOriginal } from '../import/prepareOriginal'
import { identifyInstrumentFormat } from '../import/formats/registry'
import { isLive } from '../db/liveImages'
import { companionNameFor, originalsDir, parseVersionedName, readableOriginalName, renditionDirFor, resolveOriginalPathSync, storedFileMissing } from './originalFiles'
import type { RestoreCheck, RestoreFolderResult, RestoreResult } from '../../shared/restoreTypes'

interface ImageFileRow {
  id: string
  name: string
  content_hash: string
  mime_type: string
  display_min: number | null
  display_max: number | null
  display_gamma: number | null
}

function rowOf(db: Database.Database, imageId: string): ImageFileRow | undefined {
  return db
    .prepare('SELECT i.id, COALESCE(f.name, i.original_filename) AS name, i.content_hash, i.mime_type, i.display_min, i.display_max, i.display_gamma FROM images i LEFT JOIN filesystem_items f ON f.id = i.id WHERE i.id = ?')
    .get(imageId) as ImageFileRow | undefined
}

export { storedFileMissing }

// The images (not in the Recycle Bin) whose stored file the resolver cannot find. One directory listing for the whole library (counted when Settings > Storage
// opens, never at library open).
export function listMissingImages(db: Database.Database, projectRoot: string): ImageFileRow[] {
  let entries: string[]
  try {
    entries = fsSync.readdirSync(originalsDir(projectRoot))
  } catch {
    entries = []
  }
  const byId = new Map<string, string[]>()
  for (const name of entries) {
    const id = parseVersionedName(name)?.imageId ?? name.split('.')[0]
    const list = byId.get(id)
    if (list) list.push(name)
    else byId.set(id, [name])
  }
  const rows = db
    .prepare('SELECT i.id, COALESCE(f.name, i.original_filename) AS name, i.content_hash, i.mime_type, i.display_min, i.display_max, i.display_gamma FROM images i LEFT JOIN filesystem_items f ON f.id = i.id ORDER BY name, i.id')
    .all() as ImageFileRow[]
  const missing: ImageFileRow[] = []
  for (const row of rows) {
    const own = byId.get(row.id)
    // the cheap test first: no file at all under this id; otherwise the resolver's own rules (a versioned name for the row's hash, else a legacy one)
    if (own && resolveOriginalPathSync(projectRoot, row.id, row.content_hash) !== null) continue
    if (isLive(db, row.id)) missing.push(row)
  }
  return missing
}

// Prompt 272 (RN-1): a restored original gets the readable `<name> -- <id>.r<hash12>.<ext>` (the readable part from the restored file's own name), which the resolver finds for the
// row's hash whatever name the image had before (legacy or versioned). Its renditions are rebuilt in the hash-keyed folder.
function targetPathFor(projectRoot: string, row: ImageFileRow, sourceName: string, ext: string): string {
  const dir = originalsDir(projectRoot)
  return path.join(dir, readableOriginalName(dir, sourceName, row.id, row.content_hash, ext))
}

const sameHash = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

// RS-1: is this file the image's missing original? Hashes the file only when the stored file is missing.
export async function checkRestore(db: Database.Database, projectRoot: string, imageId: string, filePath: string): Promise<RestoreCheck> {
  const row = rowOf(db, imageId)
  if (!row) return { restorable: false, storedMissing: false }
  if (resolveOriginalPathSync(projectRoot, imageId, row.content_hash) !== null) return { restorable: false, storedMissing: false }
  let hash: string
  try {
    hash = await sha256Stream(filePath)
  } catch {
    return { restorable: false, storedMissing: true }
  }
  return { restorable: sameHash(hash, row.content_hash), storedMissing: true, imageName: row.name, fileName: path.basename(filePath) }
}

// Test hook (verify scripts only): how many times restoreImageFile rebuilt previews.
let rebuilds = 0
export function restoreRebuildCount(): number {
  return rebuilds
}

export async function restoreImageFile(db: Database.Database, projectRoot: string, imageId: string, filePath: string, knownHash?: string): Promise<RestoreResult> {
  const row = rowOf(db, imageId)
  if (!row) return { ok: false, reason: 'That image no longer exists.' }
  if (resolveOriginalPathSync(projectRoot, imageId, row.content_hash) !== null) return { ok: false, reason: 'The stored copy of this image is already there; nothing was restored.' }
  let hash: string
  try {
    hash = knownHash ?? (await sha256Stream(filePath))
  } catch {
    return { ok: false, reason: 'That file could not be read.' }
  }
  if (!sameHash(hash, row.content_hash)) return { ok: false, reason: 'That file is not the same original: its content differs.' }

  // what to write: an SVG import stored its PNG rasterisation (the row's hash is the SVG's); everything else is a byte copy
  let svg: boolean
  try {
    svg = detectImageMimeType(await readHeader(filePath, MIME_SNIFF_LENGTH)) === 'image/svg+xml'
  } catch {
    svg = false
  }
  const ext = svg ? '.png' : path.extname(filePath)
  const target = targetPathFor(projectRoot, row, path.basename(filePath), ext)
  const temp = `${target}.restore-${process.pid}.tmp` // never matched by the resolver or the sweep (`.tmp`, extra dots)
  await fs.mkdir(path.dirname(target), { recursive: true })
  try {
    if (svg) await fs.writeFile(temp, await rasterizeSvgToPng(await fs.readFile(filePath)))
    else await fs.copyFile(filePath, temp)
    if (fsSync.existsSync(target)) throw new Error('A file with the stored name is already there; nothing was restored.')
    await fs.rename(temp, target)
  } catch (error) {
    await fs.rm(temp, { force: true }).catch(() => undefined)
    return { ok: false, reason: error instanceof Error ? error.message : String(error) }
  }
  // a paired instrument format's companion (the Typhoon `.inf` beside its `.img`) when it is gone too; an existing one is never overwritten
  const format = identifyInstrumentFormat(target)
  for (const companion of format?.companionFiles?.(filePath) ?? []) {
    const to = path.join(path.dirname(target), companionNameFor(path.basename(target), path.extname(companion)))
    if (!fsSync.existsSync(to)) await fs.copyFile(companion, to).catch(() => undefined)
  }
  // previews and caches, as an import builds them (statistics are recomputed but not written: the row keeps its own)
  try {
    const display = row.display_min !== null && row.display_max !== null ? { min: row.display_min, max: row.display_max, gamma: row.display_gamma ?? 1 } : null
    await prepareOriginal(projectRoot, imageId, row.content_hash, target, row.mime_type, { formatId: format?.id, display, renditionsDir: renditionDirFor(projectRoot, imageId, target) })
    rebuilds++
  } catch {
    // the original is back; a preview that could not be built now is built when it is first needed (ensureRenditionPath)
  }
  return { ok: true, imageId, fileName: path.basename(target) }
}

// RS-3: every file directly in `folder` (not subfolders) whose hash matches a missing image restores it (all images sharing that hash). Stops between files
// when `cancelled()` says so.
export async function restoreFromFolder(
  db: Database.Database,
  projectRoot: string,
  folder: string,
  hooks: { onProgress?: (done: number, total: number, fileName: string) => void; cancelled?: () => boolean } = {}
): Promise<RestoreFolderResult> {
  const missingBefore = listMissingImages(db, projectRoot)
  const byHash = new Map<string, ImageFileRow[]>()
  for (const row of missingBefore) {
    const key = row.content_hash.toLowerCase()
    byHash.set(key, [...(byHash.get(key) ?? []), row])
  }
  let files: string[]
  try {
    files = (await fs.readdir(folder, { withFileTypes: true }))
      .filter((e) => e.isFile())
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b))
  } catch {
    return { ok: false, reason: 'That folder could not be read.', restored: 0, missingBefore: missingBefore.length, stillMissing: missingBefore.map((r) => r.name), cancelled: false, filesChecked: 0 }
  }
  let restored = 0
  let checked = 0
  let cancelled = false
  for (const name of files) {
    if (byHash.size === 0) break
    if (hooks.cancelled?.()) {
      cancelled = true
      break
    }
    hooks.onProgress?.(checked, files.length, name)
    const full = path.join(folder, name)
    let hash: string
    try {
      hash = (await sha256Stream(full)).toLowerCase()
    } catch {
      checked++
      continue
    }
    checked++
    const matches = byHash.get(hash)
    if (!matches) continue
    byHash.delete(hash) // a duplicate file with the same content finds nothing left to restore
    for (const row of matches) if ((await restoreImageFile(db, projectRoot, row.id, full, hash)).ok) restored++
  }
  hooks.onProgress?.(checked, files.length, '')
  const stillMissing = listMissingImages(db, projectRoot).map((r) => r.name)
  return { ok: true, restored, missingBefore: missingBefore.length, stillMissing, cancelled, filesChecked: checked }
}

export function missingSummary(db: Database.Database, projectRoot: string): { count: number; names: string[] } {
  const missing = listMissingImages(db, projectRoot)
  return { count: missing.length, names: missing.map((r) => r.name) }
}
