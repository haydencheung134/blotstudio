import { ipcMain } from 'electron'
import { getProjectDb } from '../project/currentProject'
import { getHistoryStatus, historyList, redo, redoTo, undo, undoTo } from '../db/mutate'
import type { HistoryList, HistoryStepResponse, HistoryStepsResponse } from '../../shared/historyTypes'
import { isViewOnly } from '../viewOnly'
import { latestStepToken, undoIfLatest, type LatestStepToken } from './historyLatest'

export function registerHistoryIpc(): void {
  let activeFigurePanelId: string | null = null
  const historyBlockedByLockedFigure = (db = getProjectDb()): boolean =>
    activeFigurePanelId !== null &&
    db.prepare('SELECT 1 FROM figure_panels WHERE id = ? AND locked_at IS NOT NULL').get(activeFigurePanelId) !== undefined

  ipcMain.handle('history:setActiveFigurePanel', (_event, panelId: string | null) => {
    activeFigurePanelId = panelId
  })

  ipcMain.handle('history:undo', (): HistoryStepResponse => {
    const db = getProjectDb()
    if (historyBlockedByLockedFigure(db)) return { result: null, status: getHistoryStatus(db) }
    const result = undo(db)
    return { result, status: getHistoryStatus(db) }
  })

  ipcMain.handle('history:redo', (): HistoryStepResponse => {
    const db = getProjectDb()
    if (historyBlockedByLockedFigure(db)) return { result: null, status: getHistoryStatus(db) }
    const result = redo(db)
    return { result, status: getHistoryStatus(db) }
  })

  ipcMain.handle('history:status', () => getHistoryStatus(getProjectDb()))

  // K-2 (Prompt 282): the Undo / Redo ▾ lists (the last 10 named steps of each stack; empty in a review package), and choosing an entry: every step down to it
  ipcMain.handle('history:list', (): HistoryList => (isViewOnly() ? { undo: [], redo: [] } : historyList(getProjectDb())))
  ipcMain.handle('history:undoTo', (_event, seq: number): HistoryStepsResponse => {
    const db = getProjectDb()
    if (!Number.isFinite(seq) || historyBlockedByLockedFigure(db)) return { result: null, steps: 0, status: getHistoryStatus(db) }
    const { steps, result } = undoTo(db, Number(seq))
    return { result: steps > 0 ? result : null, steps, status: getHistoryStatus(db) }
  })
  ipcMain.handle('history:redoTo', (_event, seq: number): HistoryStepsResponse => {
    const db = getProjectDb()
    if (!Number.isFinite(seq) || historyBlockedByLockedFigure(db)) return { result: null, steps: 0, status: getHistoryStatus(db) }
    const { steps, result } = redoTo(db, Number(seq))
    return { result: steps > 0 ? result : null, steps, status: getHistoryStatus(db) }
  })

  // UI-31 (Prompt 173): the merge toast's `Undo` - the token of the step just written, and an undo that acts only while that step is still the latest one
  ipcMain.handle('history:latestStep', (): LatestStepToken | null => latestStepToken(getProjectDb()))
  ipcMain.handle('history:undoIfLatest', (_event, token: LatestStepToken | null): HistoryStepResponse => {
    const db = getProjectDb()
    const clean = token && Number.isFinite(token.seq) && Number.isFinite(token.id) ? { seq: Number(token.seq), id: Number(token.id) } : null
    if (historyBlockedByLockedFigure(db)) return { result: null, status: getHistoryStatus(db) }
    return { result: undoIfLatest(db, clean), status: getHistoryStatus(db) }
  })
}
