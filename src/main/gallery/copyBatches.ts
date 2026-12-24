// §10A.5 - temp files behind `Copy` (several figures as separate image FILES on the clipboard).
// Layout:   <tmp>/BlotStudio-gallery-copy/<batchId>/<Figure title>.png
// POLICY (the clipboard keeps pointing at these files until something else is copied, and a paste can happen minutes or hours later, so they must NOT
// be removed eagerly):
//   * a new Copy removes OTHER batches older than RETENTION_MS (default 2 h) - never the new one, never a younger one;
//   * app start does the same sweep (nothing is removed at quit: the clipboard may still reference the newest batch);
//   * a cancelled / failed copy discards its own batch at once.
// Pure fs + path (no Electron), so it is testable.
import fs from 'node:fs'
import path from 'node:path'

export const RETENTION_MS = 2 * 60 * 60 * 1000
export const BATCH_FOLDER = 'BlotStudio-gallery-copy'
const ID_RE = /^[A-Za-z0-9-]{8,64}$/

export function batchesRoot(tempDir: string): string {
  return path.join(tempDir, BATCH_FOLDER)
}

function assertBatchId(id: string): void {
  if (!ID_RE.test(id)) throw new Error('Invalid copy batch id')
}

// File names come from the renderer: a bare name only - no separators, no traversal, no empty / dot names.
export function assertBareFileName(name: string): void {
  const hasControl = [...name].some((ch) => ch.charCodeAt(0) < 32)
  if (!name || name !== path.basename(name) || hasControl || /[\\/:*?"<>|]/.test(name) || name === '.' || name === '..') throw new Error('Invalid file name')
}

export function batchDir(tempDir: string, batchId: string): string {
  assertBatchId(batchId)
  return path.join(batchesRoot(tempDir), batchId)
}

export function stageFile(tempDir: string, batchId: string, fileName: string, data: Uint8Array): string {
  assertBareFileName(fileName)
  const dir = batchDir(tempDir, batchId)
  fs.mkdirSync(dir, { recursive: true })
  const target = path.join(dir, fileName)
  fs.writeFileSync(target, data)
  return target
}

// The full paths of the named staged files, in the order given. Throws if one is missing (the batch was swept or discarded).
export function stagedPaths(tempDir: string, batchId: string, fileNames: readonly string[]): string[] {
  const dir = batchDir(tempDir, batchId)
  return fileNames.map((name) => {
    assertBareFileName(name)
    const p = path.join(dir, name)
    if (!fs.existsSync(p)) throw new Error(`Staged file is missing: ${name}`)
    return p
  })
}

export function discardBatch(tempDir: string, batchId: string): void {
  try {
    fs.rmSync(batchDir(tempDir, batchId), { recursive: true, force: true })
  } catch {
    // retried by a later sweep
  }
}

// Removes every batch folder older than `maxAgeMs` (by modified time), except `keepId`. Returns the removed batch ids.
export function sweepOldBatches(tempDir: string, now: number = Date.now(), maxAgeMs: number = RETENTION_MS, keepId: string | null = null): string[] {
  const root = batchesRoot(tempDir)
  let names: string[]
  try {
    names = fs.readdirSync(root)
  } catch {
    return []
  }
  const removed: string[] = []
  for (const name of names) {
    if (name === keepId || !ID_RE.test(name)) continue
    const dir = path.join(root, name)
    try {
      const stat = fs.statSync(dir)
      if (!stat.isDirectory() || now - stat.mtimeMs < maxAgeMs) continue
      fs.rmSync(dir, { recursive: true, force: true })
      removed.push(name)
    } catch {
      // skip; retried later
    }
  }
  return removed
}

// A name that does not exist yet in `folder` (`Title.png`, `Title (2).png`, ...). Used when saving into a user's own folder: never overwrite.
export function freeFileName(folder: string, fileName: string): string {
  assertBareFileName(fileName)
  const ext = path.extname(fileName)
  const base = fileName.slice(0, fileName.length - ext.length)
  const exists = (n: string): boolean => fs.existsSync(path.join(folder, n))
  if (!exists(fileName)) return fileName
  for (let n = 2; ; n += 1) {
    const candidate = `${base} (${n})${ext}`
    if (!exists(candidate)) return candidate
  }
}
