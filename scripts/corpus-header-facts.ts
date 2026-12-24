// Prompt 129 - read-only header facts for the dev-only corpus (test-corpus/). Nothing is decoded, executed or written: it prints magic bytes, sizes, text fields
// and every TIFF tag. Plain node (no Electron):
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/corpus-header-facts.js [subfolder ...]
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(__dirname, '..', '..', 'test-corpus')

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else out.push(full)
  }
  return out
}

function head(file: string, n: number): Buffer {
  const fd = fs.openSync(file, 'r')
  try {
    const buf = Buffer.alloc(n)
    const got = fs.readSync(fd, buf, 0, n, 0)
    return buf.subarray(0, got)
  } finally {
    fs.closeSync(fd)
  }
}
function readAt(fd: number, offset: number, length: number): Buffer {
  const buf = Buffer.alloc(length)
  const got = fs.readSync(fd, buf, 0, length, offset)
  return buf.subarray(0, got)
}

// ---------- TIFF: every tag of every IFD (values are shown only when small) ----------
const TYPE_NAMES: Record<number, string> = { 1: 'BYTE', 2: 'ASCII', 3: 'SHORT', 4: 'LONG', 5: 'RATIONAL', 6: 'SBYTE', 7: 'UNDEFINED', 8: 'SSHORT', 9: 'SLONG', 10: 'SRATIONAL', 11: 'FLOAT', 12: 'DOUBLE', 16: 'LONG8' }
const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 16: 8 }
const BASELINE = new Set([254, 255, 256, 257, 258, 259, 262, 263, 266, 269, 270, 271, 272, 273, 274, 277, 278, 279, 280, 281, 282, 283, 284, 285, 286, 296, 297, 305, 306, 315, 316, 317, 318, 319, 320, 322, 323, 324, 325, 338, 339, 340, 341, 700, 33432, 34665, 34675])
const NAMES: Record<number, string> = {
  256: 'ImageWidth', 257: 'ImageLength', 258: 'BitsPerSample', 259: 'Compression', 262: 'Photometric', 270: 'ImageDescription', 271: 'Make', 272: 'Model', 273: 'StripOffsets',
  274: 'Orientation', 277: 'SamplesPerPixel', 278: 'RowsPerStrip', 279: 'StripByteCounts', 282: 'XResolution', 283: 'YResolution', 284: 'PlanarConfig', 296: 'ResolutionUnit',
  305: 'Software', 306: 'DateTime', 315: 'Artist', 317: 'Predictor', 322: 'TileWidth', 323: 'TileLength', 324: 'TileOffsets', 325: 'TileByteCounts', 339: 'SampleFormat',
  340: 'SMinSampleValue', 341: 'SMaxSampleValue', 33445: 'MD_FileTag', 33446: 'MD_ScalePixel', 33447: 'MD_ColorTable', 33448: 'MD_LabName', 33449: 'MD_SampleInfo',
  33450: 'MD_PrepDate', 33451: 'MD_PrepTime', 33452: 'MD_FileUnits'
}

function dumpTiff(file: string): string[] {
  const lines: string[] = []
  const fd = fs.openSync(file, 'r')
  try {
    const size = fs.fstatSync(fd).size
    const h = readAt(fd, 0, 16)
    const little = h.toString('latin1', 0, 2) === 'II'
    if (!little && h.toString('latin1', 0, 2) !== 'MM') return ['  not a TIFF (no II / MM)']
    const u16 = (b: Buffer, o: number): number => (little ? b.readUInt16LE(o) : b.readUInt16BE(o))
    const u32 = (b: Buffer, o: number): number => (little ? b.readUInt32LE(o) : b.readUInt32BE(o))
    const magic = u16(h, 2)
    lines.push(`  byte order ${little ? 'II (little)' : 'MM (big)'}, magic ${magic}${magic === 43 ? ' (BigTIFF - not dumped)' : ''}`)
    if (magic !== 42) return lines
    let ifdOffset = u32(h, 4)
    let index = 0
    while (ifdOffset > 0 && ifdOffset < size && index < 8) {
      const count = u16(readAt(fd, ifdOffset, 2), 0)
      const entries = readAt(fd, ifdOffset + 2, count * 12)
      lines.push(`  IFD ${index} @${ifdOffset}: ${count} tags`)
      for (let i = 0; i < count; i += 1) {
        const tag = u16(entries, i * 12)
        const type = u16(entries, i * 12 + 2)
        const n = u32(entries, i * 12 + 4)
        const bytes = (TYPE_SIZE[type] ?? 1) * n
        const raw = bytes <= 4 ? entries.subarray(i * 12 + 8, i * 12 + 8 + bytes) : readAt(fd, u32(entries, i * 12 + 8), Math.min(bytes, 256))
        let value = ''
        if (type === 2) value = JSON.stringify(raw.toString('latin1').replace(/\0+$/, '').slice(0, 200))
        else if (type === 3) value = Array.from({ length: Math.min(n, 8) }, (_, k) => u16(raw, k * 2)).join(',')
        else if (type === 4) value = Array.from({ length: Math.min(n, 4) }, (_, k) => u32(raw, k * 4)).join(',')
        else if (type === 5) value = Array.from({ length: Math.min(n, 2) }, (_, k) => `${u32(raw, k * 8)}/${u32(raw, k * 8 + 4)}`).join(',')
        else if (type === 11) value = Array.from({ length: Math.min(n, 4) }, (_, k) => (little ? raw.readFloatLE(k * 4) : raw.readFloatBE(k * 4))).join(',')
        else if (type === 12) value = Array.from({ length: Math.min(n, 4) }, (_, k) => (little ? raw.readDoubleLE(k * 8) : raw.readDoubleBE(k * 8))).join(',')
        else value = raw.subarray(0, 24).toString('hex')
        const more = n > 8 && type !== 2 ? ` (+${n - (type === 4 ? 4 : 8)} more)` : ''
        lines.push(`    ${String(tag).padStart(5)} ${(NAMES[tag] ?? '?').padEnd(16)} ${(TYPE_NAMES[type] ?? `type${type}`).padEnd(9)} x${n}  ${value}${more}${BASELINE.has(tag) ? '' : '   <-- outside the baseline set'}`)
      }
      ifdOffset = u32(readAt(fd, ifdOffset + 2 + count * 12, 4), 0)
      index += 1
    }
  } finally {
    fs.closeSync(fd)
  }
  return lines
}

// ---------- Bio-Rad Image Lab .scn: a MIME multipart text envelope ----------
function dumpScn(file: string): string[] {
  const lines: string[] = []
  const buf = fs.readFileSync(file)
  const text = buf.toString('latin1')
  const first = text.indexOf('\r\n\r\n')
  lines.push(`  first line: ${JSON.stringify(text.slice(0, text.indexOf('\r\n')))}`)
  lines.push(`  size ${buf.length}; top envelope header ends at byte ${first}`)
  // every part header block: a run of `Key: value` lines directly before a blank line, with a Content-Length for the parts that carry data
  const partHeader = /Content-Type: ([^\r\n]+)\r\n(?:Content-Length: (\d+)\r\n)?Content-Description: ([^\r\n]+)\r\n/g
  let m: RegExpExecArray | null
  while ((m = partHeader.exec(text)) !== null) {
    const bodyStart = text.indexOf('\r\n\r\n', m.index) + 4
    const length = m[2] ? Number(m[2]) : null
    lines.push(`  part "${m[3]}" type ${m[1]} length ${length ?? '(container)'} at byte ${bodyStart}`)
    if (length !== null && m[1].startsWith('text/')) {
      const body = buf.subarray(bodyStart, bodyStart + length).toString('utf8')
      const interesting = body.split('\n').filter((l) => /<(name|scan_id|channel_count|description|user|transform|colormap|width|height|pixel|resolution|bit|depth|exposure|lane|marker|Imager|imager|instrument|serial|version)/i.test(l)).slice(0, 14)
      if (interesting.length > 0) lines.push(...interesting.map((l) => `      ${l.trim()}`))
    } else if (length !== null) {
      lines.push(`      first 16 bytes ${buf.subarray(bodyStart, bodyStart + 16).toString('hex')}; length is ${length % 2 === 0 ? 'even' : 'odd'} (${length / 2} 16-bit samples if 16-bit)`)
    }
  }
  return lines
}

// ---------- Bio-Rad .1sc: the documented fixed file header only (no decoding) ----------
function dump1sc(file: string): string[] {
  const h = head(file, 4200)
  const lines: string[] = []
  lines.push(`  magic ${h.subarray(0, 2).toString('hex')} (documented 0xAF 0xAF)`)
  lines.push(`  text 2-31: ${JSON.stringify(h.toString('latin1', 2, 32))}`)
  lines.push(`  text 32-55: ${JSON.stringify(h.toString('latin1', 32, 56))}`)
  lines.push(`  text 56-95: ${JSON.stringify(h.toString('latin1', 56, 96))}`)
  if (h.length >= 160) {
    lines.push(`  uint32 @136,@140,@144: ${h.readUInt32LE(136)}, ${h.readUInt32LE(140)}, ${h.readUInt32LE(144)} (documented 200, 3, 0)`)
    lines.push(`  uint32 @148 start of data block 0: ${h.readUInt32LE(148)} (documented 4140); @152 length after header: ${h.readUInt32LE(152)}; @156: ${h.readUInt32LE(156)} (documented 65536)`)
    lines.push(`  file size ${fs.statSync(file).size}`)
  }
  return lines
}

const wanted = process.argv.slice(2)
const files = walk(ROOT).filter((f) => !/[\\/]_/.test(path.relative(ROOT, f)) && (wanted.length === 0 || wanted.some((w) => path.relative(ROOT, f).split(path.sep).join('/').startsWith(w))))
for (const file of files) {
  const ext = path.extname(file).toLowerCase()
  const rel = path.relative(ROOT, file).replace(/\\/g, '/')
  if (ext === '.scn') console.log(`\n${rel}\n  first 16 bytes ${head(file, 16).toString('hex')}\n${dumpScn(file).join('\n')}`)
  else if (ext === '.1sc') console.log(`\n${rel}\n  first 16 bytes ${head(file, 16).toString('hex')}\n${dump1sc(file).join('\n')}`)
  else if (ext === '.tif' || ext === '.tiff' || ext === '.gel') console.log(`\n${rel}\n  first 16 bytes ${head(file, 16).toString('hex')}\n${dumpTiff(file).join('\n')}`)
}
