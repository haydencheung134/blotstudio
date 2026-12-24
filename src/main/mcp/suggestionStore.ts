// Prompt 266 (spec Rev 323 SG-2, SG-6) - the file of waiting suggested changes of one library: `<userData>/ai-suggestions/<library key>.json` (DEFAULT), never inside the library
// (AI-7: the server never writes the library). Shared by the MCP server (suggest_changes appends) and the app (Accept / Reject remove), each through updateSuggestions
// (Prompt 271, B-11: re-read and merged under a lock file). Written as a temp file then renamed,
// so a reader never sees half a file; a missing or broken file reads as no suggestions. The library key is the figure pictures' (pictureFiles.libraryKey).
import fs from 'node:fs'
import path from 'node:path'
import { libraryKey } from '../aiFigurePictures/pictureFiles'
import { AI_SUGGESTIONS_DIR, STORED_SUGGESTION_KINDS, type AnyStoredSuggestion, type SuggestionsFile } from '../../shared/aiSuggestionTypes'

export function suggestionsFilePath(userData: string, libraryRoot: string): string {
  return path.join(userData, AI_SUGGESTIONS_DIR, `${libraryKey(libraryRoot)}.json`)
}

function isStored(v: unknown): v is AnyStoredSuggestion {
  const o = v as Record<string, unknown> | null
  return (
    !!o &&
    typeof o === 'object' &&
    typeof o['id'] === 'string' &&
    STORED_SUGGESTION_KINDS.includes(o['kind'] as string) && // Prompt 306: and `new_figure`
    (typeof o['targetId'] === 'string' || o['targetId'] === null) &&
    typeof o['targetKind'] === 'string' &&
    typeof o['reason'] === 'string' &&
    typeof o['createdAt'] === 'string'
  )
}

export function readSuggestions(userData: string, libraryRoot: string): AnyStoredSuggestion[] {
  try {
    const text = fs.readFileSync(suggestionsFilePath(userData, libraryRoot), 'utf8')
    const v = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text) as Partial<SuggestionsFile> | null
    return Array.isArray(v?.suggestions) ? v.suggestions.filter(isStored) : []
  } catch {
    return []
  }
}

// ---------------------------------------------------------------- Prompt 271 (B-11): one writer at a time
// The app (Accept / Reject / dropped rows) and the server (suggest_changes) both rewrite the file. Every write re-reads the file and merges just before writing, under a
// short lock file beside it (`<file>.lock`, created exclusive, removed after; DEFAULT). A lock older than LOCK_STALE_MS (a writer that died) is taken over.
export const LOCK_STALE_MS = 10_000
const LOCK_GIVE_UP_MS = 15_000 // never reached while the stale take-over works; a safety net so a call cannot hang
export const MSG_SUGGESTIONS_BUSY = 'The suggestions file is busy; please try again.'

const pause = (ms: number): void => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

function takeLock(lock: string): number {
  const started = Date.now()
  for (let attempt = 0; ; attempt++) {
    try {
      const fd = fs.openSync(lock, 'wx')
      fs.writeSync(fd, `${process.pid} ${new Date().toISOString()}\n`)
      return fd
    } catch (error) {
      // EEXIST: another writer holds it; Windows says EPERM / EACCES / EBUSY while the previous lock file is still being deleted
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'EEXIST' && code !== 'EPERM' && code !== 'EACCES' && code !== 'EBUSY') throw error
    }
    let stale = false
    try {
      stale = Date.now() - fs.statSync(lock).mtimeMs > LOCK_STALE_MS
    } catch {
      // it went away meanwhile (released or taken over): try again after the pause
    }
    if (stale) {
      // stale: move it aside (only one taker wins the rename), then try again
      try {
        const aside = `${lock}.stale.${process.pid}.${Date.now()}`
        fs.renameSync(lock, aside)
        fs.rmSync(aside, { force: true })
      } catch {
        // another writer took it over first
      }
      continue
    }
    if (Date.now() - started > LOCK_GIVE_UP_MS) throw new Error(MSG_SUGGESTIONS_BUSY)
    pause(Math.min(50, 2 + attempt * 2) + Math.random() * 5)
  }
}

// read the file fresh under the lock, let `change` make the new list from it, write that (or nothing when `change` returns null). `change` may throw: nothing is written.
export function updateSuggestions<T>(userData: string, libraryRoot: string, change: (current: AnyStoredSuggestion[]) => { next: AnyStoredSuggestion[] | null; result: T }): T {
  const file = suggestionsFilePath(userData, libraryRoot)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const lock = `${file}.lock`
  const fd = takeLock(lock)
  try {
    const { next, result } = change(readSuggestions(userData, libraryRoot))
    if (next !== null) writeSuggestions(userData, libraryRoot, next)
    return result
  } finally {
    fs.closeSync(fd)
    fs.rmSync(lock, { force: true })
  }
}

// the whole list (temp file, then rename); an empty list removes the file. Call it through updateSuggestions (the lock); never alone.
export function writeSuggestions(userData: string, libraryRoot: string, suggestions: readonly AnyStoredSuggestion[]): void {
  const file = suggestionsFilePath(userData, libraryRoot)
  if (suggestions.length === 0) {
    fs.rmSync(file, { force: true })
    return
  }
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`
  const body: SuggestionsFile = { format: 1, suggestions: [...suggestions] }
  fs.writeFileSync(temp, JSON.stringify(body, null, 1), 'utf8')
  try {
    // Windows: a reader holding the file open for a moment can make the rename fail (EPERM / EBUSY); try a few times
    for (let attempt = 0; ; attempt++) {
      try {
        fs.renameSync(temp, file)
        break
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (attempt >= 20 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw error
        pause(10)
      }
    }
  } catch (error) {
    fs.rmSync(temp, { force: true })
    throw error
  }
}
