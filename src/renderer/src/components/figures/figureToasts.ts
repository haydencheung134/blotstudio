// UI-31 (Prompt 173) - the two toasts that use the one toast-action mechanism (state/toast.ts): the export toast's `Show figure` / `Show passport` (Prompt 307; were
// `Show in folder` / `Open passport`), and the merge toast's `Undo`.
import { showToast, type ToastAction } from '../../state/toast'
import { undoIfLatestStep } from '../../state/useUndoRedo'
import type { PassportOutcomeDto } from '../../../../shared/passport/passportApi'
import type { HistoryStepToken } from '../../../../shared/historyTypes'
import { SAVED_TO_LIBRARY, SHOW_FIGURE_LABEL, SHOW_PASSPORT_LABEL } from './finishMenu'

// Prompt 307 (FP-1): the words live in finishMenu.ts (plain data, read by the tests)
export { COPYING_TEXT, FINISH_TOAST_MS, SAVE_TO_LIBRARY_NOTE, SAVED_TO_LIBRARY, SAVING_TEXT, SAVING_TO_LIBRARY_TEXT, SHOW_FIGURE_LABEL, SHOW_PASSPORT_LABEL } from './finishMenu'

interface ToastPassportApi {
  showExportedFile: (p: string) => Promise<void>
  showPassportFolder: (folder: string) => Promise<string>
}

// The export toast's buttons: `Show figure` always; `Show passport` only when a passport was written (its folder comes from the result).
export function exportToastActions(filePath: string, outcome: PassportOutcomeDto, api: ToastPassportApi): ToastAction[] {
  const actions: ToastAction[] = [{ label: SHOW_FIGURE_LABEL, onClick: () => void api.showExportedFile(filePath).catch(() => showToast('Could not show the file.', 'error')) }]
  if (outcome.state === 'written' && outcome.passportFolder) {
    const folder = outcome.passportFolder
    actions.push({
      label: SHOW_PASSPORT_LABEL,
      onClick: () =>
        void api.showPassportFolder(folder).then(
          (reason) => {
            if (reason) showToast(`Could not show the passport: ${reason}`, 'error')
          },
          () => showToast('Could not show the passport.', 'error')
        )
    })
  }
  return actions
}

// Prompt 188 (FN-4): the toast of `Save to library`: `Show figure`, `Show passport` (when one was written) and `Save a copy elsewhere` (the same figure through the save dialog).
export function saveToastActions(filePath: string, outcome: PassportOutcomeDto, api: ToastPassportApi, saveCopyElsewhere: () => void): ToastAction[] {
  return [...exportToastActions(filePath, outcome, api), { label: 'Save a copy elsewhere', onClick: saveCopyElsewhere }]
}

// FP-1: the message of the `Save to library` toast: the headline, then where the file and its passport went (library-relative)
export function savedToLibraryMessage(shortPath: string, outcome: PassportOutcomeDto): string {
  const passport = outcome.state === 'written' && outcome.libraryFolder ? `; passport in ${outcome.libraryFolder}` : ''
  return `${SAVED_TO_LIBRARY}: ${shortPath}${passport}`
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
