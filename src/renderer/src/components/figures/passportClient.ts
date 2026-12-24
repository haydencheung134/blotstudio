// Prompt 161 (spec 10B) - the renderer side of the Figure Passport: a progress toast for long jobs (main does the work; this only polls) and the result text.
import { formatBytes } from '../../../../shared/storageTypes'
import { showStickyToast, showToast } from '../../state/toast'
import type { PassportOutcomeDto } from '../../../../shared/passport/passportApi'

const SHOW_AFTER_MS = 700

export type WorkingToast = ReturnType<typeof showStickyToast>

// Prompt 307 (FP-2): the next view first. A Finish action shows its working toast at the click and lets it be drawn (one frame) before the figure is drawn for the file,
// so the click answers at once however long the drawing takes; the result toast replaces it.
export async function showWorkingToast(text: string): Promise<WorkingToast> {
  const toast = showStickyToast(text)
  await new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)))
  return toast
}

// Prompt 307 (FP-2): work that may wait (the Figures folder copy after a save) runs when the window is idle, after the result toast and the next step are drawn
export function whenIdle(work: () => void, timeoutMs = 3000): void {
  const w = window as Window & { requestIdleCallback?: (cb: () => void, options?: { timeout: number }) => number }
  if (w.requestIdleCallback) w.requestIdleCallback(work, { timeout: timeoutMs })
  else setTimeout(work, 1000)
}
const POLL_MS = 300

// Runs `work` (one passport IPC call). If it takes longer than a moment, a toast shows what main is doing (`Copying source files 45%`) until it finishes.
// Prompt 300: `label` (e.g. `Writing the package…`) replaces the passport words, the percentage is added when main knows it
// Prompt 307 (FP-2): `shown` = a working toast already on show (showWorkingToast): the progress text goes into it, and it is closed at the end
export async function withPassportProgress<T>(jobId: string, work: () => Promise<T>, label?: string, shownToast?: WorkingToast): Promise<T> {
  const shown: { toast: WorkingToast | null } = { toast: shownToast ?? null }
  let stopped = false
  const poll = async (): Promise<void> => {
    if (stopped) return
    const p = await window.api.passport.progress(jobId).catch(() => null)
    if (stopped) return
    const text = label ? `${label}${p && p.total > 0 ? ` ${Math.min(100, Math.round((p.done / p.total) * 100))}%` : ''}` : p ? `Writing Figure Passport: ${p.phase}${p.total > 0 ? ` ${Math.min(100, Math.round((p.done / p.total) * 100))}%` : '…'}` : 'Writing Figure Passport…'
    if (!shown.toast) shown.toast = showStickyToast(text)
    else shown.toast.update(text)
    timer = setTimeout(() => void poll(), POLL_MS)
  }
  let timer: ReturnType<typeof setTimeout> = setTimeout(() => void poll(), SHOW_AFTER_MS)
  try {
    return await work()
  } finally {
    stopped = true
    clearTimeout(timer)
    shown.toast?.dismiss()
  }
}

// The suffix of the success toast, and a separate error toast when the passport failed or a source was missing / differed.
// IR-8 (Prompt 239): a library copy says where in the library it is (`passports/<folder>`)
export function passportSuffix(outcome: PassportOutcomeDto): string {
  if (outcome.state !== 'written') return ''
  return outcome.libraryFolder ? ` with its Figure Passport (in the library: ${outcome.libraryFolder})` : ` with its Figure Passport (${formatBytes(outcome.sizeBytes)}, folder “${outcome.folderName}”)`
}

// `done`: the first word of the failure toast (`Figure saved` for a save; `Copied` for a Copy, IR-8)
export function reportPassportProblems(outcome: PassportOutcomeDto, done = 'Figure saved'): void {
  if (outcome.state === 'failed') showToast(`${done}; passport not written: ${outcome.reason}`, 'error')
  else if (outcome.state === 'written' && outcome.warnings.length > 0) showToast(`Figure Passport: ${outcome.warnings.join('; ')}`, 'error')
}
