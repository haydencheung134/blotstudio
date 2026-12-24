// Prompt 269 (spec Rev 326 PDF-1..PDF-4) - the pure part of `Save · PDF`: the page rule, the HTML page Chromium prints, the PDF Info dictionary written as an
// incremental update (no new package), and the font check. Electron-free (Node only, for Buffer), so the verify script and main share it.
//
// Sizes: a figure unit is 1/100 inch (the 300 dpi PNG draws 3 pixels per unit, PD-1), so the PDF page of a figure is its PNG's printed size.
// Page rule: `Figure size` (DEFAULT) = the figure's own size, nothing added; `A4 portrait` = 210 x 297 mm, the figure centred, scaled down only when it is
// wider than 186 mm (or taller than 273 mm, so nothing is cut off), never enlarged.

import type { PdfPageSize } from '../../shared/appSettingsTypes'

export const FIGURE_UNITS_PER_INCH = 100
const MM_PER_INCH = 25.4
export const A4_INCHES = { width: 210 / MM_PER_INCH, height: 297 / MM_PER_INCH }
export const A4_MAX_FIGURE_INCHES = { width: 186 / MM_PER_INCH, height: 273 / MM_PER_INCH }
// The largest page a PDF reader is required to show is 200 x 200 inches (14 400 points); a bigger figure is refused with the PDF-4 text.
export const PDF_MAX_PAGE_INCHES = 200
export const PDF_PAGE_TIMEOUT_MS = 60_000 // PDF-4 DEFAULT: 60 s per page

export const PDF_ERROR_PREFIX = 'PDF could not be written: '
export const PDF_TOO_LARGE_TEXT = 'PDF could not be written: the figure is too large for one page. Save it as PNG instead.'
export const pdfErrorText = (reason: string): string => `${PDF_ERROR_PREFIX}${reason.replace(/^PDF could not be written:\s*/, '')}`
export const pdfFontNote = (requested: string, used: string): string => `Font ${requested} is not on this computer; the PDF uses ${used}.`

export interface PdfPageLayout {
  pageWidthIn: number
  pageHeightIn: number
  drawWidthIn: number
  drawHeightIn: number
  offsetXIn: number
  offsetYIn: number
  scale: number // 1 = the figure's own size
}

export function pdfPageLayout(widthUnits: number, heightUnits: number, pageSize: PdfPageSize): PdfPageLayout {
  const w = Math.max(1, widthUnits) / FIGURE_UNITS_PER_INCH
  const h = Math.max(1, heightUnits) / FIGURE_UNITS_PER_INCH
  if (pageSize === 'figure') return { pageWidthIn: w, pageHeightIn: h, drawWidthIn: w, drawHeightIn: h, offsetXIn: 0, offsetYIn: 0, scale: 1 }
  const scale = Math.min(1, A4_MAX_FIGURE_INCHES.width / w, A4_MAX_FIGURE_INCHES.height / h)
  const dw = w * scale
  const dh = h * scale
  return { pageWidthIn: A4_INCHES.width, pageHeightIn: A4_INCHES.height, drawWidthIn: dw, drawHeightIn: dh, offsetXIn: (A4_INCHES.width - dw) / 2, offsetYIn: (A4_INCHES.height - dh) / 2, scale }
}

export function isTooLargeForPage(layout: PdfPageLayout, maxInches = PDF_MAX_PAGE_INCHES): boolean {
  return layout.pageWidthIn > maxInches || layout.pageHeightIn > maxInches
}

// The figure SVG's own size in figure units (the root's width / height, as exportPanelToSvg writes them); null when it has none.
export function svgSizeUnits(svg: string): { width: number; height: number } | null {
  const open = /<svg\b[^>]*>/i.exec(svg)
  if (!open) return null
  const w = /\swidth="([\d.]+)"/.exec(open[0])
  const h = /\sheight="([\d.]+)"/.exec(open[0])
  const width = w ? Number(w[1]) : NaN
  const height = h ? Number(h[1]) : NaN
  return Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0 ? { width, height } : null
}

// The root <svg> drawn at `widthIn` x `heightIn` (its viewBox keeps the figure's own coordinates, so every line, text and picture scales with it).
function sizedSvg(svg: string, widthIn: number, heightIn: number): string {
  return svg.replace(/<svg\b[^>]*>/i, (open) => open.replace(/\s(width|height)="[^"]*"/g, '').replace(/^<svg\b/i, `<svg width="${widthIn.toFixed(4)}in" height="${heightIn.toFixed(4)}in"`))
}

const escapeHtml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

// The page Chromium prints: one named CSS page per figure (each with its own size), the SVG inline so text stays text. White background = a white page
// drawn behind the figure; transparent = nothing drawn (white paper).
export function buildFigurePdfHtml(pages: { svg: string; layout: PdfPageLayout }[], options: { title: string; background: 'transparent' | 'white' }): string {
  const css: string[] = ['html,body{margin:0;padding:0}', '.pg{position:relative;overflow:hidden;break-inside:avoid}', '.pg>svg{position:absolute;display:block}']
  const body: string[] = []
  pages.forEach((p, i) => {
    const l = p.layout
    css.push(`@page p${i}{size:${l.pageWidthIn.toFixed(4)}in ${l.pageHeightIn.toFixed(4)}in;margin:0}`)
    css.push(`.pg${i}{page:p${i};width:${l.pageWidthIn.toFixed(4)}in;height:${l.pageHeightIn.toFixed(4)}in${i < pages.length - 1 ? ';break-after:page' : ''}${options.background === 'white' ? ';background:#ffffff' : ''}}`)
    css.push(`.pg${i}>svg{left:${l.offsetXIn.toFixed(4)}in;top:${l.offsetYIn.toFixed(4)}in}`)
    body.push(`<div class="pg pg${i}">${sizedSvg(p.svg, l.drawWidthIn, l.drawHeightIn)}</div>`)
  })
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(options.title)}</title><style>${css.join('\n')}</style></head><body>${body.join('')}</body></html>`
}

// The data-URL pictures (the crops) moved out into files beside the page, so the printing window loads nothing but `file:` (as the passport report does).
export function extractDataImages(svg: string, nameFor: (index: number, ext: string) => string): { svg: string; files: { name: string; data: Uint8Array }[] } {
  const files: { name: string; data: Uint8Array }[] = []
  const out = svg.replace(/(href|xlink:href)="data:image\/(png|jpeg);base64,([^"]*)"/g, (_m, attr: string, kind: string, b64: string) => {
    const name = nameFor(files.length, kind === 'jpeg' ? 'jpg' : 'png')
    files.push({ name, data: new Uint8Array(Buffer.from(b64, 'base64')) })
    return `${attr}="${name}"`
  })
  return { svg: out, files }
}

// ---------------------------------------------------------------- fonts
const GENERIC_FAMILIES = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui'])
const fontKey = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]/g, '')

export function svgFontFamilies(svg: string): string[] {
  const names = new Set<string>()
  for (const m of svg.matchAll(/font-family="([^"]+)"/g)) {
    const first = m[1].split(',')[0].trim().replace(/^['"]|['"]$/g, '')
    if (first && !GENERIC_FAMILIES.has(first.toLowerCase())) names.add(first)
  }
  return [...names]
}

// `/BaseFont /AAAAAA+Arial-BoldMT` -> `Arial`; `TimesNewRomanPSMT` -> `TimesNewRoman` (compared without spaces)
export function pdfEmbeddedFontFamilies(pdf: Uint8Array): string[] {
  const text = Buffer.from(pdf).toString('latin1')
  const names = new Set<string>()
  for (const m of text.matchAll(/\/BaseFont\s*\/([^\s/<>[\]()]+)/g)) {
    const base = m[1].replace(/^[A-Z]{6}\+/, '').split(/[-,]/)[0].replace(/(PSMT|PS|MT)$/, '')
    if (base) names.add(base)
  }
  return [...names]
}

// The font notes of PDF-4: a family the figure asks for that is not among the embedded fonts, with the embedded font that stood in for it.
export function fontSubstitutions(requested: string[], embedded: string[]): { requested: string; used: string }[] {
  const embeddedKeys = new Set(embedded.map(fontKey))
  const unclaimed = embedded.filter((e) => !requested.some((r) => fontKey(r) === fontKey(e)))
  const readable = (s: string): string => s.replace(/([a-z])([A-Z])/g, '$1 $2')
  return requested.filter((r) => !embeddedKeys.has(fontKey(r))).map((r) => ({ requested: r, used: readable(unclaimed[0] ?? embedded[0] ?? 'another font') }))
}

// ---------------------------------------------------------------- the Info dictionary (PDF-3), as an incremental update
function pdfString(value: string): string {
  // UTF-16BE with a byte-order mark, so any figure name survives
  const bytes: string[] = ['FE', 'FF']
  for (let i = 0; i < value.length; i++) bytes.push(value.charCodeAt(i).toString(16).padStart(4, '0').toUpperCase())
  return `<${bytes.join('')}>`
}

// Rewrites the Info dictionary (Title, Creator, Keywords; Producer and the dates kept) by appending a new version of it, an xref section and a trailer that
// points back at the old one. The bytes Chromium wrote are not touched.
export function setPdfInfo(pdf: Uint8Array, info: { title: string; creator: string; keywords: string }): Uint8Array {
  const text = Buffer.from(pdf).toString('latin1')
  const startxrefs = [...text.matchAll(/startxref\s+(\d+)/g)]
  const trailerAt = text.lastIndexOf('trailer')
  if (startxrefs.length === 0 || trailerAt < 0) throw new Error('the printed PDF has no trailer')
  const prev = Number(startxrefs[startxrefs.length - 1][1])
  const trailer = text.slice(trailerAt, text.indexOf('startxref', trailerAt))
  const size = Number(/\/Size\s+(\d+)/.exec(trailer)?.[1] ?? NaN)
  const root = /\/Root\s+(\d+\s+\d+\s+R)/.exec(trailer)?.[1]
  if (!Number.isFinite(size) || !root) throw new Error('the printed PDF has no catalogue')
  const infoRef = /\/Info\s+(\d+)\s+(\d+)\s+R/.exec(trailer)
  const id = /\/ID\s*(\[[^\]]*\])/.exec(trailer)?.[1]
  const infoNum = infoRef ? Number(infoRef[1]) : size
  const kept: string[] = []
  if (infoRef) {
    const old = new RegExp(`(?:^|\\s)${infoNum}\\s+${infoRef[2]}\\s+obj\\s*<<([\\s\\S]*?)>>\\s*endobj`).exec(text)
    for (const key of ['Producer', 'CreationDate', 'ModDate']) {
      const m = old ? new RegExp(`/${key}\\s*(\\((?:\\\\.|[^\\\\)])*\\)|<[0-9A-Fa-f\\s]*>)`).exec(old[1]) : null
      if (m) kept.push(`/${key} ${m[1]}`)
    }
  }
  const head = text.endsWith('\n') ? '' : '\n'
  const objStart = pdf.length + head.length
  const obj = `${infoNum} 0 obj\n<< /Title ${pdfString(info.title)} /Creator ${pdfString(info.creator)} /Keywords ${pdfString(info.keywords)}${kept.length ? ` ${kept.join(' ')}` : ''} >>\nendobj\n`
  const xrefAt = objStart + Buffer.byteLength(obj, 'latin1')
  const newSize = Math.max(size, infoNum + 1)
  const tail = `xref\n${infoNum} 1\n${String(objStart).padStart(10, '0')} 00000 n \ntrailer\n<< /Size ${newSize} /Root ${root} /Info ${infoNum} 0 R /Prev ${prev}${id ? ` /ID ${id}` : ''} >>\nstartxref\n${xrefAt}\n%%EOF\n`
  return new Uint8Array(Buffer.concat([Buffer.from(pdf), Buffer.from(head + obj + tail, 'latin1')]))
}
