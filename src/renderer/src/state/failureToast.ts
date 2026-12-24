// UI-8 (Prompt 170) - one failure toast: `Could not <action>: <cause>.` An error that has already been shown (runMutation's view-only refusal carries
// `toasted: true`) is not shown twice.
import { showToast } from './toast'
import { failureMessage } from '../../../shared/userErrorText'

export function showFailure(action: string, error?: unknown): void {
  if ((error as { toasted?: boolean } | null | undefined)?.toasted) return
  showToast(failureMessage(action, error), 'error')
}
