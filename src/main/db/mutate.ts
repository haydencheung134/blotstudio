import type Database from 'better-sqlite3'
import { assertWritable } from '../viewOnly'
import { nameHistoryCommand, type NamedHistoryRow } from './historyNames'

const HISTORY_CAP = 200

export const KEY_COLUMNS: Record<string, readonly string[]> = {
  annotation_tags: ['annotation_id', 'tag_id'],
  crop_antibodies: ['annotation_id'],
  mw_mark_crops: ['mw_mark_id', 'annotation_id'],
  annotation_hidden_channels: ['annotation_id', 'image_id'],
  figure_panel_tags: ['panel_id', 'tag_id'],
  filesystem_folder_tags: ['folder_id', 'tag_id'],
  filesystem_image_tags: ['image_id', 'tag_id']
}

interface HistoryRow {
  id: number
  command_seq: number
  table_name: string
  entity_id: string
  before_json: string | null
  after_json: string | null
  created_at: string
}

export interface MutationChange {
  tableName: string
  entityId: string
  updateFn: () => void
}

export interface MutationOptions {
  /**
   * Existing figure filesystem rows to advance if (and only if) this command materially changes
   * one of its ordinary rows. The parent snapshots are retained in this same history command.
   */
  touchFigureIds?: readonly string[]
  /**
   * §8.9.15 - a RUN of similar writes (arrow-key nudges) is ONE undo step: a command carrying the same `mergeKey` as the immediately preceding command
   * (still the newest history command, within `mergeWindowMs`) is folded INTO it - its after-state replaces the earlier one and the original before-state is
   * kept - instead of becoming a new step. Any other write in between (or an undo) ends the run.
   */
  mergeKey?: string
  mergeWindowMs?: number
  /**
   * Prompt 274 (SH-5): run inside the SAME transaction once every change has been applied (before the history rows are written); throwing rolls the whole command
   * back, so nothing of it is kept (`Add shared <name>`: the integrity and foreign-key checks).
   */
  verify?: () => void
}

export interface HistoryStepResult {
  tableName: string
  entityId: string
}

// Prompt 224 (TU-53): the undo pointer is kept per database, so a library switched in the same process (the tutorial opens without a relaunch) never
// carries another library's command number
const currentSeqs = new WeakMap<Database.Database, number>()

// The newest command that may still absorb a merge-keyed write, per database.
const mergeState = new WeakMap<Database.Database, { key: string; seq: number; at: number }>()

// §8.3.4.2 retention: a superseded original becomes unreachable exactly when history rows that mention
// an `images` row are removed — by the redo-branch DELETE, or by cap pruning. A listener registered per
// database (the original-file sweep) is told after the transaction commits, never inside it.
const historyRemovalListeners = new WeakMap<Database.Database, () => void>()

export function onHistoryRowsRemoved(db: Database.Database, listener: (() => void) | null): void {
  if (listener) historyRemovalListeners.set(db, listener)
  else historyRemovalListeners.delete(db)
}

// Prompt 257 (OC-1): the open-note's save counter - told after every committed write command (mutateMany, undo, redo), never inside the transaction
let committedWriteListener: (() => void) | null = null
export function onCommittedWrite(listener: (() => void) | null): void {
  committedWriteListener = listener
}

function loadSeq(db: Database.Database): number {
  let seq = currentSeqs.get(db)
  if (seq === undefined) {
    const row = db.prepare('SELECT MAX(command_seq) AS maxSeq FROM history').get() as {
      maxSeq: number | null
    }
    seq = row.maxSeq ?? 0
    currentSeqs.set(db, seq)
  }
  return seq
}

export function keyColumnsFor(tableName: string): readonly string[] {
  return KEY_COLUMNS[tableName] ?? ['id']
}

export function encodeEntityId(tableName: string, row: Record<string, unknown>): string {
  return keyColumnsFor(tableName).map((column) => String(row[column])).join('::')
}

export function whereClauseFor(tableName: string, entityId: string): { clause: string; values: string[] } {
  const columns = keyColumnsFor(tableName)
  const values = entityId.split('::')
  if (values.length !== columns.length) {
    throw new Error(`Invalid entity id for ${tableName}: ${entityId}`)
  }
  return {
    clause: columns.map((column) => `${column} = ?`).join(' AND '),
    values
  }
}

function rowForEntity(
  db: Database.Database,
  tableName: string,
  entityId: string
): Record<string, unknown> | null {
  const { clause, values } = whereClauseFor(tableName, entityId)
  return (
    (db.prepare(`SELECT * FROM ${tableName} WHERE ${clause}`).get(...values) as Record<string, unknown> | undefined) ??
    null
  )
}

export function upsertRow(db: Database.Database, tableName: string, row: Record<string, unknown>): void {
  const columns = Object.keys(row)
  const keyColumns = keyColumnsFor(tableName)
  const placeholders = columns.map(() => '?').join(', ')
  const updateColumns = columns.filter((column) => !keyColumns.includes(column))
  const conflictTarget = keyColumns.join(', ')
  const conflictAction =
    updateColumns.length === 0
      ? 'DO NOTHING'
      : `DO UPDATE SET ${updateColumns.map((column) => `${column} = excluded.${column}`).join(', ')}`

  db.prepare(
    `INSERT INTO ${tableName} (${columns.join(', ')}) VALUES (${placeholders})
     ON CONFLICT(${conflictTarget}) ${conflictAction}`
  ).run(...columns.map((column) => row[column]))
}

function rowsEqual(a: Record<string, unknown> | null, b: Record<string, unknown> | null): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

export function nextCanonicalFigureEditedAt(db: Database.Database): string {
  const wallClock = new Date().toISOString()
  const latest = db
    .prepare("SELECT MAX(last_edited_at) AS latest FROM filesystem_items WHERE type IN ('figurePanel', 'figurePanelTemplate')")
    .get() as { latest: string | null }
  return latest.latest !== null && latest.latest >= wallClock
    ? new Date(Date.parse(latest.latest) + 1).toISOString()
    : wallClock
}

export function mutateMany(db: Database.Database, changes: readonly MutationChange[], options: MutationOptions = {}): void {
  assertWritable() // Prompt 167 (RP-6): a review package is view-only
  if (changes.length === 0) return

  const run = db.transaction(() => {
    const seqBefore = loadSeq(db)
    const before = changes.map((change) => rowForEntity(db, change.tableName, change.entityId))
    const touchIds = [...new Set(options.touchFigureIds ?? [])]
      .filter((id) => !changes.some((change) => change.tableName === 'filesystem_items' && change.entityId === id))
      .filter((id) => {
        const row = db.prepare("SELECT 1 FROM filesystem_items WHERE id = ? AND type IN ('figurePanel', 'figurePanelTemplate')").get(id)
        return row !== undefined
      })
    const touchChanges: MutationChange[] = touchIds.map((id) => ({
      tableName: 'filesystem_items',
      entityId: id,
      updateFn: () => db.prepare('UPDATE filesystem_items SET last_edited_at = ? WHERE id = ?').run(nextCanonicalFigureEditedAt(db), id)
    }))
    const touchBefore = touchChanges.map((change) => rowForEntity(db, change.tableName, change.entityId))

    // Required for undo/redo of composite commands whose rows temporarily violate FKs while
    // they are being restored. This applies only to the active transaction in SQLite.
    db.pragma('defer_foreign_keys = ON')
    for (const change of changes) change.updateFn()
    options.verify?.()

    const after = changes.map((change) => rowForEntity(db, change.tableName, change.entityId))
    const materiallyChanged = changes.some((_, index) => !rowsEqual(before[index], after[index]))
    if (materiallyChanged) {
      for (const change of touchChanges) change.updateFn()
    }
    const touchAfter = materiallyChanged
      ? touchChanges.map((change) => rowForEntity(db, change.tableName, change.entityId))
      : []
    const historyChanges = materiallyChanged ? [...changes, ...touchChanges] : changes
    const historyBefore = materiallyChanged ? [...before, ...touchBefore] : before
    const historyAfter = materiallyChanged ? [...after, ...touchAfter] : after
    // Only a row whose content_hash changed (a replacement) can strand a versioned original.
    const hashChanged = "table_name = 'images' AND json_extract(before_json, '$.content_hash') IS NOT json_extract(after_json, '$.content_hash')"
    const discardsImageRows = db.prepare(`SELECT 1 FROM history WHERE command_seq > ? AND ${hashChanged} LIMIT 1`).get(seqBefore) !== undefined
    // A merge-keyed write continuing a run folds into the newest command (and only when it IS the newest: no redo branch to discard).
    const mergeRun = mergeState.get(db)
    const newest = (db.prepare('SELECT MAX(command_seq) AS m FROM history').get() as { m: number | null }).m ?? 0
    const merging = options.mergeKey !== undefined && mergeRun !== undefined && mergeRun.key === options.mergeKey && mergeRun.seq === seqBefore && newest === seqBefore && Date.now() - mergeRun.at < (options.mergeWindowMs ?? 1200)
    if (merging) {
      const updateAfter = db.prepare('UPDATE history SET after_json = ? WHERE command_seq = ? AND table_name = ? AND entity_id = ?')
      const insertMissing = db.prepare(
        `INSERT INTO history (command_seq, table_name, entity_id, before_json, after_json, created_at) VALUES (?, ?, ?, ?, ?, ?)`
      )
      const mergedAt = new Date().toISOString()
      historyChanges.forEach((change, index) => {
        const after = historyAfter[index] ? JSON.stringify(historyAfter[index]) : null
        const result = updateAfter.run(after, seqBefore, change.tableName, change.entityId)
        if (result.changes === 0) insertMissing.run(seqBefore, change.tableName, change.entityId, historyBefore[index] ? JSON.stringify(historyBefore[index]) : null, after, mergedAt)
      })
      mergeState.set(db, { key: options.mergeKey!, seq: seqBefore, at: Date.now() })
      return false
    }
    db.prepare('DELETE FROM history WHERE command_seq > ?').run(seqBefore)
    const commandSeq = seqBefore + 1
    const insertHistory = db.prepare(
      `INSERT INTO history (command_seq, table_name, entity_id, before_json, after_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    const createdAt = new Date().toISOString()
    historyChanges.forEach((change, index) => {
      insertHistory.run(
        commandSeq,
        change.tableName,
        change.entityId,
        historyBefore[index] ? JSON.stringify(historyBefore[index]) : null,
        historyAfter[index] ? JSON.stringify(historyAfter[index]) : null,
        createdAt
      )
    })

    const prunesImageRows =
      db
        .prepare(`SELECT 1 FROM history WHERE ${hashChanged} AND command_seq <= (SELECT MAX(command_seq) FROM history) - ? LIMIT 1`)
        .get(HISTORY_CAP) !== undefined
    db.prepare(
      `DELETE FROM history
       WHERE command_seq <= (SELECT MAX(command_seq) FROM history) - ?`
    ).run(HISTORY_CAP)
    currentSeqs.set(db, commandSeq)
    if (options.mergeKey !== undefined) mergeState.set(db, { key: options.mergeKey, seq: commandSeq, at: Date.now() })
    else mergeState.delete(db)
    return discardsImageRows || prunesImageRows
  })
  const removedImageRows = run()
  committedWriteListener?.()
  if (removedImageRows) historyRemovalListeners.get(db)?.()
}

export function mutate(
  db: Database.Database,
  tableName: string,
  entityId: string,
  updateFn: () => void,
  options?: MutationOptions
): void {
  assertWritable() // Prompt 167 (RP-6): a review package is view-only
  mutateMany(db, [{ tableName, entityId, updateFn }], options)
}

function restoreEntry(db: Database.Database, entry: HistoryRow, json: string | null): void {
  if (json === null) {
    const { clause, values } = whereClauseFor(entry.table_name, entry.entity_id)
    db.prepare(`DELETE FROM ${entry.table_name} WHERE ${clause}`).run(...values)
  } else {
    upsertRow(db, entry.table_name, JSON.parse(json) as Record<string, unknown>)
  }
}

function entriesForCommand(db: Database.Database, commandSeq: number): HistoryRow[] {
  return db
    .prepare('SELECT * FROM history WHERE command_seq = ? ORDER BY id')
    .all(commandSeq) as HistoryRow[]
}

export function undo(db: Database.Database): HistoryStepResult[] | null {
  assertWritable() // Prompt 167 (RP-6): a review package is view-only
  const seq = loadSeq(db)
  if (seq <= 0) return null
  const entries = entriesForCommand(db, seq)
  if (entries.length === 0) return null

  const run = db.transaction(() => {
    db.pragma('defer_foreign_keys = ON')
    // Restore in REVERSE of the command's own change order. Forward application (and redo, which
    // intentionally replays in the original order below) can rely on a change at index N being
    // safe to apply once changes 0..N-1 have already landed — e.g. deleting a row that a later
    // insert's UNIQUE constraint would otherwise collide with. Undoing must invert that: the LAST
    // change applied is the first one that needs undoing, or a same-transaction delete-then-insert
    // pair against a shared UNIQUE constraint (e.g. quantification_regions' one-Background-per-
    // image partial index, §8.9.4) transiently re-creates the very collision the original writes
    // were sequenced to avoid — re-inserting the deleted row before the inserted row's own undo
    // (a delete) has run, so both rows briefly coexist and the UNIQUE index rejects it.
    for (const entry of [...entries].reverse()) restoreEntry(db, entry, entry.before_json)
    currentSeqs.set(db, seq - 1)
  })
  run()
  committedWriteListener?.()
  return entries.map(({ table_name, entity_id }) => ({ tableName: table_name, entityId: entity_id }))
}

export function redo(db: Database.Database): HistoryStepResult[] | null {
  assertWritable() // Prompt 167 (RP-6): a review package is view-only
  const seq = loadSeq(db)
  const nextSeq = seq + 1
  const entries = entriesForCommand(db, nextSeq)
  if (entries.length === 0) return null

  const run = db.transaction(() => {
    db.pragma('defer_foreign_keys = ON')
    for (const entry of entries) restoreEntry(db, entry, entry.after_json)
    currentSeqs.set(db, nextSeq)
  })
  run()
  committedWriteListener?.()
  return entries.map(({ table_name, entity_id }) => ({ tableName: table_name, entityId: entity_id }))
}

// Prompt 266 (SG-4, `Accept all` of suggested changes): several ordinary edits, each made by its own repository function exactly as a human edit is (each its own mutate /
// mutateMany), folded into ONE undo step. Each edit runs in its own savepoint: one that throws (refused as the human edit would be) is rolled back alone and its error
// returned in its slot (null = done); the others stay. The history rows of every command written here get the first new command number, so one undo takes them all back.
export function runAsOneUndoStep(db: Database.Database, steps: ReadonlyArray<() => void>): Array<Error | null> {
  assertWritable()
  const results: Array<Error | null> = []
  const seqBefore = loadSeq(db)
  try {
    db.transaction(() => {
      for (const step of steps) {
        const seqAtStep = loadSeq(db)
        try {
          db.transaction(step)()
          results.push(null)
        } catch (error) {
          currentSeqs.set(db, seqAtStep) // the savepoint rolled the step's history rows back with it
          results.push(error instanceof Error ? error : new Error(String(error)))
        }
      }
      if (loadSeq(db) > seqBefore + 1) {
        db.prepare('UPDATE history SET command_seq = ? WHERE command_seq > ?').run(seqBefore + 1, seqBefore)
        currentSeqs.set(db, seqBefore + 1)
      }
    })()
  } catch (error) {
    currentSeqs.set(db, seqBefore)
    throw error
  }
  mergeState.delete(db)
  return results
}

// Prompt 178 (LK-3): the newest command's number, and taking that command back as if it never happened (undone, and its redo entry dropped) - for a write
// made on the user's behalf by a job that then failed (Create review package locks its figures first). false = it is no longer the newest command (the user
// did something after it), so the caller reverses it with a write of its own.
export function currentCommandSeq(db: Database.Database): number {
  return loadSeq(db)
}

export function withdrawCommand(db: Database.Database, commandSeq: number): boolean {
  assertWritable()
  const newest = (db.prepare('SELECT MAX(command_seq) AS m FROM history').get() as { m: number | null }).m ?? 0
  if (commandSeq <= 0 || loadSeq(db) !== commandSeq || newest !== commandSeq) return false
  undo(db)
  db.prepare('DELETE FROM history WHERE command_seq >= ?').run(commandSeq)
  mergeState.delete(db)
  return true
}

// K-2 (Prompt 282): the Undo / Redo ▾ lists. Each stack's newest steps first (undo: the step Ctrl+Z takes back next; redo: the step Ctrl+Shift+Z puts back next),
// at most `limit`, each named in plain words from what it changed (historyNames.ts).
export const HISTORY_LIST_LIMIT = 10

export interface HistoryListEntry {
  seq: number
  name: string
}

export function historyList(db: Database.Database, limit = HISTORY_LIST_LIMIT): { undo: HistoryListEntry[]; redo: HistoryListEntry[] } {
  const seq = loadSeq(db)
  const rowsBetween = db.prepare('SELECT command_seq, table_name, before_json, after_json FROM history WHERE command_seq BETWEEN ? AND ? ORDER BY command_seq, id')
  const group = (rows: Array<NamedHistoryRow & { command_seq: number }>): Map<number, NamedHistoryRow[]> => {
    const out = new Map<number, NamedHistoryRow[]>()
    for (const row of rows) {
      const list = out.get(row.command_seq) ?? []
      list.push(row)
      out.set(row.command_seq, list)
    }
    return out
  }
  const undoRows = group(rowsBetween.all(Math.max(1, seq - limit + 1), seq) as Array<NamedHistoryRow & { command_seq: number }>)
  const redoRows = group(rowsBetween.all(seq + 1, seq + limit) as Array<NamedHistoryRow & { command_seq: number }>)
  const undoList: HistoryListEntry[] = []
  for (let s = seq; s > seq - limit && s > 0; s--) {
    const rows = undoRows.get(s)
    if (!rows) break // pruned past the cap: the stack ends here
    undoList.push({ seq: s, name: nameHistoryCommand(rows) })
  }
  const redoList: HistoryListEntry[] = []
  for (let s = seq + 1; s <= seq + limit; s++) {
    const rows = redoRows.get(s)
    if (!rows) break
    redoList.push({ seq: s, name: nameHistoryCommand(rows) })
  }
  return { undo: undoList, redo: redoList }
}

// K-2: choosing an entry of a list takes back (or puts back) every step down to and including it, in order, as Ctrl+Z / Ctrl+Shift+Z would one by one
// (each step stays its own history step, so the other list then shows them). At most HISTORY_LIST_LIMIT steps; returns the steps done and every row they touched.
export function undoTo(db: Database.Database, targetSeq: number): { steps: number; result: HistoryStepResult[] } {
  assertWritable()
  const result: HistoryStepResult[] = []
  let steps = 0
  while (steps < HISTORY_LIST_LIMIT && loadSeq(db) >= targetSeq && loadSeq(db) > 0) {
    const done = undo(db)
    if (done === null) break
    result.push(...done)
    steps++
  }
  return { steps, result }
}

export function redoTo(db: Database.Database, targetSeq: number): { steps: number; result: HistoryStepResult[] } {
  assertWritable()
  const result: HistoryStepResult[] = []
  let steps = 0
  while (steps < HISTORY_LIST_LIMIT && loadSeq(db) < targetSeq) {
    const done = redo(db)
    if (done === null) break
    result.push(...done)
    steps++
  }
  return { steps, result }
}

export interface HistoryStatus {
  canUndo: boolean
  canRedo: boolean
}

export function getHistoryStatus(db: Database.Database): HistoryStatus {
  const seq = loadSeq(db)
  const hasNext = db.prepare('SELECT 1 FROM history WHERE command_seq = ?').get(seq + 1) !== undefined
  return { canUndo: seq > 0, canRedo: hasNext }
}
