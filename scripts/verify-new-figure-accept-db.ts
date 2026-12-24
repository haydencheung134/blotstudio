// Prompt 306 (spec Rev 338 AF-2) - accepting a `new_figure` suggestion, on a SYNTHETIC library (helpers/qaFixture) in a temp folder (never a user library):
//  1. the list shows the card's facts; the preview is built in memory (nothing written) and has exactly the rows Accept writes;
//  2. Accept builds exactly the proposal in ONE undo step: the figure in the picture's folder, new crops on the picture (rects as geometry), a reused crop, every slot,
//     the merges (and the spanning panels' merges), text with runs / symbol / rotation / alignment, borders and bracket ticks, row heights and column widths, the sample key;
//     the grid needs no mending; the suggestion leaves the file; the outcome names the figure to open;
//  3. undo removes all of it (figure, rows, cells, merges, crops); redo restores it with the same ids;
//  4. unique names: the same proposal again gives `<name> 2` and crop names as Duplicate image makes them (`<name> (copy)`, `(copy 2)`);
//  5. a changed picture (another content hash, as Replace image makes) and a reused crop locked since refuse Accept with their messages and write nothing.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-new-figure-accept-db.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type Database from 'better-sqlite3'
import { buildFixture } from './helpers/qaFixture'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { createFolder, moveItem } from '../src/main/db/filesystemRepository'
import { createAnnotation, updateAnnotation } from '../src/main/db/annotationRepository'
import { getPanelWithContents, mendUnclickableSlots } from '../src/main/db/figurePanelRepository'
import { currentCommandSeq, redo, undo } from '../src/main/db/mutate'
import { acceptSuggestions, listSuggestions, previewFigureSuggestion } from '../src/main/aiSuggestions/suggestionAccept'
import { readSuggestions, updateSuggestions } from '../src/main/mcp/suggestionStore'
import { LibraryIndex } from '../src/main/mcp/libraryIndex'
import { proposalLookup } from '../src/main/mcp/suggestFigureTool'
import { checkNewFigureProposal, MSG_PICTURE_CHANGED, type NewFigureProposal } from '../src/shared/newFigureProposal'
import { MSG_LOCKED_SINCE, type StoredFigureSuggestion } from '../src/shared/aiSuggestionTypes'
import { parseCellStyle } from '../src/shared/figureCellStyle'
import type { FigureCellRow } from '../src/shared/figurePanelTypes'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string, detail = ''): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${!cond && detail ? `: ${detail}` : ''}`)
  if (!cond) failures++
}
type J = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const count = (db: Database.Database, sql: string, ...args: unknown[]): number => (db.prepare(sql).get(...args) as { n: number }).n

async function run(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `${process.env['BS_TEMP_PREFIX'] ?? 'bs'}-new-figure-accept-`))
  try {
    const fx = await buildFixture(root)
    const ud = path.join(root, 'ud-accept')
    const db = openOrCreateProjectDatabase(fx.library)
    try {
      const picture = (db.prepare("SELECT id FROM filesystem_items WHERE type = 'image' AND name LIKE 'Actin%'").get() as { id: string }).id
      const phosphoCrop = (db.prepare("SELECT a.id FROM annotations a JOIN filesystem_items f ON f.id = a.image_id WHERE f.name LIKE 'Phospho%'").get() as { id: string }).id
      const folder = createFolder(db, null)
      moveItem(db, picture, folder.id)
      const existing = createAnnotation(db, { imageId: picture, tool: 'rectangle', geometry: { x: 1, y: 1, width: 10, height: 10, rotationDeg: 0 } }).id
      updateAnnotation(db, existing, { entryName: 'Actin blot' }) // the proposal's new crop name is taken: it becomes `Actin blot (copy)`

      const raw: J = {
        name: 'Figure 1 (converted)',
        imageId: picture,
        rows: 4,
        cols: 4,
        colWidths: [60, 40, 40, 60],
        rowHeights: [null, null, 30, null],
        cells: [
          { row: 1, col: 2, text: 'Control', rotation: -45, align: 'left' },
          { row: 1, col: 3, runs: [{ text: 'LPS' }, { text: '30', sub: true }, { text: ' min', bold: true, colour: '#cc0000' }] },
          { row: 2, col: 1, text: '42 kDa', align: 'right' },
          { row: 3, col: 4, text: 'β-actin', symbol: 'pointer-left' },
          { row: 4, col: 1, symbol: 'asterisk' }
        ],
        merges: [{ row: 1, col: 4, rowSpan: 2, colSpan: 1 }],
        borders: [{ row: 1, col: 2, edges: ['bottom'], bracket: 4 }, { row: 2, col: 2, edges: 'all' }],
        panels: [
          { row: 2, col: 2, colSpan: 2, cropName: 'Actin blot', protein: 'β-actin', source: { imageId: picture, rect: { x: 20, y: 50, width: 300, height: 100 } } },
          { row: 3, col: 2, colSpan: 2, cropName: 'Reused', source: { cropId: phosphoCrop } }
        ],
        sampleKey: [{ code: '1', description: 'Control' }, { code: '2', description: 'LPS 30 min' }],
        reason: 'rebuilt from the picture'
      }
      const index = new LibraryIndex(db)
      const checked = checkNewFigureProposal(raw, proposalLookup({ db, root: fx.library, name: 'QA' }, index))
      check(checked.problems.length === 0 && checked.proposal !== null, 'the proposal passes the server\'s check', checked.problems.join('; '))
      const proposal = checked.proposal as NewFigureProposal
      const hash = (db.prepare('SELECT content_hash AS h FROM images WHERE id = ?').get(picture) as { h: string }).h
      const store = (id: string, value: NewFigureProposal = proposal): number =>
        updateSuggestions(ud, fx.library, (cur) => ({ next: [...cur, { id, kind: 'new_figure', targetId: picture, targetKind: 'image', value, reason: checked.reason, current: hash, createdAt: new Date().toISOString() } satisfies StoredFigureSuggestion], result: 0 }))
      store('s1')

      // 1. the list and the preview
      const list = listSuggestions(db, ud, fx.library)
      const row = list.rows.find((r) => r.id === 's1')
      check(row?.kind === 'new_figure' && row.what === 'New figure' && row.figure?.name === 'Figure 1 (converted)' && row.figure.rows === 4 && row.figure.cols === 4 && row.figure.panels === 2 && row.figure.pictureName.startsWith('Actin') && !row.changed && !row.locked, 'the list row: New figure, name, 4 × 4, 2 panels, the picture', JSON.stringify(row))
      const seqBefore = currentCommandSeq(db)
      const totalBefore = (db.prepare('SELECT total_changes() AS n').get() as { n: number }).n
      const preview = previewFigureSuggestion(db, ud, fx.library, 's1')
      const totalAfter = (db.prepare('SELECT total_changes() AS n').get() as { n: number }).n
      check(preview !== null && totalAfter === totalBefore && currentCommandSeq(db) === seqBefore && count(db, "SELECT COUNT(*) AS n FROM filesystem_items WHERE type = 'figurePanel' AND name LIKE 'Figure 1 (converted)%'") === 0, 'the preview is built in memory: nothing written')
      check(preview?.contents.rows.length === 7 && preview.contents.cells.length === 28 && Object.keys(preview.cropImages).length === 2 && Object.values(preview.cropImages).every((img) => typeof img.content_hash === 'string'), 'the preview: 4 + 3 sample key rows, 28 slots, the image row of both panels')

      // 2. Accept
      const outcome = acceptSuggestions(db, ud, fx.library, ['s1'])
      check(outcome.accepted === 1 && outcome.refused.length === 0 && outcome.opened?.name === 'Figure 1 (converted)', 'Accept: accepted, the figure to open is named', JSON.stringify(outcome))
      check(currentCommandSeq(db) === seqBefore + 1, 'ONE undo step', `${seqBefore} -> ${currentCommandSeq(db)}`)
      check(!readSuggestions(ud, fx.library).some((s) => s.id === 's1'), 'the accepted suggestion leaves the file')
      const panelId = outcome.opened!.panelId
      const item = db.prepare('SELECT parent_id AS parentId, type, name FROM filesystem_items WHERE id = ?').get(panelId) as { parentId: string | null; type: string; name: string }
      check(item?.type === 'figurePanel' && item.parentId === folder.id, 'the figure is in the picture\'s folder', JSON.stringify(item))
      const contents = getPanelWithContents(db, panelId)!
      check(contents.rows.length === 7 && contents.panel.column_count === 4 && JSON.parse(contents.panel.column_widths_json).join(',') === '60,40,40,60', 'grid: 7 rows (4 + sample key), 4 columns with the given widths')
      check(contents.rows[2].height_override === 30 && contents.rows[0].height_override === null, 'row heights: the given one, null = automatic')
      const rowIdx = new Map(contents.rows.map((r) => [r.id, r.row_order]))
      const at = (r: number, c: number): FigureCellRow | undefined => contents.cells.find((x) => rowIdx.get(x.row_id) === r - 1 && x.column_start === c - 1)
      check(count(db, 'SELECT COUNT(*) AS n FROM figure_cells c JOIN figure_rows r ON r.id = c.row_id WHERE r.panel_id = ?', panelId) === 28, 'every slot has its cell (28)')
      check(mendUnclickableSlots(db, panelId).length === 0, 'the grid is whole: nothing to mend')
      const groups = contents.groups
      check(groups.length === 1 + 2 + 3 && at(1, 4)?.row_span === 2 && at(2, 2)?.column_span === 2 && at(2, 3)?.cell_group_id === at(2, 2)?.cell_group_id && at(5, 2)?.column_span === 3, 'merges: the proposal\'s, one per spanning panel, the sample key\'s description cells', `${groups.length}`)
      const c12 = at(1, 2)!
      const s12 = parseCellStyle(c12.style_json)
      check(c12.text_value === 'Control' && s12.angle === -45 && s12.textAlign === 'left' && s12.borders.bottom.lengthPct === 100 && s12.borders.top.lengthPct === 0 && c12.bracket_value === 4, 'text, rotation, alignment, a bottom border with bracket ticks 4')
      const c13 = at(1, 3)!
      const s13 = parseCellStyle(c13.style_json)
      check(c13.text_value === 'LPS30 min' && s13.styleRanges.length === 1 && s13.styleRanges[0].start === 5 && s13.styleRanges[0].end === 9 && s13.styleRanges[0].color === '#cc0000' && s13.styleRanges[0].bold === true && !s13.styleRanges[0].italic && JSON.stringify(s13.verticalScriptRanges) === JSON.stringify([{ start: 3, end: 5, script: 'subscript' }]), 'runs: one text with its bold / colour range and its subscript range', `${c13.text_value} ${JSON.stringify(s13.styleRanges)} ${JSON.stringify(s13.verticalScriptRanges)}`)
      check(at(3, 4)?.text_value === '◀ β-actin' && at(4, 1)?.text_value === '*' && at(2, 1)?.text_value === '42 kDa', 'symbols are their characters in the text (before it)', `${at(3, 4)?.text_value} ${at(4, 1)?.text_value}`)
      check(at(5, 1)?.text_value === 'Code' && at(5, 2)?.text_value === 'Description' && at(6, 1)?.text_value === '1' && at(7, 2)?.text_value === 'LPS 30 min', 'the sample key below the figure: Code | Description, one row each')
      const p1 = at(2, 2)!
      const p2 = at(3, 2)!
      const newCrop = db.prepare('SELECT image_id AS imageId, entry_name AS entryName, protein_name AS proteinName, tool, geometry_json AS g FROM annotations WHERE id = ?').get(p1.crop_annotation_id) as J
      check(p1.content_type === 'crop' && newCrop?.imageId === picture && newCrop.tool === 'rectangle' && JSON.stringify(JSON.parse(newCrop.g)) === JSON.stringify({ x: 20, y: 50, width: 300, height: 100, rotationDeg: 0 }) && newCrop.proteinName === 'β-actin', 'a new crop on the picture with the rect as its geometry', JSON.stringify(newCrop))
      check(newCrop?.entryName === 'Actin blot (copy)', 'its name made unique as Duplicate image names crops', newCrop?.entryName)
      check(p2.crop_annotation_id === phosphoCrop && p2.crop_frame_json !== null && (p2.frame_height_px ?? 0) > 0, 'the reused crop fills its panel (framed as an inserted crop)')
      check(Math.abs((p1.frame_height_px ?? 0) - 80 * (100 / 300)) < 0.01, 'the frame height follows the panel width (80 px wide: 26.67 px)', String(p1.frame_height_px))
      check(parseCellStyle(at(2, 2)!.style_json).borders.left.lengthPct === 100 && parseCellStyle(at(3, 2)!.style_json).borders.left.lengthPct === 0, 'only the proposal\'s borders (no automatic outline)')
      // the preview had exactly these rows
      const shape = (cells: FigureCellRow[], rowsOrder: Map<string, number>): string =>
        cells
          .map((c) => [rowsOrder.get(c.row_id), c.column_start, c.column_span, c.row_span, c.content_type, c.content_type === 'crop' ? '' : c.text_value, c.style_json, c.bracket_value, c.frame_height_px?.toFixed(3) ?? null].join('|'))
          .sort()
          .join('\n')
      check(preview !== null && shape(preview.contents.cells, new Map(preview.contents.rows.map((r) => [r.id, r.row_order]))) === shape(contents.cells, rowIdx), 'the preview had exactly the cells Accept wrote')

      // 3. undo / redo
      const ids = { cells: contents.cells.map((c) => c.id).sort().join(','), crop: p1.crop_annotation_id }
      undo(db)
      check(
        count(db, 'SELECT COUNT(*) AS n FROM filesystem_items WHERE id = ?', panelId) === 0 &&
          count(db, 'SELECT COUNT(*) AS n FROM figure_rows WHERE panel_id = ?', panelId) === 0 &&
          count(db, 'SELECT COUNT(*) AS n FROM cell_groups WHERE panel_id = ?', panelId) === 0 &&
          count(db, 'SELECT COUNT(*) AS n FROM annotations WHERE id = ?', ids.crop) === 0 &&
          count(db, 'SELECT COUNT(*) AS n FROM annotations WHERE id = ?', phosphoCrop) === 1,
        'undo removes the figure, its rows, cells, merges and the new crop (the reused crop stays)'
      )
      redo(db)
      const back = getPanelWithContents(db, panelId)
      check(!!back && back.cells.map((c) => c.id).sort().join(',') === ids.cells && back.groups.length === 6 && count(db, 'SELECT COUNT(*) AS n FROM annotations WHERE id = ?', ids.crop) === 1, 'redo restores all of it with the same ids')

      // 4. unique names
      store('s2')
      const second = acceptSuggestions(db, ud, fx.library, ['s2'])
      const secondCrop = second.opened ? (getPanelWithContents(db, second.opened.panelId)!.cells.find((c) => c.content_type === 'crop' && c.crop_annotation_id !== phosphoCrop)?.crop_annotation_id ?? '') : ''
      const secondName = (db.prepare('SELECT entry_name AS n FROM annotations WHERE id = ?').get(secondCrop) as { n: string } | undefined)?.n
      check(second.accepted === 1 && second.opened?.name === 'Figure 1 (converted) 2' && secondName === 'Actin blot (copy 2)', 'the same proposal again: `Figure 1 (converted) 2`, crop `Actin blot (copy 2)`', `${second.opened?.name} ${secondName}`)

      // 5. refused: a changed picture, a locked reused crop
      store('s3')
      const figuresBefore = count(db, "SELECT COUNT(*) AS n FROM filesystem_items WHERE type = 'figurePanel'")
      const seq3 = currentCommandSeq(db)
      db.prepare('UPDATE images SET content_hash = ? WHERE id = ?').run('0'.repeat(64), picture) // what Replace image does to the hash (test setup)
      const changedRow = listSuggestions(db, ud, fx.library).rows.find((r) => r.id === 's3')
      const changed = acceptSuggestions(db, ud, fx.library, ['s3'])
      check(changedRow?.changed === true && changed.accepted === 0 && changed.refused[0]?.message === MSG_PICTURE_CHANGED && currentCommandSeq(db) === seq3 && count(db, "SELECT COUNT(*) AS n FROM filesystem_items WHERE type = 'figurePanel'") === figuresBefore && readSuggestions(ud, fx.library).some((s) => s.id === 's3'), `a changed picture refuses Accept: "${MSG_PICTURE_CHANGED}"; nothing written; the suggestion stays`, JSON.stringify(changed.refused))
      db.prepare('UPDATE images SET content_hash = ? WHERE id = ?').run(hash, picture)
      db.prepare('UPDATE annotations SET is_locked = 1 WHERE id = ?').run(phosphoCrop)
      const locked = acceptSuggestions(db, ud, fx.library, ['s3'])
      check(locked.accepted === 0 && locked.refused[0]?.message === MSG_LOCKED_SINCE && currentCommandSeq(db) === seq3, `a reused crop locked since refuses Accept: "${MSG_LOCKED_SINCE}"`, JSON.stringify(locked.refused))
      db.prepare('UPDATE annotations SET is_locked = 0 WHERE id = ?').run(phosphoCrop)
      // a picture moved to the Recycle Bin: the suggestion is dropped as gone
      db.prepare('UPDATE filesystem_items SET is_archived = 1 WHERE id = ?').run(picture)
      const gone = listSuggestions(db, ud, fx.library)
      check(gone.dropped === 1 && !readSuggestions(ud, fx.library).some((s) => s.id === 's3'), 'a picture in the Recycle Bin: the suggestion is dropped like any other whose item is gone')
    } finally {
      db.close()
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-new-figure-accept-db: all checks passed' : `verify-new-figure-accept-db: ${failures} FAILED`)
  if (process.env['BS_VERIFY_LOG']) fs.writeFileSync(process.env['BS_VERIFY_LOG'], log.join('\n') + '\n')
  app.exit(failures === 0 ? 0 : 1)
}

app.on('window-all-closed', () => undefined)
void app.whenReady().then(main)
