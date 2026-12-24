// UI-31 (Prompt 173) - the merge toast's `Undo`: undo a step ONLY while it is still the latest undo step. Read-only on the history table, then the ordinary `undo()`.
// The token is (MAX(command_seq), MAX(id)) taken right after the step was written:
//   * a later write adds rows with a larger id (and discards any redo rows), so the ids no longer match;
//   * an undo of the step (Ctrl+Z) leaves its rows as redo rows, so `canRedo` is true;
//   * undo then a NEW write reuses the command_seq but not the id (AUTOINCREMENT never reuses one), so the ids no longer match;
//   * undo then redo of the same step restores exactly the token, and Undo still undoes that step.
import type Database from 'better-sqlite3'
import { getHistoryStatus, undo } from '../db/mutate'
import type { HistoryStepResult } from '../../shared/historyTypes'

export interface LatestStepToken {
  seq: number
  id: number
}

export function latestStepToken(db: Database.Database): LatestStepToken | null {
  const row = db.prepare('SELECT MAX(command_seq) AS seq, MAX(id) AS id FROM history').get() as { seq: number | null; id: number | null }
  return row.seq === null || row.id === null ? null : { seq: row.seq, id: row.id }
}

export function isLatestStep(db: Database.Database, token: LatestStepToken | null): boolean {
  if (!token) return false
  const status = getHistoryStatus(db)
  const now = latestStepToken(db)
  return status.canUndo && !status.canRedo && now !== null && now.seq === token.seq && now.id === token.id
}

// null = not undone (no longer the latest step)
export function undoIfLatest(db: Database.Database, token: LatestStepToken | null): HistoryStepResult[] | null {
  return isLatestStep(db, token) ? undo(db) : null
}
