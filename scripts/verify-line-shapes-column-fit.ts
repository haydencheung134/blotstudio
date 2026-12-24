// Prompt 180 - SH-1 / SH-2 (brace, square bracket, square bracket with a centre tick; four openings; a real-size path stroked at a uniform
// 1 pt everywhere) and UI-38 (double-click a column boundary: the column fits its widest single-column text cell, one undo step).
//   npx tsc -p tsconfig.scripts.json --outDir out-scripts-180 && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts-180/scripts/verify-line-shapes-column-fit.js
// Synthetic libraries only, in <tmp>/bs-180. The PNG / SVG checks run the REAL renderer exporter (figureExport.ts) in a hidden window, bundled
// with esbuild (the verify-export-quality precedent), and sample the PNG's pixels.
import { app, BrowserWindow } from 'electron'
import { build } from 'esbuild'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import type Database from 'better-sqlite3'
import { figureCellsNeedLineShapeTypes, openOrCreateProjectDatabase } from '../src/main/db/connection'
import { FIGURE_CELLS_SCHEMA_SQL } from '../src/main/db/schema'
import { fillRangeWithCellShape, getPanelWithContents, updateCellShape, updateColumnWidth } from '../src/main/db/figurePanelRepository'
import { undo } from '../src/main/db/mutate'
import {
  BRACE_CURL,
  BRACKET_LEG,
  BRACKET_TICK,
  LINE_CELL_SHAPE_TYPES,
  LINE_SHAPE_END_INSET,
  LINE_SHAPE_WEIGHT,
  lineCellShapeGeometry,
  lineShapeParts,
  type LineCellShapeType,
  type LinePathCommand
} from '../src/shared/cellLineShapes'
import { CELL_SHAPE_TYPES, cellPixelRect, computeLayout, isCellShapeType, type CellPixelRect, type LineWidthMeasurer } from '../src/shared/figureLayout'
import { cellCountsForColumnFit, columnFitWidth, COLUMN_FIT_MAX, COLUMN_FIT_MIN, textWidthNeeded } from '../src/shared/columnFit'
import { DEFAULT_CELL_STYLE, layoutTextLines, type CellStyle, type MeasureCtx } from '../src/shared/figureCellStyle'
import { cropCellHeightPx } from '../src/shared/figureCellFrame'
import type { CellGroupRow, FigureCellRow, FigurePanelContents } from '../src/shared/figurePanelTypes'

let checks = 0
function assert(condition: unknown, message: string): asserts condition {
  checks++
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const close = (a: number, b: number, eps = 1e-6): boolean => Math.abs(a - b) <= eps
const TMP = path.join(os.tmpdir(), 'bs-180')
const ROOT = path.join(__dirname, '..', '..')
const SRC = path.join(ROOT, 'src')
const posix = (p: string): string => p.split(path.sep).join('/')
const T0 = '2026-01-01T00:00:00.000Z'

// ---------------------------------------------------------------- a small synthetic library
class Lib {
  db: Database.Database
  constructor(public root: string) {
    fs.rmSync(root, { recursive: true, force: true })
    this.db = openOrCreateProjectDatabase(root)
  }
  item(id: string, type: string): void {
    this.db.prepare('INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES (?, NULL, ?, ?, 0, 0, ?, ?)').run(id, type, id, T0, T0)
  }
  panel(id: string, widths: number[]): void {
    this.item(id, 'figurePanel')
    this.db.prepare('INSERT INTO figure_panels (id, column_count, column_widths_json) VALUES (?, ?, ?)').run(id, widths.length, JSON.stringify(widths))
  }
  row(id: string, panelId: string, order: number, heightOverride: number | null = null): void {
    this.db.prepare('INSERT INTO figure_rows (id, panel_id, row_order, height_override) VALUES (?, ?, ?, ?)').run(id, panelId, order, heightOverride)
  }
  cell(id: string, rowId: string, column: number, fields: Partial<FigureCellRow> = {}): void {
    const f = { content_type: 'empty', text_value: null, cell_shape_type: null, cell_shape_color: null, style_json: '{}', column_span: 1, ...fields }
    this.db
      .prepare('INSERT INTO figure_cells (id, row_id, column_start, column_span, content_type, text_value, cell_shape_type, cell_shape_color, style_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, rowId, column, f.column_span, f.content_type, f.text_value, f.cell_shape_type, f.cell_shape_color, f.style_json)
  }
  commands(): number {
    return (this.db.prepare('SELECT COUNT(DISTINCT command_seq) AS n FROM history').get() as { n: number }).n
  }
  contents(panelId: string): FigurePanelContents {
    return getPanelWithContents(this.db, panelId)!
  }
  reopen(): void {
    this.db.close()
    this.db = openOrCreateProjectDatabase(this.root)
  }
}

// A deterministic stand-in for canvas text measuring: each character is 0.5 em wide (bold 0.55 em).
function fakeMeasureCtx(): MeasureCtx {
  let font = '12px Arial'
  return {
    get font() {
      return font
    },
    set font(f: string) {
      font = f
    },
    measureText(text: string) {
      const size = Number(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] ?? 12)
      const em = font.includes('bold') ? 0.55 : 0.5
      return { width: text.length * size * em, actualBoundingBoxAscent: size * 0.7, actualBoundingBoxDescent: size * 0.2 }
    }
  }
}
const fakeLineMeasurer = (ctx: MeasureCtx): LineWidthMeasurer => ({
  measureLineWidth(text, style) {
    ctx.font = `${style.fontWeight === 'bold' ? 'bold ' : ''}${style.fontSize}px ${style.fontFamily}`
    return ctx.measureText(text).width
  }
})

// ---------------------------------------------------------------- SH-1 / SH-2 geometry (pure)
function points(commands: LinePathCommand[]): Array<{ x: number; y: number }> {
  const out: Array<{ x: number; y: number }> = []
  for (const c of commands) {
    if (c.op === 'Q') out.push({ x: c.cx, y: c.cy })
    out.push({ x: c.x, y: c.y })
  }
  return out
}
function rectFor(type: LineCellShapeType, length: number): CellPixelRect {
  const { opening } = lineShapeParts(type)
  return opening === 'down' || opening === 'up' ? { x: 10, y: 20, width: length, height: 40 } : { x: 10, y: 20, width: 40, height: length }
}
// Command list relative to its first point (to compare the end parts of two stretches after translation).
function relative(commands: LinePathCommand[], ox: number, oy: number): string {
  return commands.map((c) => (c.op === 'Q' ? `Q${(c.cx - ox).toFixed(6)},${(c.cy - oy).toFixed(6)},${(c.x - ox).toFixed(6)},${(c.y - oy).toFixed(6)}` : `${c.op}${(c.x - ox).toFixed(6)},${(c.y - oy).toFixed(6)}`)).join(' ')
}

function geometryChecks(): void {
  assert(LINE_CELL_SHAPE_TYPES.length === 12, '3 shapes x 4 openings = 12 types')
  assert(close(LINE_SHAPE_WEIGHT, 4 / 3), 'the line weight is 1 pt = 4/3 figure units (96 per inch)')
  for (const type of LINE_CELL_SHAPE_TYPES) {
    assert(isCellShapeType(type), `${type} is a CellShapeType (drag payload accepted)`)
    const { kind, opening } = lineShapeParts(type)
    const horizontal = opening === 'down' || opening === 'up'
    const depth = kind === 'brace' ? 2 * BRACE_CURL : kind === 'bracketTick' ? BRACKET_LEG + BRACKET_TICK : BRACKET_LEG
    const ends: string[] = []
    for (const length of [60, 300]) {
      const rect = rectFor(type, length)
      const g = lineCellShapeGeometry(rect, type)
      assert(!g.d.includes('transform') && /^[MLQ0-9 .-]+$/.test(g.d), `${type}: the path is plain M / L / Q coordinates, no transform`)
      const pts = points(g.commands)
      const xs = pts.map((p) => p.x)
      const ys = pts.map((p) => p.y)
      const [lo, hi] = horizontal ? [Math.min(...ys), Math.max(...ys)] : [Math.min(...xs), Math.max(...xs)]
      const [a, b] = horizontal ? [Math.min(...xs), Math.max(...xs)] : [Math.min(...ys), Math.max(...ys)]
      assert(close(hi - lo, depth), `${type} @${length}: the depth across the length is fixed (${depth}), not stretched`)
      assert(close(b - a, length - 2 * LINE_SHAPE_END_INSET), `${type} @${length}: the length runs edge to edge less the end inset`)
      const centre = horizontal ? rect.y + rect.height / 2 : rect.x + rect.width / 2
      assert(close((lo + hi) / 2, centre), `${type} @${length}: centred across the cell`)
      // the opening: the shape's first point (an end leg / curl tip) is the extreme on the opening side
      const first = pts[0]
      const openingExtreme = opening === 'down' ? first.y === Math.max(...ys) : opening === 'up' ? first.y === Math.min(...ys) : opening === 'right' ? first.x === Math.max(...xs) : first.x === Math.min(...xs)
      assert(openingExtreme, `${type} @${length}: opens ${opening}`)
      if (kind !== 'bracket') {
        // the cusp / tick points the OTHER way, at the middle of the length
        const away = pts.find((p) => (opening === 'down' ? p.y === Math.min(...ys) : opening === 'up' ? p.y === Math.max(...ys) : opening === 'right' ? p.x === Math.min(...xs) : p.x === Math.max(...xs)))!
        const mid = horizontal ? rect.x + rect.width / 2 : rect.y + rect.height / 2
        assert(close(horizontal ? away.x : away.y, mid), `${type} @${length}: the ${kind === 'brace' ? 'cusp' : 'tick'} points away from the opening, at the middle`)
      }
      // the end part (first two commands) is identical at both lengths after translation: only the straight runs grow
      ends.push(relative(g.commands.slice(0, 2), first.x, first.y))
    }
    assert(ends[0] === ends[1], `${type}: the end ${kind === 'brace' ? 'curl' : 'leg'} is the same at both stretches`)
  }
  // a very short brace shrinks its curls and never folds back
  const tiny = lineCellShapeGeometry({ x: 0, y: 0, width: 12, height: 30 }, 'braceOpenDown')
  const tx = points(tiny.commands).map((p) => p.x)
  assert(tx.every((x, i) => i === 0 || x >= tx[i - 1] - 1e-9), 'a short brace stays monotone along its length')
}

// ---------------------------------------------------------------- schema: CHECK list == CELL_SHAPE_TYPES
function checkListOf(ddl: string): string[] {
  const m = /cell_shape_type\s+TEXT CHECK\(cell_shape_type IN \(([\s\S]*?)\)\)/.exec(ddl)
  return m ? [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]) : []
}
function schemaDriftChecks(): void {
  const list = checkListOf(FIGURE_CELLS_SCHEMA_SQL)
  assert(list.length === CELL_SHAPE_TYPES.length && list.every((v, i) => v === CELL_SHAPE_TYPES[i]), `figure_cells CHECK list equals CELL_SHAPE_TYPES (${list.length} / ${CELL_SHAPE_TYPES.length})`)
}

// ---------------------------------------------------------------- migration: an old 10-value table is widened once, values untouched
// The old table is the library's own STORED table with the 12 new values taken out of its CHECK list, so it keeps every column a real
// library has (including the vestigial rev-10 `corner_triangle` column every library re-gains at open).
const NEW_VALUES = /,\s*'braceOpenDown'[\s\S]*?'bracketTickOpenRight'/

function installOldTable(db: Database.Database): string {
  const ddlOf = (name: string): string => (db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) as { sql: string }).sql
  const oldDdl = ddlOf('figure_cells').replace(NEW_VALUES, '')
  const groupsDdl = ddlOf('cell_groups')
  db.pragma('foreign_keys = OFF')
  try {
    db.transaction(() => {
      db.exec('ALTER TABLE figure_cells RENAME TO figure_cells_old')
      db.exec('ALTER TABLE cell_groups RENAME TO cell_groups_old')
      db.exec(oldDdl)
      db.exec(groupsDdl)
      db.exec('INSERT INTO figure_cells SELECT * FROM figure_cells_old')
      db.exec('INSERT INTO cell_groups SELECT * FROM cell_groups_old')
      db.exec('DROP TABLE figure_cells_old')
      db.exec('DROP TABLE cell_groups_old')
      db.exec('CREATE INDEX idx_cell_row ON figure_cells(row_id)')
    })()
  } finally {
    db.pragma('foreign_keys = ON')
  }
  return oldDdl
}
const dump = (db: Database.Database, table: string): string => JSON.stringify(db.prepare(`SELECT * FROM ${table} ORDER BY id`).all())

function migrationChecks(): void {
  const lib = new Lib(path.join(TMP, 'migration'))
  lib.panel('P', [40, 40, 40])
  lib.row('r0', 'P', 0)
  lib.row('r1', 'P', 1)
  for (const r of ['r0', 'r1']) for (let c = 0; c < 3; c++) lib.cell(`${r}c${c}`, r, c)
  lib.db.prepare("UPDATE figure_cells SET content_type = 'text', text_value = 'Actin', style_json = ? WHERE id = 'r1c0'").run(JSON.stringify({ fontSize: 14 }))
  const fill = fillRangeWithCellShape(lib.db, 'P', { r0: 0, r1: 0, c0: 0, c1: 1 }, 'triangleAscending', '#aa0000') // a merge + a shape + one history step
  assert(fill.ok, 'setup: a trend drawn across two cells')
  assert(lib.db.prepare('SELECT COUNT(*) AS n FROM cell_groups').get() !== undefined && (lib.db.prepare('SELECT COUNT(*) AS n FROM cell_groups').get() as { n: number }).n === 1, 'setup: one merge')
  const columnsBefore = JSON.stringify(lib.db.prepare('PRAGMA table_info(figure_cells)').all())
  assert(columnsBefore.includes('"corner_triangle"'), 'a library carries the vestigial corner_triangle column (re-added at every open)')
  const oldDdl = installOldTable(lib.db)
  assert(!oldDdl.includes("'braceOpenDown'") && checkListOf(oldDdl).length === 10, 'the test built the old 10-value table')
  assert(figureCellsNeedLineShapeTypes(lib.db), 'the old table is detected from its DDL')
  let refused = false
  try {
    lib.db.prepare("UPDATE figure_cells SET cell_shape_type = 'braceOpenDown' WHERE id = 'r0c2'").run()
  } catch {
    refused = true
  }
  assert(refused, 'the old table refuses a brace (so the widening is needed)')
  const cellsBefore = dump(lib.db, 'figure_cells')
  const groupsBefore = dump(lib.db, 'cell_groups')
  const historyBefore = JSON.stringify(lib.db.prepare('SELECT * FROM history ORDER BY rowid').all())
  const versionBefore = lib.db.pragma('user_version', { simple: true }) as number

  lib.reopen()
  assert(!figureCellsNeedLineShapeTypes(lib.db), 'after open the table holds the new values')
  assert(checkListOf((lib.db.prepare("SELECT sql FROM sqlite_master WHERE name = 'figure_cells'").get() as { sql: string }).sql).length === 22, 'the CHECK list has all 22 values')
  assert(dump(lib.db, 'figure_cells') === cellsBefore, 'every figure_cells row is byte-identical after the widening')
  assert(JSON.stringify(lib.db.prepare('PRAGMA table_info(figure_cells)').all()) === columnsBefore, 'the same columns in the same order (corner_triangle kept)')
  assert(dump(lib.db, 'cell_groups') === groupsBefore, 'every cell_groups row is identical')
  assert(JSON.stringify(lib.db.prepare('SELECT * FROM history ORDER BY rowid').all()) === historyBefore, 'the undo history is untouched')
  assert(lib.db.prepare('PRAGMA foreign_key_check').all().length === 0, 'no broken references')
  assert(lib.db.pragma('foreign_keys', { simple: true }) === 1, 'foreign keys are back ON')
  assert(lib.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'idx_cell_row'").get() !== undefined, 'idx_cell_row exists')
  assert((lib.db.pragma('user_version', { simple: true }) as number) === versionBefore, `user_version unchanged (${versionBefore}): no version bump`)
  const cg = (lib.db.prepare('SELECT sql FROM sqlite_master WHERE name = ?').get('cell_groups') as { sql: string }).sql
  assert(cg.includes('REFERENCES figure_cells(id)'), 'cell_groups still references figure_cells (not a renamed table)')
  const schemaVersion = lib.db.pragma('schema_version', { simple: true }) as number
  lib.reopen()
  assert((lib.db.pragma('schema_version', { simple: true }) as number) === schemaVersion, 'a second open changes nothing (no second recreate)')

  undo(lib.db)
  const merged = lib.db.prepare("SELECT cell_shape_type, column_span FROM figure_cells WHERE id = 'r0c0'").get() as { cell_shape_type: string | null; column_span: number }
  assert(merged.cell_shape_type === null && merged.column_span === 1, 'undo across the widening still works (the old trend draw is undone)')
  lib.db.close()
}

// ---------------------------------------------------------------- the real write paths: draw across cells, one undo step, every value stored
function writePathChecks(): void {
  const lib = new Lib(path.join(TMP, 'writes'))
  lib.panel('P', [40, 40, 40, 40])
  lib.row('r0', 'P', 0)
  lib.row('r1', 'P', 1)
  for (const r of ['r0', 'r1']) for (let c = 0; c < 4; c++) lib.cell(`${r}c${c}`, r, c)
  const before = lib.commands()
  const res = fillRangeWithCellShape(lib.db, 'P', { r0: 0, r1: 0, c0: 0, c1: 2 }, 'braceOpenDown', '#123456')
  assert(res.ok && lib.commands() === before + 1, 'SH-2: a brace drawn across three cells = ONE undo step')
  const primary = lib.contents('P').cells.find((c) => c.id === 'r0c0')!
  assert(primary.cell_shape_type === 'braceOpenDown' && primary.cell_shape_color === '#123456' && primary.column_span === 3, 'the range is merged and the primary holds the brace in its colour')
  undo(lib.db)
  const undone = lib.contents('P').cells.find((c) => c.id === 'r0c0')!
  assert(undone.cell_shape_type === null && undone.column_span === 1 && lib.contents('P').groups.length === 0, 'one undo removes the brace and the merge')
  for (const type of LINE_CELL_SHAPE_TYPES) {
    updateCellShape(lib.db, 'r1c3', type, '#000000')
    assert(lib.contents('P').cells.find((c) => c.id === 'r1c3')!.cell_shape_type === type, `${type} is stored and read back`)
  }
  lib.db.close()
}

// ---------------------------------------------------------------- UI-38 column fit (pure, deterministic measuring)
function style(fields: Partial<CellStyle> = {}): string {
  return JSON.stringify(fields)
}
function textCell(id: string, column: number, text: string, fields: Partial<FigureCellRow> = {}, st: Partial<CellStyle> = {}): FigureCellRow {
  return {
    id,
    row_id: 'r',
    column_start: column,
    column_span: 1,
    row_span: 1,
    content_type: 'text',
    text_value: text,
    crop_annotation_id: null,
    crop_frame_json: null,
    frame_height_px: null,
    cell_group_id: null,
    style_json: style(st),
    bracket_value: null,
    cell_shape_type: null,
    cell_shape_color: null,
    ...fields
  } as FigureCellRow
}
const shownOf = (cell: FigureCellRow): { text: string; computed: boolean } | null => (cell.text_value === null ? null : { text: cell.text_value, computed: false })

function columnFitPureChecks(): void {
  const m = fakeMeasureCtx()
  // font 12 (default) -> 6 px per char; font 20 -> 10 px per char
  const cells = [
    textCell('a', 1, 'GAPDH'), // 30
    textCell('b', 1, 'beta-actin\nHSP90'), // widest hard line 'beta-actin' = 60
    textCell('c', 1, 'tubulin', {}, { fontSize: 20 }), // 70 <- the widest
    textCell('merged', 1, 'a very long merged heading text', { column_span: 2 }), // ignored: merged
    textCell('grouped', 1, 'a very long grouped heading text', { cell_group_id: 'g' }), // ignored: part of a merge
    textCell('shape', 1, 'a very long text in a shape cell', { cell_shape_type: 'braceOpenDown', cell_shape_color: '#000000' }), // ignored: shape cell
    { ...textCell('crop', 1, ''), content_type: 'crop', text_value: null } as FigureCellRow, // ignored: crop
    textCell('other', 2, 'a very long text in another column') // ignored: other column
  ]
  assert(DEFAULT_CELL_STYLE.fontSize === 12, 'test assumes the default 12 px font')
  assert(!cellCountsForColumnFit(cells[3], 1) && !cellCountsForColumnFit(cells[4], 1) && !cellCountsForColumnFit(cells[5], 1) && !cellCountsForColumnFit(cells[6], 1), 'merged, grouped, shape and crop cells are ignored')
  assert(columnFitWidth(cells, 1, shownOf, m) === 70, 'the column fits its widest single-column text cell, at that cell\'s own font size (70)')
  assert(columnFitWidth(cells, 0, shownOf, m) === null, 'a column with no text: no change')
  assert(columnFitWidth([textCell('blank', 0, '   ')], 0, shownOf, m) === null, 'blank text counts as no text')
  assert(columnFitWidth([cells[3], cells[5], cells[6]], 1, shownOf, m) === null, 'only ignored kinds: no change')
  assert(columnFitWidth([textCell('bold', 0, 'ABCD', {}, { fontWeight: 'bold' })], 0, shownOf, m) === Math.ceil(4 * 12 * 0.55), 'measured at the cell\'s weight (bold)')
  assert(columnFitWidth([textCell('x', 0, 'x')], 0, shownOf, m) === COLUMN_FIT_MIN, 'clamped to the Width control\'s minimum')
  assert(columnFitWidth([textCell('long', 0, 'x'.repeat(200))], 0, shownOf, m) === COLUMN_FIT_MAX, 'clamped to the Width control\'s maximum')
  const rotated = textCell('rot', 0, 'Phospho', {}, { angle: 90 })
  assert(close(textWidthNeeded(m, { text: 'Phospho', computed: false }, { ...DEFAULT_CELL_STYLE, angle: 90 }), 12 * 1.4), 'a 90 degree cell needs its line height, not its text length')
  assert(columnFitWidth([rotated], 0, shownOf, m) === Math.ceil(12 * 1.4), 'a rotated cell fits its rotated block')
  // at the fitted width, the real layout with wrapping ON shows exactly the hard lines (no extra wrap); 1 px less wraps the widest
  const wrapping = textCell('w', 0, 'beta actin\nHSP90', {}, { wrap: true })
  const fitted = columnFitWidth([wrapping], 0, shownOf, m)!
  const lay = (w: number): number => layoutTextLines(m, 'beta actin\nHSP90', { x: 0, y: 0, width: w, height: 100 }, { ...DEFAULT_CELL_STYLE, wrap: true }).lines.length
  assert(fitted === 60 && lay(fitted) === 2, 'the fitted width matches the measured text: wrapping text keeps its 2 hard lines')
  assert(lay(fitted - 1) === 3, 'one pixel narrower and the widest line would wrap')
}

// ---------------------------------------------------------------- UI-38 in a library: one undo step; a crop in the column scales (CG-4)
function columnFitLibraryChecks(): void {
  const lib = new Lib(path.join(TMP, 'fit'))
  lib.item('img', 'image')
  lib.db
    .prepare('INSERT INTO images (id, mime_type, original_filename, pixel_width, pixel_height, file_size_bytes, content_hash, uploaded_at, last_edited_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)')
    .run('img', 'image/png', 'img.png', 1000, 500, 'h-img', T0, T0)
  lib.db
    .prepare('INSERT INTO annotations (id, image_id, name, tool, geometry_json, linked_group_id, created_at, last_edited_at) VALUES (?, ?, ?, ?, ?, NULL, ?, ?)')
    .run('A', 'img', 'A', 'rectangle', JSON.stringify({ x: 100, y: 100, width: 200, height: 40, rotationDeg: 0 }), T0, T0)
  lib.panel('P', [40, 100, 40])
  lib.row('r0', 'P', 0)
  lib.row('r1', 'P', 1)
  lib.cell('label', 'r0', 0, { content_type: 'text', text_value: 'Total ERK', style_json: style({ fontSize: 16 }) })
  lib.db
    .prepare("INSERT INTO figure_cells (id, row_id, column_start, content_type, crop_annotation_id, crop_frame_json, frame_height_px) VALUES ('crop', 'r1', 0, 'crop', 'A', ?, 8)")
    .run(JSON.stringify({ leftEdgeCenter: { x: 100, y: 120 }, rightEdgeCenter: { x: 300, y: 120 } })) // a 40-wide cell shows the 200 x 40 crop 8 px tall
  lib.cell('other', 'r0', 1, { content_type: 'text', text_value: 'x' })
  const m = fakeMeasureCtx()
  const c0 = lib.contents('P')
  const fitted = columnFitWidth(c0.cells, 0, shownOf, m)!
  assert(fitted === Math.ceil('Total ERK'.length * 16 * 0.5), `the fit measures the label at 16 px (${fitted})`)
  const layoutOf = (c: FigurePanelContents): ReturnType<typeof computeLayout> => {
    const byRow = new Map<string, FigureCellRow[]>()
    for (const r of c.rows) byRow.set(r.id, c.cells.filter((x) => x.row_id === r.id))
    return computeLayout(c.panel, c.rows, byRow, new Map<string, CellGroupRow>(c.groups.map((g) => [g.id, g])), fakeLineMeasurer(m))
  }
  const before = layoutOf(c0)
  const cropBefore = c0.cells.find((c) => c.id === 'crop')!
  assert(close(cropCellHeightPx(cropBefore, 40)!, 8), 'setup: the crop shows 8 px tall in a 40 px column')
  const steps = lib.commands()
  updateColumnWidth(lib.db, 'P', 0, fitted) // what the double-click sends
  assert(lib.commands() === steps + 1, 'UI-38: the fit is ONE undo step (one write), crop and all')
  const c1 = lib.contents('P')
  const after = layoutOf(c1)
  const cropAfter = c1.cells.find((c) => c.id === 'crop')!
  assert(close(after.columnX[1] - after.columnX[0] - after.columnSpacing, fitted), 'the column is the fitted width')
  assert(close(cropCellHeightPx(cropAfter, fitted)!, fitted * 0.2, 1e-6), 'CG-4: the crop in that column keeps its area and scales with the width (aspect 0.2)')
  assert(after.rowHeights[1] > before.rowHeights[1] && close(after.rowHeights[1], Math.max(fitted * 0.2, after.rowHeights[1])), `CG-4: its row grows (${before.rowHeights[1]} -> ${after.rowHeights[1]})`)
  assert(c1.cells.find((c) => c.id === 'crop')!.crop_annotation_id === 'A' && (lib.db.prepare('SELECT COUNT(*) AS n FROM annotations').get() as { n: number }).n === 1, 'no crop is written or forked by a fit')
  undo(lib.db)
  const c2 = lib.contents('P')
  const back = layoutOf(c2)
  assert(close(back.columnX[1] - back.columnX[0], 40) && close(back.rowHeights[1], before.rowHeights[1]), 'one undo restores the width and the row')
  lib.db.close()
}

// ---------------------------------------------------------------- source: the double-click is wired as decided
function sourceChecks(): void {
  const canvas = fs.readFileSync(path.join(SRC, 'renderer/src/components/figures/FigureGridCanvas.tsx'), 'utf8')
  const strip = canvas.slice(canvas.indexOf("if (region.kind === 'colStrip') {"), canvas.indexOf("if (region.kind === 'rowStrip') {"))
  assert(strip.includes('pressColumnBoundary(boundary)') && !strip.includes('insertColumn('), 'a column-strip boundary press no longer inserts at once')
  const press = canvas.slice(canvas.indexOf('const pressColumnBoundary'), canvas.indexOf('const handleGridDoubleClick'))
  assert(press.includes('fitColumnToText(boundary)') && press.includes('COLUMN_BOUNDARY_DOUBLE_CLICK_MS') && press.includes('insertColumn('), 'a second press on the same boundary fits; otherwise the insert runs after the double-click time')
  assert(/const COLUMN_BOUNDARY_DOUBLE_CLICK_MS = 500\b/.test(canvas), 'the wait is 500 ms (Windows\' default double-click time)')
  const fit = canvas.slice(canvas.indexOf('const fitColumnToText'), canvas.indexOf('const pendingColumnInsertRef'))
  assert(fit.includes('columnFitWidth(') && fit.includes('updateColumnWidth(panelId, column, width)') && fit.includes('if (width === null) return'), 'the fit measures with columnFitWidth and writes one updateColumnWidth, nothing when there is no text')
  assert(fit.includes('runPanelMutation('), 'the fit goes through runPanelMutation (refused on a locked or view-only figure)')
}

// ---------------------------------------------------------------- PNG / SVG through the real exporter
interface ExportResult {
  svg: string
  png: string
}
function pageEntry(): string {
  return `
import { exportPanelToPng, exportPanelToSvg, emptyLayoutRecord } from '${posix(path.join(SRC, 'renderer/src/components/figures/figureExport'))}'
import { columnFitWidth } from '${posix(path.join(SRC, 'shared/columnFit'))}'
import { layoutTextLines, DEFAULT_CELL_STYLE } from '${posix(path.join(SRC, 'shared/figureCellStyle'))}'
async function toB64(blob: Blob): Promise<string> {
  const b = new Uint8Array(await blob.arrayBuffer())
  let s = ''
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000))
  return btoa(s)
}
;(window as any).runExport = async (contents: any): Promise<unknown> => {
  const cellsByRow = new Map<string, any[]>()
  for (const r of contents.rows) cellsByRow.set(r.id, [])
  for (const c of contents.cells) cellsByRow.get(c.row_id)?.push(c)
  const groupsById = new Map(contents.groups.map((g: any) => [g.id, g]))
  const png = await exportPanelToPng(contents.panel, contents.rows, cellsByRow, groupsById as any, contents.shapes, emptyLayoutRecord())
  const svg = await exportPanelToSvg(contents.panel, contents.rows, cellsByRow, groupsById as any, contents.shapes, emptyLayoutRecord())
  return { png: await toB64(png.blob), svg: svg.svg }
}
// UI-38 with the REAL canvas text measuring (the context the app's fit uses)
;(window as any).runFit = (texts: string[], fontSize: number): unknown => {
  const ctx = new OffscreenCanvas(1, 1).getContext('2d') as any
  const cells = texts.map((t, i) => ({ id: 'c' + i, row_id: 'r', column_start: 0, column_span: 1, row_span: 1, content_type: 'text', text_value: t, cell_group_id: null, cell_shape_type: null, style_json: JSON.stringify({ fontSize, wrap: true }) }))
  const width = columnFitWidth(cells as any, 0, (c: any) => ({ text: c.text_value, computed: false }), ctx)
  const style = { ...DEFAULT_CELL_STYLE, fontSize, wrap: true }
  const lines = (w: number): number[] => texts.map((t) => layoutTextLines(ctx, t, { x: 0, y: 0, width: w, height: 1000 }, style).lines.length)
  const hard = texts.map((t) => t.split('\\n').length)
  return { width, atFit: lines(width as number), narrower: lines((width as number) - 1), hard }
}
`
}

async function bundlePage(dir: string): Promise<string> {
  const entry = path.join(dir, 'page-entry.ts')
  fs.writeFileSync(entry, pageEntry())
  const out = path.join(dir, 'page.js')
  await build({ entryPoints: [entry], bundle: true, format: 'iife', platform: 'browser', target: 'chrome120', outfile: out, logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' } })
  const html = path.join(dir, 'page.html')
  fs.writeFileSync(html, '<!DOCTYPE html><html><head><meta charset="utf-8"></head><body><script src="page.js"></script></body></html>')
  return html
}

async function rgba(pngB64: string): Promise<{ data: Buffer; width: number; height: number }> {
  const { data, info } = await sharp(Buffer.from(pngB64, 'base64')).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height }
}
// The stroke's thickness across one cross-section, in PNG pixels: summed ink coverage (1 - grey / 255, over white) along a line of pixels.
function inkAlong(img: { data: Buffer; width: number; height: number }, fixed: number, from: number, to: number, vertical: boolean): number {
  let sum = 0
  for (let t = Math.floor(from); t <= Math.ceil(to); t++) {
    const x = vertical ? fixed : t
    const y = vertical ? t : fixed
    if (x < 0 || y < 0 || x >= img.width || y >= img.height) continue // outside the image: white, no ink
    const i = (y * img.width + x) * 4
    const a = img.data[i + 3] / 255
    const grey = ((img.data[i] + img.data[i + 1] + img.data[i + 2]) / 3) * a + 255 * (1 - a)
    sum += 1 - grey / 255
  }
  return sum
}

async function exportChecks(win: BrowserWindow): Promise<void> {
  const lib = new Lib(path.join(TMP, 'export'))
  const LONG = 300
  const SHORT = 60
  // One figure per shape type: horizontal openings in a 300 and a 60 wide column (row 40 tall); vertical openings in a 300 and a 60 tall row
  // (column 40 wide). Black on the white figure background.
  for (const type of LINE_CELL_SHAPE_TYPES) {
    const { opening } = lineShapeParts(type)
    const horizontal = opening === 'down' || opening === 'up'
    const P = `P-${type}`
    if (horizontal) {
      lib.panel(P, [LONG, SHORT])
      lib.row(`${P}-r0`, P, 0, 40)
      lib.cell(`${P}-long`, `${P}-r0`, 0, { cell_shape_type: type, cell_shape_color: '#000000' })
      lib.cell(`${P}-short`, `${P}-r0`, 1, { cell_shape_type: type, cell_shape_color: '#000000' })
    } else {
      lib.panel(P, [40])
      lib.row(`${P}-r0`, P, 0, LONG)
      lib.row(`${P}-r1`, P, 1, SHORT)
      lib.cell(`${P}-long`, `${P}-r0`, 0, { cell_shape_type: type, cell_shape_color: '#000000' })
      lib.cell(`${P}-short`, `${P}-r1`, 0, { cell_shape_type: type, cell_shape_color: '#000000' })
    }
  }
  const nullMeasurer: LineWidthMeasurer = { measureLineWidth: () => 0 }
  const allThickness: number[] = []
  for (const type of LINE_CELL_SHAPE_TYPES) {
    const { kind, opening } = lineShapeParts(type)
    const horizontal = opening === 'down' || opening === 'up'
    const contents = lib.contents(`P-${type}`)
    const result = (await win.webContents.executeJavaScript(`window.runExport(${JSON.stringify(contents)})`)) as ExportResult

    // SVG: one <path> per cell, stroke-width = 1 pt in figure units, fill none, nothing scaled
    const paths = [...result.svg.matchAll(/<path [^>]*>/g)].map((x) => x[0])
    assert(paths.length === 2, `${type} SVG: two shape paths (${paths.length})`)
    for (const p of paths) {
      const sw = Number(/stroke-width="([^"]+)"/.exec(p)?.[1])
      assert(close(sw, LINE_SHAPE_WEIGHT, 1e-9) && p.includes('fill="none"') && p.includes('stroke="#000000"'), `${type} SVG: stroke-width ${sw} = 1 pt, fill none, the shape colour`)
    }
    assert(!/transform=|scale\(/.test(result.svg), `${type} SVG: no transform or scale anywhere (drawn at real size)`)
    const byRow = new Map<string, FigureCellRow[]>()
    for (const r of contents.rows) byRow.set(r.id, contents.cells.filter((c) => c.row_id === r.id))
    const layout = computeLayout(contents.panel, contents.rows, byRow, new Map(), nullMeasurer)
    for (const which of ['long', 'short'] as const) {
      const cell = contents.cells.find((c) => c.id === `P-${type}-${which}`)!
      const rect = cellPixelRect(cell, layout, contents.rows.findIndex((r) => r.id === cell.row_id))
      const g = lineCellShapeGeometry(rect, type)
      assert(paths.some((p) => p.includes(`d="${g.d}"`)), `${type} ${which}: the SVG path is the shared geometry, coordinates as computed`)
    }

    // PNG: the stroke thickness sampled across the line at the ends and in the middle, at both stretches
    const view = /viewBox="([-\d.]+) ([-\d.]+) ([\d.]+) ([\d.]+)"/.exec(result.svg)!
    const [vx, vy, vw] = [Number(view[1]), Number(view[2]), Number(view[3])]
    const img = await rgba(result.png)
    const scale = img.width / vw
    assert(close(scale, 3, 1e-9), `${type} PNG: 3x export (${scale})`)
    const px = (x: number): number => (x - vx) * scale
    const py = (y: number): number => (y - vy) * scale
    const expected = LINE_SHAPE_WEIGHT * scale // 4 px
    const thickness: Record<string, number> = {}
    for (const which of ['long', 'short'] as const) {
      const cell = contents.cells.find((c) => c.id === `P-${type}-${which}`)!
      const rect = cellPixelRect(cell, layout, contents.rows.findIndex((r) => r.id === cell.row_id))
      const g = lineCellShapeGeometry(rect, type)
      const cmd = g.commands
      // the spine's position across the length, and the length's start / end
      const spine = kind === 'brace' ? (horizontal ? (cmd[1] as { y: number }).y : (cmd[1] as { x: number }).x) : horizontal ? cmd[1].y : cmd[1].x
      const a = horizontal ? cmd[0].x : cmd[0].y
      const b = horizontal ? cmd[cmd.length - 1].x : cmd[cmd.length - 1].y
      const span = Math.abs(b - a)
      const q = kind === 'brace' ? Math.min(BRACE_CURL, span / 4) : 0
      const lo = Math.min(a, b)
      // sample points along the length: next to each end (past a brace's curl / clear of a bracket's leg) and between the end and the middle
      const near = q + 3
      const samples = { endA: lo + near, mid: lo + span / 4, endB: lo + span - near }
      const across = (t: number): number => {
        // a cross-section perpendicular to the spine, 6 units either side
        if (horizontal) return inkAlong(img, Math.round(px(t)), py(spine - 6), py(spine + 6), true)
        return inkAlong(img, Math.round(py(t)), px(spine - 6), px(spine + 6), false)
      }
      for (const [name, t] of Object.entries(samples)) thickness[`${which}.${name}`] = across(t)
      if (kind !== 'brace') {
        // a bracket's end leg, measured across the leg at its middle
        const leg = horizontal ? { fixed: (cmd[0].y + cmd[1].y) / 2, at: cmd[0].x } : { fixed: (cmd[0].x + cmd[1].x) / 2, at: cmd[0].y }
        // +-2.5 units: the next cell's own end leg sits 2 x LINE_SHAPE_END_INSET (3.3 units) away and must not be counted
        thickness[`${which}.leg`] = horizontal ? inkAlong(img, Math.round(py(leg.fixed)), px(leg.at - 2.5), px(leg.at + 2.5), false) : inkAlong(img, Math.round(px(leg.fixed)), py(leg.at - 2.5), py(leg.at + 2.5), true)
      }
    }
    const values = Object.values(thickness)
    allThickness.push(...values)
    const spread = Math.max(...values) - Math.min(...values)
    assert(values.every((v) => Math.abs(v - expected) <= 0.5), `${type} PNG: every cross-section is ~${expected} px thick (${values.map((v) => v.toFixed(2)).join(', ')})`)
    assert(spread <= 0.35, `${type} PNG: the weight is even at the ends and the middle, short and stretched (spread ${spread.toFixed(3)} px)`)
  }
  console.log(`  PNG stroke cross-sections: ${allThickness.length} samples, ${Math.min(...allThickness).toFixed(3)} .. ${Math.max(...allThickness).toFixed(3)} px (expected ${(LINE_SHAPE_WEIGHT * 3).toFixed(3)})`)
  lib.db.close()

  // UI-38 with real Chromium text measuring
  const fit = (await win.webContents.executeJavaScript(`window.runFit(${JSON.stringify(['Total ERK', 'beta-actin\nHSP90', 'p-STAT3 (Y705)'])}, 14)`)) as { width: number; atFit: number[]; narrower: number[]; hard: number[] }
  assert(fit.width > 10 && fit.width < 500, `real fonts: a fitted width (${fit.width})`)
  assert(fit.atFit.every((n, i) => n === fit.hard[i]), `real fonts: at the fitted width every cell shows only its hard lines (${fit.atFit.join(',')})`)
  assert(fit.narrower.some((n, i) => n > fit.hard[i]), 'real fonts: 1 px narrower, the widest text wraps (the fit is tight)')
}

app.whenReady().then(async () => {
  fs.rmSync(TMP, { recursive: true, force: true })
  fs.mkdirSync(TMP, { recursive: true })
  let win: BrowserWindow | null = null
  try {
    geometryChecks()
    schemaDriftChecks()
    migrationChecks()
    writePathChecks()
    columnFitPureChecks()
    columnFitLibraryChecks()
    sourceChecks()
    const html = await bundlePage(TMP)
    win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } })
    await win.loadFile(html)
    await exportChecks(win)
    console.log(`verify-line-shapes-column-fit: ${checks} checks passed`)
    win.destroy()
    fs.rmSync(TMP, { recursive: true, force: true })
    app.exit(0)
  } catch (error) {
    console.error(error)
    console.log(`verify-line-shapes-column-fit: failed after ${checks} checks`)
    win?.destroy()
    app.exit(1)
  }
})
