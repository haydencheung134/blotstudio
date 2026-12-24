// Prompt 309 (spec Rev 338 FE-6): `Sample key`.
//   - pure: the codes come from the first row whose text cells are all short labels (at most 4 characters), each once, exactly as written; the key is
//     read from the marked cells wherever they are; the legend line `Samples: 1, Control; 2, LPS 30 min.`;
//   - DB: the key block (header `Code` | `Description`, one row per code, or one empty row) below the figure in ONE undo step, ordinary text cells in
//     the figure's text style marked `sampleKey`; a second key is refused; a one-column figure gets a description column; Clear formatting keeps the
//     mark; deleting the key's rows removes the mark;
//   - records: `Copy legend text` (collectStoredFacts -> the shared builder) and the export passport (collectFigureFacts / buildPassport) carry it;
//     the passport schema describes `figure.sampleKey`;
//   - source: the cell right-click menu has `Sample key`, IPC + preload + view-only gate.
// Synthetic library in a temp folder.   npm run verify -- --lane 309 --only sample-key-db
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { applyCellStylePatch, clearCellFormatting, createBlankPanel, getPanelWithContents, removeRows, updateCellText } from '../src/main/db/figurePanelRepository'
import { addSampleKey } from '../src/main/db/sampleKeyRepository'
import { undo } from '../src/main/db/mutate'
import { figureLegendText } from '../src/main/passport/exportWithPassport'
import { storedFigureText } from '../src/main/passport/collectStoredFacts'
import { collectFigureFacts } from '../src/main/passport/collectFacts'
import { buildPassport } from '../src/shared/passport/buildPassport'
import { SAMPLE_KEY_EXISTS_TEXT, sampleKeyCodesFromLabels, sampleKeyEntries, sampleKeyLegendLine, sampleKeyRoleOf } from '../src/shared/sampleKey'
import type { FigureCellRow } from '../src/shared/figurePanelTypes'

let failures = 0
const log: string[] = []
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const read = (rel: string): string => fs.readFileSync(path.join(__dirname, '..', '..', rel), 'utf8')
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-309-key-'))

const cell = (row: string, col: number, text: string | null, style: Record<string, unknown> = {}): Pick<FigureCellRow, 'row_id' | 'column_start' | 'content_type' | 'text_value' | 'style_json'> => ({
  row_id: row,
  column_start: col,
  content_type: text === null ? 'empty' : 'text',
  text_value: text,
  style_json: JSON.stringify(style)
})

function pureChecks(): void {
  log.push('1. pure rules')
  const rows = [{ id: 'title' }, { id: 'lanes' }, { id: 'more' }]
  const cells = [cell('title', 0, 'Western blot of HeLa cells'), cell('lanes', 0, '1'), cell('lanes', 1, ' 2 '), cell('lanes', 2, null), cell('lanes', 3, '1'), cell('lanes', 4, 'LPS'), cell('more', 0, 'A')]
  check(JSON.stringify(sampleKeyCodesFromLabels(rows, cells)) === JSON.stringify(['1', ' 2 ', 'LPS']), 'the first row of short labels gives the codes, in column order, each once, exactly as written')
  check(sampleKeyCodesFromLabels([{ id: 'r' }], [cell('r', 0, 'Control lane')]).length === 0, 'no short label row: no codes')
  check(sampleKeyCodesFromLabels([{ id: 'k' }, { id: 'l' }], [cell('k', 0, 'Code', { sampleKey: 'header' }), cell('l', 0, 'B1')])[0] === 'B1', 'key rows are skipped when looking for labels')
  const key = [cell('h', 0, 'Code', { sampleKey: 'header' }), cell('h', 1, 'Description', { sampleKey: 'header' }), cell('a', 0, '1', { sampleKey: 'code' }), cell('a', 1, 'Control', { sampleKey: 'description' }), cell('b', 0, '2', { sampleKey: 'code' }), cell('b', 1, 'LPS 30 min', { sampleKey: 'description', bold: true }), cell('c', 0, null, { sampleKey: 'code' }), cell('c', 1, null, { sampleKey: 'description' })]
  const entries = sampleKeyEntries([{ id: 'h' }, { id: 'a' }, { id: 'b' }, { id: 'c' }], key)
  check(JSON.stringify(entries) === JSON.stringify([{ code: '1', description: 'Control' }, { code: '2', description: 'LPS 30 min' }]), 'the key is read row by row; the header and an empty row are left out')
  check(sampleKeyLegendLine(entries) === 'Samples: 1, Control; 2, LPS 30 min.', `the legend line (${sampleKeyLegendLine(entries)})`)
  check(sampleKeyLegendLine([{ code: '3', description: '' }]) === 'Samples: 3.' && sampleKeyLegendLine([]) === null && sampleKeyLegendLine(undefined) === null, 'a code without description; no key = no line')
  check(sampleKeyRoleOf('{"sampleKey":"code"}') === 'code' && sampleKeyRoleOf('{"sampleKey":"x"}') === null && sampleKeyRoleOf('nope') === null, 'the mark is read from the style JSON')
}

const historySteps = (db: ReturnType<typeof openOrCreateProjectDatabase>): number => (db.prepare('SELECT COUNT(DISTINCT command_seq) AS n FROM history').get() as { n: number }).n

async function dbChecks(): Promise<void> {
  log.push('2. the key block in the library')
  const root = path.join(TMP, 'lib')
  const db = openOrCreateProjectDatabase(root)
  try {
    const fig = createBlankPanel(db, { parentId: null, title: 'Key figure', numLanes: 4, notes: '', tagNames: [] }).id
    let c = getPanelWithContents(db, fig)!
    const rowsBefore = c.rows.length
    const colCount = c.panel.column_count
    const top = c.cells.filter((x) => x.row_id === c.rows[0].id).sort((a, b) => a.column_start - b.column_start)
    const labels = ['1', '2', '3', '4']
    top.slice(0, 4).forEach((x, i) => updateCellText(db, x.id, labels[i], '[]', '[]'))
    applyCellStylePatch(db, top.slice(0, 4).map((x) => x.id), JSON.stringify({ fontFamily: 'Times New Roman', fontSize: 9 }))
    const steps0 = historySteps(db)
    const res = addSampleKey(db, fig)
    check(res.ok && res.codes === Math.min(4, top.length) && res.firstRowIndex === rowsBefore, `added with ${res.ok ? res.codes : '?'} codes below the figure (${JSON.stringify(res)})`)
    check(historySteps(db) === steps0 + 1, 'one undo step')
    c = getPanelWithContents(db, fig)!
    const keyRows = c.rows.slice(rowsBefore)
    const textOf = (rowId: string, col: number): FigureCellRow | undefined => c.cells.find((x) => x.row_id === rowId && x.column_start === col)
    check(keyRows.length === 1 + Math.min(4, top.length), `a header row and one row per code (${keyRows.length} rows)`)
    check(textOf(keyRows[0].id, 0)?.text_value === 'Code' && textOf(keyRows[0].id, 1)?.text_value === 'Description', 'the header reads Code | Description')
    check(keyRows.slice(1).every((r, i) => textOf(r.id, 0)?.text_value === labels[i] && textOf(r.id, 1)?.content_type === 'empty'), 'the codes keep the label cells\' text; the descriptions are empty to fill in')
    const keyCells = c.cells.filter((x) => sampleKeyRoleOf(x.style_json) !== null)
    check(keyCells.length === keyRows.length * 2 && keyCells.every((x) => x.content_type !== 'crop'), 'ordinary cells, each marked as the sample key')
    const st = JSON.parse(textOf(keyRows[1].id, 0)!.style_json) as Record<string, unknown>
    check(st['fontFamily'] === 'Times New Roman' && st['fontSize'] === 9, 'the key uses the figure\'s text style (its most common font and size)')
    check(c.panel.column_count === colCount, 'the figure keeps its columns')
    check(keyRows.every((r) => textOf(r.id, 1)?.column_span === colCount - 1 && textOf(r.id, 1)?.cell_group_id !== null) && c.groups.length >= keyRows.length, 'each description is merged across the columns after the code (nothing cut off)')
    check(JSON.parse(textOf(keyRows[1].id, 1)!.style_json).textAlign === 'left', 'descriptions are left-aligned')
    const again = addSampleKey(db, fig)
    check(!again.ok && again.error === SAMPLE_KEY_EXISTS_TEXT, 'a second key is refused with its text')

    // fill in two descriptions, then the records
    updateCellText(db, textOf(keyRows[1].id, 1)!.id, 'Control', '[]', '[]')
    updateCellText(db, textOf(keyRows[2].id, 1)!.id, 'LPS 30 min', '[]', '[]')
    clearCellFormatting(db, [textOf(keyRows[1].id, 1)!.id])
    check(sampleKeyRoleOf((db.prepare('SELECT style_json FROM figure_cells WHERE id = ?').get(textOf(keyRows[1].id, 1)!.id) as { style_json: string }).style_json) === 'description', 'Clear formatting keeps the sample key mark')

    log.push('3. legend text and passport')
    const legend = await figureLegendText(db, root, fig, null, '0.3.9-test')
    check(legend.includes('Samples: 1, Control; 2, LPS 30 min; 3; 4.'), `Copy legend text adds the samples line (${legend.split('\n').find((l) => l.startsWith('Samples')) ?? 'none'})`)
    const stored = storedFigureText(db, root, fig, '0.3.9-test')
    check(stored !== null && stored.legendText.includes('Samples: 1, Control; 2, LPS 30 min; 3; 4.'), 'the AI assistant\'s read-only figure text (stored facts) has it too')
    const facts = await collectFigureFacts(db, root, fig, { layout: null, hashCrops: false })
    const json = buildPassport({
      passportId: 'p',
      appVersion: '0.3.9-test',
      exportedAt: '2026-12-24T12:00:00+00:00',
      figure: { ...facts.figure, sourceChangedSinceLock: false },
      format: 'png',
      background: 'white',
      failedCropCells: 0,
      exportedFileName: 'x.png',
      layout: null,
      cells: facts.cells,
      images: facts.images,
      cropFacts: facts.cropFacts,
      sources: []
    } as never)
    check(JSON.stringify(json.figure.sampleKey) === JSON.stringify([{ code: '1', description: 'Control' }, { code: '2', description: 'LPS 30 min' }, { code: '3', description: '' }, { code: '4', description: '' }]), 'the passport figure record has sampleKey [{code, description}]')
    check(json.legend.legendText.includes('Samples: 1, Control; 2, LPS 30 min; 3; 4.'), 'the passport legend has the samples line')
    const schema = JSON.parse(read('schemas/passport.schema.json')) as { properties: { figure: { properties: Record<string, { items?: { required?: string[] } }> } } }
    check(schema.properties.figure.properties['sampleKey']?.items?.required?.join(',') === 'code,description', 'passport.schema.json describes figure.sampleKey')

    log.push('4. removing the key block removes the mark; undo')
    removeRows(db, fig, keyRows.map((r) => r.id))
    c = getPanelWithContents(db, fig)!
    check(!c.cells.some((x) => sampleKeyRoleOf(x.style_json) !== null) && c.rows.length === rowsBefore, 'deleting the key rows takes the mark with them')
    check(!(await figureLegendText(db, root, fig, null, '0.3.9-test')).includes('Samples:'), 'no key: no samples line')
    undo(db)
    c = getPanelWithContents(db, fig)!
    check(c.cells.filter((x) => sampleKeyRoleOf(x.style_json) !== null).length === keyRows.length * 2, 'undo brings the key back')
    // undo every step back to before the key: no key rows
    for (let i = 0; i < 4; i++) undo(db)
    c = getPanelWithContents(db, fig)!
    check(c.rows.length === rowsBefore && !c.cells.some((x) => sampleKeyRoleOf(x.style_json) !== null), 'undoing the add removes the key block in one step')

    log.push('5. a figure with one column gets a description column; a figure with no labels one empty row')
    const narrow = createBlankPanel(db, { parentId: null, title: 'Narrow', numLanes: 1, notes: '', tagNames: [] }).id
    db.prepare("UPDATE figure_panels SET column_count = 1, column_widths_json = '[40]' WHERE id = ?").run(narrow)
    db.prepare('DELETE FROM figure_cells WHERE column_start > 0 AND row_id IN (SELECT id FROM figure_rows WHERE panel_id = ?)').run(narrow)
    const r2 = addSampleKey(db, narrow)
    const n = getPanelWithContents(db, narrow)!
    check(r2.ok && r2.codes === 0 && n.panel.column_count === 2 && n.rows.length === r2.firstRowIndex + 2, `one column -> two; no labels -> header + one empty row (${JSON.stringify(r2)}, ${n.panel.column_count} columns)`)
    check(n.rows.every((r) => n.cells.filter((x) => x.row_id === r.id).length === 2), 'every row has a cell in the new column')
  } finally {
    db.close()
  }
}

function sourceChecks(): void {
  log.push('6. wiring')
  const canvas = read('src/renderer/src/components/figures/FigureGridCanvas.tsx')
  check(/label: 'Sample key',/.test(canvas) && /onClick: addSampleKeyBlock/.test(canvas) && /window\.api\.figurePanels\.addSampleKey\(panelId\)/.test(canvas), 'the cell right-click menu has `Sample key`')
  check(/'figurePanels:addSampleKey'/.test(read('src/main/ipc/figurePanelsIpc.ts')) && /addSampleKey: \(panelId\) => ipcRenderer\.invoke\('figurePanels:addSampleKey', panelId\)/.test(read('src/preload/index.ts')), 'IPC and preload')
  check(/'figurePanels:addSampleKey': 'figure_rows, figure_cells'/.test(read('src/main/ipc/viewOnlyGate.ts')), 'refused in a review package (view-only gate)')
  check(/sampleKeyLegendLine\(json\.figure\.sampleKey\)/.test(read('src/shared/passport/legendText.ts')), 'the shared legend builder reads the passport figure record')
}

app.whenReady().then(async () => {
  try {
    pureChecks()
    await dbChecks()
    sourceChecks()
  } catch (error) {
    failures++
    log.push(`  FAIL threw: ${error instanceof Error ? error.stack : String(error)}`)
  }
  console.log(log.join('\n'))
  fs.rmSync(TMP, { recursive: true, force: true })
  if (failures === 0) console.log('verify-sample-key-db: all checks passed')
  else console.log(`verify-sample-key-db: ${failures} check(s) FAILED`)
  app.exit(failures === 0 ? 0 : 1)
})
