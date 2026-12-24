import { useCallback, useEffect } from 'react'
import { isViewOnlyNow } from './viewOnly'
import { withSaving } from './saveStatus'
import { notifyDataChanged } from './dataInvalidation'
import { flushPendingDisplayWrites } from './pendingDisplayWrites'
import { refreshHistoryStatus, setHistoryStatus, useHistoryStatus } from './historyStatus'
import type { HistoryListEntry, HistoryStepToken } from '../../../shared/historyTypes'
import { showToast } from './toast'
import { markChangeToShow } from './motionFlash'

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable
}

// UI-31 (Prompt 173): a toast's `Undo` (the merge toast). Undoes the step whose token was taken right after it was written, ONLY while it is still the latest undo step
// (main checks; nothing else is undone). Same steps as the Ctrl+Z path below. Returns whether it undid.
export async function undoIfLatestStep(token: HistoryStepToken | null): Promise<boolean> {
  if (isViewOnlyNow() || !token) return false
  await flushPendingDisplayWrites()
  markChangeToShow() // MOT-6 (Prompt 280): the item the undo changes flashes where it is shown
  const { result, status } = await withSaving(() => window.api.history.undoIfLatest(token))
  setHistoryStatus(status)
  for (const entry of result ?? []) notifyDataChanged(entry.tableName)
  return result !== null
}

// §3.4: Ctrl/Cmd+Z / Ctrl/Cmd+Shift+Z. Skips when focus is in a text input/contentEditable (e.g.
// mid-rename) so the browser's native text-field undo isn't hijacked by the app-level one.
export function useUndoRedo(): {
  canUndo: boolean
  canRedo: boolean
  undo: () => Promise<void>
  redo: () => Promise<void>
  undoTo: (entry: HistoryListEntry) => Promise<void>
  redoTo: (entry: HistoryListEntry) => Promise<void>
  listUndo: () => Promise<HistoryListEntry[]>
  listRedo: () => Promise<HistoryListEntry[]>
} {
  const { canUndo, canRedo } = useHistoryStatus()

  useEffect(() => {
    void refreshHistoryStatus()
  }, [])

  const undo = useCallback(async () => {
    if (isViewOnlyNow()) return // Prompt 167: no undo / redo in a review package
    await flushPendingDisplayWrites() // DP-10: a display edit still in its quiet period lands first, so the undo reverts it
    markChangeToShow() // MOT-6 (Prompt 280): the item the undo changes flashes where it is shown
    const { result, status } = await withSaving(() => window.api.history.undo())
    setHistoryStatus(status)
      for (const entry of result ?? []) notifyDataChanged(entry.tableName)
  }, [])

  const redo = useCallback(async () => {
    if (isViewOnlyNow()) return
    await flushPendingDisplayWrites()
    markChangeToShow()
    const { result, status } = await withSaving(() => window.api.history.redo())
    setHistoryStatus(status)
      for (const entry of result ?? []) notifyDataChanged(entry.tableName)
  }, [])

  // K-2 (Prompt 282): the Undo / Redo ▾ lists, and choosing an entry: every step down to it, the same steps as Ctrl+Z / Ctrl+Shift+Z, one toast for them all
  const stepTo = useCallback(async (direction: 'undo' | 'redo', entry: HistoryListEntry) => {
    if (isViewOnlyNow()) return
    await flushPendingDisplayWrites()
    markChangeToShow()
    const { result, status, steps } = await withSaving(() => (direction === 'undo' ? window.api.history.undoTo(entry.seq) : window.api.history.redoTo(entry.seq)))
    setHistoryStatus(status)
    for (const changed of result ?? []) notifyDataChanged(changed.tableName)
    if (steps > 0) showToast(`${direction === 'undo' ? 'Undid' : 'Redid'} ${steps} action${steps === 1 ? '' : 's'}`)
  }, [])
  const undoTo = useCallback((entry: HistoryListEntry) => stepTo('undo', entry), [stepTo])
  const redoTo = useCallback((entry: HistoryListEntry) => stepTo('redo', entry), [stepTo])
  const listUndo = useCallback(async () => (isViewOnlyNow() ? [] : (await window.api.history.list()).undo), [])
  const listRedo = useCallback(async () => (isViewOnlyNow() ? [] : (await window.api.history.list()).redo), [])

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      const mod = e.ctrlKey || e.metaKey
      if (!mod || e.key.toLowerCase() !== 'z' || isEditableTarget(e.target)) return
      e.preventDefault()
      if (e.shiftKey) void redo()
      else void undo()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [undo, redo])

  return { canUndo, canRedo, undo, redo, undoTo, redoTo, listUndo, listRedo }
}
