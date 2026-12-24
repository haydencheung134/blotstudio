// Prompt 175 (spec Rev 277 FA-3 / FA-4) - files opened from Windows (Open with, a double-click, a drop on the app's icon) are asked about ONCE.
// Explorer starts one process per selected file, so they reach the running app as a quick run of `second-instance` events: the renderer waits for a quiet
// moment (OPEN_FILES_QUIET_MS) before asking, and files that arrive while the question is open join it (one question, never a second dialog).

export const OPEN_FILES_QUIET_MS = 400

// The files of one question: the ones already asked about plus the new ones, each once (Windows paths compare without case), in arrival order.
export function mergeOpenFiles(current: readonly string[], incoming: readonly string[]): string[] {
  const out = [...current]
  const seen = new Set(current.map((p) => p.toLowerCase()))
  for (const p of incoming) {
    const key = p.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(p)
  }
  return out
}

export function importQuestionText(count: number, libraryName: string): string {
  return `Import ${count} file${count === 1 ? '' : 's'} into ${libraryName}?`
}

export const OPEN_FILES_IN_PACKAGE = 'View only: close the review package to import files'

// The renderer's side of the queue (preload): take everything waiting (empty when nothing is), and a signal that more arrived.
export interface OpenFilesApi {
  take: () => Promise<string[]>
  count: () => Promise<number> // Prompt 181: how many are waiting (held during the tutorial)
  onPending: (listener: () => void) => () => void
}
