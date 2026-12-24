// §6B.1 / Prompt 132 - the sample depth of an original from its FILE HEADER only (never pixels), synchronously: the v26 schema step runs inside a
// synchronous better-sqlite3 open. TIFF reuses the existing header reader, JPEG is always 8-bit, PNG reads the IHDR bit depth. Anything else (or a
// damaged header) is null: the format is then derived lazily at runtime. Detection is by magic bytes, never by file name.
import fs from 'node:fs'
import type { PixelFormat } from '../../shared/floatWindow'
import { readTiffInfo } from './tiffReader'

export function pixelFormatFromHeader(head: Buffer, filePath: string): PixelFormat | null {
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'uchar'
  if (head.length >= 26 && head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) && head.toString('latin1', 12, 16) === 'IHDR') {
    const depth = head[24]
    if (depth === 16) return 'ushort'
    if (depth === 1 || depth === 2 || depth === 4 || depth === 8) return 'uchar'
    return null
  }
  const tiff = head.length >= 4 && ((head[0] === 0x49 && head[1] === 0x49 && head[2] === 0x2a && head[3] === 0) || (head[0] === 0x4d && head[1] === 0x4d && head[2] === 0 && head[3] === 0x2a))
  if (tiff) {
    try {
      return readTiffInfo(filePath).pixelFormat
    } catch {
      return null
    }
  }
  return null
}

export function readPixelFormatSync(filePath: string): PixelFormat | null {
  let fd: number
  try {
    fd = fs.openSync(filePath, 'r')
  } catch {
    return null
  }
  try {
    const head = Buffer.alloc(32)
    const read = fs.readSync(fd, head, 0, 32, 0)
    return pixelFormatFromHeader(head.subarray(0, read), filePath)
  } catch {
    return null
  } finally {
    fs.closeSync(fd)
  }
}

// The detector-range default by pixel format (§6B.1 / R11): 255 / 65535, NULL for float and unknown.
export function nominalMaxFor(format: PixelFormat | null): number | null {
  return format === 'uchar' ? 255 : format === 'ushort' ? 65535 : null
}
