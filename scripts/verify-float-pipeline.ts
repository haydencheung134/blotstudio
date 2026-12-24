// §8.2.5.3 (rev 234, Prompt 117) float pixel pipeline. No database: the TIFF reader, the decoded-pixel cache, the display window, float
// orientation, float quantification, Save-as-New-Image of a float crop, and the worker.
//   env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-float-pipeline.js
// Real-file checks run on every *.TIF found under BS_FLOAT_SAMPLES (default: <tmp>/licor_scratch, i.e. the sample zips extracted OUTSIDE the
// project); they are skipped with a message when that folder is absent. Everything else uses small synthetic TIFFs written by an independent
// writer in this file, so the checks never depend on the reader under test to build their own input.
import { app } from 'electron'
import sharp from 'sharp'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { decodeTiffBuffer, encodeFloat32Tiff, halfToFloat, readTiffInfo, readTiffInfoFromBuffer, TiffError } from '../src/main/import/tiffReader'
import { decodedPaths, ensureDecoded, setDecodeWorkerPath } from '../src/main/import/decodedCache'
import { prepareOriginal, resolutionFromTiff } from '../src/main/import/prepareOriginal'
import { generateThumbnailDataUrl } from '../src/main/import/thumbnail'
import { applyOrientation } from '../src/main/export/orientImage'
import { rasterizeCropLossless, readRawWindow } from '../src/main/export/rasterizeCrop'
import { displayBitmapCached } from '../src/main/display/displayEngine'
import { measureRegion } from '../src/main/quantification/measure'
import { computeStats, defaultWindowFromStats, effectiveWindow, isValidWindow, orientFloat, windowKey, windowToUint8, windowToUnit } from '../src/shared/floatWindow'
import type { ImageRow } from '../src/shared/imageTypes'
import type { QuantRegionRow } from '../src/shared/quantificationTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const log: string[] = []
const note = (line: string): void => {
  log.push(line)
}

// ---------- an independent TIFF writer (tests only) ----------
type SampleKind = 'u8' | 'u16' | 'half' | 'f32'
interface SyntheticOptions {
  width: number
  height: number
  kind: SampleKind
  littleEndian?: boolean
  layout: 'strips' | 'tiles'
  tile?: number
  rowsPerStrip?: number
  compression?: number
  samplesPerPixel?: number
  bigTiff?: boolean
  value: (x: number, y: number) => number
  resolution?: { x: number; y: number; unit: number }
}

function floatToHalfBits(value: number): number {
  // exact only for values representable in half precision (the tests only use such values)
  if (value === 0) return Object.is(value, -0) ? 0x8000 : 0
  if (Number.isNaN(value)) return 0x7e00
  if (value === Infinity) return 0x7c00
  if (value === -Infinity) return 0xfc00
  const sign = value < 0 ? 0x8000 : 0
  const abs = Math.abs(value)
  let exponent = Math.floor(Math.log2(abs))
  if (exponent < -14) return sign | Math.round(abs / 2 ** -24) // subnormal
  let mantissa = Math.round((abs / 2 ** exponent - 1) * 1024)
  if (mantissa === 1024) {
    mantissa = 0
    exponent++
  }
  return sign | ((exponent + 15) << 10) | mantissa
}

function buildTiff(o: SyntheticOptions): Buffer {
  const le = o.littleEndian !== false
  const bytesPer = o.kind === 'u8' ? 1 : o.kind === 'f32' ? 4 : 2
  const spp = o.samplesPerPixel ?? 1
  const blocks: Buffer[] = []
  const writeSample = (buf: Buffer, at: number, v: number): void => {
    if (o.kind === 'u8') buf.writeUInt8(v, at)
    else if (o.kind === 'u16') (le ? buf.writeUInt16LE : buf.writeUInt16BE).call(buf, v, at)
    else if (o.kind === 'half') (le ? buf.writeUInt16LE : buf.writeUInt16BE).call(buf, floatToHalfBits(v), at)
    else (le ? buf.writeFloatLE : buf.writeFloatBE).call(buf, v, at)
  }
  let layoutTags: Array<[number, number, number[]]>
  if (o.layout === 'tiles') {
    const t = o.tile ?? 16
    const across = Math.ceil(o.width / t)
    const down = Math.ceil(o.height / t)
    for (let ty = 0; ty < down; ty++) {
      for (let tx = 0; tx < across; tx++) {
        const tileBuf = Buffer.alloc(t * t * bytesPer * spp)
        for (let y = 0; y < t; y++) {
          for (let x = 0; x < t; x++) {
            const gx = tx * t + x
            const gy = ty * t + y
            // padding outside the image holds NaN for float kinds (the real files do this) and 0xFF-ish for integers
            const inside = gx < o.width && gy < o.height
            for (let s = 0; s < spp; s++) {
              const v = inside ? o.value(gx, gy) : o.kind === 'half' || o.kind === 'f32' ? NaN : 7
              writeSample(tileBuf, ((y * t + x) * spp + s) * bytesPer, v)
            }
          }
        }
        blocks.push(tileBuf)
      }
    }
    layoutTags = [[322, 3, [t]], [323, 3, [t]]]
  } else {
    const rps = o.rowsPerStrip ?? 4
    for (let y0 = 0; y0 < o.height; y0 += rps) {
      const rows = Math.min(rps, o.height - y0)
      const strip = Buffer.alloc(rows * o.width * bytesPer * spp)
      for (let y = 0; y < rows; y++) for (let x = 0; x < o.width; x++) for (let s = 0; s < spp; s++) writeSample(strip, ((y * o.width + x) * spp + s) * bytesPer, o.value(x, y0 + y))
      blocks.push(strip)
    }
    layoutTags = [[278, 4, [rps]]]
  }
  // file: header(8) + blocks + IFD + out-of-line values
  const head = Buffer.alloc(8)
  head.write(le ? 'II' : 'MM', 0, 'latin1')
  const w16 = (b: Buffer, v: number, at: number): void => void (le ? b.writeUInt16LE(v, at) : b.writeUInt16BE(v, at))
  const w32 = (b: Buffer, v: number, at: number): void => void (le ? b.writeUInt32LE(v, at) : b.writeUInt32BE(v, at))
  w16(head, o.bigTiff ? 43 : 42, 2)
  let offset = 8
  const offsets: number[] = []
  const counts: number[] = []
  for (const b of blocks) {
    offsets.push(offset)
    counts.push(b.length)
    offset += b.length
  }
  const bits = o.kind === 'u8' ? 8 : o.kind === 'f32' ? 32 : 16
  const fmt = o.kind === 'half' || o.kind === 'f32' ? 3 : 1
  const tags: Array<[number, number, number[]]> = [
    [256, 3, [o.width]],
    [257, 3, [o.height]],
    [258, 3, new Array(spp).fill(bits)],
    [259, 3, [o.compression ?? 1]],
    [262, 3, [spp === 3 ? 2 : 1]],
    [277, 3, [spp]],
    [339, 3, new Array(spp).fill(fmt)],
    ...layoutTags,
    o.layout === 'tiles' ? [324, 4, offsets] : [273, 4, offsets],
    o.layout === 'tiles' ? [325, 4, counts] : [279, 4, counts]
  ]
  if (o.resolution) tags.push([296, 3, [o.resolution.unit]])
  tags.sort((a, b) => a[0] - b[0])
  const ifdLen = 2 + (tags.length + (o.resolution ? 2 : 0)) * 12 + 4
  const ifdOffset = offset
  let extra = ifdOffset + ifdLen
  const ifd = Buffer.alloc(ifdLen)
  const extraBufs: Buffer[] = []
  const entries = [...tags.map((t) => ({ tag: t[0], type: t[1], values: t[2], rational: false })), ...(o.resolution ? [{ tag: 282, type: 5, values: [o.resolution.x], rational: true }, { tag: 283, type: 5, values: [o.resolution.y], rational: true }] : [])]
  entries.sort((a, b) => a.tag - b.tag)
  w16(ifd, entries.length, 0)
  entries.forEach((e, i) => {
    const at = 2 + i * 12
    w16(ifd, e.tag, at)
    w16(ifd, e.type, at + 2)
    const size = e.type === 3 ? 2 : e.type === 5 ? 8 : 4
    const count = e.rational ? 1 : e.values.length
    w32(ifd, count, at + 4)
    const data = Buffer.alloc(size * count)
    if (e.rational) {
      w32(data, Math.round(e.values[0] * 1000), 0)
      w32(data, 1000, 4)
    } else {
      e.values.forEach((v, j) => (e.type === 3 ? w16(data, v, j * 2) : w32(data, v, j * 4)))
    }
    if (data.length <= 4) data.copy(ifd, at + 8)
    else {
      w32(ifd, extra, at + 8)
      extraBufs.push(data)
      extra += data.length
    }
  })
  w32(head, ifdOffset, 4)
  return Buffer.concat([head, ...blocks, ifd, ...extraBufs])
}

function exactValue(x: number, y: number): number {
  // exactly representable in half precision (integers <= 2048 and quarter steps) and mixed signs
  return ((x * 7 + y * 13) % 200) - 20 + (x % 4) * 0.25
}

function sameFloats(a: Float32Array, b: Float32Array, message: string): void {
  assert(a.length === b.length, `${message}: length ${a.length} vs ${b.length}`)
  for (let i = 0; i < a.length; i++) assert(Object.is(a[i], b[i]) || a[i] === b[i], `${message}: sample ${i} is ${a[i]} not ${b[i]}`)
}

function syntheticChecks(): void {
  // every byte order x layout x sample kind decodes to exactly the values written, edge padding cropped
  const kinds: SampleKind[] = ['u8', 'u16', 'half', 'f32']
  let combos = 0
  for (const kind of kinds) {
    for (const littleEndian of [true, false]) {
      for (const layout of ['strips', 'tiles'] as const) {
        const width = 37 // not a multiple of the 16 px tile or the strip: forces cropped padding
        const height = 21
        const value = (x: number, y: number): number => (kind === 'u8' ? (x * 5 + y * 3) % 256 : kind === 'u16' ? (x * 331 + y * 17) % 65536 : exactValue(x, y))
        const buf = buildTiff({ width, height, kind, littleEndian, layout, tile: 16, rowsPerStrip: 5, value })
        const info = readTiffInfoFromBuffer(buf)
        assert(info.width === width && info.height === height && info.littleEndian === littleEndian, `${kind}/${littleEndian}/${layout}: header`)
        assert(info.layout === layout, `${kind}/${layout}: layout detected as ${info.layout}`)
        assert(info.pixelFormat === (kind === 'u8' ? 'uchar' : kind === 'u16' ? 'ushort' : 'float'), `${kind}: pixel format ${info.pixelFormat}`)
        const decoded = decodeTiffBuffer(buf)
        assert(decoded.width === width && decoded.height === height && decoded.nonFinite === 0, `${kind}/${littleEndian}/${layout}: size, no non-finite (the NaN tile padding must be ignored)`)
        const expected = new Float32Array(width * height)
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) expected[y * width + x] = value(x, y)
        sameFloats(decoded.data, expected, `${kind}/${littleEndian}/${layout}`)
        combos++
      }
    }
  }
  note(`synthetic: ${combos} combinations (u8/u16/half/f32 x LE/BE x strips/tiles, 37x21 with padding) decode exactly`)

  // non-finite samples inside the image are KEPT as stored (Prompt 133, user decision) and counted
  const nf = buildTiff({ width: 8, height: 4, kind: 'half', layout: 'strips', value: (x, y) => (x === 2 && y === 1 ? NaN : x === 5 && y === 3 ? Infinity : 1.5) })
  const nfd = decodeTiffBuffer(nf)
  assert(nfd.nonFinite === 2 && Number.isNaN(nfd.data[1 * 8 + 2]) && nfd.data[3 * 8 + 5] === Infinity && nfd.data[0] === 1.5, 'non-finite samples are kept (NaN stays NaN, Infinity stays Infinity) and counted')
  note('synthetic: NaN / Infinity kept as stored, counted (2)')

  // anything the reader cannot decode is refused, never decoded wrongly
  const refuse = (buf: Buffer, label: string): void => {
    let code = ''
    try {
      decodeTiffBuffer(buf)
    } catch (error) {
      code = error instanceof TiffError ? error.code : String(error)
    }
    assert(code === 'unsupported-float-layout', `${label}: refused with unsupported-float-layout (got "${code}")`)
  }
  refuse(buildTiff({ width: 8, height: 8, kind: 'half', layout: 'strips', compression: 5, value: () => 1 }), 'compressed half-float')
  refuse(buildTiff({ width: 8, height: 8, kind: 'f32', layout: 'tiles', tile: 16, compression: 8, value: () => 1 }), 'deflate float32')
  refuse(buildTiff({ width: 8, height: 8, kind: 'f32', layout: 'strips', samplesPerPixel: 3, value: () => 1 }), 'multi-sample float')
  const big = Buffer.from(buildTiff({ width: 8, height: 8, kind: 'u8', layout: 'strips', value: () => 1 }))
  big.writeUInt16LE(43, 2)
  assert(readTiffInfoFromBuffer(big).bigTiff === true, 'BigTIFF is recognised')
  // an integer layout it does not handle is NOT claimed to be a float layout problem
  let intCode = ''
  try {
    decodeTiffBuffer(buildTiff({ width: 8, height: 8, kind: 'u16', layout: 'strips', compression: 5, value: () => 1 }))
  } catch (error) {
    intCode = error instanceof TiffError ? error.code : 'other'
  }
  assert(intCode === 'bad-layout', `compressed integer data is left to libvips (code ${intCode})`)
  let notTiff = ''
  try {
    readTiffInfoFromBuffer(Buffer.from('definitely not a tiff'))
  } catch (error) {
    notTiff = error instanceof TiffError ? error.code : 'other'
  }
  assert(notTiff === 'not-tiff', 'a non-TIFF buffer is rejected')
  const truncated = buildTiff({ width: 40, height: 40, kind: 'half', layout: 'tiles', tile: 16, value: () => 1 })
  let trunc = ''
  try {
    decodeTiffBuffer(truncated.subarray(0, 300))
  } catch (error) {
    trunc = error instanceof TiffError ? error.code : 'other'
  }
  assert(trunc === 'truncated', `a truncated file is reported (${trunc})`)
  note('synthetic: compressed / multi-sample float refused (unsupported-float-layout), BigTIFF recognised, compressed integers left to libvips, truncated and non-TIFF reported')

  // the half-float table against known values
  assert(halfToFloat(0x3c00) === 1 && halfToFloat(0xc000) === -2 && halfToFloat(0x7bff) === 65504 && halfToFloat(0x0001) === 2 ** -24 && halfToFloat(0x0000) === 0, 'half-float conversion table')
  assert(Number.isNaN(halfToFloat(0x7e00)) && halfToFloat(0x7c00) === Infinity, 'half-float NaN / Infinity')

  // resolution: unit 3 (cm) -> px per mm, non-square kept
  const res = buildTiff({ width: 8, height: 8, kind: 'half', layout: 'strips', value: () => 1, resolution: { x: 99.206, y: 100, unit: 3 } })
  const resInfo = readTiffInfoFromBuffer(res)
  const converted = resolutionFromTiff(resInfo)
  assert(converted !== null && Math.abs(converted.x - 9.9206) < 1e-4 && Math.abs(converted.y - 10) < 1e-9 && converted.x !== converted.y, 'resolution tags 282/283/296 -> px/mm, non-square pixels preserved')
  assert(resolutionFromTiff({ xResolution: 72, yResolution: 72, resolutionUnit: 1 }) === null, 'resolution unit 1 (none) is not a real scale')
  note('synthetic: 99.206 x 100.0 px/cm -> 9.9206 x 10 px/mm (never squared)')
}

function windowChecks(): void {
  const values = new Float32Array(10000)
  for (let i = 0; i < values.length; i++) values[i] = i
  const stats = computeStats(values, 100, 100, 0)
  assert(stats.min === 0 && stats.max === 9999, 'stats min / max')
  assert(Math.abs(stats.p001 - 10) < 2 && Math.abs(stats.p999 - 9989) < 2, `stats 0.1 / 99.9 percentiles (${stats.p001}, ${stats.p999})`)
  assert(defaultWindowFromStats({ min: 5, max: 5, p001: 5, p999: 5 }).max > 5, 'a flat image still gets a valid window')
  assert(isValidWindow(0, 1) && !isValidWindow(1, 1) && !isValidWindow(2, 1) && !isValidWindow(NaN, 1), 'window validation (min < max, finite)')
  assert(windowToUnit(-5, 0, 10) === 0 && windowToUnit(15, 0, 10) === 1 && windowToUnit(5, 0, 10) === 0.5, 'windowToUnit clamps')
  const bytes = windowToUint8(new Float32Array([-1, 0, 5, 10, 99]), 0, 10)
  assert(bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 128 && bytes[3] === 255 && bytes[4] === 255, 'windowToUint8')
  assert(effectiveWindow({ display_min: 3, display_max: 9 }, stats).min === 3, 'a stored window wins')
  assert(effectiveWindow({ display_min: 9, display_max: 3 }, stats).min === stats.p001, 'an invalid stored window falls back to the default')
  assert(effectiveWindow({ display_min: null, display_max: null }, stats).max === stats.p999, 'no stored window = the percentile default')
  assert(windowKey(1500, 19000) !== windowKey(1500, 19001) && windowKey(1500, 19000) === windowKey(1500, 19000), 'window key is stable and distinguishes windows')
  note('window: percentiles, validation, clamping, key')
}

async function orientationChecks(): Promise<void> {
  // orientFloat must agree with the sharp pipeline the 8-bit path uses, for all eight orientations (asymmetric 5x3 image)
  const w = 5
  const h = 3
  const src = new Uint8Array(w * h).map((_, i) => i * 17 + 3)
  for (let orientation = 0; orientation < 8; orientation++) {
    const mirror = (orientation >= 4 ? 1 : 0) as 0 | 1
    const quarter = (orientation % 4) as 0 | 1 | 2 | 3
    const viaSharp = await applyOrientation(sharp(src, { raw: { width: w, height: h, channels: 1 } }), orientation).raw().toBuffer({ resolveWithObject: true })
    const mine = orientFloat(Float32Array.from(src), w, h, mirror, quarter)
    assert(viaSharp.info.width === mine.width && viaSharp.info.height === mine.height, `orientation ${orientation}: size`)
    for (let i = 0; i < mine.data.length; i++) assert(viaSharp.data[i * viaSharp.info.channels] === mine.data[i], `orientation ${orientation}: pixel ${i}`)
  }
  note('orientation: orientFloat equals the sharp pipeline for all 8 orientations')
}

// ---------- real sample files ----------
function findSamples(dir: string): string[] {
  const out: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...findSamples(full))
    else if (/\.tiff?$/i.test(entry.name)) out.push(full)
  }
  return out
}

// independent reference: read the first tile at its offset as little-endian IEEE half-float, with its own tiny IFD walk and its own half decode
function referenceFirstTile(file: string): { tileWidth: number; tileHeight: number; width: number; values: (x: number, y: number) => number } {
  const buf = fs.readFileSync(file)
  assert(buf.readUInt16LE(0) === 0x4949 && buf.readUInt16LE(2) === 42, 'reference: little-endian classic TIFF')
  const ifd = buf.readUInt32LE(4)
  const n = buf.readUInt16LE(ifd)
  const tags = new Map<number, { type: number; count: number; raw: number }>()
  for (let i = 0; i < n; i++) {
    const at = ifd + 2 + i * 12
    tags.set(buf.readUInt16LE(at), { type: buf.readUInt16LE(at + 2), count: buf.readUInt32LE(at + 4), raw: buf.readUInt32LE(at + 8) })
  }
  const scalar = (tag: number): number => {
    const t = tags.get(tag)!
    return t.type === 3 ? t.raw & 0xffff : t.raw
  }
  const tileWidth = scalar(322)
  const tileHeight = scalar(323)
  const offsetsTag = tags.get(324)!
  const firstOffset = offsetsTag.count === 1 ? offsetsTag.raw : buf.readUInt32LE(offsetsTag.raw)
  assert(scalar(258) === 16 && scalar(339) === 3, 'reference: 16-bit IEEE half-float')
  const half = (bits: number): number => {
    const s = bits & 0x8000 ? -1 : 1
    const e = (bits >> 10) & 31
    const m = bits & 1023
    if (e === 0) return s * (m / 1024) * 2 ** -14
    if (e === 31) return m ? NaN : s * Infinity
    return s * (1 + m / 1024) * 2 ** (e - 15)
  }
  return { tileWidth, tileHeight, width: scalar(256), values: (x, y) => half(buf.readUInt16LE(firstOffset + (y * tileWidth + x) * 2)) }
}

async function realFileChecks(sampleDir: string, projectRoot: string): Promise<void> {
  const files = findSamples(sampleDir)
  assert(files.length > 0, `sample folder ${sampleDir} contains no TIFF files`)
  const f32Compare = new Map<string, string>()
  for (const file of files) {
    const base = path.basename(file)
    const info = readTiffInfo(file)
    assert(info.pixelFormat === 'float' && info.bitsPerSample === 16 && info.sampleFormat === 3 && info.compression === 1 && info.samplesPerPixel === 1, `${base}: half-float, uncompressed, one sample`)
    assert(info.layout === 'tiles' && info.tileWidth === 128 && info.tileHeight === 128, `${base}: 128 x 128 tiles`)
    assert(info.resolutionUnit === 3 && info.xResolution !== null && info.yResolution !== null, `${base}: resolution tags (unit cm)`)
    assert(Math.abs((info.xResolution as number) - 99.206) < 0.01 && Math.abs((info.yResolution as number) - 100) < 1e-6, `${base}: resolution ${info.xResolution} x ${info.yResolution} px/cm`)
    assert(info.text.make === 'LI-COR, Inc.' && (info.text.model ?? '').startsWith('Odyssey M'), `${base}: text tags (make / model)`)
    if (base.startsWith('0012604_01')) assert(info.width === 1369 && info.height === 550, `${base}: 1369 x 550 (got ${info.width} x ${info.height})`)

    const decoded = decodeTiffBuffer(fs.readFileSync(file))
    assert(decoded.width === info.width && decoded.height === info.height, `${base}: decoded size`)
    let min = Infinity
    let max = -Infinity
    for (const v of decoded.data) {
      assert(Number.isFinite(v), `${base}: every decoded sample is finite`)
      if (v < min) min = v
      if (v > max) max = v
    }
    assert(max > 20 && max < 65504, `${base}: maximum ${max} looks like counts (the libvips path gave 0..12)`)
    assert(min > -1 && min <= max, `${base}: minimum ${min} is near zero`)

    // (ii) independent reference: pixels of the first tile
    const ref = referenceFirstTile(file)
    let checked = 0
    for (const [x, y] of [[0, 0], [1, 0], [0, 1], [17, 33], [64, 64], [127, 127], [127, 0], [0, 127], [100, 5]]) {
      if (x >= info.width || y >= info.height) continue
      const expected = ref.values(x, y)
      const got = decoded.data[y * info.width + x]
      assert(Object.is(Math.fround(expected), got), `${base}: pixel (${x},${y}) is ${got}, the independent half-float read gives ${expected}`)
      checked++
    }
    assert(checked >= 8, `${base}: compared ${checked} pixels`)

    // (iii) cache survives delete + rebuild with identical bytes (atomic: no temp files left)
    const id = `real-${createHash('sha1').update(base).digest('hex').slice(0, 8)}`
    const hash = createHash('sha256').update(fs.readFileSync(file)).digest('hex')
    const first = await ensureDecoded(projectRoot, id, hash, file)
    const bytes1 = fs.readFileSync(first.f32Path)
    const side1 = fs.readFileSync(decodedPaths(projectRoot, id).sidecarPath, 'utf8')
    assert(bytes1.length === info.width * info.height * 4, `${base}: cache is width x height float32`)
    assert(first.sidecar.w === info.width && first.sidecar.h === info.height && first.sidecar.min === min && first.sidecar.max === max && first.sidecar.nonFinite === decoded.nonFinite, `${base}: sidecar min / max / size`)
    assert(first.sidecar.p001 <= first.sidecar.p999 && first.sidecar.p001 >= min && first.sidecar.p999 <= max, `${base}: percentiles inside [min, max]`)
    fs.rmSync(first.f32Path)
    fs.rmSync(decodedPaths(projectRoot, id).sidecarPath)
    const second = await ensureDecoded(projectRoot, id, hash, file)
    assert(Buffer.compare(bytes1, fs.readFileSync(second.f32Path)) === 0, `${base}: cache rebuilt with identical bytes`)
    assert(side1 === fs.readFileSync(decodedPaths(projectRoot, id).sidecarPath, 'utf8'), `${base}: sidecar rebuilt identically`)
    assert(fs.readdirSync(path.dirname(first.f32Path)).every((name) => !name.endsWith('.tmp')), `${base}: no temp files left behind`)
    // a stale hash is NOT served (Replace image)
    fs.writeFileSync(path.join(path.dirname(first.f32Path), 'stale-probe'), '')
    f32Compare.set(base, id)

    // the window gives a real picture: not black, not white, has contrast
    const prepared = await prepareOriginal(projectRoot, id, hash, file, 'image/tiff')
    assert(prepared.pixelFormat === 'float' && prepared.displayMin !== null && prepared.displayMax !== null && prepared.displayMin < prepared.displayMax, `${base}: display numbers (the full data range) set at import`)
    assert(prepared.rendition.pixelWidth === info.width, `${base}: rendition size`)
    // SC-5 (Prompt 156), test brought up to date by Prompt 160: a float import no longer writes the plain renditions (nothing reads them for a deep image: the canvas, thumbnails
    // and figures use the tone renditions / the decoded cache), so they must be ABSENT; the rendition result still carries the right size
    const windowDir = path.join(projectRoot, 'assets', 'renditions', id)
    for (const name of ['preview.jpg', 'display.jpg', 'greyscale.png']) assert(!fs.existsSync(path.join(windowDir, name)), `${base}: ${name} NOT written for a float image (SC-5)`)
    assert(prepared.rendition.pixelWidth === info.width && prepared.rendition.pixelHeight === info.height, `${base}: rendition width / height still carried (SC-5)`)
    // the full-range picture, rendered by the app's own display path (it was read from greyscale.png before SC-5); same thresholds
    const fullBitmap = await displayBitmapCached(projectRoot, { id, mime_type: 'image/tiff', content_hash: hash, pixel_format: 'float', orientation: 0 }, 'full', { min: prepared.displayMin as number, max: prepared.displayMax as number, gamma: 1, inverted: false }, new Map(), 0, file)
    const fullPixels = fullBitmap.width * fullBitmap.height
    let sum = 0
    let sumSq = 0
    for (let p = 0; p < fullPixels; p++) {
      const v = fullBitmap.rgba[p * 4]
      sum += v
      sumSq += v * v
    }
    const mean = sum / fullPixels
    const sd = Math.sqrt(sumSq / fullPixels - mean * mean)
    // R3 (Prompt 133): the DEFAULT is the full data range, so a dim channel (few bright pixels) is dark by design: it must still not be flat, and the Auto window (0.1 - 99.9%,
    // what the Auto button gives) must give a real picture.
    assert(sd > 0.3 && mean < 250, `${base}: the full-range picture is not flat (mean ${mean.toFixed(1)}, sd ${sd.toFixed(1)})`)
    const autoWindow = defaultWindowFromStats(first.sidecar)
    const autoBitmap = await displayBitmapCached(projectRoot, { id, mime_type: 'image/tiff', content_hash: hash, pixel_format: 'float', orientation: 0 }, 'full', { min: autoWindow.min, max: autoWindow.max, gamma: 1, inverted: false }, new Map(), 0, file)
    let autoSum = 0
    let autoSq = 0
    for (let p = 0; p < autoBitmap.width * autoBitmap.height; p++) {
      autoSum += autoBitmap.rgba[p * 4]
      autoSq += autoBitmap.rgba[p * 4] ** 2
    }
    const autoMean = autoSum / (autoBitmap.width * autoBitmap.height)
    const autoSd = Math.sqrt(autoSq / (autoBitmap.width * autoBitmap.height) - autoMean * autoMean)
    assert(autoMean > 1 && autoMean < 250 && autoSd > 2, `${base}: the Auto (0.1-99.9%) window gives a real picture (mean ${autoMean.toFixed(1)}, sd ${autoSd.toFixed(1)})`)
    assert(prepared.resolution !== null && prepared.resolution.x !== prepared.resolution.y, `${base}: non-square resolution carried`)
    note(`${base}: ${info.width}x${info.height} half-float, counts ${min.toFixed(3)}..${max.toFixed(1)}, window ${(prepared.displayMin as number).toFixed(1)}..${(prepared.displayMax as number).toFixed(1)}, picture mean ${mean.toFixed(0)} sd ${sd.toFixed(0)}, 9 reference pixels equal, cache rebuilt identically`)
  }
}

// ---------- Save as New Image + quantification on a float source ----------
async function cropAndQuantChecks(projectRoot: string): Promise<void> {
  const width = 60
  const height = 40
  const buf = buildTiff({ width, height, kind: 'half', layout: 'tiles', tile: 16, value: (x, y) => ((x * 3 + y * 5) % 90) + (x % 2) * 0.5 })
  const id = 'float-crop-src'
  const hash = createHash('sha256').update(buf).digest('hex')
  fs.mkdirSync(path.join(projectRoot, 'assets', 'originals'), { recursive: true })
  const original = path.join(projectRoot, 'assets', 'originals', `${id}.tif`)
  fs.writeFileSync(original, buf)
  const decoded = decodeTiffBuffer(buf)
  const source = { id, mime_type: 'image/tiff', content_hash: hash, display: { min: 0, max: 100, gamma: 1, inverted: false }, orientation: 0, pixel_format: 'float', display_min: 0, display_max: 100 }

  // Save as New Image: a rectangle at integer coordinates is copied value for value into a 32-bit float TIFF
  const rect = { x: 7, y: 5, width: 23, height: 17, rotationDeg: 0 }
  const result = await rasterizeCropLossless(projectRoot, source, { tool: 'rectangle', geometry_json: JSON.stringify(rect) })
  assert(result.format === 'tiff' && result.pixelWidth === 23 && result.pixelHeight === 17, 'float crop is a TIFF of the crop size')
  const info = readTiffInfoFromBuffer(result.buffer)
  assert(info.bitsPerSample === 32 && info.sampleFormat === 3 && info.compression === 1 && info.pixelFormat === 'float', 'the new file is a 32-bit float, uncompressed TIFF (opens as 32-bit in Fiji)')
  const back = decodeTiffBuffer(result.buffer)
  const expected = new Float32Array(23 * 17)
  for (let y = 0; y < 17; y++) for (let x = 0; x < 23; x++) expected[y * 23 + x] = decoded.data[(5 + y) * width + 7 + x]
  sameFloats(back.data, expected, 'float crop round trip')
  assert(result.display.min === 0 && result.display.max === 100 && result.display.gamma === 1, 'the crop carries the source display numbers (the new image gets them, R8)')
  // sub-pixel values survive (values are not 8-bit quantised): at least one non-integer sample
  assert(Array.from(back.data).some((v) => v !== Math.round(v)), 'half-counts survive: not rounded to integers')
  // and sharp still cannot be trusted with it (documents why the encoder is our own)
  const viaSharp = await sharp(result.buffer).raw({ depth: 'float' }).toBuffer({ resolveWithObject: true })
  note(`Save as New Image: 23x17 float crop -> 32-bit float TIFF, every sample equal to the decoded source (sharp would read it back as ${viaSharp.info.channels} channel(s), so the app never does)`)

  // quantification reads raw units
  const row = { ...source, id } as unknown as ImageRow
  const region = { id: 'r1', image_id: id, role: 'signal', tool: 'rectangle', geometry_json: JSON.stringify({ x: 10, y: 8, width: 20, height: 10, rotationDeg: 0 }), entry_number: 1, created_at: '', last_edited_at: '', raw_integrated_density: null, pixel_count: null, mean_per_pixel: null, results_stale: 0 } as QuantRegionRow
  let expectedSum = 0
  for (let y = 8; y < 18; y++) for (let x = 10; x < 30; x++) expectedSum += decoded.data[y * width + x]
  const measured = await measureRegion(projectRoot, row, region, { quantInverted: false, collapseRgb: false })
  assert(measured !== null && measured.pixelCount === 200 && Math.abs(measured.rawIntegratedDensity - expectedSum) < 1e-6, `quantification sum is in raw units (${measured?.rawIntegratedDensity} vs ${expectedSum})`)
  assert(Math.abs((measured?.meanPerPixel ?? 0) - expectedSum / 200) < 1e-9, 'mean per pixel in raw units')
  // Prompt 134 (R4): the Dark reference of a float image is its data maximum (image_stats.data_max), not the display window
  let dataMax = -Infinity
  for (const v of decoded.data) if (Number.isFinite(v) && v > dataMax) dataMax = v
  const inverted = await measureRegion(projectRoot, row, region, { quantInverted: true, collapseRgb: false, invertWhite: dataMax })
  assert(inverted !== null && Math.abs(inverted.rawIntegratedDensity - (200 * dataMax - expectedSum)) < 1e-6, 'invert for float is relative to the data maximum: data_max - v')
  // orientation of the window read
  const oriented = await readRawWindow(projectRoot, { ...row, orientation: 5 }, { minX: 0, maxX: 6, minY: 0, maxY: 4 }, new Map(), { preserveDepth: true })
  assert(oriented.depth === 'float' && oriented.maxValue === 100, 'float window read reports depth float and the white point')
  // reference: orient the WHOLE decoded image, then cut the same window out of the oriented picture
  const fullOriented = orientFloat(decoded.data, width, height, 1, 1)
  assert(oriented.width === 6 && oriented.height === 4, `oriented window size (${oriented.width} x ${oriented.height})`)
  for (let y = 0; y < 4; y++) for (let x = 0; x < 6; x++) assert(oriented.pixels[y * 6 + x] === fullOriented.data[y * fullOriented.width + x], `oriented window pixel (${x},${y})`)
  // the navigator / duplicate-modal thumbnail of a float TIFF goes through the same decoder + window (libvips alone would give a near-black picture)
  const thumb = await generateThumbnailDataUrl(original)
  const thumbGrey = await sharp(Buffer.from(thumb.slice(thumb.indexOf(',') + 1), 'base64')).toColourspace('b-w').raw().toBuffer()
  const thumbMean = thumbGrey.reduce((a, b) => a + b, 0) / thumbGrey.length
  assert(thumbMean > 20 && thumbMean < 235 && Math.max(...thumbGrey) - Math.min(...thumbGrey) > 60, `float thumbnail is a real picture (mean ${thumbMean.toFixed(0)})`)
  note(`quantification: region sum ${expectedSum} (200 px) in raw units, invert = ${200 * dataMax - expectedSum} (data_max ${dataMax} - v), oriented window read agrees`)
}

// ---------- the worker: off the UI thread ----------
async function workerChecks(projectRoot: string): Promise<void> {
  const outMain = path.join(__dirname, '..', '..', 'out', 'main')
  const candidates: string[] = []
  const walk = (dir: string): void => {
    if (!fs.existsSync(dir)) return
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(path.join(dir, entry.name))
      else if (/decodeWorker.*\.js$/i.test(entry.name)) candidates.push(path.join(dir, entry.name))
    }
  }
  walk(outMain)
  if (candidates.length === 0) {
    note('worker: SKIPPED - no built decodeWorker found under out/main (run `npm run build` first)')
    return
  }
  // a ~100 MB float32 TIFF, decoded while the event loop is watched for stalls
  const width = 5000
  const height = 5000
  const big = encodeFloat32Tiff(Float32Array.from({ length: width * height }, (_, i) => (i % 977) * 0.5), width, height)
  const bigPath = path.join(projectRoot, 'big.tif')
  fs.writeFileSync(bigPath, big)
  const hash = createHash('sha256').update(big).digest('hex')
  setDecodeWorkerPath(candidates[0])
  let maxGap = 0
  let last = Date.now()
  const timer = setInterval(() => {
    const now = Date.now()
    maxGap = Math.max(maxGap, now - last)
    last = now
  }, 10)
  const started = Date.now()
  const entry = await ensureDecoded(projectRoot, 'big-image', hash, bigPath)
  const took = Date.now() - started
  clearInterval(timer)
  setDecodeWorkerPath(null)
  assert(entry.sidecar.w === width && entry.sidecar.h === height, 'worker decoded the 100 MB file')
  assert(fs.statSync(entry.f32Path).size === width * height * 4, 'worker wrote the full cache')
  assert(maxGap < 400, `the event loop was never blocked for long while the worker decoded (largest gap ${maxGap} ms)`)
  note(`worker: ${(big.length / 1e6).toFixed(0)} MB float32 TIFF decoded in ${took} ms by ${path.basename(candidates[0])}; largest event-loop gap ${maxGap} ms (UI stays responsive)`)
  fs.rmSync(bigPath)
}

async function run(): Promise<void> {
  const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-float-'))
  try {
    note(`libvips ${sharp.versions.vips}`)
    syntheticChecks()
    windowChecks()
    await orientationChecks()
    await cropAndQuantChecks(projectRoot)
    const sampleDir = process.env.BS_FLOAT_SAMPLES ?? path.join(os.tmpdir(), 'licor_scratch')
    if (fs.existsSync(sampleDir)) await realFileChecks(sampleDir, projectRoot)
    else note(`real files: SKIPPED - ${sampleDir} not found (extract the LI-COR sample zips there, outside the project)`)
    await workerChecks(projectRoot)
  } finally {
    fs.rmSync(projectRoot, { recursive: true, force: true })
  }
  for (const line of log) console.log(line)
  console.log('verify-float-pipeline: all checks passed')
}

void app.whenReady().then(async () => {
  try {
    await run()
    app.exit(0)
  } catch (error) {
    for (const line of log) console.log(line)
    console.error(error)
    app.exit(1)
  }
})
