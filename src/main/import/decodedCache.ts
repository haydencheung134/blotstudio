// §8.2.5.3 (Prompt 117) - the decoded-pixel cache: `assets/decoded/<imageId>.f32` (raw little-endian float32, width x height, ONE channel,
// in the STORED file's orientation) + `<imageId>.json` sidecar. Derived data: built lazily on first need, safe to delete, rebuilt on demand,
// never part of undo and never stored in the database.
import { noteCacheWrite, touchImage, withSpaceRetry } from '../storage/cacheBudget'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { Worker } from 'node:worker_threads'
import sharp from 'sharp'
import { computeStats } from '../../shared/floatWindow'
import { buildDecodedFromFormat, buildDecodedFromTiff, writeDecodedFiles, type DecodedSidecar } from './decodedBuild'
import { identifyInstrumentFormat } from './formats/registry'
import { readTiffInfo, TiffError } from './tiffReader'
import { decodedDir, decodedPaths, readDecodedAll, readDecodedWindow, readSidecarIfValid, type DecodedEntry } from './decodedRead'
import { nativePath } from '../storage/longPath'

export type { DecodedSidecar }
// Prompt 232: the read half lives in decodedRead.ts (a read-only reader imports it without this module's writer); re-exported unchanged
export { decodedDir, decodedPaths, readDecodedAll, readDecodedWindow, readSidecarIfValid, type DecodedEntry }

// The worker file is bundled by electron-vite (`?modulePath`, see src/main/index.ts) so its path only exists in the packaged/dev app. Scripts
// run without it and decode inline - the same code, just on the calling thread.
let workerPath: string | null = null
export function setDecodeWorkerPath(value: string | null): void {
  workerPath = value
}

interface BuildJob {
  src: string
  f32Path: string
  sidecarPath: string
  contentHash: string
  formatId?: string // §8.2.6: decode with this registered instrument format instead of the TIFF reader
}

function runInWorker(job: BuildJob): Promise<DecodedSidecar> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(workerPath as string, { workerData: job })
    let settled = false
    worker.once('message', (msg: { ok: boolean; sidecar?: DecodedSidecar; code?: string; message?: string }) => {
      settled = true
      if (msg.ok && msg.sidecar) resolve(msg.sidecar)
      else reject(new TiffError(msg.message ?? 'Decoding failed.', msg.code === 'unsupported-float-layout' ? 'unsupported-float-layout' : msg.code === 'truncated' ? 'truncated' : 'bad-layout'))
      void worker.terminate()
    })
    worker.once('error', (error) => {
      if (!settled) reject(error)
    })
    worker.once('exit', (code) => {
      if (!settled) reject(new Error(`The decode worker exited unexpectedly (code ${code}).`))
    })
  })
}

async function buildFromTiff(job: BuildJob): Promise<DecodedSidecar> {
  if (workerPath) return runInWorker(job)
  await new Promise<void>((resolve) => setImmediate(resolve)) // inline: at least let pending I/O run first
  if (job.formatId) return buildDecodedFromFormat(job.formatId, job.src, job.f32Path, job.sidecarPath, job.contentHash)
  return buildDecodedFromTiff(job.src, job.f32Path, job.sidecarPath, job.contentHash)
}

// Integer data the own reader does not handle (compressed, multi-sample, BigTIFF, non-TIFF): libvips, converted to float without rescaling.
// Float data NEVER takes this path (libvips would colour-convert and rescale it).
async function buildFromLibvips(job: BuildJob, depth: 'uchar' | 'ushort'): Promise<DecodedSidecar> {
  const { data, info } = await sharp(nativePath(job.src)).removeAlpha().toColourspace(depth === 'ushort' ? 'grey16' : 'b-w').raw({ depth }).toBuffer({ resolveWithObject: true })
  const channels = info.channels
  const count = info.width * info.height
  const samples = depth === 'ushort' ? new Uint16Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.length)) : data
  const out = new Float32Array(count)
  for (let i = 0; i < count; i++) out[i] = samples[i * channels]
  return writeDecodedFiles(job.f32Path, job.sidecarPath, out, computeStats(out, info.width, info.height, 0), job.contentHash)
}

const inFlight = new Map<string, Promise<DecodedEntry>>()

// Builds the cache for an image when it is missing, stale (content hash differs: Replace image) or damaged. Concurrent callers share one build.
// Throws TiffError('unsupported-float-layout') for a float TIFF the reader cannot decode - never silently wrong numbers.
// `formatId`: the registered instrument format that decodes this original (an import passes it; a later rebuild re-identifies the file - ensureDecoded is
// only ever asked for rows that are already float, so a .gel that was imported as a plain TIFF never reaches it).
export async function ensureDecoded(projectRoot: string, imageId: string, contentHash: string, originalPath: string, formatId?: string): Promise<DecodedEntry> {
  const existing = readSidecarIfValid(projectRoot, imageId, contentHash)
  if (existing) {
    touchImage(projectRoot, imageId)
    return existing
  }
  const key = `${imageId}:${contentHash}`
  const pending = inFlight.get(key)
  if (pending) return pending
  const promise = withSpaceRetry(projectRoot, async (): Promise<DecodedEntry> => {
    await fsp.mkdir(decodedDir(projectRoot), { recursive: true })
    const { f32Path, sidecarPath } = decodedPaths(projectRoot, imageId)
    const claimed = formatId ?? identifyInstrumentFormat(originalPath)?.id
    const job: BuildJob = { src: originalPath, f32Path, sidecarPath, contentHash, ...(claimed ? { formatId: claimed } : {}) }
    if (claimed) {
      const built = await buildFromTiff(job)
      noteCacheWrite(projectRoot, imageId)
      return { f32Path, sidecar: built }
    }
    let info: ReturnType<typeof readTiffInfo> | null
    try {
      info = readTiffInfo(originalPath)
    } catch {
      info = null // not a TIFF: libvips below
    }
    let sidecar: DecodedSidecar
    if (info && info.decodeSupport.ok) {
      sidecar = await buildFromTiff(job)
    } else if (info && (info.pixelFormat === 'float' || info.sampleFormat === 3)) {
      throw new TiffError(`unsupported-float-layout (${info.decodeSupport.ok ? '' : info.decodeSupport.reason})`, 'unsupported-float-layout')
    } else {
      sidecar = await buildFromLibvips(job, info?.bitsPerSample === 16 ? 'ushort' : 'uchar')
    }
    noteCacheWrite(projectRoot, imageId)
    return { f32Path, sidecar }
  })
  inFlight.set(key, promise)
  try {
    return await promise
  } finally {
    inFlight.delete(key)
  }
}

export async function deleteDecoded(projectRoot: string, imageId: string): Promise<void> {
  const { f32Path, sidecarPath } = decodedPaths(projectRoot, imageId)
  await fsp.rm(f32Path, { force: true })
  await fsp.rm(sidecarPath, { force: true })
}

// A decoded cache for a file that is NOT (yet) a library image - the import preview, file-navigator and duplicate-modal thumbnails of a float
// TIFF. Lives in the OS temp folder keyed on path + size + mtime, so it is safe to delete and never touches a project. Same decoder, same worker.
export async function ensureDecodedForPath(filePath: string): Promise<DecodedEntry> {
  const stat = await fsp.stat(filePath)
  const key = createHash('sha1').update(`${path.resolve(filePath)}|${stat.size}|${stat.mtimeMs}`).digest('hex')
  const dir = path.join(os.tmpdir(), 'blotstudio-decoded-preview')
  await fsp.mkdir(dir, { recursive: true })
  const f32Path = path.join(dir, `${key}.f32`)
  const sidecarPath = path.join(dir, `${key}.json`)
  try {
    const sidecar = JSON.parse(await fsp.readFile(sidecarPath, 'utf8')) as DecodedSidecar
    if (sidecar.version === 2 && sidecar.contentHash === key && (await fsp.stat(f32Path)).size === sidecar.w * sidecar.h * 4) return { f32Path, sidecar }
  } catch {
    // not built yet
  }
  const flight = inFlight.get(`path:${key}`)
  if (flight) return flight
  const promise = (async (): Promise<DecodedEntry> => ({ f32Path, sidecar: await buildFromTiff({ src: filePath, f32Path, sidecarPath, contentHash: key }) }))()
  inFlight.set(`path:${key}`, promise)
  try {
    return await promise
  } finally {
    inFlight.delete(`path:${key}`)
  }
}
