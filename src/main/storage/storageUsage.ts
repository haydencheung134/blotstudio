// SC-2 (Prompt 148) - sizes by category and the cache clearer. Pure fs + path (no Electron, no database): the caller gives the project root. NEVER touches assets/originals, the
// database or a backup: `clearRebuildableCaches` only walks the four derived directories, never follows a symbolic link, skips temp files and anything written in the last minute
// (a build in progress), and leaves a file it cannot delete (in use) alone.
import fs from 'node:fs/promises'
import path from 'node:path'
import type { ClearCachesResult, StorageUsage } from '../../shared/storageTypes'

export const REBUILDABLE_DIRS = ['decoded', 'renditions', 'working', 'gallery'] as const
export const IN_USE_WINDOW_MS = 60_000

interface Walked {
  bytes: number
  files: number
}

async function walk(dir: string, visit?: (file: string, size: number, mtimeMs: number) => Promise<void>): Promise<Walked> {
  const total: Walked = { bytes: 0, files: 0 }
  let entries: Array<import('node:fs').Dirent>
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return total
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isSymbolicLink()) continue // never follow a link out of the library
    if (entry.isDirectory()) {
      const inner = await walk(full, visit)
      total.bytes += inner.bytes
      total.files += inner.files
    } else if (entry.isFile()) {
      try {
        const stat = await fs.stat(full)
        total.bytes += stat.size
        total.files += 1
        if (visit) await visit(full, stat.size, stat.mtimeMs)
      } catch {
        // vanished while walking
      }
    }
  }
  return total
}

export async function computeStorageUsage(projectRoot: string): Promise<StorageUsage> {
  const assets = path.join(projectRoot, 'assets')
  const [originals, decoded, renditions, working, gallery] = await Promise.all(['originals', ...REBUILDABLE_DIRS].map((name) => walk(path.join(assets, name))))
  let database = 0
  let backups = 0
  try {
    for (const name of await fs.readdir(projectRoot)) {
      const stat = await fs.stat(path.join(projectRoot, name)).catch(() => null)
      if (!stat?.isFile()) continue
      if (/\.bak$/i.test(name)) backups += stat.size
      else if (/\.sqlite(-wal|-shm)?$/i.test(name)) database += stat.size
    }
  } catch {
    // no project folder listing
  }
  return {
    originals: originals.bytes,
    database,
    backups,
    decoded: decoded.bytes,
    renditions: renditions.bytes,
    working: working.bytes,
    gallery: gallery.bytes,
    rebuildable: decoded.bytes + renditions.bytes + working.bytes + gallery.bytes,
    fileCounts: { originals: originals.files, decoded: decoded.files, renditions: renditions.files, working: working.files, gallery: gallery.files }
  }
}

async function removeEmptyDirs(dir: string, keepRoot: boolean): Promise<void> {
  let entries: Array<import('node:fs').Dirent>
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) if (entry.isDirectory() && !entry.isSymbolicLink()) await removeEmptyDirs(path.join(dir, entry.name), false)
  if (!keepRoot) await fs.rmdir(dir).catch(() => undefined) // only succeeds when empty
}

export async function clearRebuildableCaches(projectRoot: string, now: number = Date.now()): Promise<ClearCachesResult> {
  const result: ClearCachesResult = { freedBytes: 0, deletedFiles: 0, skippedFiles: 0 }
  const assets = path.join(projectRoot, 'assets')
  for (const name of REBUILDABLE_DIRS) {
    const root = path.join(assets, name)
    await walk(root, async (file, size, mtimeMs) => {
      const base = path.basename(file)
      if (/\.tmp$|\.tmp\.|\.replace-tmp/.test(base) || now - mtimeMs < IN_USE_WINDOW_MS) {
        result.skippedFiles++
        return
      }
      try {
        await fs.unlink(file)
        result.freedBytes += size
        result.deletedFiles++
      } catch {
        result.skippedFiles++ // in use (or already gone): left alone
      }
    })
    await removeEmptyDirs(root, true)
  }
  return result
}
