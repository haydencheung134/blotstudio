import { app } from 'electron'
import type Database from 'better-sqlite3'
import fs from 'node:fs/promises'
import type { Dirent } from 'node:fs'
import path from 'node:path'
import { detectImageMimeType, MIME_SNIFF_LENGTH } from './fileSignature'
import type { FileNavEntry, ListDirectoryResult, StatBatchEntry } from '../../shared/fileNavTypes'
import type { FolderImportScanResult } from '../../shared/importTypes'
import { execFile } from 'node:child_process'
import { hiddenNamesFromAttrib, isHiddenFolderName } from '../../shared/hiddenFolders'

// UI-20 (Prompt 172): on Windows, the names in `dirPath` with the Hidden or System attribute, from ONE `attrib` call (~0.2 s for a home folder). Null when
// the call fails or times out - the caller then uses the name rules alone. Never throws. Other platforms: hidden means a dot-name, so no call.
function windowsHiddenNames(dirPath: string): Promise<Set<string> | null> {
  if (process.platform !== 'win32') return Promise.resolve(null)
  return new Promise((resolve) => {
    execFile('attrib', ['/d', path.join(dirPath, '*')], { windowsHide: true, timeout: 3000, maxBuffer: 16 * 1024 * 1024 }, (error, stdout) => {
      resolve(error ? null : hiddenNamesFromAttrib(String(stdout)))
    })
  })
}

const FOLDER_IMPORT_MAX_DEPTH = 64

async function hasAcceptedImageSignature(filePath: string): Promise<boolean> {
  let handle: fs.FileHandle | undefined
  try {
    handle = await fs.open(filePath, 'r')
    const header = Buffer.alloc(MIME_SNIFF_LENGTH)
    const { bytesRead } = await handle.read(header, 0, header.length, 0)
    return detectImageMimeType(header.subarray(0, bytesRead)) !== null
  } catch {
    return false
  } finally {
    await handle?.close()
  }
}

// Folder imports do not follow symlinks/junctions. `realpath` also guards against unusual
// directory aliases, and the depth cap keeps a malformed source tree bounded.
export async function scanFolderForImages(folderPath: string): Promise<FolderImportScanResult> {
  const rootPath = path.resolve(folderPath)
  const rootName = path.basename(rootPath) || rootPath
  const files: FolderImportScanResult['files'] = []
  const visitedDirectories = new Set<string>()

  const walk = async (directory: string, relativeDestination: string[], depth: number): Promise<void> => {
    if (depth > FOLDER_IMPORT_MAX_DEPTH) return
    let realDirectory: string
    let entries: Dirent[]
    try {
      realDirectory = await fs.realpath(directory)
      if (visitedDirectories.has(realDirectory)) return
      visitedDirectories.add(realDirectory)
      entries = await fs.readdir(directory, { withFileTypes: true })
    } catch {
      return
    }

    entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }))
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue
      const entryPath = path.join(directory, entry.name)
      if (entry.isDirectory()) {
        await walk(entryPath, [...relativeDestination, entry.name], depth + 1)
      } else if (entry.isFile() && await hasAcceptedImageSignature(entryPath)) {
        files.push({ path: entryPath, relativeDestination })
      }
    }
  }

  await walk(rootPath, [], 0)
  return { rootName, files }
}

// §8.2.1 exact sort: folders always before files; case-insensitive, natural-numeric within a type.
function sortEntries(entries: FileNavEntry[]): void {
  entries.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'directory' ? -1 : 1
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true })
  })
}

// "A directory that fails to read (permission denied, etc.) shows an inline error in the main
// pane (Can't access this folder.) rather than crashing the navigator." Also doubles as the
// path bar's "invalid path" check (any error here means don't navigate).
export async function listDirectory(dirPath: string): Promise<ListDirectoryResult> {
  let dirents
  try {
    dirents = await fs.readdir(dirPath, { withFileTypes: true })
  } catch {
    return { entries: [], error: "Can't access this folder." }
  }

  const osHidden = dirents.some((d) => d.isDirectory()) ? await windowsHiddenNames(dirPath) : null
  const entries: FileNavEntry[] = []
  for (const dirent of dirents) {
    const entryPath = path.join(dirPath, dirent.name)
    try {
      const stat = await fs.stat(entryPath)
      entries.push({
        name: dirent.name,
        path: entryPath,
        type: dirent.isDirectory() ? 'directory' : 'file',
        sizeBytes: stat.size,
        modifiedAt: stat.mtime.toISOString(),
        ...(dirent.isDirectory() && (isHiddenFolderName(dirent.name) || osHidden?.has(dirent.name.toLowerCase()) === true) ? { hidden: true } : {})
      })
    } catch {
      // Unreadable entry (broken symlink, permission edge case) — skip it rather than fail the
      // whole listing.
    }
  }

  sortEntries(entries)
  return { entries }
}

export function getHomeDir(): string {
  return app.getPath('home')
}

export async function getDrives(): Promise<string[]> {
  if (process.platform === 'win32') {
    const candidates = Array.from({ length: 26 }, (_, i) => `${String.fromCharCode(65 + i)}:\\`)
    const checks = await Promise.allSettled(candidates.map((d) => fs.access(d)))
    return candidates.filter((_, i) => checks[i].status === 'fulfilled')
  }

  // macOS (and other unix-likes): '/' plus any mounted volumes under /Volumes.
  const drives = ['/']
  try {
    const volumeEntries = await fs.readdir('/Volumes', { withFileTypes: true })
    for (const v of volumeEntries) {
      if (v.isDirectory()) drives.push(path.join('/Volumes', v.name))
    }
  } catch {
    // /Volumes not present/readable on this platform — '/' alone is still valid.
  }
  return drives
}

// §8.2.2 Stage 1: fs.stat only, no file content read — cheap, runs for every visible image file
// as the listing loads. Takes `db` explicitly (consistent with importFiles(db, ...) etc.) —
// callers (the IPC handler) supply getProjectDb() at the call site rather than this function
// reaching for the singleton itself.
export async function statBatch(db: Database.Database, paths: string[]): Promise<StatBatchEntry[]> {
  const stats: Array<{ path: string; sizeBytes: number }> = []
  for (const p of paths) {
    try {
      const stat = await fs.stat(p)
      stats.push({ path: p, sizeBytes: stat.size })
    } catch {
      // Unreadable path — skip it (also how existence checks via statBatch report "doesn't exist").
    }
  }

  if (stats.length === 0) return []

  const uniqueSizes = [...new Set(stats.map((s) => s.sizeBytes))]
  const placeholders = uniqueSizes.map(() => '?').join(', ')
  const matchingSizes = new Set(
    (
      db
        .prepare(`SELECT DISTINCT file_size_bytes FROM images WHERE file_size_bytes IN (${placeholders})`)
        .all(...uniqueSizes) as Array<{ file_size_bytes: number }>
    ).map((r) => r.file_size_bytes)
  )

  return stats.map((s) => ({ ...s, possibleDuplicate: matchingSizes.has(s.sizeBytes) }))
}
