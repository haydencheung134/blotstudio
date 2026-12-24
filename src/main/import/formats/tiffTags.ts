// A small read-only TIFF tag walker for the instrument formats that live inside a TIFF container (Typhoon .gel keeps its private tags in IFD 0).
// Our own code: it reads the first IFD only, never pixel data, and never throws for a damaged file - it returns null.
import fs from 'node:fs'

export interface TiffTag {
  tag: number
  type: number
  count: number
  bytes: Buffer // the value bytes (inline or fetched), capped at 64 KiB
}

export interface TiffTagTable {
  littleEndian: boolean
  tags: Map<number, TiffTag>
}

const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 }
const MAX_VALUE_BYTES = 65536

export function readTiffTagTable(filePath: string): TiffTagTable | null {
  let fd: number | null = null
  try {
    fd = fs.openSync(filePath, 'r')
    const size = fs.fstatSync(fd).size
    const read = (offset: number, length: number): Buffer | null => {
      if (offset < 0 || length < 0 || offset + length > size) return null
      const buf = Buffer.alloc(length)
      let done = 0
      while (done < length) {
        const n = fs.readSync(fd as number, buf, done, length - done, offset + done)
        if (n === 0) return null
        done += n
      }
      return buf
    }
    const head = read(0, 8)
    if (!head) return null
    const le = head[0] === 0x49 && head[1] === 0x49
    const be = head[0] === 0x4d && head[1] === 0x4d
    if (!le && !be) return null
    const u16 = (b: Buffer, o: number): number => (le ? b.readUInt16LE(o) : b.readUInt16BE(o))
    const u32 = (b: Buffer, o: number): number => (le ? b.readUInt32LE(o) : b.readUInt32BE(o))
    if (u16(head, 2) !== 42) return null
    const ifd = u32(head, 4)
    const countBuf = read(ifd, 2)
    if (!countBuf) return null
    const count = u16(countBuf, 0)
    const table = read(ifd + 2, count * 12)
    if (!table) return null
    const tags = new Map<number, TiffTag>()
    for (let i = 0; i < count; i++) {
      const base = i * 12
      const tag = u16(table, base)
      const type = u16(table, base + 2)
      const n = u32(table, base + 4)
      const bytesNeeded = (TYPE_SIZE[type] ?? 1) * n
      if (bytesNeeded > MAX_VALUE_BYTES) continue
      const bytes = bytesNeeded <= 4 ? table.subarray(base + 8, base + 8 + bytesNeeded) : read(u32(table, base + 8), bytesNeeded)
      if (!bytes) continue // a value that points past the end of the file: the tag is treated as absent
      tags.set(tag, { tag, type, count: n, bytes })
    }
    return { littleEndian: le, tags }
  } catch {
    return null
  } finally {
    if (fd !== null) fs.closeSync(fd)
  }
}

// A tag's first numeric value (SHORT / LONG / RATIONAL as num/den), or null when absent / another type.
export function tagNumber(table: TiffTagTable, tag: number): number | null {
  const t = table.tags.get(tag)
  if (!t || t.count < 1) return null
  const le = table.littleEndian
  if (t.type === 3 && t.bytes.length >= 2) return le ? t.bytes.readUInt16LE(0) : t.bytes.readUInt16BE(0)
  if (t.type === 4 && t.bytes.length >= 4) return le ? t.bytes.readUInt32LE(0) : t.bytes.readUInt32BE(0)
  if (t.type === 5 && t.bytes.length >= 8) {
    const num = le ? t.bytes.readUInt32LE(0) : t.bytes.readUInt32BE(0)
    const den = le ? t.bytes.readUInt32LE(4) : t.bytes.readUInt32BE(4)
    return den === 0 ? null : num / den
  }
  return null
}

// The raw rational of a RATIONAL tag.
export function tagRational(table: TiffTagTable, tag: number): { num: number; den: number } | null {
  const t = table.tags.get(tag)
  if (!t || t.type !== 5 || t.count < 1 || t.bytes.length < 8) return null
  const le = table.littleEndian
  return { num: le ? t.bytes.readUInt32LE(0) : t.bytes.readUInt32BE(0), den: le ? t.bytes.readUInt32LE(4) : t.bytes.readUInt32BE(4) }
}

// An ASCII tag, trimmed (NUL padding removed); null when absent, empty or another type.
export function tagText(table: TiffTagTable, tag: number): string | null {
  const t = table.tags.get(tag)
  if (!t || t.type !== 2 || t.count === 0) return null
  const end = t.bytes.indexOf(0)
  const value = t.bytes.toString('latin1', 0, end === -1 ? t.bytes.length : end).trim()
  return value === '' ? null : value
}
