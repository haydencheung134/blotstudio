// Wave 296 OB-S5 (Prompt 298) - where a single file carries its signature. Pure byte / string work (no Node, no DOM), shared with the browser pages.
//   PNG: ONE uncompressed iTXt chunk, keyword `OpenBlot-Signature`, inserted immediately before IEND (so after the passport chunk). Removing it gives back the exact
//        unsigned bytes (nothing else moves).
//   SVG: `<metadata id="openblot-signature"><![CDATA[...]]></metadata>` right after the passport metadata (or, with no passport, as the first child of the root);
//        removing the element gives back the exact unsigned text.
import { buildITxtChunk, listPngChunks } from '../passport/embedCodecs'
import { PASSPORT_SVG_METADATA_ID } from '../passport/passportTypes'
import { PNG_SIGNATURE_KEYWORD, SVG_SIGNATURE_METADATA_ID } from './signatureTypes'

const concat = (parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}

// keyword and text of an uncompressed iTXt chunk (null for anything else)
function iTxtOf(png: Uint8Array, offset: number, length: number): { keyword: string; text: string } | null {
  const start = offset + 8
  const end = start + length
  const kwEnd = png.indexOf(0, start)
  if (kwEnd < 0 || kwEnd >= end) return null
  const keyword = String.fromCharCode(...png.subarray(start, kwEnd))
  if (png[kwEnd + 1] !== 0) return { keyword, text: '' }
  const langEnd = png.indexOf(0, kwEnd + 3)
  if (langEnd < 0 || langEnd >= end) return null
  const transEnd = png.indexOf(0, langEnd + 1)
  if (transEnd < 0 || transEnd >= end) return null
  return { keyword, text: new TextDecoder().decode(png.subarray(transEnd + 1, end)) }
}

// The PNG without its signature chunk(s) and the signature text (null = not signed). Throws on a file that is not a PNG.
export function splitSignedPng(png: Uint8Array): { unsigned: Uint8Array; text: string | null } {
  const chunks = listPngChunks(png)
  let text: string | null = null
  const parts: Uint8Array[] = [png.subarray(0, 8)]
  let removed = false
  for (const c of chunks) {
    if (c.type === 'iTXt') {
      const t = iTxtOf(png, c.offset, c.length)
      if (t && t.keyword === PNG_SIGNATURE_KEYWORD) {
        if (text === null) text = t.text
        removed = true
        continue
      }
    }
    parts.push(png.subarray(c.offset, c.offset + 12 + c.length))
  }
  const last = chunks[chunks.length - 1]
  if (last) {
    const tail = png.subarray(last.offset + 12 + last.length)
    if (tail.length > 0) parts.push(tail) // bytes after IEND are kept as they were
  }
  return { unsigned: removed ? concat(parts) : png, text }
}

// Inserts the signature chunk just before IEND (`unsigned` must carry no signature: splitSignedPng first)
export function insertPngSignature(unsigned: Uint8Array, text: string): Uint8Array {
  const iend = listPngChunks(unsigned).find((c) => c.type === 'IEND')
  if (!iend) throw new Error('PNG has no IEND chunk')
  return concat([unsigned.subarray(0, iend.offset), buildITxtChunk(PNG_SIGNATURE_KEYWORD, text), unsigned.subarray(iend.offset)])
}

// ---------------------------------------------------------------- SVG
const SIG_OPEN = `<metadata id="${SVG_SIGNATURE_METADATA_ID}">`
const CLOSE = '</metadata>'
const cdata = (text: string): string => `<![CDATA[${text.split(']]>').join(']]]]><![CDATA[>')}]]>`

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

export function splitSignedSvg(svg: string): { unsigned: string; text: string | null } {
  const start = svg.indexOf(SIG_OPEN)
  if (start < 0) return { unsigned: svg, text: null }
  const cdataEnd = svg.indexOf(']]>' + CLOSE, start)
  const end = cdataEnd >= 0 ? cdataEnd + 3 : svg.indexOf(CLOSE, start)
  if (end < 0) return { unsigned: svg, text: null }
  const inner = svg.slice(start + SIG_OPEN.length, end)
  let text = ''
  const re = /<!\[CDATA\[([\s\S]*?)\]\]>/g
  let m: RegExpExecArray | null
  while ((m = re.exec(inner)) !== null) text += m[1]
  return { unsigned: svg.slice(0, start) + svg.slice(end + CLOSE.length), text }
}

export function insertSvgSignature(unsigned: string, text: string): string {
  const passportOpen = `<metadata id="${PASSPORT_SVG_METADATA_ID}">`
  const p = unsigned.indexOf(passportOpen)
  // the passport's CDATA can never hold `]]></metadata>` (a `]]>` in its text is split across two sections), so this finds its real end
  let at = p >= 0 ? unsigned.indexOf(']]>' + CLOSE, p) : -1
  if (at >= 0) at += 3 + CLOSE.length
  else at = rootStartTagEnd(unsigned)
  if (at < 0) throw new Error('SVG has no root element to hold the signature')
  return `${unsigned.slice(0, at)}${SIG_OPEN}${cdata(text)}${CLOSE}${unsigned.slice(at)}`
}
