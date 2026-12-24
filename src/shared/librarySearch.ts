// §7.1.10 — the pure core of the advanced (library-wide) search: query parsing, Greek folding,
// LIKE escaping, per-field matching, field-weight + matchTier ranking, and the snippet/highlight.
// No DB, no Electron: the main-process query gathers candidate rows with SQL and feeds each one's
// fields through `matchFields`; this module decides whether it is a result and how it ranks.
import { matchTier } from '../renderer/src/components/filesystem/entrySearch'
import { greekLettersToNames, substituteGreek } from './greekSubstitution'

export const SNIPPET_CONTEXT = 30

// A searchable value of one candidate. `weight`: name/title/entry/protein 3, filename/tags/group 2,
// notes/cell text/MW 1. `unitWords` (numeric MW fields): a query word equal to one of these (`kda`)
// is satisfied by this field being present, so `45 kda` finds an expected MW of 45.
export interface SearchField {
  label: string
  weight: number
  value: string
  unitWords?: readonly string[]
}

export interface FieldMatchResult {
  weight: number
  tier: 0 | 1 | 2 | 3
  fieldIndex: number
  matchedField: string
  snippet: string
  highlight: [start: number, end: number]
}

// Trim, split on whitespace; every word must match (each in any field).
export function parseQuery(raw: string): string[] {
  return raw.trim().split(/\s+/).filter((word) => word.length > 0)
}

// Comparison form: lower-case, Greek letters as their Latin names (`α-Tubulin` -> `alpha-tubulin`).
export function foldForSearch(text: string): string {
  return greekLettersToNames(text).toLowerCase()
}

// `%`, `_` and `\` are literal in a search, never wildcards (SQL: LIKE ? ESCAPE '\').
export function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (character) => `\\${character}`)
}

// The spellings of one word a SQL LIKE must try so a Greek-blind LIKE still finds the candidate:
// as typed, with Greek names turned into letters (`alpha` -> `α`) and with letters turned into names.
// A superset filter only — the exact decision is `matchFields`.
export function sqlWordVariants(word: string): string[] {
  const lower = word.toLowerCase()
  const asLetters = lower.replace(/[a-z]+/g, (token) => {
    const converted = substituteGreek(`\\${token}`)
    return converted === `\\${token}` ? token : converted
  })
  return [...new Set([lower, asLetters, foldForSearch(word)])]
}

// Folded text plus, for each folded UTF-16 unit, the span of the original character it came from, so a
// hit found in the folded text can be highlighted in the text the user actually sees.
function foldWithMap(text: string): { folded: string; starts: number[]; ends: number[] } {
  let folded = ''
  const starts: number[] = []
  const ends: number[] = []
  let index = 0
  for (const character of text) {
    const piece = greekLettersToNames(character).toLowerCase()
    for (let unit = 0; unit < piece.length; unit++) {
      starts.push(index)
      ends.push(index + character.length)
    }
    folded += piece
    index += character.length
  }
  return { folded, starts, ends }
}

interface Candidate {
  weight: number
  tier: 0 | 1 | 2 | 3
  fieldIndex: number
  range: [number, number] | null
}

function better(a: Candidate, b: Candidate | null): boolean {
  if (b === null) return true
  return a.weight > b.weight || (a.weight === b.weight && a.tier < b.tier)
}

export function buildSnippet(value: string, range: [number, number] | null): { snippet: string; highlight: [number, number] } {
  const flat = value.replace(/\s/g, ' ') // 1:1, keeps every index valid
  if (range === null) return { snippet: flat.slice(0, SNIPPET_CONTEXT * 2), highlight: [0, 0] }
  const from = Math.max(0, range[0] - SNIPPET_CONTEXT)
  const to = Math.min(flat.length, range[1] + SNIPPET_CONTEXT)
  const prefix = from > 0 ? '…' : ''
  const snippet = prefix + flat.slice(from, to) + (to < flat.length ? '…' : '')
  const offset = prefix.length - from
  return { snippet, highlight: [range[0] + offset, range[1] + offset] }
}

// Every word must be found, each in any field. Returns the best-scoring hit (field weight, then
// matchTier) for ranking and for the `matched in <field>` snippet, or null when a word is missing.
export function matchFields(fields: readonly SearchField[], words: readonly string[]): FieldMatchResult | null {
  if (words.length === 0) return null
  const folds = fields.map((field) => (field.value.length > 0 ? foldWithMap(field.value) : null))
  let best: Candidate | null = null
  for (const word of words) {
    const foldedWord = foldForSearch(word)
    const unitWord = word.toLowerCase()
    let bestForWord: Candidate | null = null
    for (let fieldIndex = 0; fieldIndex < fields.length; fieldIndex++) {
      const field = fields[fieldIndex]
      const fold = folds[fieldIndex]
      if (!fold || foldedWord.length === 0) continue
      const at = fold.folded.indexOf(foldedWord)
      if (at >= 0) {
        const tier = matchTier(fold.folded, foldedWord) ?? 2
        const candidate: Candidate = { weight: field.weight, tier, fieldIndex, range: [fold.starts[at], fold.ends[at + foldedWord.length - 1]] }
        if (better(candidate, bestForWord)) bestForWord = candidate
      } else if (field.unitWords?.includes(unitWord)) {
        const candidate: Candidate = { weight: field.weight, tier: 3, fieldIndex, range: null }
        if (better(candidate, bestForWord)) bestForWord = candidate
      }
    }
    if (bestForWord === null) return null
    if (better(bestForWord, best)) best = bestForWord
  }
  if (best === null) return null
  const field = fields[best.fieldIndex]
  const { snippet, highlight } = buildSnippet(field.value, best.range)
  return { weight: best.weight, tier: best.tier, fieldIndex: best.fieldIndex, matchedField: field.label, snippet, highlight }
}

// Higher weight first, then lower matchTier, then name.
export function compareRanked(
  a: { weight: number; tier: number; title: string },
  b: { weight: number; tier: number; title: string }
): number {
  return b.weight - a.weight || a.tier - b.tier || a.title.localeCompare(b.title, undefined, { sensitivity: 'base' })
}
