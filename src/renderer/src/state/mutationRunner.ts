import { withSaving } from './saveStatus'
import { refreshHistoryStatus } from './historyStatus'
import { isViewOnlyNow, VIEW_ONLY_TIP } from './viewOnly'
import { showToast } from './toast'
import { userErrorText } from '../../../shared/userErrorText'

// Every local (non-undo/redo) mutation call site should go through this: shows "Saving…" for the
// IPC round trip, then refreshes canUndo/canRedo (a new mutation always makes undo available and
// truncates redo, per §12.2's mutate()).
export async function runMutation<T>(fn: () => Promise<T>): Promise<T> {
  // Prompt 167 (RP-6): nothing is ever written in a review package - the edit is refused here (main refuses it too)
  if (isViewOnlyNow()) {
    // Prompt 184 (RP-22): no toast - every control that cannot act is greyed with `View only` as its title, so this is only a safety net
    const refused = Promise.reject(Object.assign(new Error(VIEW_ONLY_TIP), { name: 'ViewOnlyError', toasted: true }))
    refused.catch(() => undefined) // callers that `void` it do not raise an unhandled rejection
    return refused
  }
  return withSaving(async () => {
    let result: T
    try {
      result = await fn()
    } catch (error) {
      // Prompt 178 (LK-1 / LK-2): main refused a write on a source of a locked figure - one plain error toast naming the figure, whichever control sent it
      const locked = lockedMessageOf(error)
      if (locked) {
        showToast(locked, 'error')
        throw Object.assign(new Error(locked), { name: 'LockedSourceError', toasted: true })
      }
      throw error
    }
    await refreshHistoryStatus()
    return result
  })
}

// `Error invoking remote method '...': LockedSourceError: Used in locked figure "Fig 2". Unlock ...` -> `Used in locked figure "Fig 2". Unlock ...`
export function lockedMessageOf(error: unknown): string | null {
  const message = userErrorText(error) ?? '' // UI-8: the shared helper strips the IPC / error-class prefixes; the toast shows `Used in locked figure "Fig 2". ...`
  const at = message.indexOf('Used in locked figure')
  return at >= 0 ? message.slice(at) : null
}
