// Prompt 132 - tiny SYNTHETIC image writers for the statistics / migration tests: a hand-built 16-bit greyscale PNG (so the test does not depend on sharp's 16-bit
// writer) and a minimal 16-bit greyscale TIFF that can state SMaxSampleValue (tag 281).
import zlib from 'node:zlib'

function crc32(buf: Buffer): number {
  let c = ~0
  for (const byte of buf) {
    c ^= byte
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1
  }
  return ~c >>> 0
}
// a 16-bit greyscale PNG (big-endian samples), written by hand so the test does not depend on sharp's 16-bit writer
export function png16(width: number, height: number, pixels: Uint16Array): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => {
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(body))
    return Buffer.concat([length, body, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 16
  ihdr[9] = 0
  const raw = Buffer.alloc(height * (1 + width * 2))
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) raw.writeUInt16BE(pixels[y * width + x], y * (1 + width * 2) + 1 + x * 2)
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}
// a minimal little-endian 16-bit greyscale TIFF that STATES SMaxSampleValue (tag 281)
export function tiff16(width: number, height: number, pixels: Uint16Array, sMax: number | null): Buffer {
  const entries: Array<[number, number, number, number]> = [
    [256, 4, 1, width],
    [257, 4, 1, height],
    [258, 3, 1, 16],
    [259, 3, 1, 1],
    [262, 3, 1, 1],
    [273, 4, 1, 0], // patched below
    [277, 3, 1, 1],
    [278, 4, 1, height],
    [279, 4, 1, width * height * 2],
    ...(sMax === null ? [] : ([[281, 3, 1, sMax]] as Array<[number, number, number, number]>))
  ]
  const ifdOffset = 8
  const dataOffset = ifdOffset + 2 + entries.length * 12 + 4
  const out = Buffer.alloc(dataOffset + width * height * 2)
  out.write('II', 0, 'latin1')
  out.writeUInt16LE(42, 2)
  out.writeUInt32LE(ifdOffset, 4)
  out.writeUInt16LE(entries.length, ifdOffset)
  entries.forEach(([tag, type, count, value], i) => {
    const at = ifdOffset + 2 + i * 12
    out.writeUInt16LE(tag, at)
    out.writeUInt16LE(type, at + 2)
    out.writeUInt32LE(count, at + 4)
    if (type === 3) out.writeUInt16LE(tag === 273 ? dataOffset : value, at + 8)
    else out.writeUInt32LE(tag === 273 ? dataOffset : value, at + 8)
  })
  for (let i = 0; i < pixels.length; i++) out.writeUInt16LE(pixels[i], dataOffset + i * 2)
  return out
}

