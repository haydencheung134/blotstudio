// Spec Rev 338 FE-6 (Prompt 309): the figure's sample key. A key block is ordinary text cells in rows of their own below the figure: a header row
// `Code` | `Description`, then one row per code. Each of those cells carries the style flag `sampleKey` (inside its style_json, no schema change),
// so the legend (`Samples: 1, Control; 2, LPS 30 min.`) and the passport figure record `sampleKey` read the key wherever it now sits. Deleting the
// key's rows deletes their cells and so the mark; an edited code or description is read as it is now.
import type { FigureCellRow, FigureRowRow } from './figurePanelTypes'

export type SampleKeyRole = 'header' | 'code' | 'description'
export const SAMPLE_KEY_STYLE_KEY = 'sampleKey'
export const SAMPLE_KEY_HEADERS = { code: 'Code', description: 'Description' } as const
export const SAMPLE_KEY_LABEL_MAX = 4 // DEFAULT: a lane label (code) is at most 4 characters
export const SAMPLE_KEY_EXISTS_TEXT = 'This figure already has a sample key.'

export interface SampleKeyEntry {
  code: string
  description: string
}

type CellLike = Pick<FigureCellRow, 'row_id' | 'column_start' | 'content_type' | 'text_value' | 'style_json'>

export function sampleKeyRoleOf(styleJson: string | null | undefined): SampleKeyRole | null {
  if (!styleJson) return null
  try {
    const v = (JSON.parse(styleJson) as Record<string, unknown>)[SAMPLE_KEY_STYLE_KEY]
    return v === 'header' || v === 'code' || v === 'description' ? v : null
  } catch {
    return null
  }
}

const textOf = (cell: CellLike): string => (cell.content_type === 'text' && typeof cell.text_value === 'string' ? cell.text_value : '')

function cellsByRow<C extends CellLike>(rows: readonly Pick<FigureRowRow, 'id'>[], cells: readonly C[]): C[][] {
  const index = new Map(rows.map((r, i) => [r.id, i]))
  const out: C[][] = rows.map(() => [])
  for (const cell of cells) {
    const i = index.get(cell.row_id)
    if (i !== undefined) out[i].push(cell)
  }
  for (const list of out) list.sort((a, b) => a.column_start - b.column_start)
  return out
}

export function hasSampleKey(cells: readonly CellLike[]): boolean {
  return cells.some((c) => sampleKeyRoleOf(c.style_json) !== null)
}

// DEFAULT (prompt 309): the codes are the texts of the FIRST row (top down, key rows skipped) whose text cells are all short labels (1..4 characters
// once trimmed), in column order, each code once, kept exactly as the cell holds it. None found = no codes (the key gets one empty row).
export function sampleKeyCodesFromLabels(rows: readonly Pick<FigureRowRow, 'id'>[], cells: readonly CellLike[]): string[] {
  for (const list of cellsByRow(rows, cells)) {
    if (list.some((c) => sampleKeyRoleOf(c.style_json) !== null)) continue
    const texts = list.map(textOf).filter((t) => t.trim().length > 0)
    if (texts.length === 0) continue
    if (!texts.every((t) => t.trim().length <= SAMPLE_KEY_LABEL_MAX && !t.includes('\n'))) continue
    return [...new Set(texts)]
  }
  return []
}

// The key as it stands: one entry per row holding a `code` cell (top down), the description from the same row's `description` cell; a row with
// neither text is left out.
export function sampleKeyEntries(rows: readonly Pick<FigureRowRow, 'id'>[], cells: readonly CellLike[]): SampleKeyEntry[] {
  const out: SampleKeyEntry[] = []
  for (const list of cellsByRow(rows, cells)) {
    const code = list.find((c) => sampleKeyRoleOf(c.style_json) === 'code')
    if (!code) continue
    const description = list.find((c) => sampleKeyRoleOf(c.style_json) === 'description')
    const entry = { code: textOf(code).trim(), description: description ? textOf(description).trim() : '' }
    if (entry.code.length > 0 || entry.description.length > 0) out.push(entry)
  }
  return out
}

// `Copy legend text`'s line: `Samples: 1, Control; 2, LPS 30 min.`; null when the key is empty.
export function sampleKeyLegendLine(entries: readonly SampleKeyEntry[] | null | undefined): string | null {
  if (!entries || entries.length === 0) return null
  const parts = entries.map((e) => (e.code && e.description ? `${e.code}, ${e.description}` : e.code || e.description))
  return `Samples: ${parts.join('; ')}.`
}
