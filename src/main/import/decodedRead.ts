// Prompt 232 (spec 10D AI-19) - the READ half of the decoded-pixel cache, split out of decodedCache.ts unchanged (decodedCache re-exports every name), so a
// read-only reader (the AI assistant server) can read a library's `assets/decoded/<imageId>.f32` + sidecar without importing the cache writer or the
// cache-budget bookkeeping (touchImage). Nothing here writes, touches a file time or decodes.
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { derivedCacheRoot } from '../viewOnly'
import type { DecodedSidecar } from './decodedBuild'

export interface DecodedEntry {
  f32Path: string
  sidecar: DecodedSidecar
}

export function decodedDir(projectRoot: string): string {
  return path.join(derivedCacheRoot(projectRoot), 'assets', 'decoded') // Q-2: outside an open package's copy
}
export function decodedPaths(projectRoot: string, imageId: string): { f32Path: string; sidecarPath: string } {
  const dir = decodedDir(projectRoot)
  return { f32Path: path.join(dir, `${imageId}.f32`), sidecarPath: path.join(dir, `${imageId}.json`) }
}

export function readSidecarIfValid(projectRoot: string, imageId: string, contentHash: string): DecodedEntry | null {
  const { f32Path, sidecarPath } = decodedPaths(projectRoot, imageId)
  try {
    const sidecar = JSON.parse(fs.readFileSync(sidecarPath, 'utf8')) as DecodedSidecar
    if (sidecar.version !== 2 || sidecar.contentHash !== contentHash) return null
    if (fs.statSync(f32Path).size !== sidecar.w * sidecar.h * 4) return null
    return { f32Path, sidecar }
  } catch {
    return null
  }
}

// The whole decoded image (stored orientation). For renditions; a window read (below) is used for measurements.
export async function readDecodedAll(entry: DecodedEntry): Promise<Float32Array> {
  const bytes = await fsp.readFile(entry.f32Path)
  return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length))
}

// An axis-aligned window of the decoded image (stored orientation, already clamped to the image by the caller): reads only the rows it needs.
export async function readDecodedWindow(entry: DecodedEntry, left: number, top: number, width: number, height: number): Promise<Float32Array> {
  const w = entry.sidecar.w
  const out = new Float32Array(width * height)
  const handle = await fsp.open(entry.f32Path, 'r')
  try {
    const rowBytes = w * 4
    const block = Buffer.alloc(rowBytes * height)
    const { bytesRead } = await handle.read(block, 0, block.length, top * rowBytes)
    if (bytesRead < block.length) throw new Error('The decoded-pixel cache is shorter than expected.')
    const all = new Float32Array(block.buffer, block.byteOffset, block.length / 4)
    for (let y = 0; y < height; y++) out.set(all.subarray(y * w + left, y * w + left + width), y * width)
  } finally {
    await handle.close()
  }
  return out
}
