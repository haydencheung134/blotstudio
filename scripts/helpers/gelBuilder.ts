// Prompt 130 - a SYNTHETIC Typhoon / Molecular Dynamics `.gel` writer for the tests: a little-endian, uncompressed, single-strip, 16-bit unsigned TIFF with the
// private tags 33445-33452 laid out as spec §8.2.6 documents them. It is only as correct as that documentation (no real file exists in the corpus yet), which is
// why the reader's confidence level stays SYNTHETIC-ONLY.
export interface GelBuildOptions {
  width: number
  height: number
  pixels: Uint16Array // width * height stored (square-root encoded) values
  fileTag?: number | null // 33445; default 2; null = tag left out
  fileTagType?: 'long' | 'short' | 'ascii'
  scale?: { num: number; den: number } | null // 33446 RATIONAL; default 1/21025; null = tag left out
  scaleType?: 'rational' | 'short' // 'short' writes a wrong-typed scale
  colorTable?: boolean // 33447 (a small BYTE array)
  labName?: string
  sampleInfo?: string
  prepDate?: string
  prepTime?: string
  units?: string
  resolution?: { x: number; y: number; unit: 1 | 2 | 3 } | null // tags 282 / 283 / 296
  make?: string
  model?: string
  software?: string
  truncateBytes?: number // cut this many bytes off the end of the finished file (also cuts the tag table: the file is then no longer identified)
  stripByteCountExtra?: number // the strip claims this many bytes more than the file holds: image data cut off while the header is intact
}

interface Entry {
  tag: number
  type: number // 1 BYTE, 2 ASCII, 3 SHORT, 4 LONG, 5 RATIONAL
  count: number
  data: Buffer // value bytes (little endian)
}

const u16 = (v: number): Buffer => {
  const b = Buffer.alloc(2)
  b.writeUInt16LE(v)
  return b
}
const u32 = (v: number): Buffer => {
  const b = Buffer.alloc(4)
  b.writeUInt32LE(v)
  return b
}
const rational = (num: number, den: number): Buffer => Buffer.concat([u32(num), u32(den)])
const ascii = (text: string): Buffer => Buffer.from(`${text}\0`, 'latin1')

export function buildGel(options: GelBuildOptions): Buffer {
  const { width, height, pixels } = options
  if (pixels.length !== width * height) throw new Error('buildGel: pixels.length must equal width * height')
  const pixelBytes = Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength)
  const dataOffset = 8
  const entries: Entry[] = [
    { tag: 256, type: 4, count: 1, data: u32(width) },
    { tag: 257, type: 4, count: 1, data: u32(height) },
    { tag: 258, type: 3, count: 1, data: u16(16) },
    { tag: 259, type: 3, count: 1, data: u16(1) },
    { tag: 262, type: 3, count: 1, data: u16(1) },
    { tag: 273, type: 4, count: 1, data: u32(dataOffset) },
    { tag: 277, type: 3, count: 1, data: u16(1) },
    { tag: 278, type: 4, count: 1, data: u32(height) },
    { tag: 279, type: 4, count: 1, data: u32(pixelBytes.length + (options.stripByteCountExtra ?? 0)) },
    { tag: 339, type: 3, count: 1, data: u16(1) }
  ]
  const text = (tag: number, value: string | undefined): void => {
    if (value !== undefined) entries.push({ tag, type: 2, count: ascii(value).length, data: ascii(value) })
  }
  text(271, options.make)
  text(272, options.model)
  text(305, options.software)
  if (options.resolution) {
    entries.push({ tag: 282, type: 5, count: 1, data: rational(Math.round(options.resolution.x * 1000), 1000) })
    entries.push({ tag: 283, type: 5, count: 1, data: rational(Math.round(options.resolution.y * 1000), 1000) })
    entries.push({ tag: 296, type: 3, count: 1, data: u16(options.resolution.unit) })
  }
  const fileTag = options.fileTag === undefined ? 2 : options.fileTag
  if (fileTag !== null) {
    const kind = options.fileTagType ?? 'long'
    if (kind === 'ascii') entries.push({ tag: 33445, type: 2, count: 2, data: ascii(String(fileTag)) })
    else entries.push({ tag: 33445, type: kind === 'short' ? 3 : 4, count: 1, data: kind === 'short' ? u16(fileTag) : u32(fileTag) })
  }
  const scale = options.scale === undefined ? { num: 1, den: 21025 } : options.scale
  if (scale !== null) {
    if (options.scaleType === 'short') entries.push({ tag: 33446, type: 3, count: 1, data: u16(scale.num) })
    else entries.push({ tag: 33446, type: 5, count: 1, data: rational(scale.num, scale.den) })
  }
  if (options.colorTable) entries.push({ tag: 33447, type: 1, count: 6, data: Buffer.from([0, 0, 0, 255, 255, 255]) })
  text(33448, options.labName)
  text(33449, options.sampleInfo)
  text(33450, options.prepDate)
  text(33451, options.prepTime)
  text(33452, options.units)
  entries.sort((a, b) => a.tag - b.tag)

  const ifdOffset = dataOffset + pixelBytes.length + (pixelBytes.length % 2)
  const ifdSize = 2 + entries.length * 12 + 4
  let extra = ifdOffset + ifdSize
  const placed = entries.map((entry) => {
    if (entry.data.length <= 4) return { entry, offset: -1 }
    const offset = extra
    extra += entry.data.length + (entry.data.length % 2)
    return { entry, offset }
  })
  const out = Buffer.alloc(extra)
  out.write('II', 0, 'latin1')
  out.writeUInt16LE(42, 2)
  out.writeUInt32LE(ifdOffset, 4)
  pixelBytes.copy(out, dataOffset)
  let p = ifdOffset
  out.writeUInt16LE(entries.length, p)
  p += 2
  for (const { entry, offset } of placed) {
    out.writeUInt16LE(entry.tag, p)
    out.writeUInt16LE(entry.type, p + 2)
    out.writeUInt32LE(entry.count, p + 4)
    if (offset < 0) entry.data.copy(out, p + 8)
    else {
      out.writeUInt32LE(offset, p + 8)
      entry.data.copy(out, offset)
    }
    p += 12
  }
  out.writeUInt32LE(0, p)
  return options.truncateBytes ? out.subarray(0, out.length - options.truncateBytes) : out
}
