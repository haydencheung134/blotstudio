// UI-31 (Prompt 173) - the two toasts that use the one toast-action mechanism (state/toast.ts): the export toast's `Show in folder` / `Open passport`, and the merge toast's `Undo`.
import { showToast, type ToastAction } from '../../state/toast'
import { undoIfLatestStep } from '../../state/useUndoRedo'
import type { PassportOutcomeDto } from '../../../../shared/passport/passportApi'
import type { HistoryStepToken } from '../../../../shared/historyTypes'

// The export toast's buttons: `Show in folder` (the file selected in Explorer / Finder) always; `Open passport` (the readable report, FP-9) only when a passport was written.
export function exportToastActions(filePath: string, outcome: PassportOutcomeDto, api: { showExportedFile: (p: string) => Promise<void>; openReport: (p: string) => Promise<string> }): ToastAction[] {
  const actions: ToastAction[] = [{ label: 'Show in folder', onClick: () => void api.showExportedFile(filePath).catch(() => showToast('Could not show the file.', 'error')) }]
  if (outcome.state === 'written' && outcome.reportPath) {
    const report = outcome.reportPath
    actions.push({
      label: 'Open passport',
      onClick: () =>
        void api.openReport(report).then(
          (reason) => {
            if (reason) showToast(`Could not open the passport: ${reason}`, 'error')
          },
          () => showToast('Could not open the passport.', 'error')
        )
    })
  }
  return actions
}

// Prompt 188 (FN-4): the toast of `Save to library`: `Show in folder`, `Open passport` (when one was written) and `Save a copy elsewhere` (the same figure through the save dialog).
export function saveToastActions(filePath: string, outcome: PassportOutcomeDto, api: { showExportedFile: (p: string) => Promise<void>; openReport: (p: string) => Promise<string> }, saveCopyElsewhere: () => void): ToastAction[] {
  return [...exportToastActions(filePath, outcome, api), { label: 'Save a copy elsewhere', onClick: saveCopyElsewhere }]
}

export function mergeUndoMessage(clearedCells: number): string {
  return `Cells merged. The content of ${clearedCells} other cell${clearedCells === 1 ? '' : 's'} was cleared.`
}
export const MERGE_UNDO_STALE = 'Not undone: the merge is no longer the latest change. Use Undo in the top bar.'

// Merging cells that hold content: the merge is already done; `Undo` undoes it while it is still the latest undo step.
export function showMergeUndoToast(clearedCells: number, token: HistoryStepToken): void {
  showToast(mergeUndoMessage(clearedCells), 'info', {
    actions: [{ label: 'Undo', onClick: () => void undoIfLatestStep(token).then((undone) => { if (!undone) showToast(MERGE_UNDO_STALE, 'error') }) }]
  })
}
