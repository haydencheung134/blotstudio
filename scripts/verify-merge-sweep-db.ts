// Prompt 222 (MG-1): the merged-cell invariant sweep. A 3 x 4 figure with text in every cell; every sequence of up to 4 steps drawn from merge /
// split / copy / paste / undo on (and around) row 2 runs through the real repositories, and checkGridInvariants (src/shared/figureGridInvariants.ts)
// must hold after EVERY step. Plus the user's own order (merge, copy, paste, split, paste) written out. The DB is restored between branches by
// raw SQL (test-only; the app's writes still go through mutate()), and the history pointer is kept in step by renumbering the saved history.
// Runs under Electron like the other DB-backed verify scripts.
import { app } from 'electron'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { clearCellContent, createBlankPanel, deleteColumn, getPanelWithContents, insertColumn, insertRow, mergeCells, pasteRange, removeRows, reorderColumn, reorderRow, splitCells } from '../src/main/db/figurePanelRepository'
import { currentCommandSeq, redo, undo } from '../src/main/db/mutate'
import { loadGridSnapshot } from '../src/main/db/figureGridModel'
import { buildCellClipboard } from '../src/shared/figureLayout'
import { checkGridInvariants } from '../src/shared/figureGridInvariants'
import type { CellClipboard, FigureCellRow } from '../src/shared/figurePanelTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

interface Saved {
  panel: Record<string, unknown>
  rows: Record<string, unknown>[]
  cells: Record<string, unknown>[]
  groups: Record<string, unknown>[]
  history: Record<string, unknown>[]
  pointer: number
  clipboard: CellClipboard | null
}

function insertAll(db: Database.Database, table: string, rows: Record<string, unknown>[]): void {
  for (const row of rows) {
    const cols = Object.keys(row)
    db.prepare(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map((c) => row[c]))
  }
}

function run(): void {
  const root = mkdtempSync(join(tmpdir(), 'bs-merge-sweep-'))
  const db = openOrCreateProjectDatabase(root)
  db.pragma('synchronous = OFF')
  try {
    const { id: panelId } = createBlankPanel(db, { parentId: null, title: 'Sweep', numLanes: 2, notes: '', tagNames: [] })
    // 4 columns; start from a plain grid of 3 rows
    db.prepare('UPDATE figure_cells SET column_span = 1, cell_group_id = NULL WHERE cell_group_id IN (SELECT id FROM cell_groups WHERE panel_id = ?)').run(panelId)
    db.prepare('DELETE FROM cell_groups WHERE panel_id = ?').run(panelId)
    const initial = getPanelWithContents(db, panelId)!
    assert(removeRows(db, panelId, initial.rows.slice(3).map((r) => r.id)).ok, 'trim to 3 rows')
    const load = () => getPanelWithContents(db, panelId)!
    const grid = () => loadGridSnapshot(db, panelId)
    {
      const c = load()
      c.rows.forEach((row, r) => {
        for (const cell of c.cells.filter((x) => x.row_id === row.id)) {
          db.prepare("UPDATE figure_cells SET content_type = 'text', text_value = ? WHERE id = ?").run(`${'ABC'[r]}${cell.column_start}`, cell.id)
        }
      })
    }
    assert(checkGridInvariants(load()).length === 0, `the start grid is sound: ${checkGridInvariants(load()).join('; ')}`)
    db.prepare('DELETE FROM history').run()

    const at = (r: number, col: number): FigureCellRow | undefined => {
      const c = load()
      return c.cells.find((x) => x.row_id === c.rows[r]?.id && x.column_start === col)
    }
    const rectIds = (r0: number, r1: number, c0: number, c1: number): string[] => {
      const ids: string[] = []
      for (let r = r0; r <= r1; r++) for (let col = c0; col <= c1; col++) {
        const cell = at(r, col)
        if (cell) ids.push(cell.id)
      }
      return ids
    }
    let clipboard: CellClipboard | null = null
    const copy = (r0: number, r1: number, c0: number, c1: number): void => {
      const c = load()
      clipboard = buildCellClipboard({ r0, r1, c0, c1 }, c.rows, c.cells, new Map(c.groups.map((g) => [g.id, g])))
    }
    const paste = (r: number, col: number): void => {
      if (!clipboard) return
      pasteRange(db, panelId, r, col, clipboard)
    }
    const splitRow1 = (): void => {
      const c = load()
      const g = c.groups.find((group) => {
        const primary = c.cells.find((x) => x.id === group.primary_cell_id)
        const r = c.rows.findIndex((row) => row.id === primary?.row_id)
        return primary !== undefined && r <= 1 && r + primary.row_span > 1
      })
      if (g) splitCells(db, g.id)
    }
    const actions: Array<{ name: string; run: () => void }> = [
      { name: 'merge r2 c2-3', run: () => void mergeCells(db, panelId, rectIds(1, 1, 1, 2)) },
      { name: 'merge r2 c1-4', run: () => void mergeCells(db, panelId, rectIds(1, 1, 0, 3)) },
      { name: 'merge r1-2 c3-4', run: () => void mergeCells(db, panelId, rectIds(0, 1, 2, 3)) },
      { name: 'split r2', run: splitRow1 },
      { name: 'copy r2', run: () => copy(1, 1, 0, 3) },
      { name: 'copy r2 c2', run: () => copy(1, 1, 1, 1) },
      { name: 'copy r1-2 c1-2', run: () => copy(0, 1, 0, 1) },
      { name: 'paste r1 c1', run: () => paste(0, 0) },
      { name: 'paste r2 c1', run: () => paste(1, 0) },
      { name: 'paste r2 c2', run: () => paste(1, 1) },
      { name: 'paste r3 c3', run: () => paste(2, 2) },
      { name: 'paste r2 c3', run: () => paste(1, 2) },
      { name: 'paste r2 c2, split', run: () => void (clipboard && pasteRange(db, panelId, 1, 1, clipboard, { splitBlockingMerges: true })) },
      { name: 'undo', run: () => void undo(db) }
    ]
    const extraActions: Array<{ name: string; run: () => void }> = [
      { name: 'redo', run: () => void redo(db) },
      { name: 'cut r2', run: () => { copy(1, 1, 0, 3); clearCellContent(db, (clipboard as unknown as { sourceCells: FigureCellRow[] }).sourceCells.map((c) => c.id)) } },
      { name: 'insert column 3', run: () => insertColumn(db, panelId, 2) },
      { name: 'delete column 3', run: () => void deleteColumn(db, panelId, 2) },
      { name: 'insert row 2', run: () => void insertRow(db, panelId, 1) },
      { name: 'delete row 2', run: () => { const r = load().rows[1]; if (r) removeRows(db, panelId, [r.id]) } },
      { name: 'move column 2 to 4', run: () => void reorderColumn(db, panelId, 1, 4) },
      { name: 'move row 2 to 1', run: () => { const r = load().rows[1]; if (r) reorderRow(db, panelId, r.id, 1, 0) } }
    ]

    const save = (): Saved => ({
      panel: db.prepare('SELECT * FROM figure_panels WHERE id = ?').get(panelId) as Record<string, unknown>,
      rows: db.prepare('SELECT * FROM figure_rows WHERE panel_id = ?').all(panelId) as Record<string, unknown>[],
      cells: db.prepare('SELECT fc.* FROM figure_cells fc JOIN figure_rows fr ON fr.id = fc.row_id WHERE fr.panel_id = ?').all(panelId) as Record<string, unknown>[],
      groups: db.prepare('SELECT * FROM cell_groups WHERE panel_id = ?').all(panelId) as Record<string, unknown>[],
      history: db.prepare('SELECT * FROM history WHERE command_seq <= ? ORDER BY id').all(currentCommandSeq(db)) as Record<string, unknown>[],
      pointer: currentCommandSeq(db),
      clipboard
    })
    const restore = (s: Saved): void => {
      const offset = currentCommandSeq(db) - s.pointer
      db.transaction(() => {
        db.pragma('defer_foreign_keys = ON')
        db.prepare('DELETE FROM cell_groups WHERE panel_id = ?').run(panelId)
        db.prepare('DELETE FROM figure_rows WHERE panel_id = ?').run(panelId)
        db.prepare('DELETE FROM history').run()
        insertAll(db, 'figure_rows', s.rows)
        insertAll(db, 'figure_cells', s.cells)
        insertAll(db, 'cell_groups', s.groups)
        const cols = Object.keys(s.panel).filter((k) => k !== 'id')
        db.prepare(`UPDATE figure_panels SET ${cols.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...cols.map((k) => s.panel[k]), panelId)
        insertAll(db, 'history', s.history.map((h) => ({ ...h, id: undefined, command_seq: (h.command_seq as number) + offset })).map(({ id: _id, ...rest }) => rest))
      })()
      clipboard = s.clipboard
    }

    let steps = 0
    let sequences = 0
    let seen = new Map<string, number>()
    const stateKey = (st: Saved): string => {
      const sortById = (list: Record<string, unknown>[]): Record<string, unknown>[] => [...list].sort((x, y) => String(x.id).localeCompare(String(y.id)))
      const history = st.history.map((h) => [(h.command_seq as number) - st.pointer, h.table_name, h.entity_id, h.before_json, h.after_json])
      const text = JSON.stringify([st.panel.column_count, st.panel.column_widths_json, sortById(st.rows), sortById(st.cells), sortById(st.groups), history, st.clipboard])
      return createHash('sha1').update(text).digest('hex')
    }
    const failures: string[] = []
    const walk = (set: Array<{ name: string; run: () => void }>, depth: number, path: string[], level: number): void => {
      if (failures.length > 0) return
      if (level === depth) {
        sequences++
        return
      }
      const saved = save()
      // a state already explored at least this deep (a refused merge, an undo with nothing to undo, a second identical copy) is not walked twice
      const key = stateKey(saved)
      if ((seen.get(key) ?? -1) >= depth - level) return
      seen.set(key, depth - level)
      for (const action of set) {
        try {
          action.run()
        } catch (error) {
          failures.push(`${[...path, action.name].join(' > ')}: threw ${(error as Error).message}`)
          return
        }
        steps++
        const problems = checkGridInvariants(grid())
        if (problems.length > 0) {
          failures.push(`${[...path, action.name].join(' > ')}: ${problems.join('; ')}`)
          return
        }
        walk(set, depth, [...path, action.name], level + 1)
        restore(saved)
      }
    }
    // DEFAULT (P222): every sequence of up to 4 steps of merge / split / copy / paste / undo; then every sequence of up to 3 steps with the row and
    // column edits, cut and redo added.
    const coreDepth = Number(process.env.BS_SWEEP_DEPTH ?? 4)
    for (const [set, depth] of [[actions, coreDepth], [[...actions, ...extraActions], coreDepth - 1]] as const) {
      const started = Date.now()
      steps = 0
      sequences = 0
      seen = new Map()
      walk([...set], depth, [], 0)
      assert(failures.length === 0, `invariants broken after: ${failures[0]}`)
      console.log(`sweep: ${set.length} actions, ${sequences} sequences of ${depth} steps, ${steps} steps checked in ${Math.round((Date.now() - started) / 1000)} s`)
    }

    // The user's own order: merge, copy, paste, split, paste (the row with the merge, pasted onto itself and the next row).
    const userOrder: Array<[string, () => void]> = [
      ['merge r2 c2-3', actions[0].run],
      ['copy r2', actions[4].run],
      ['paste r3 c1', () => paste(2, 0)],
      ['split r2', splitRow1],
      ['paste r2 c2', () => paste(1, 1)],
      ['paste r2 c1', () => paste(1, 0)],
      ['undo', () => void undo(db)],
      ['undo', () => void undo(db)]
    ]
    for (const [name, step] of userOrder) {
      step()
      const problems = checkGridInvariants(load())
      assert(problems.length === 0, `user's order, after ${name}: ${problems.join('; ')}`)
    }
    console.log('verify-merge-sweep-db: all checks passed')
  } finally {
    db.close()
    rmSync(root, { recursive: true, force: true })
  }
}

void app.whenReady().then(run).then(
  () => app.quit(),
  (error) => {
    console.error(error)
    app.exit(1)
  }
)
