// §6B.0 / §6B.6 / §6B.7 (rev 241, Prompt 133) - the ONE display engine of the main process. An image is shown and exported through
// displayTransfer(x, display_min, display_max, display_gamma, inverted) applied at its NATIVE depth (uchar / ushort / float):
//   readNative(...)          the native-depth pixels (uchar / ushort through sharp `raw`; float from our own `.f32` decoded cache - NEVER sharp's float path)
//   working renditions       <= 1600 px longest edge, area averaged, DISPLAY PRODUCTS only: `working` TIFF (16-bit, sharp, kernel 'linear') for ushort,
//                            `assets/working/<id>/<hash>.f32` + dimensions (JS area average) for float, none for uchar (its 8-bit renditions are the working picture)
//   displayBitmapCached(...) the tone-mapped 8-bit RGBA bitmap, cached per operation on (image, source, orientation, hash, pixel_format, the four numbers)
//   tone renditions          8-bit jpg thumbnails / navigator pictures generated THROUGH the transfer (keyed on the four numbers, so undo / redo select the other set)
// No 16-bit or float pixel is ever cast to 8 bits before the transfer (P3).
import fs from 'node:fs/promises'
import path from 'node:path'
import { derivedCacheRoot } from '../viewOnly'
import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { orientedSize, decodeOrientation } from '../../shared/imageOrientation'
import { orientFloat, type PixelFormat } from '../../shared/floatWindow'
import { applyDisplayLUT, buildDisplayLUT, displayKey, type DisplayParams } from '../../shared/displayModel'
import { hash12, renditionDirFor, resolveOriginalPath } from '../storage/originalFiles'
import { ensureRenditionPath } from '../import/generateRenditions'
import { noteCacheWrite, touchImage, withSpaceRetry } from '../storage/cacheBudget'
import { ensureDecoded, readDecodedAll } from '../import/decodedCache'
import { areaAverageFloat, areaAverageU16, resolveFormat, sharpNative } from './nativeRead'
import { nativePath } from '../storage/longPath'

export const WORKING_EDGE = 1600
export type DisplaySource = 'display' | 'preview' | 'full'

export interface DisplayImageRow {
  id: string
  mime_type: string
  content_hash: string
  pixel_format: string | null
  orientation: number
}

export interface NativeImage {
  format: PixelFormat
  width: number
  height: number
  channels: 1 | 3
  data: Uint8Array | Uint16Array | Float32Array
}

export interface ToneBitmap {
  rgba: Uint8ClampedArray
  width: number
  height: number
}

export type BitmapCache = Map<string, ToneBitmap>

// Prompt 232: the read-only half (format, native read, area averages) lives in nativeRead.ts; re-exported unchanged
export { areaAverageFloat, areaAverageU16, resolveFormat }

const inFlight = new Map<string, Promise<unknown>>()
async function once<T>(key: string, work: () => Promise<T>): Promise<T> {
  const pending = inFlight.get(key) as Promise<T> | undefined
  if (pending) return pending
  const promise = work()
  inFlight.set(key, promise)
  try {
    return await promise
  } finally {
    inFlight.delete(key)
  }
}

export function workingDir(projectRoot: string, imageId: string): string {
  return path.join(derivedCacheRoot(projectRoot), 'assets', 'working', imageId) // Q-2: outside an open package's copy
}

export async function ensureWorkingTiff(projectRoot: string, row: DisplayImageRow, originalPath: string): Promise<string | null> {
  const meta = await sharp(nativePath(originalPath), { limitInputPixels: false }).metadata()
  const width = meta.width ?? 0
  const height = meta.height ?? 0
  if (Math.max(width, height) <= WORKING_EDGE) return null // already small enough: the original itself is the working picture
  const target = path.join(workingDir(projectRoot, row.id), `${hash12(row.content_hash)}.tif`)
  if (await fs.access(target).then(() => true, () => false)) {
    touchImage(projectRoot, row.id)
    return target
  }
  return once(`tif:${target}`, () => withSpaceRetry(projectRoot, async () => {
    await fs.mkdir(path.dirname(target), { recursive: true })
    const full = await sharpNative(originalPath, 0, 'ushort')
    const scale = WORKING_EDGE / Math.max(full.width, full.height)
    const tw = Math.max(1, Math.round(full.width * scale))
    const th = Math.max(1, Math.round(full.height * scale))
    const small = areaAverageU16(full.data as Uint16Array, full.width, full.height, full.channels, tw, th)
    const temp = `${target}.${process.pid}.tmp`
    // sharp infers the raw INPUT depth from the typed-array class: a real Uint16Array keeps the 16 bits
    await sharp(small, { raw: { width: tw, height: th, channels: full.channels } })
      .toColourspace(full.channels === 1 ? 'grey16' : 'rgb16')
      .tiff({ compression: 'lzw' })
      .toFile(nativePath(temp))
    await fs.rename(temp, target)
    noteCacheWrite(projectRoot, row.id)
    return target
  }))
}

interface FloatWorking {
  data: Float32Array
  width: number
  height: number
}
async function ensureWorkingFloat(projectRoot: string, row: DisplayImageRow, originalPath: string): Promise<FloatWorking | null> {
  const entry = await ensureDecoded(projectRoot, row.id, row.content_hash, originalPath)
  const { w, h } = entry.sidecar
  if (Math.max(w, h) <= WORKING_EDGE) return null
  const base = path.join(workingDir(projectRoot, row.id), hash12(row.content_hash))
  const dims = (): Promise<{ width: number; height: number } | null> => fs.readFile(`${base}.json`, 'utf8').then((t) => JSON.parse(t) as { width: number; height: number }, () => null)
  const readBack = async (): Promise<FloatWorking | null> => {
    const d = await dims()
    if (!d) return null
    try {
      const bytes = await fs.readFile(`${base}.f32`)
      if (bytes.length !== d.width * d.height * 4) return null
      return { data: new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length)), width: d.width, height: d.height }
    } catch {
      return null
    }
  }
  const existing = await readBack()
  if (existing) return existing
  return once(`f32:${base}`, async () => {
    await fs.mkdir(path.dirname(base), { recursive: true })
    const scale = WORKING_EDGE / Math.max(w, h)
    const tw = Math.max(1, Math.round(w * scale))
    const th = Math.max(1, Math.round(h * scale))
    const small = areaAverageFloat(await readDecodedAll(entry), w, h, tw, th)
    const stamp = `${process.pid}-${Date.now()}`
    await fs.writeFile(`${base}.f32.${stamp}.tmp`, Buffer.from(small.buffer, small.byteOffset, small.byteLength))
    await fs.rename(`${base}.f32.${stamp}.tmp`, `${base}.f32`)
    await fs.writeFile(`${base}.json.${stamp}.tmp`, JSON.stringify({ width: tw, height: th }))
    await fs.rename(`${base}.json.${stamp}.tmp`, `${base}.json`)
    return { data: small, width: tw, height: th }
  })
}

// ---- readNative
// 'full' = the whole image at native depth; 'display' / 'preview' = the working picture (uchar: its 800 / 1600 px 8-bit rendition, unchanged by §6B.6).
export async function readNative(projectRoot: string, row: DisplayImageRow, source: DisplaySource, orientation?: number, originalPathOverride?: string): Promise<NativeImage> {
  const o = orientation ?? row.orientation
  const originalPath = originalPathOverride ?? (await resolveOriginalPath(projectRoot, row.id, row.content_hash))
  const format = await resolveFormat(row, originalPath)
  if (format === 'uchar') {
    if (source === 'full') return sharpNative(originalPath, o, 'uchar')
    return sharpNative(await ensureRenditionPath(projectRoot, row.id, originalPath, source, o), 0, 'uchar')
  }
  if (format === 'ushort') {
    if (source === 'full') return sharpNative(originalPath, o, 'ushort')
    const working = await ensureWorkingTiff(projectRoot, row, originalPath)
    return sharpNative(working ?? originalPath, o, 'ushort')
  }
  // float
  const { mirror, quarterTurns } = decodeOrientation(o)
  if (source === 'full') {
    const entry = await ensureDecoded(projectRoot, row.id, row.content_hash, originalPath)
    const oriented = orientFloat(await readDecodedAll(entry), entry.sidecar.w, entry.sidecar.h, mirror, quarterTurns)
    return { format: 'float', width: oriented.width, height: oriented.height, channels: 1, data: oriented.data }
  }
  const working = await ensureWorkingFloat(projectRoot, row, originalPath)
  if (working) {
    const oriented = orientFloat(working.data, working.width, working.height, mirror, quarterTurns)
    return { format: 'float', width: oriented.width, height: oriented.height, channels: 1, data: oriented.data }
  }
  const entry = await ensureDecoded(projectRoot, row.id, row.content_hash, originalPath)
  const oriented = orientFloat(await readDecodedAll(entry), entry.sidecar.w, entry.sidecar.h, mirror, quarterTurns)
  return { format: 'float', width: oriented.width, height: oriented.height, channels: 1, data: oriented.data }
}

// ---- displayBitmapCached (§6B.7): the tone-mapped 8-bit RGBA bitmap, cached on image + source + orientation + hash + the four numbers + pixel_format
export function bitmapKey(row: DisplayImageRow, source: DisplaySource, orientation: number, format: PixelFormat, params: DisplayParams): string {
  return `${row.id}|${row.content_hash}|${source}|${orientation}|${displayKey(format, params)}`
}

export async function displayBitmapCached(projectRoot: string, row: DisplayImageRow, source: DisplaySource, params: DisplayParams, cache: BitmapCache, orientation?: number, originalPathOverride?: string): Promise<ToneBitmap> {
  const o = orientation ?? row.orientation
  const originalPath = originalPathOverride ?? (await resolveOriginalPath(projectRoot, row.id, row.content_hash))
  const format = await resolveFormat(row, originalPath)
  const key = bitmapKey(row, source, o, format, params)
  const cached = cache.get(key)
  if (cached) return cached
  const native = await readNative(projectRoot, row, source, o, originalPath)
  const rgba = new Uint8ClampedArray(native.width * native.height * 4)
  applyDisplayLUT(native.data, native.channels, buildDisplayLUT(native.format, params), rgba)
  const bitmap: ToneBitmap = { rgba, width: native.width, height: native.height }
  cache.set(key, bitmap)
  return bitmap
}

export async function toneBitmapToPng(bitmap: ToneBitmap): Promise<Buffer> {
  return sharp(Buffer.from(bitmap.rgba.buffer, bitmap.rgba.byteOffset, bitmap.rgba.byteLength), { raw: { width: bitmap.width, height: bitmap.height, channels: 4 } })
    .removeAlpha()
    .png()
    .toBuffer()
}

// ---- tone renditions: 8-bit jpg pictures of a ushort / float image made THROUGH the transfer (navigator, crop cards, Gallery, film strip). They live under
// the image's rendition directory in a folder named by the four numbers, so undo / redo of a display edit simply selects the other set (nothing is
// invalidated, nothing is regenerated twice).
const KIND_EDGE = { preview: 1600, display: 800 } as const
export async function ensureToneRendition(projectRoot: string, row: DisplayImageRow, kind: 'preview' | 'display', params: DisplayParams, orientation?: number): Promise<string> {
  const o = orientation ?? row.orientation
  const originalPath = await resolveOriginalPath(projectRoot, row.id, row.content_hash)
  const format = await resolveFormat(row, originalPath)
  const dir = path.join(renditionDirFor(projectRoot, row.id, originalPath), `t_${createHash('sha1').update(displayKey(format, params)).digest('hex').slice(0, 16)}`)
  const target = path.join(dir, `${kind}${o === 0 ? '' : `.o${o}`}.jpg`)
  if (await fs.access(target).then(() => true, () => false)) {
    touchImage(projectRoot, row.id)
    return target
  }
  return once(`tone:${target}`, () => withSpaceRetry(projectRoot, async () => {
    await fs.mkdir(dir, { recursive: true })
    const bitmap = await displayBitmapCached(projectRoot, row, 'preview', params, new Map(), o)
    const edge = KIND_EDGE[kind]
    const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height))
    const temp = `${target}.${process.pid}.tmp`
    await sharp(Buffer.from(bitmap.rgba.buffer, bitmap.rgba.byteOffset, bitmap.rgba.byteLength), { raw: { width: bitmap.width, height: bitmap.height, channels: 4 } })
      .removeAlpha()
      .resize(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)))
      .jpeg({ quality: 85 })
      .toFile(nativePath(temp))
    await fs.rename(temp, target)
    noteCacheWrite(projectRoot, row.id)
    return target
  }))
}

// pixel size of the oriented image (for callers that only have the row)
export function orientedDimensions(width: number, height: number, orientation: number): { width: number; height: number } {
  return orientedSize(width, height, orientation)
}
