// Spec Rev 338 FE-6 (Prompt 309): `Sample key` - adds the key block below the figure in ONE write (one undo step): a header row `Code` | `Description`
// and one row per code found in the top label row (shared/sampleKey.ts; DEFAULT: one empty row when none). The key is ordinary text cells (so every
// export draws it exactly) with the figure's default text style, each marked with the style flag `sampleKey`; the description cell of each key row
// is merged across the columns after the code (DEFAULT), left-aligned. A figure with fewer than two columns
// gets a second column for the descriptions. Built on the grid model like every other structural edit (figureGridModel.ts).
import crypto from 'node:crypto'
import type Database from 'better-sqlite3'
import { mutateMany } from './mutate'
import { assertFigurePanelUnlocked } from './figurePanelRepository'
import { diffGridModel, emptyCell, loadGridSnapshot, modelFromSnapshot } from './figureGridModel'
import { SAMPLE_KEY_EXISTS_TEXT, SAMPLE_KEY_HEADERS, SAMPLE_KEY_STYLE_KEY, hasSampleKey, sampleKeyCodesFromLabels, type SampleKeyRole } from '../../shared/sampleKey'
import type { FigureCellRow, FigureRowRow } from '../../shared/figurePanelTypes'
import { parseCellStyle } from '../../shared/figureCellStyle'

const DEFAULT_COLUMN_WIDTH = 40 // as figurePanelRepository's insertColumn

export type AddSampleKeyResult = { ok: true; codes: number; firstRowIndex: number } | { ok: false; error: string }

// DEFAULT (prompt 309): "the figure's text style" = the most common font and size among the figure's text cells (nothing when it has none)
function figureTextStyle(cells: readonly FigureCellRow[]): { fontFamily?: string; fontSize?: number } {
  const mode = <T,>(values: T[]): T | undefined => {
    const counts = new Map<T, number>()
    for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1)
    let best: T | undefined
    let bestCount = 0
    for (const [v, n] of counts) if (n > bestCount) [best, bestCount] = [v, n]
    return best
  }
  const styles = cells.filter((c) => c.content_type === 'text').map((c) => parseCellStyle(c.style_json))
  if (styles.length === 0) return {}
  return { fontFamily: mode(styles.map((st) => st.fontFamily)), fontSize: mode(styles.map((st) => st.fontSize)) }
}

function keyCell(rowId: string, column: number, role: SampleKeyRole, text: string, textStyle: { fontFamily?: string; fontSize?: number; textAlign?: string }): FigureCellRow {
  const cell = emptyCell(rowId, column)
  cell.content_type = text.length > 0 ? 'text' : 'empty'
  cell.text_value = text.length > 0 ? text : null
  cell.style_json = JSON.stringify({ wrap: false, ...textStyle, [SAMPLE_KEY_STYLE_KEY]: role })
  return cell
}

export function addSampleKey(db: Database.Database, panelId: string): AddSampleKeyResult {
  assertFigurePanelUnlocked(db, panelId)
  const before = loadGridSnapshot(db, panelId)
  if (!before.panel) return { ok: false, error: 'The figure no longer exists.' }
  if (hasSampleKey(before.cells)) return { ok: false, error: SAMPLE_KEY_EXISTS_TEXT }
  const model = modelFromSnapshot(before)
  const codes = sampleKeyCodesFromLabels(before.rows, before.cells)
  const textStyle = figureTextStyle(before.cells)
  if (model.columnCount < 2) {
    // a one-column figure: a second column for the descriptions (empty in every existing row)
    for (const row of model.rows) {
      const cell = emptyCell(row.id, model.columnCount)
      model.cells.set(cell.id, cell)
    }
    while (model.widths.length < model.columnCount) model.widths.push(DEFAULT_COLUMN_WIDTH)
    model.widths.push(DEFAULT_COLUMN_WIDTH)
    model.columnCount += 1
  }
  const firstRowIndex = model.rows.length
  const lines: Array<{ code: string; description: string; header: boolean }> = [
    { code: SAMPLE_KEY_HEADERS.code, description: SAMPLE_KEY_HEADERS.description, header: true },
    ...(codes.length > 0 ? codes : ['']).map((code) => ({ code, description: '', header: false }))
  ]
  for (const line of lines) {
    const row: FigureRowRow = { id: crypto.randomUUID(), panel_id: panelId, row_order: model.rows.length, spacing_override: null, height_override: null }
    model.rows.push(row)
    // the description spans every column after the code (one merge per key row), so `Description` and longer texts are not cut off
    const code = keyCell(row.id, 0, line.header ? 'header' : 'code', line.code, textStyle)
    const description = keyCell(row.id, 1, line.header ? 'header' : 'description', line.description, { ...textStyle, textAlign: 'left' })
    model.cells.set(code.id, code)
    model.cells.set(description.id, description)
    if (model.columnCount > 2) {
      const groupId = crypto.randomUUID()
      description.column_span = model.columnCount - 1
      description.cell_group_id = groupId
      model.groups.set(groupId, description.id)
      for (let c = 2; c < model.columnCount; c++) {
        const covered = emptyCell(row.id, c, groupId)
        model.cells.set(covered.id, covered)
      }
    }
  }
  const changes = diffGridModel(db, panelId, before, model) // also writes the new column count / widths
  mutateMany(db, changes, { touchFigureIds: [panelId] })
  return { ok: true, codes: codes.length, firstRowIndex }
}
