// Prompt 161 (spec 10B, FP-4) - the passport copy embedded in the exported file. Pure byte / string work, no DOM, no Node.
//   PNG: ONE `iTXt` chunk, keyword `BlotStudio-Passport`, uncompressed UTF-8, inserted just before IEND. Every other byte of the file is kept, so the
//        decoded pixels are byte-identical (IDAT is untouched).
//   SVG: `<metadata id="blotstudio-passport"><![CDATA[...]]></metadata>` inserted as the FIRST child of the root element; nothing else changes.

import { PASSPORT_PNG_KEYWORD, PASSPORT_SVG_METADATA_ID } from './passportTypes'

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

let crcTable: Uint32Array | null = null
export function crc32(bytes: Uint8Array, start = 0, end = bytes.length): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      crcTable[n] = c >>> 0
    }
  }
  let c = 0xffffffff
  for (let i = start; i < end; i++) c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

const readU32 = (b: Uint8Array, o: number): number => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0
const writeU32 = (b: Uint8Array, o: number, v: number): void => {
  b[o] = (v >>> 24) & 0xff
  b[o + 1] = (v >>> 16) & 0xff
  b[o + 2] = (v >>> 8) & 0xff
  b[o + 3] = v & 0xff
}
const ascii = (s: string): Uint8Array => Uint8Array.from([...s].map((c) => c.charCodeAt(0)))

export interface PngChunk {
  type: string
  offset: number // of the length field
  length: number // of the data
  crcOk: boolean
}

export function isPng(bytes: Uint8Array): boolean {
  return bytes.length >= 8 && PNG_SIGNATURE.every((v, i) => bytes[i] === v)
}

export function listPngChunks(bytes: Uint8Array): PngChunk[] {
  if (!isPng(bytes)) throw new Error('Not a PNG file')
  const chunks: PngChunk[] = []
  let o = 8
  while (o + 12 <= bytes.length) {
    const length = readU32(bytes, o)
    const type = String.fromCharCode(bytes[o + 4], bytes[o + 5], bytes[o + 6], bytes[o + 7])
    if (o + 12 + length > bytes.length) throw new Error('Truncated PNG chunk')
    const crcOk = crc32(bytes, o + 4, o + 8 + length) === readU32(bytes, o + 8 + length)
    chunks.push({ type, offset: o, length, crcOk })
    o += 12 + length
    if (type === 'IEND') break
  }
  return chunks
}

// The iTXt chunk (length + type + data + CRC): keyword \0, compression flag 0, method 0, empty language tag \0, empty translated keyword \0, UTF-8 text.
export function buildITxtChunk(keyword: string, text: string): Uint8Array {
  const kw = ascii(keyword)
  const body = new TextEncoder().encode(text)
  const dataLength = kw.length + 1 + 2 + 1 + 1 + body.length
  const out = new Uint8Array(12 + dataLength)
  writeU32(out, 0, dataLength)
  out.set(ascii('iTXt'), 4)
  let p = 8
  out.set(kw, p)
  p += kw.length
  out[p++] = 0 // keyword terminator
  out[p++] = 0 // compression flag: uncompressed
  out[p++] = 0 // compression method
  out[p++] = 0 // language tag (empty) terminator
  out[p++] = 0 // translated keyword (empty) terminator
  out.set(body, p)
  writeU32(out, 8 + dataLength, crc32(out, 4, 8 + dataLength))
  return out
}

// Prompt 192 (PD-1): the print density of a figure PNG, 300 dpi = 11811 pixels per metre, as a `pHYs` chunk (unit byte 1 = metre). Only a chunk is added (or an older pHYs replaced):
// every other byte, the pixel data above all, is kept. The chunk goes before the first IDAT, where the PNG rules want it. A file that is not a readable PNG is returned as it came.
export const FIGURE_PNG_PIXELS_PER_METRE = 11811
export function buildPhysChunk(pixelsPerMetre: number): Uint8Array {
  const out = new Uint8Array(21)
  writeU32(out, 0, 9)
  out.set(ascii('pHYs'), 4)
  writeU32(out, 8, pixelsPerMetre)
  writeU32(out, 12, pixelsPerMetre)
  out[16] = 1
  writeU32(out, 17, crc32(out, 4, 17))
  return out
}
export function setPngDensity(png: Uint8Array, pixelsPerMetre = FIGURE_PNG_PIXELS_PER_METRE): Uint8Array {
  let chunks: PngChunk[]
  try {
    chunks = listPngChunks(png)
  } catch {
    return png
  }
  const idat = chunks.find((c) => c.type === 'IDAT')
  if (!idat || !chunks.some((c) => c.type === 'IEND')) return png
  const keep = chunks.filter((c) => c.type !== 'pHYs')
  const first = keep.findIndex((c) => c.type === 'IDAT')
  const parts: Uint8Array[] = [png.subarray(0, 8)]
  keep.forEach((c, i) => {
    if (i === first) parts.push(buildPhysChunk(pixelsPerMetre))
    parts.push(png.subarray(c.offset, c.offset + 12 + c.length))
  })
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}

// The pixels per metre a PNG declares (null = no pHYs, or not in metres).
export function readPngDensity(png: Uint8Array): { x: number; y: number } | null {
  const c = listPngChunks(png).find((k) => k.type === 'pHYs')
  if (!c || c.length !== 9 || png[c.offset + 16] !== 1) return null
  return { x: readU32(png, c.offset + 8), y: readU32(png, c.offset + 12) }
}

// Inserts the passport iTXt just before IEND (an older passport chunk of the same keyword is replaced, so a file never carries two).
export function embedPassportInPng(png: Uint8Array, json: string): Uint8Array {
  const chunks = listPngChunks(png)
  const iend = chunks.find((c) => c.type === 'IEND')
  if (!iend) throw new Error('PNG has no IEND chunk')
  const keep = chunks.filter((c) => !(c.type === 'iTXt' && readITxt(png, c)?.keyword === PASSPORT_PNG_KEYWORD) && c.type !== 'IEND')
  const chunk = buildITxtChunk(PASSPORT_PNG_KEYWORD, json)
  const parts: Uint8Array[] = [png.subarray(0, 8), ...keep.map((c) => png.subarray(c.offset, c.offset + 12 + c.length)), chunk, png.subarray(iend.offset, iend.offset + 12 + iend.length)]
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}

function readITxt(png: Uint8Array, chunk: PngChunk): { keyword: string; text: string } | null {
  const start = chunk.offset + 8
  const end = start + chunk.length
  const kwEnd = png.indexOf(0, start)
  if (kwEnd < 0 || kwEnd >= end) return null
  const keyword = String.fromCharCode(...png.subarray(start, kwEnd))
  const compressed = png[kwEnd + 1]
  let p = kwEnd + 3
  const langEnd = png.indexOf(0, p)
  if (langEnd < 0 || langEnd >= end) return null
  p = langEnd + 1
  const transEnd = png.indexOf(0, p)
  if (transEnd < 0 || transEnd >= end) return null
  if (compressed !== 0) return { keyword, text: '' }
  return { keyword, text: new TextDecoder().decode(png.subarray(transEnd + 1, end)) }
}

export function readPassportFromPng(png: Uint8Array): string | null {
  for (const c of listPngChunks(png)) {
    if (c.type !== 'iTXt') continue
    const r = readITxt(png, c)
    if (r && r.keyword === PASSPORT_PNG_KEYWORD) return r.text
  }
  return null
}

// ---------------------------------------------------------------- SVG
// `]]>` cannot appear inside CDATA: split it across two sections (the reader joins them back).
const cdata = (text: string): string => `<![CDATA[${text.split(']]>').join(']]]]><![CDATA[>')}]]>`

// The index just after the root <svg ...> start tag's `>` (quote-aware), or -1.
function rootStartTagEnd(svg: string): number {
  const start = svg.search(/<svg[\s>]/)
  if (start < 0) return -1
  let quote: string | null = null
  for (let i = start + 4; i < svg.length; i++) {
    const ch = svg[i]
    if (quote) {
      if (ch === quote) quote = null
    } else if (ch === '"' || ch === "'") quote = ch
    else if (ch === '>') return svg[i - 1] === '/' ? -1 : i + 1
  }
  return -1
}

export function embedPassportInSvg(svg: string, json: string): string {
  const at = rootStartTagEnd(svg)
  if (at < 0) throw new Error('SVG has no root element to hold the passport')
  return `${svg.slice(0, at)}<metadata id="${PASSPORT_SVG_METADATA_ID}">${cdata(json)}</metadata>${svg.slice(at)}`
}

export function readPassportFromSvg(svg: string): string | null {
  const open = `<metadata id="${PASSPORT_SVG_METADATA_ID}">`
  const start = svg.indexOf(open)
  if (start < 0) return null
  const end = svg.indexOf('</metadata>', start)
  if (end < 0) return null
  const inner = svg.slice(start + open.length, end)
  let text = ''
  const re = /<!\[CDATA\[([\s\S]*?)\]\]>/g
  let m: RegExpExecArray | null
  while ((m = re.exec(inner)) !== null) text += m[1]
  return text
}

// Removes the passport <metadata> again (verify scripts: the rest of the SVG must equal the unembedded one).
export function stripPassportFromSvg(svg: string): string {
  const open = `<metadata id="${PASSPORT_SVG_METADATA_ID}">`
  const start = svg.indexOf(open)
  if (start < 0) return svg
  const end = svg.indexOf('</metadata>', start)
  return end < 0 ? svg : svg.slice(0, start) + svg.slice(end + '</metadata>'.length)
}
