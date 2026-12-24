// Prompt 269: a small PDF reader for the verify scripts (objects, inflated streams, page boxes, shown text through the ToUnicode maps, the Info dictionary). Enough for
// Chromium's PDFs (classic xref, Flate streams); not a general parser.
import zlib from 'node:zlib'

export interface PdfObj { num: number; dict: string; stream: Buffer | null }
export function pdfObjects(pdf: Buffer): PdfObj[] {
  const text = pdf.toString('latin1')
  const out: PdfObj[] = []
  const re = /(\d+)\s+0\s+obj\b/g
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    const start = m.index + m[0].length
    const end = text.indexOf('endobj', start)
    if (end < 0) break
    const body = text.slice(start, end)
    const si = body.indexOf('stream')
    let stream: Buffer | null = null
    let dict = body
    if (si >= 0 && /^\s*<</.test(body)) {
      dict = body.slice(0, si)
      let dataStart = start + si + 'stream'.length
      if (text[dataStart] === '\r') dataStart++
      if (text[dataStart] === '\n') dataStart++
      const len = Number(/\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(dict)?.[1] ?? NaN)
      const dataEnd = Number.isFinite(len) ? dataStart + len : text.indexOf('endstream', dataStart)
      const raw = pdf.subarray(dataStart, dataEnd)
      try {
        stream = /\/FlateDecode/.test(dict) ? zlib.inflateSync(raw) : raw
      } catch {
        stream = raw
      }
    }
    out.push({ num: Number(m[1]), dict, stream })
    re.lastIndex = end
  }
  return out
}
export const mediaBoxes = (objs: PdfObj[]): number[][] =>
  objs.filter((o) => /\/Type\s*\/Page\b(?!s)/.test(o.dict)).map((o) => (/\/MediaBox\s*\[([^\]]*)\]/.exec(o.dict)?.[1] ?? '').trim().split(/\s+/).map(Number))

// The text shown by the content streams, decoded through every ToUnicode map (2-byte codes, Identity-H, as Chromium writes them)
export function pdfText(objs: PdfObj[]): string {
  const map = new Map<string, string>()
  const hexToStr = (hex: string): string => {
    let s = ''
    for (let i = 0; i + 4 <= hex.length; i += 4) s += String.fromCharCode(parseInt(hex.slice(i, i + 4), 16))
    return s
  }
  for (const o of objs) {
    const s = o.stream?.toString('latin1') ?? ''
    if (!s.includes('begincmap')) continue
    for (const block of s.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) for (const p of block[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) map.set(p[1].toUpperCase().padStart(4, '0'), hexToStr(p[2]))
    for (const block of s.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
      for (const p of block[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
        const lo = parseInt(p[1], 16)
        const hi = parseInt(p[2], 16)
        const dst = parseInt(p[3], 16)
        for (let c = lo; c <= hi && c - lo < 4096; c++) map.set(c.toString(16).toUpperCase().padStart(4, '0'), String.fromCharCode(dst + c - lo))
      }
    }
  }
  let shown = ''
  for (const o of objs) {
    const s = o.stream?.toString('latin1') ?? ''
    if (!/\bBT\b/.test(s)) continue
    for (const t of s.matchAll(/(\[[^\]]*\]|<[0-9A-Fa-f]*>)\s*T[Jj]/g)) {
      for (const h of t[1].matchAll(/<([0-9A-Fa-f]*)>/g)) {
        const hex = h[1].toUpperCase()
        for (let i = 0; i + 4 <= hex.length; i += 4) shown += map.get(hex.slice(i, i + 4)) ?? '?'
      }
    }
  }
  return shown
}
export function pdfInfo(pdf: Buffer): Record<string, string> {
  const text = pdf.toString('latin1')
  const trailerAt = text.lastIndexOf('trailer')
  const infoNum = /\/Info\s+(\d+)\s+0\s+R/.exec(text.slice(trailerAt))?.[1]
  const all = [...text.matchAll(new RegExp(`(?:^|\\s)${infoNum}\\s+0\\s+obj\\s*<<([\\s\\S]*?)>>\\s*endobj`, 'g'))]
  const dict = all.length > 0 ? all[all.length - 1][1] : ''
  const out: Record<string, string> = {}
  for (const m of dict.matchAll(/\/(\w+)\s*(<[0-9A-Fa-f]*>|\((?:\\.|[^\\)])*\))/g)) {
    const v = m[2]
    if (v.startsWith('<')) {
      const hex = v.slice(1, -1)
      const bytes = Buffer.from(hex, 'hex')
      out[m[1]] = bytes[0] === 0xfe && bytes[1] === 0xff ? bytes.subarray(2).swap16().toString('utf16le') : bytes.toString('latin1')
    } else out[m[1]] = v.slice(1, -1)
  }
  return out
}

// `<width>x<height>` of every image object (an SMask of a picture with alpha is listed too)
export const pdfImageSizes = (objs: PdfObj[]): string[] => objs.filter((o) => /\/Subtype\s*\/Image/.test(o.dict)).map((o) => `${/\/Width\s+(\d+)/.exec(o.dict)?.[1]}x${/\/Height\s+(\d+)/.exec(o.dict)?.[1]}`)
