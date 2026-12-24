// Prompt 224 (spec Rev 302 TU-53) - the tutorial opens and closes in the SAME window, with no relaunch: the main process closes one library and opens the other in its
// own process (tutorialIpc.ts), and the window is never touched (its size, place and maximised / full-screen state stay exactly as they are). Around that call the
// renderer takes the shell down (App shows one short `Opening…` line, so nothing reads a library while it changes), and afterwards loads its page again: the renderer
// keeps many stores of the library that was open (the open image, clipboards, suggestions, renditions), and a fresh page is the one way none of them is carried over.
// A call that fails before anything was closed (`reason`) only brings the shell back and says why.
import { showToast } from './toast'
import { failureMessage } from '../../../shared/userErrorText'

type Listener = (text: string | null) => void
let listener: Listener | null = null

export function subscribeLibrarySwitch(next: Listener): () => void {
  listener = next
  return () => {
    if (listener === next) listener = null
  }
}

// `run` does the switch in main; it returns null when done, or the reason it was refused
export async function switchLibraryInPlace(text: string, run: () => Promise<string | null>): Promise<void> {
  listener?.(text)
  // one frame, so the shell's own clean-up (its unmount) reaches main before the library closes
  await new Promise<void>((resolve) => window.requestAnimationFrame(() => window.setTimeout(resolve, 0)))
  let reason: string | null
  try {
    reason = await run()
  } catch (error) {
    reason = failureMessage('switch the library', error) // UI-8: the cause without Electron's prefixes
  }
  if (reason !== null) {
    listener?.(null)
    showToast(reason, 'error')
    return
  }
  window.location.reload()
}
