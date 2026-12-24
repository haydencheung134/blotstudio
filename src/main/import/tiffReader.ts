// §8.2.5.3 (rev 234, Prompt 117) - a small, dependency-free classic-TIFF reader for IFD0.
//
// WHY THIS EXISTS: sharp/libvips cannot give true values for the 16-bit IEEE half-float TIFFs the LI-COR Odyssey M writes. Measured on the
// sample files (libvips 8.15.3): `sharp(f).raw({depth:'float'})` returns 3 channels with values 0..12 for a file whose real maximum is ~3000,
// and `.toColourspace('b-w')` / `.extractChannel(0)` give the same 0..12 - the loader colour-converts to sRGB and rescales. So float TIFFs are
// decoded here and nowhere else (decodeTiffToFloat32), and the decoded floats are cached by decodedCache.ts.
//
// PURE: Node `fs`/`Buffer` only (no Electron, no sharp), so it runs unchanged in a worker thread and in the verify scripts.
//
// Supported by the decoder: classic TIFF (little or big endian), uncompressed (tag 259 = 1), strips AND tiles, ONE sample per pixel,
// sample formats unsigned int (8/16 bit), IEEE half float (16 bit) and IEEE float (32 bit). Everything else is reported through
// `decodeSupport` so the caller can fall back to libvips (integer data) or refuse (float data) - never decoded wrongly.

import fs from 'node:fs'
import type { PixelFormat } from '../../shared/floatWindow'

export interface TiffTextTags {
  documentName: string | null // 269
  imageDescription: string | null // 270
  make: string | null // 271
  model: string | null // 272
  software: string | null // 305
  dateTime: string | null // 306
  artist: string | null // 315
}

export type TiffDecodeSupport =
  | { ok: true }
  | { ok: false; reason: 'bigtiff' | 'compressed' | 'multi-sample' | 'planar' | 'bit-depth' | 'sample-format' | 'missing-layout' | 'dimensions' }

export interface TiffInfo {
  littleEndian: boolean
  bigTiff: boolean
  width: number
  height: number
  bitsPerSample: number // first sample's bits
  compression: number // 259, default 1
  photometric: number | null // 262
  samplesPerPixel: number // 277, default 1
  sampleFormat: number // 339, default 1 (unsigned int)
  planarConfig: number // 284, default 1
  // 282/283 stored as the raw rational value (pixels per `resolutionUnit`), 296: 1 none, 2 inch, 3 cm
  xResolution: number | null
  yResolution: number | null
  resolutionUnit: number // default 2 (inch) per the TIFF spec
  layout: 'strips' | 'tiles' | 'unknown'
  rowsPerStrip: number | null
  stripOffsets: number[]
  stripByteCounts: number[]
  tileWidth: number | null
  tileHeight: number | null
  tileOffsets: number[]
  tileByteCounts: number[]
  text: TiffTextTags
  // uchar / ushort / float from bits + sample format, null when it is none of those (32-bit integers, signed data, BigTIFF...).
  pixelFormat: PixelFormat | null
  decodeSupport: TiffDecodeSupport
  // tag 281 SMaxSampleValue as the file states it (null when absent). Only ever used as a detector-saturation value when the file says so (§6B.1 / R11).
  sMaxSampleValue?: number | null
}

export class TiffError extends Error {
  constructor(message: string, readonly code: 'not-tiff' | 'truncated' | 'unsupported-float-layout' | 'bad-layout') {
    super(message)
    this.name = 'TiffError'
  }
}

type Reader = (offset: number, length: number) => Buffer

const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 16: 8, 17: 8, 18: 8 }

interface IfdEntry {
  tag: number
  type: number
  count: number
  valueOffset: number // where the value bytes live in the file
}

function fileReader(fd: number, size: number): Reader {
  return (offset, length) => {
    if (offset < 0 || offset + length > size) throw new TiffError('The TIFF is truncated (a value points past the end of the file).', 'truncated')
    const buffer = Buffer.alloc(length)
    let done = 0
    while (done < length) {
      const n = fs.readSync(fd, buffer, done, length - done, offset + done)
      if (n === 0) throw new TiffError('The TIFF is truncated.', 'truncated')
      done += n
    }
    return buffer
  }
}

function bufferReader(buffer: Buffer): Reader {
  return (offset, length) => {
    if (offset < 0 || offset + length > buffer.length) throw new TiffError('The TIFF is truncated (a value points past the end of the file).', 'truncated')
    return buffer.subarray(offset, offset + length)
  }
}

function numberAt(buf: Buffer, offset: number, type: number, le: boolean): number {
  switch (type) {
    case 1:
    case 2:
    case 7:
      return buf.readUInt8(offset)
    case 6:
      return buf.readInt8(offset)
    case 3:
      return le ? buf.readUInt16LE(offset) : buf.readUInt16BE(offset)
    case 8:
      return le ? buf.readInt16LE(offset) : buf.readInt16BE(offset)
    case 4:
      return le ? buf.readUInt32LE(offset) : buf.readUInt32BE(offset)
    case 9:
      return le ? buf.readInt32LE(offset) : buf.readInt32BE(offset)
    case 11:
      return le ? buf.readFloatLE(offset) : buf.readFloatBE(offset)
    case 12:
      return le ? buf.readDoubleLE(offset) : buf.readDoubleBE(offset)
    case 5: {
      const num = le ? buf.readUInt32LE(offset) : buf.readUInt32BE(offset)
      const den = le ? buf.readUInt32LE(offset + 4) : buf.readUInt32BE(offset + 4)
      return den === 0 ? 0 : num / den
    }
    case 10: {
      const num = le ? buf.readInt32LE(offset) : buf.readInt32BE(offset)
      const den = le ? buf.readInt32LE(offset + 4) : buf.readInt32BE(offset + 4)
      return den === 0 ? 0 : num / den
    }
    case 16:
    case 18: {
      const big = le ? buf.readBigUInt64LE(offset) : buf.readBigUInt64BE(offset)
      return Number(big)
    }
    default:
      throw new TiffError(`Unsupported TIFF field type ${type}.`, 'bad-layout')
  }
}

function parseIfd0(read: Reader): TiffInfo {
  const head = read(0, 8)
  const le = head[0] === 0x49 && head[1] === 0x49
  const be = head[0] === 0x4d && head[1] === 0x4d
  if (!le && !be) throw new TiffError('Not a TIFF file.', 'not-tiff')
  const magic = le ? head.readUInt16LE(2) : head.readUInt16BE(2)
  const empty: TiffInfo = {
    littleEndian: le,
    bigTiff: magic === 43,
    width: 0,
    height: 0,
    bitsPerSample: 0,
    compression: 1,
    photometric: null,
    samplesPerPixel: 1,
    sampleFormat: 1,
    planarConfig: 1,
    xResolution: null,
    yResolution: null,
    resolutionUnit: 2,
    layout: 'unknown',
    rowsPerStrip: null,
    stripOffsets: [],
    stripByteCounts: [],
    tileWidth: null,
    tileHeight: null,
    tileOffsets: [],
    tileByteCounts: [],
    text: { documentName: null, imageDescription: null, make: null, model: null, software: null, dateTime: null, artist: null },
    pixelFormat: null,
    decodeSupport: { ok: false, reason: 'bigtiff' }
  }
  if (magic === 43) return empty // BigTIFF: recognised, never decoded here
  if (magic !== 42) throw new TiffError('Not a TIFF file.', 'not-tiff')

  const ifdOffset = le ? head.readUInt32LE(4) : head.readUInt32BE(4)
  const countBuf = read(ifdOffset, 2)
  const entryCount = le ? countBuf.readUInt16LE(0) : countBuf.readUInt16BE(0)
  const table = read(ifdOffset + 2, entryCount * 12)
  const entries = new Map<number, IfdEntry>()
  for (let i = 0; i < entryCount; i++) {
    const base = i * 12
    const tag = le ? table.readUInt16LE(base) : table.readUInt16BE(base)
    const type = le ? table.readUInt16LE(base + 2) : table.readUInt16BE(base + 2)
    const count = le ? table.readUInt32LE(base + 4) : table.readUInt32BE(base + 4)
    const size = (TYPE_SIZE[type] ?? 1) * count
    const valueOffset = size <= 4 ? ifdOffset + 2 + base + 8 : le ? table.readUInt32LE(base + 8) : table.readUInt32BE(base + 8)
    entries.set(tag, { tag, type, count, valueOffset })
  }

  const numbers = (tag: number): number[] | null => {
    const entry = entries.get(tag)
    if (!entry) return null
    if (entry.type === 2) return null
    const size = TYPE_SIZE[entry.type]
    if (!size) return null
    const bytes = read(entry.valueOffset, size * entry.count)
    const out: number[] = new Array(entry.count)
    for (let i = 0; i < entry.count; i++) out[i] = numberAt(bytes, i * size, entry.type, le)
    return out
  }
  const first = (tag: number): number | null => {
    const entry = entries.get(tag)
    if (!entry || entry.type === 2 || entry.count < 1) return null
    const size = TYPE_SIZE[entry.type]
    if (!size) return null
    return numberAt(read(entry.valueOffset, size), 0, entry.type, le)
  }
  const text = (tag: number): string | null => {
    const entry = entries.get(tag)
    if (!entry || entry.type !== 2 || entry.count === 0) return null
    const raw = read(entry.valueOffset, entry.count)
    const end = raw.indexOf(0)
    const value = raw.toString('latin1', 0, end === -1 ? raw.length : end).trim()
    return value === '' ? null : value
  }

  const info = empty
  info.bigTiff = false
  info.width = first(256) ?? 0
  info.height = first(257) ?? 0
  info.bitsPerSample = first(258) ?? 0
  info.compression = first(259) ?? 1
  info.photometric = first(262)
  info.samplesPerPixel = first(277) ?? 1
  info.sampleFormat = first(339) ?? 1
  info.planarConfig = first(284) ?? 1
  info.xResolution = first(282)
  info.yResolution = first(283)
  info.resolutionUnit = first(296) ?? 2
  info.rowsPerStrip = first(278)
  info.stripOffsets = numbers(273) ?? []
  info.stripByteCounts = numbers(279) ?? []
  info.tileWidth = first(322)
  info.tileHeight = first(323)
  info.tileOffsets = numbers(324) ?? []
  info.tileByteCounts = numbers(325) ?? []
  info.layout = info.tileOffsets.length > 0 && info.tileWidth && info.tileHeight ? 'tiles' : info.stripOffsets.length > 0 ? 'strips' : 'unknown'
  info.text = {
    documentName: text(269),
    imageDescription: text(270),
    make: text(271),
    model: text(272),
    software: text(305),
    dateTime: text(306),
    artist: text(315)
  }
  try {
    info.sMaxSampleValue = first(281)
  } catch {
    info.sMaxSampleValue = null
  }
  info.pixelFormat = pixelFormatOf(info.bitsPerSample, info.sampleFormat)
  info.decodeSupport = decodeSupportOf(info)
  return info
}

export function pixelFormatOf(bitsPerSample: number, sampleFormat: number): PixelFormat | null {
  if (sampleFormat === 3 && (bitsPerSample === 16 || bitsPerSample === 32 || bitsPerSample === 64)) return 'float'
  if (sampleFormat === 1 && bitsPerSample === 8) return 'uchar'
  if (sampleFormat === 1 && bitsPerSample === 16) return 'ushort'
  return null
}

function decodeSupportOf(info: TiffInfo): TiffDecodeSupport {
  if (info.bigTiff) return { ok: false, reason: 'bigtiff' }
  if (info.width <= 0 || info.height <= 0) return { ok: false, reason: 'dimensions' }
  if (info.compression !== 1) return { ok: false, reason: 'compressed' }
  if (info.samplesPerPixel !== 1) return { ok: false, reason: 'multi-sample' }
  if (info.planarConfig !== 1 && info.samplesPerPixel !== 1) return { ok: false, reason: 'planar' }
  const bits = info.bitsPerSample
  const fmt = info.sampleFormat
  if (fmt === 3) {
    if (bits !== 16 && bits !== 32) return { ok: false, reason: 'bit-depth' }
  } else if (fmt === 1) {
    if (bits !== 8 && bits !== 16) return { ok: false, reason: 'bit-depth' }
  } else {
    return { ok: false, reason: 'sample-format' }
  }
  if (info.layout === 'unknown') return { ok: false, reason: 'missing-layout' }
  return { ok: true }
}

// Header only: never reads pixel data. Synchronous on purpose (a few hundred bytes; the v24 migration needs it inside a synchronous
// better-sqlite3 open). Throws TiffError('not-tiff') for a non-TIFF file.
export function readTiffInfo(filePath: string): TiffInfo {
  const fd = fs.openSync(filePath, 'r')
  try {
    return parseIfd0(fileReader(fd, fs.fstatSync(fd).size))
  } finally {
    fs.closeSync(fd)
  }
}

export function readTiffInfoFromBuffer(buffer: Buffer): TiffInfo {
  return parseIfd0(bufferReader(buffer))
}

// IEEE 754 half -> float32 lookup (65536 entries, built once).
let halfTable: Float32Array | null = null
function halfToFloatTable(): Float32Array {
  if (halfTable) return halfTable
  const table = new Float32Array(65536)
  for (let h = 0; h < 65536; h++) {
    const sign = h & 0x8000 ? -1 : 1
    const exponent = (h >> 10) & 0x1f
    const mantissa = h & 0x3ff
    let value: number
    if (exponent === 0) value = mantissa * 2 ** -24 // zero / subnormal
    else if (exponent === 31) value = mantissa === 0 ? Infinity : NaN
    else value = (1 + mantissa / 1024) * 2 ** (exponent - 15)
    table[h] = sign * value
  }
  halfTable = table
  return table
}

export function halfToFloat(h: number): number {
  return halfToFloatTable()[h & 0xffff]
}

export interface DecodedFloat {
  width: number
  height: number
  data: Float32Array
  nonFinite: number // samples that were NaN / Infinity (counted; since Prompt 133 they are KEPT as stored, no longer decoded as 0)
}

// Pure decode of an in-memory TIFF (the worker reads the file, this does the work, so verify scripts can run it inline too).
// Padding of edge tiles is cropped; non-finite samples are counted and kept as stored (Prompt 133: statistics ignore them, the display shows NaN black). Throws TiffError('unsupported-float-layout') for a float
// TIFF this reader cannot decode (never returns wrong numbers); for unsupported INTEGER layouts the caller falls back to libvips.
export function decodeTiffBuffer(buffer: Buffer): DecodedFloat {
  const info = readTiffInfoFromBuffer(buffer)
  if (!info.decodeSupport.ok) {
    if (info.pixelFormat === 'float' || info.sampleFormat === 3) {
      throw new TiffError(`unsupported-float-layout (${info.decodeSupport.reason})`, 'unsupported-float-layout')
    }
    throw new TiffError(`This TIFF layout is not decoded by the built-in reader (${info.decodeSupport.reason}).`, 'bad-layout')
  }
  const { width, height, bitsPerSample: bits, sampleFormat: fmt } = info
  const le = info.littleEndian
  const bytesPerSample = bits / 8
  const out = new Float32Array(width * height)
  let nonFinite = 0
  const table = fmt === 3 && bits === 16 ? halfToFloatTable() : null

  // Convert `count` samples starting at byte `src` of `buffer` into out[dst...]; `dst` indexes a width-wide row.
  const convertRun = (src: number, count: number, dst: number): void => {
    for (let i = 0; i < count; i++) {
      const at = src + i * bytesPerSample
      let value: number
      if (fmt === 1) value = bits === 8 ? buffer[at] : le ? buffer.readUInt16LE(at) : buffer.readUInt16BE(at)
      else if (bits === 16) value = table![le ? buffer.readUInt16LE(at) : buffer.readUInt16BE(at)]
      else value = le ? buffer.readFloatLE(at) : buffer.readFloatBE(at)
      if (!Number.isFinite(value)) nonFinite++
      out[dst + i] = value
    }
  }

  if (info.layout === 'tiles') {
    const tw = info.tileWidth as number
    const th = info.tileHeight as number
    const across = Math.ceil(width / tw)
    const down = Math.ceil(height / th)
    if (info.tileOffsets.length < across * down) throw new TiffError('The TIFF tile table is shorter than the image needs.', 'bad-layout')
    for (let ty = 0; ty < down; ty++) {
      for (let tx = 0; tx < across; tx++) {
        const tileIndex = ty * across + tx
        const offset = info.tileOffsets[tileIndex]
        const need = tw * th * bytesPerSample
        if (offset + need > buffer.length) throw new TiffError('The TIFF is truncated (a tile is cut off).', 'truncated')
        const x0 = tx * tw
        const y0 = ty * th
        const copyW = Math.min(tw, width - x0) // padding beyond the image edge is ignored
        const copyH = Math.min(th, height - y0)
        for (let row = 0; row < copyH; row++) convertRun(offset + row * tw * bytesPerSample, copyW, (y0 + row) * width + x0)
      }
    }
  } else {
    const rowsPerStrip = Math.min(info.rowsPerStrip ?? height, height) || height
    const stripCount = Math.ceil(height / rowsPerStrip)
    if (info.stripOffsets.length < stripCount) throw new TiffError('The TIFF strip table is shorter than the image needs.', 'bad-layout')
    for (let s = 0; s < stripCount; s++) {
      const offset = info.stripOffsets[s]
      const rows = Math.min(rowsPerStrip, height - s * rowsPerStrip)
      const need = rows * width * bytesPerSample
      if (offset + need > buffer.length) throw new TiffError('The TIFF is truncated (a strip is cut off).', 'truncated')
      convertRun(offset, rows * width, s * rowsPerStrip * width)
    }
  }
  return { width, height, data: out, nonFinite }
}

export function decodeTiffFile(filePath: string): DecodedFloat {
  return decodeTiffBuffer(fs.readFileSync(filePath))
}

// A minimal uncompressed, single-strip, single-sample 32-bit IEEE float TIFF (little endian), used by Save as New Image for float sources
// (sharp cannot write true float TIFFs: measured, it converts to 8-bit sRGB). Resolution tags are written only when supplied, and the optional ASCII tags
// 271 Make / 272 Model / 305 Software / 315 Artist (tests build instrument-tagged files with them). The file is read back by decodeTiffBuffer
// (verify-float-pipeline) and opens in Fiji/ImageJ as a 32-bit image.
export function encodeFloat32Tiff(
  data: Float32Array,
  width: number,
  height: number,
  resolution?: { x: number; y: number; unit: 2 | 3 },
  text?: { make?: string; model?: string; software?: string; artist?: string }
): Buffer {
  if (data.length !== width * height) throw new Error('encodeFloat32Tiff: data length does not match width x height')
  const dataBytes = data.length * 4
  const asciiTags: Array<{ tag: number; bytes: Buffer }> = []
  if (text?.make) asciiTags.push({ tag: 271, bytes: Buffer.from(`${text.make}\0`, 'latin1') })
  if (text?.model) asciiTags.push({ tag: 272, bytes: Buffer.from(`${text.model}\0`, 'latin1') })
  if (text?.software) asciiTags.push({ tag: 305, bytes: Buffer.from(`${text.software}\0`, 'latin1') })
  if (text?.artist) asciiTags.push({ tag: 315, bytes: Buffer.from(`${text.artist}\0`, 'latin1') })
  const entryCount = 10 + (resolution ? 3 : 0) + asciiTags.length
  const ifdSize = 2 + entryCount * 12 + 4
  const ifdOffset = 8 + dataBytes + (dataBytes % 2)
  let extra = ifdOffset + ifdSize
  const resOffset = extra
  if (resolution) extra += 16
  const asciiOffsets = asciiTags.map((t) => {
    const at = extra
    extra += t.bytes.length + (t.bytes.length % 2)
    return at
  })
  const entries: Array<{ tag: number; type: number; count: number; value: number }> = []
  const add = (tag: number, type: number, value: number, count = 1): void => {
    entries.push({ tag, type, count, value })
  }
  add(256, 4, width)
  add(257, 4, height)
  add(258, 3, 32)
  add(259, 3, 1)
  add(262, 3, 1) // BlackIsZero
  add(273, 4, 8) // one strip, right after the header
  add(277, 3, 1)
  add(278, 4, height)
  add(279, 4, dataBytes)
  if (resolution) {
    add(282, 5, resOffset)
    add(283, 5, resOffset + 8)
    add(296, 3, resolution.unit)
  }
  add(339, 3, 3)
  asciiTags.forEach((t, i) => add(t.tag, 2, t.bytes.length <= 4 ? 0 : asciiOffsets[i], t.bytes.length))
  entries.sort((a, b) => a.tag - b.tag)
  const out = Buffer.alloc(extra)
  out.write('II', 0, 'latin1')
  out.writeUInt16LE(42, 2)
  out.writeUInt32LE(ifdOffset, 4)
  Buffer.from(data.buffer, data.byteOffset, dataBytes).copy(out, 8)
  let p = ifdOffset
  out.writeUInt16LE(entries.length, p)
  p += 2
  for (const e of entries) {
    out.writeUInt16LE(e.tag, p)
    out.writeUInt16LE(e.type, p + 2)
    out.writeUInt32LE(e.count, p + 4)
    if (e.type === 3) out.writeUInt16LE(e.value, p + 8)
    else out.writeUInt32LE(e.value, p + 8)
    p += 12
  }
  out.writeUInt32LE(0, p)
  asciiTags.forEach((t, i) => {
    if (t.bytes.length <= 4) {
      const entryAt = ifdOffset + 2 + entries.findIndex((e) => e.tag === t.tag) * 12 + 8
      t.bytes.copy(out, entryAt)
    } else t.bytes.copy(out, asciiOffsets[i])
  })
  if (resolution) {
    // rationals as value*1000 / 1000 keeps three decimals (99.206 px/cm survives)
    const rational = (v: number, at: number): void => {
      out.writeUInt32LE(Math.max(1, Math.round(v * 1000)), at)
      out.writeUInt32LE(1000, at + 4)
    }
    rational(resolution.x, resOffset)
    rational(resolution.y, resOffset + 8)
  }
  return out
}
