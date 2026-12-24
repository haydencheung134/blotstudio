// §8.3.8.1 — pure helpers behind the one shared tag input (crop card, New Panel form, tag editor).
// No DOM, no IPC: unit-checked by scripts/verify-tag-input.ts.

export const TAG_NAME_MAX_LENGTH = 40
export const MAX_TAG_SUGGESTIONS = 10

// Trim, collapse internal whitespace runs, limit to 40 characters (truncated, never rejected).
export function normaliseTagName(text: string): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, TAG_NAME_MAX_LENGTH).trim()
}

// Pasted text containing commas or newlines becomes several tags: each normalised, empties dropped,
// case-insensitive duplicates within the paste removed (first spelling kept).
export function splitPastedTags(text: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const piece of text.split(/[,\n\r]+/)) {
    const name = normaliseTagName(piece)
    const key = name.toLowerCase()
    if (name === '' || seen.has(key)) continue
    seen.add(key)
    out.push(name)
  }
  return out
}

export function hasPasteSeparator(text: string): boolean {
  return /[,\n\r]/.test(text)
}

export function sameTag(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase()
}

// Escapes LIKE wildcards so typed `%` / `_` match literally (use with `ESCAPE '\'`).
export function escapeLikePattern(text: string): string {
  return text.replace(/[\\%_]/g, (character) => `\\${character}`)
}

// Prefix matches first, then other substring matches (each group alphabetical, case-insensitive),
// excluding tags the item already has, capped at MAX_TAG_SUGGESTIONS. An exact (case-insensitive)
// match is just the first prefix match.
export function orderTagSuggestions<T extends { name: string }>(rows: readonly T[], query: string, excludedNames: readonly string[]): T[] {
  const needle = normaliseTagName(query).toLowerCase()
  if (needle === '') return []
  const excluded = new Set(excludedNames.map((name) => name.toLowerCase()))
  const matching = rows.filter((row) => {
    const lower = row.name.toLowerCase()
    return lower.includes(needle) && !excluded.has(lower)
  })
  const byName = (a: T, b: T): number => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
  const prefix = matching.filter((row) => row.name.toLowerCase().startsWith(needle)).sort(byName)
  const rest = matching.filter((row) => !row.name.toLowerCase().startsWith(needle)).sort(byName)
  return [...prefix, ...rest].slice(0, MAX_TAG_SUGGESTIONS)
}

// The existing tag's spelling wins over the typed casing.
export function resolveTagSpelling(typed: string, knownNames: readonly string[]): string {
  const name = normaliseTagName(typed)
  return knownNames.find((known) => sameTag(known, name)) ?? name
}
