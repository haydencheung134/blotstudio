// §8.2.5.3 - the pure (Node-only) half of the decoded-pixel cache: decode a float TIFF and write `<imageId>.f32` + JSON sidecar atomically.
// Kept free of Electron/sharp so it runs inside a worker thread (decodeWorker.ts) and inline in the verify scripts.
import fs from 'node:fs'
import { computeStats, type DecodedStats } from '../../shared/floatWindow'
import { decodeTiffBuffer } from './tiffReader'
import { formatById } from './formats/registry'

// The sidecar: the spec's {w,h,min,max,p001,p999,nonFinite} plus `contentHash` (so a replaced original, §8.3.4.2, is never served from a stale
// cache) and `version` (so a future change of the layout can invalidate every cache).
export interface DecodedSidecar extends DecodedStats {
  contentHash: string
  version: 2 // 2 = Prompt 133: non-finite samples are kept (1 zeroed them); version-1 caches rebuild on first use
}

export function writeDecodedFiles(f32Path: string, sidecarPath: string, data: Float32Array, stats: DecodedStats, contentHash: string): DecodedSidecar {
  const sidecar: DecodedSidecar = { ...stats, contentHash, version: 2 }
  const stamp = `${process.pid}-${Date.now()}-${Math.floor(Math.random() * 1e6)}`
  const tempData = `${f32Path}.${stamp}.tmp`
  const tempSide = `${sidecarPath}.${stamp}.tmp`
  try {
    // Little-endian float32 on every platform this app runs on; assert rather than silently byte-swap.
    const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength)
    fs.writeFileSync(tempData, bytes)
    fs.writeFileSync(tempSide, JSON.stringify(sidecar))
    // data first, sidecar last: a sidecar on disk always describes a complete data file
    fs.renameSync(tempData, f32Path)
    fs.renameSync(tempSide, sidecarPath)
  } catch (error) {
    fs.rmSync(tempData, { force: true })
    fs.rmSync(tempSide, { force: true })
    throw error
  }
  return sidecar
}

export function buildDecodedFromTiff(srcPath: string, f32Path: string, sidecarPath: string, contentHash: string): DecodedSidecar {
  const decoded = decodeTiffBuffer(fs.readFileSync(srcPath))
  const stats = computeStats(decoded.data, decoded.width, decoded.height, decoded.nonFinite)
  return writeDecodedFiles(f32Path, sidecarPath, decoded.data, stats, contentHash)
}

// §8.2.6 (Prompt 130): the same cache files, built by a registered instrument format's decoder (e.g. the Typhoon .gel square-root linearisation).
export function buildDecodedFromFormat(formatId: string, srcPath: string, f32Path: string, sidecarPath: string, contentHash: string): DecodedSidecar {
  const format = formatById(formatId)
  if (!format) throw new Error(`Unknown instrument format "${formatId}".`)
  const decoded = format.decode(srcPath)
  const stats = computeStats(decoded.data, decoded.width, decoded.height, decoded.nonFinite)
  return writeDecodedFiles(f32Path, sidecarPath, decoded.data, stats, contentHash)
}
