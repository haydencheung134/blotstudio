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
  const map = glyphMap(objs)
  let shown = ''
  for (const o of objs) {
    const s = o.stream?.toString('latin1') ?? ''
    if (!/\bBT\b/.test(s)) continue
    for (const t of s.matchAll(/(\[[^\]]*\]|<[0-9A-Fa-f]*>)\s*T[Jj]/g)) shown += decodeRun(map, t[1])
  }
  return shown
}
// Prompt 335: every shown run with the place of its first glyph in page units from the TOP left (the q / Q / cm / BT / Tm / Td operators followed)
export function pdfTextRuns(objs: PdfObj[]): Array<{ text: string; x: number; y: number }> {
  const map = glyphMap(objs)
  const height = mediaBoxes(objs)[0]?.[3] ?? 0
  const times = (a: number[], b: number[]): number[] => [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]]
  const out: Array<{ text: string; x: number; y: number }> = []
  for (const o of objs) {
    const s = o.stream?.toString('latin1') ?? ''
    if (!/\bBT\b/.test(s)) continue
    let ctm = [1, 0, 0, 1, 0, 0]
    let line = ctm
    const saved: number[][] = []
    for (const m of s.matchAll(/((?:-?[\d.]+\s+)+)(cm|Tm|Td)\b|(\[[^\]]*\]|<[0-9A-Fa-f]*>)\s*T[Jj]|(?<=^|\s)(q|Q|BT)(?=\s|$)/g)) {
      const n = m[1]?.trim().split(/\s+/).map(Number) ?? []
      if (m[4] === 'q') saved.push(ctm)
      else if (m[4] === 'Q') ctm = saved.pop() ?? ctm
      else if (m[4] === 'BT') line = [1, 0, 0, 1, 0, 0]
      else if (m[2] === 'cm') ctm = times(n.slice(-6), ctm)
      else if (m[2] === 'Tm') line = n.slice(-6)
      else if (m[2] === 'Td') line = times([1, 0, 0, 1, ...n.slice(-2)], line)
      else if (m[3]) {
        const at = times(line, ctm)
        out.push({ text: decodeRun(map, m[3]), x: at[4], y: height - at[5] })
      }
    }
  }
  return out
}
function decodeRun(map: Map<string, string>, operand: string): string {
  let shown = ''
  for (const h of operand.matchAll(/<([0-9A-Fa-f]*)>/g)) {
    const hex = h[1].toUpperCase()
    for (let i = 0; i + 4 <= hex.length; i += 4) shown += map.get(hex.slice(i, i + 4)) ?? '?'
  }
  return shown
}
function glyphMap(objs: PdfObj[]): Map<string, string> {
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
  return map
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
