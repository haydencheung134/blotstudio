// Prompt 232 (spec 10D AI-19) - the decoded-pixel cache as the READ-ONLY server uses it (float and instrument images are read through it):
//  - a VALID sidecar in the library (`assets/decoded/<id>.f32` + `.json`, same version / content hash / size rules as the app) is READ, never touched: no
//    touchImage, no cache-budget note, no file time changed;
//  - a missing, stale or damaged one is decoded by the app's own decoders (decodedBuild: the TIFF reader or the registered instrument format) into
//    `os.tmpdir()/blotstudio-mcp-decoded`, OUTSIDE the library, keyed on library + image + content hash; a later call reuses it;
//  - that temp folder is kept under 1 GB (DEFAULT): after each new decode the oldest files go first (never the one just made).
// Nothing is ever written into the library. (A test may lower the cap with BS_MCP_TEST_DECODED_CAP_BYTES.)
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { buildDecodedFromFormat, buildDecodedFromTiff, type DecodedSidecar } from '../import/decodedBuild'
import { readSidecarIfValid, type DecodedEntry } from '../import/decodedRead'
import { identifyInstrumentFormat } from '../import/formats/registry'
import { readTiffInfo, TiffError } from '../import/tiffReader'

export const MCP_DECODED_DIR_NAME = 'blotstudio-mcp-decoded'
export const MCP_DECODED_CAP_BYTES = 1024 * 1024 * 1024

export function mcpDecodedDir(): string {
  return path.join(os.tmpdir(), MCP_DECODED_DIR_NAME)
}

function capBytes(): number {
  const test = Number(process.env['BS_MCP_TEST_DECODED_CAP_BYTES'])
  return Number.isFinite(test) && test > 0 ? test : MCP_DECODED_CAP_BYTES
}

// the paths of one image's temp copy (never inside the library)
export function tempDecodedPaths(projectRoot: string, imageId: string, contentHash: string): { key: string; f32Path: string; sidecarPath: string } {
  const key = createHash('sha1').update(`${path.resolve(projectRoot).toLowerCase()}|${imageId}|${contentHash}`).digest('hex')
  const dir = mcpDecodedDir()
  return { key, f32Path: path.join(dir, `${key}.f32`), sidecarPath: path.join(dir, `${key}.json`) }
}

function readTempIfValid(f32Path: string, sidecarPath: string, key: string): DecodedEntry | null {
  try {
    const sidecar = JSON.parse(fs.readFileSync(sidecarPath, 'utf8')) as DecodedSidecar
    if (sidecar.version !== 2 || sidecar.contentHash !== key || fs.statSync(f32Path).size !== sidecar.w * sidecar.h * 4) return null
    return { f32Path, sidecar }
  } catch {
    return null
  }
}

// oldest first (by the data file's time) until the folder holds at most `cap` bytes; `keep` (the copy just made or used) is never removed
export function pruneTempDecoded(cap: number, keep: string): void {
  const dir = mcpDecodedDir()
  let names: string[]
  try {
    names = fs.readdirSync(dir)
  } catch {
    return
  }
  const groups = new Map<string, { bytes: number; time: number }>()
  for (const name of names) {
    const m = name.match(/^([0-9a-f]{40})\.(f32|json)$/)
    if (!m) continue
    try {
      const st = fs.statSync(path.join(dir, name))
      const g = groups.get(m[1]) ?? { bytes: 0, time: 0 }
      g.bytes += st.size
      if (m[2] === 'f32') g.time = st.mtimeMs
      groups.set(m[1], g)
    } catch {
      // gone meanwhile
    }
  }
  let total = [...groups.values()].reduce((s, g) => s + g.bytes, 0)
  for (const [key, g] of [...groups.entries()].sort((a, b) => a[1].time - b[1].time)) {
    if (total <= cap) break
    if (key === keep) continue
    for (const ext of ['json', 'f32']) fs.rmSync(path.join(dir, `${key}.${ext}`), { force: true })
    total -= g.bytes
  }
}

// The EnsureDecoded the read-only server hands to the app's drawing code (rasterizeCropCore, profileCore, render.ts).
export async function ensureDecodedReadOnly(projectRoot: string, imageId: string, contentHash: string, originalPath: string): Promise<DecodedEntry> {
  const inLibrary = readSidecarIfValid(projectRoot, imageId, contentHash)
  if (inLibrary) return inLibrary
  const { key, f32Path, sidecarPath } = tempDecodedPaths(projectRoot, imageId, contentHash)
  const existing = readTempIfValid(f32Path, sidecarPath, key)
  if (existing) {
    const now = new Date()
    try {
      fs.utimesSync(f32Path, now, now) // the temp copy (never a library file) is marked as recently used, for the oldest-first cap
    } catch {
      // not important
    }
    return existing
  }
  fs.mkdirSync(mcpDecodedDir(), { recursive: true })
  await new Promise<void>((resolve) => setImmediate(resolve))
  const claimed = identifyInstrumentFormat(originalPath)
  let sidecar: DecodedSidecar
  if (claimed) sidecar = buildDecodedFromFormat(claimed.id, originalPath, f32Path, sidecarPath, key)
  else {
    let info: ReturnType<typeof readTiffInfo> | null
    try {
      info = readTiffInfo(originalPath)
    } catch {
      info = null
    }
    // only float data ever needs the decoded cache; integer data is read through sharp (as in the app)
    if (!info || !info.decodeSupport.ok) throw new TiffError('unsupported-float-layout', 'unsupported-float-layout')
    sidecar = buildDecodedFromTiff(originalPath, f32Path, sidecarPath, key)
  }
  pruneTempDecoded(capBytes(), key)
  return { f32Path, sidecar }
}
