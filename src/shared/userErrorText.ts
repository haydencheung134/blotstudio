// UI-8 (Prompt 170, spec Rev 272 amendment) - error text shown to the user. One helper strips the technical prefixes an error picks up on its way to the
// screen (Electron's `Error invoking remote method 'channel': Error: ...`, a leading `Error:` / `TypeError:` / `ViewOnlyError:` ...), and one builds the
// failure sentence: `Could not <action>: <cause>.` or, with no known cause, `Could not <action>.` Pure (renderer and main can both use it).

const REMOTE_PREFIX = /^Error invoking remote method '[^']*':\s*/i
const ERROR_NAME_PREFIX = /^(?:[A-Z][A-Za-z]*)?Error:\s*/

// The plain cause of an error, or null when there is none worth showing.
export function userErrorText(error: unknown): string | null {
  let text = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  text = text.trim()
  for (let i = 0; i < 4; i++) {
    const next = text.replace(REMOTE_PREFIX, '').replace(ERROR_NAME_PREFIX, '').trim()
    if (next === text) break
    text = next
  }
  return text === '' ? null : text
}

// `Could not move the crop: the file is missing.` / `Could not move the crop.` (the cause keeps its own wording; one final full stop).
export function failureMessage(action: string, error?: unknown): string {
  const cause = error === undefined ? null : userErrorText(error)
  if (!cause) return `Could not ${action}.`
  const trimmed = cause.replace(/[.\s]+$/, '')
  return `Could not ${action}: ${lowerFirst(trimmed)}.`
}

// `The file is missing` -> `the file is missing`, but a name or an acronym (`BlotStudio ...`, `SHA-256 ...`, `"Figure 1" ...`) keeps its capital.
function lowerFirst(text: string): string {
  const first = text.split(/\s/, 1)[0]
  if (first.length > 1 && (first === first.toUpperCase() || /[A-Z]/.test(first.slice(1)))) return text
  if (/^(BlotStudio|My|Gallery|Recycle|Figure|Quantify|Windows|macOS|Linux)\b/.test(text)) return text
  return text.charAt(0).toLowerCase() + text.slice(1)
}
