// Prompt 191 (AB-4) - the catalogue CSV: pure parser and merge. A header row is required; columns are matched case-insensitively by alias; unknown columns are ignored;
// a malformed file is refused with ONE sentence and changes nothing (the caller only writes on `ok`).
import type { CatalogueEntry } from './antibodyTypes'

export const CATALOGUE_MAX_BYTES = 8 * 1024 * 1024
export const CATALOGUE_MAX_ENTRIES = 100000

const ALIASES: Record<keyof CatalogueEntry, readonly string[]> = {
  antibody: ['antibody', 'name', 'target'],
  productCode: ['product code', 'catalogue number', 'catalog number', 'catalogue no', 'catalog no', 'cat no', 'cat#', 'sku'],
  supplier: ['supplier', 'vendor', 'company']
}

export type CatalogueParseResult = { ok: true; entries: CatalogueEntry[]; skippedRows: number } | { ok: false; message: string }

// `Cat. No.`, `CAT_NO`, `Product  Code` -> `cat no`, `cat no`, `product code`; `cat#` keeps its #
function headerKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[._]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function detectDelimiter(firstLine: string): string {
  let best = ','
  let bestCount = (firstLine.match(/,/g) ?? []).length
  for (const d of [';', '\t']) {
    const n = (firstLine.match(new RegExp(d, 'g')) ?? []).length
    if (n > bestCount) {
      best = d
      bestCount = n
    }
  }
  return best
}

// RFC 4180 reader: quoted values may hold the delimiter, line breaks and `""`. Returns null for an unterminated quote.
function readRows(text: string, delimiter: string): string[][] | null {
  const rows: string[][] = []
  let row: string[] = []
  let value = ''
  let quoted = false
  let i = 0
  let wasQuoted = false
  const endValue = (): void => {
    row.push(wasQuoted ? value : value.trim())
    value = ''
    wasQuoted = false
  }
  while (i < text.length) {
    const c = text[i]
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          value += '"'
          i += 2
          continue
        }
        quoted = false
        i++
        continue
      }
      value += c
      i++
      continue
    }
    if (c === '"' && value.trim() === '') {
      quoted = true
      wasQuoted = true
      value = ''
      i++
      continue
    }
    if (c === delimiter) {
      endValue()
      i++
      continue
    }
    if (c === '\r' || c === '\n') {
      if (c === '\r' && text[i + 1] === '\n') i++
      endValue()
      rows.push(row)
      row = []
      i++
      continue
    }
    value += c
    i++
  }
  if (quoted) return null
  if (value !== '' || row.length > 0 || wasQuoted) {
    endValue()
    rows.push(row)
  }
  return rows
}

export function parseCatalogueCsv(input: string): CatalogueParseResult {
  if (input.includes('\u0000')) return { ok: false, message: 'This is not a text file, so it cannot be a CSV list.' }
  const text = input.replace(/^\uFEFF/, '')
  if (text.trim() === '') return { ok: false, message: 'The file is empty.' }
  const firstLine = text.split(/\r\n|\n|\r/, 1)[0]
  const rows = readRows(text, detectDelimiter(firstLine))
  if (rows === null) return { ok: false, message: 'The file is not a valid CSV: a quoted value is never closed.' }
  const header = rows[0].map(headerKey)
  const col = {} as Record<keyof CatalogueEntry, number>
  for (const field of Object.keys(ALIASES) as Array<keyof CatalogueEntry>) col[field] = header.findIndex((h) => ALIASES[field].includes(h))
  if (col.antibody < 0) return { ok: false, message: 'The first row must name the columns, and one of them must be antibody (or name, or target).' }
  const entries: CatalogueEntry[] = []
  let skippedRows = 0
  for (const r of rows.slice(1)) {
    if (r.every((v) => v.trim() === '')) continue // a blank line is not a row
    const pick = (i: number): string => (i >= 0 && i < r.length ? r[i].trim() : '')
    const entry: CatalogueEntry = { antibody: pick(col.antibody), productCode: pick(col.productCode), supplier: pick(col.supplier) }
    if (entry.antibody === '') {
      skippedRows++
      continue
    }
    entries.push(entry)
  }
  if (entries.length === 0) return { ok: false, message: 'The file has a header row but no antibody rows.' }
  if (entries.length > CATALOGUE_MAX_ENTRIES) return { ok: false, message: `The list has more than ${CATALOGUE_MAX_ENTRIES.toLocaleString('en-US')} rows, which is more than the catalogue holds.` }
  return { ok: true, entries: mergeCatalogue([], entries), skippedRows }
}

// the same antibody and product code (ignoring case) is one entry; a later row fills a blank supplier of an earlier one
export function mergeCatalogue(existing: readonly CatalogueEntry[], added: readonly CatalogueEntry[]): CatalogueEntry[] {
  const byKey = new Map<string, CatalogueEntry>()
  for (const e of [...existing, ...added]) {
    const key = `${e.antibody.toLowerCase()}\u0001${e.productCode.toLowerCase()}`
    const current = byKey.get(key)
    if (!current) byKey.set(key, { ...e })
    else if (current.supplier === '' && e.supplier !== '') current.supplier = e.supplier
  }
  return [...byKey.values()]
}
