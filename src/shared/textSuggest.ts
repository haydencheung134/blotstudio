// §8.3.10 — the pure matching / ranking / completion logic behind the shared SuggestInput (protein
// names, entry names, figure and image-set titles). No DOM, no IPC: everything runs locally on every
// keystroke against a corpus fetched once, and is unit-checked by scripts/verify-text-suggest.ts.

import { greekLettersToNames } from './greekSubstitution'

export const MAX_TEXT_SUGGESTIONS = 6

export interface CorpusEntry {
  text: string
  // Distinct items using exactly this string.
  count: number
  // Most recent last_edited_at (created_at for titles); '' for starter entries.
  lastUsedAt: string
}

// §8.3.10 (rev 205) — where a candidate comes from, in ranking order: the library's own names, then the tag names in use in
// the library, then the built-in starter list.
// `cropProtein` (rev 209, the `cellText` kind only) sits between the library tier (the strings used in figure cells) and the tags.
export type CandidateSource = 'library' | 'cropProtein' | 'tag' | 'starter'
const SOURCE_RANK: Record<CandidateSource, number> = { library: 0, cropProtein: 1, tag: 2, starter: 3 }

export interface TextCandidate extends CorpusEntry {
  source: CandidateSource
  // 1 = the candidate's FIRST word starts with the current word; 2 = a later word does.
  tier: 1 | 2
  // Index of the first candidate word that starts with the current word.
  matchedWordIndex: number
}

export interface WordSpan {
  start: number
  end: number
  word: string
}

// Words split on whitespace and commas; separators are whatever lies between consecutive spans.
export function splitWords(text: string): WordSpan[] {
  const spans: WordSpan[] = []
  for (const match of text.matchAll(/[^\s,]+/g)) {
    const start = match.index ?? 0
    spans.push({ start, end: start + match[0].length, word: match[0] })
  }
  return spans
}

// The word containing the caret (a caret directly after a word still belongs to it). null when the
// caret sits in whitespace / a separator / an empty field: there is nothing to complete.
export function currentWordAt(value: string, caret: number): (WordSpan & { index: number }) | null {
  const spans = splitWords(value)
  for (let index = 0; index < spans.length; index++) {
    const span = spans[index]
    if (caret >= span.start && caret <= span.end) return { ...span, index }
  }
  return null
}

// Comparison form: case-insensitive, Greek letters folded to their Latin names.
export function normaliseForMatch(text: string): string {
  return greekLettersToNames(text.toLowerCase())
}

// Candidate-word prefix length (in the candidate's own characters) that covers `typedLength`
// normalised characters — Greek folding can make the two differ in length (`α` is `alpha`).
function coveredPrefixLength(candidateWord: string, typedNormalisedLength: number): number {
  for (let length = 0; length <= candidateWord.length; length++) {
    if (normaliseForMatch(candidateWord.slice(0, length)).length >= typedNormalisedLength) return length
  }
  return candidateWord.length
}

export function rankCandidates(
  value: string,
  caret: number,
  library: readonly CorpusEntry[],
  starter: readonly string[] = [],
  limit: number = MAX_TEXT_SUGGESTIONS,
  // §8.3.10 (rev 205): tag names in use in the library; `count` = the number of items using the tag.
  tags: readonly CorpusEntry[] = [],
  // §8.3.10 rev 209: crop protein names, offered by the `cellText` kind between the library strings and the tags.
  cropProteins: readonly CorpusEntry[] = []
): TextCandidate[] {
  const current = currentWordAt(value, caret)
  if (!current) return []
  const needle = normaliseForMatch(current.word)
  const seen = new Set<string>()
  const pool: Array<CorpusEntry & { source: CandidateSource }> = []
  for (const entry of library) {
    if (entry.text === '' || seen.has(normaliseForMatch(entry.text))) continue
    seen.add(normaliseForMatch(entry.text))
    pool.push({ ...entry, source: 'library' })
  }
  for (const entry of cropProteins) {
    if (entry.text === '' || seen.has(normaliseForMatch(entry.text))) continue // already a figure string: that entry wins
    seen.add(normaliseForMatch(entry.text))
    pool.push({ ...entry, source: 'cropProtein' })
  }
  for (const entry of tags) {
    if (entry.text === '' || seen.has(normaliseForMatch(entry.text))) continue // the same text as a library name: one candidate
    seen.add(normaliseForMatch(entry.text))
    pool.push({ ...entry, source: 'tag' })
  }
  for (const text of starter) {
    if (seen.has(normaliseForMatch(text))) continue // already in the library (or a tag): that entry wins
    seen.add(normaliseForMatch(text))
    pool.push({ text, count: 0, lastUsedAt: '', source: 'starter' })
  }

  const matches: TextCandidate[] = []
  for (const entry of pool) {
    if (entry.text === value) continue // the field's own current value is never offered back
    const words = splitWords(entry.text)
    const matchedWordIndex = words.findIndex((span) => normaliseForMatch(span.word).startsWith(needle))
    if (matchedWordIndex < 0) continue
    matches.push({ ...entry, tier: matchedWordIndex === 0 ? 1 : 2, matchedWordIndex })
  }
  matches.sort(
    (a, b) =>
      a.tier - b.tier ||
      SOURCE_RANK[a.source] - SOURCE_RANK[b.source] ||
      b.count - a.count ||
      (a.lastUsedAt < b.lastUsedAt ? 1 : a.lastUsedAt > b.lastUsedAt ? -1 : 0) ||
      a.text.localeCompare(b.text, undefined, { sensitivity: 'base' })
  )
  return matches.slice(0, limit)
}

// A chain of word-by-word accepts: remembers which candidate is being consumed and where, so the
// ghost keeps showing "whatever remains" after the current word has been completed (it is then an
// empty word, which fresh matching could not continue).
export interface CompletionChain {
  candidate: TextCandidate
  // Index of the next candidate word to offer.
  nextWordIndex: number
  // The text this chain has appended to the field so far (the chain is valid only while the field
  // still ends with it).
  appended: string
}

export interface Ghost {
  text: string
  candidate: TextCandidate
  chain: CompletionChain | null
}

function chainIsValid(value: string, caret: number, chain: CompletionChain | null): chain is CompletionChain {
  if (!chain || caret !== value.length || !value.endsWith(chain.appended)) return false
  return chain.nextWordIndex < splitWords(chain.candidate.text).length
}

// The ghost for the field as it stands. Only drawn with the caret at the END of the input.
export function computeGhost(value: string, caret: number, ranked: readonly TextCandidate[], chain: CompletionChain | null): Ghost | null {
  if (caret !== value.length) return null
  if (chainIsValid(value, caret, chain)) {
    const words = splitWords(chain.candidate.text)
    return { text: chain.candidate.text.slice(words[chain.nextWordIndex].start), candidate: chain.candidate, chain }
  }
  const top = ranked[0]
  const current = currentWordAt(value, caret)
  if (!top || !current) return null
  const matched = splitWords(top.text)[top.matchedWordIndex]
  const covered = coveredPrefixLength(matched.word, normaliseForMatch(current.word).length)
  const text = top.text.slice(matched.start + covered)
  return text === '' ? null : { text, candidate: top, chain: null }
}

export interface Acceptance {
  value: string
  caret: number
  chain: CompletionChain | null
}

// A dropdown pick / Enter on a highlighted row: replace the current partial word with the
// candidate from its matched word onward, keeping everything typed before it (and any text after
// the current word).
export function acceptWholeCandidate(value: string, caret: number, candidate: TextCandidate): Acceptance {
  const current = currentWordAt(value, caret)
  const start = current ? current.start : value.length
  const end = current ? current.end : value.length
  const matched = splitWords(candidate.text)[candidate.matchedWordIndex]
  const inserted = candidate.text.slice(matched.start)
  const nextValue = value.slice(0, start) + inserted + value.slice(end)
  return { value: nextValue, caret: start + inserted.length, chain: null }
}

// Splits a candidate for display with the matched word emphasised.
export function splitForHighlight(candidate: TextCandidate): { before: string; matched: string; after: string } {
  const matched = splitWords(candidate.text)[candidate.matchedWordIndex]
  return { before: candidate.text.slice(0, matched.start), matched: matched.word, after: candidate.text.slice(matched.end) }
}

// §8.3.10 (rev 203) — the `channelTitle` corpus is the union of two library sources (existing channel titles and crop
// protein names). Entries that are the same text ignoring case merge: counts add, the latest use wins, and the first
// spelling is kept. Ranking (library before starter, frequency, recency) stays in rankCandidates.
export function mergeCorpusEntries(...lists: ReadonlyArray<readonly CorpusEntry[]>): CorpusEntry[] {
  const merged = new Map<string, CorpusEntry>()
  for (const list of lists) {
    for (const entry of list) {
      const key = normaliseForMatch(entry.text)
      const existing = merged.get(key)
      if (!existing) merged.set(key, { ...entry })
      else merged.set(key, { text: existing.text, count: existing.count + entry.count, lastUsedAt: existing.lastUsedAt >= entry.lastUsedAt ? existing.lastUsedAt : entry.lastUsedAt })
    }
  }
  return [...merged.values()]
}

// §8.3.10 rev 209 — which figure-cell strings feed the `cellText` corpus: trimmed, non-empty, a SINGLE line, at most 80 characters.
export const CELL_TEXT_MAX_LENGTH = 80
export function isCellTextCandidate(text: string): boolean {
  const trimmed = text.trim()
  return trimmed.length > 0 && trimmed.length <= CELL_TEXT_MAX_LENGTH && !/[\r\n]/.test(trimmed)
}

// §8.3.10 (rev 236) — ONE accept rule on every text surface, decided here so the figure-cell surfaces and SuggestInput cannot drift apart:
// a plain `Tab` with a suggestion visible (the ghost, or a highlighted dropdown row) accepts the WHOLE suggestion and stays in the field
// ('accept-whole'); `Tab` with nothing to accept, `Shift+Tab`, `Right-arrow` and every other key are 'none' (the host handles them as it
// always did: Tab commits and moves on). `hasGhost` already means "a ghost/suggestion is showing with the caret where one is allowed"
// (caret at the end, no highlighted range, prediction enabled for the surface), so the caret / range / Settings rules stay with the surfaces.
export interface SuggestKeyState {
  hasGhost: boolean
  highlightedRow: boolean
  enabled?: boolean
}

export function suggestKeyAction(
  event: { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; shiftKey?: boolean },
  state: SuggestKeyState
): 'accept-whole' | 'none' {
  if (state.enabled === false) return 'none'
  if (event.key !== 'Tab' || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return 'none'
  return state.hasGhost || state.highlightedRow ? 'accept-whole' : 'none'
}

// §10.7.1 / §8.3.10 rev 209 — `Esc` dismisses an open suggestion first; with none showing it is not intercepted (it cancels the edit as
// before). Arrows are never used for the dropdown.
export function cellEscapeDismisses(event: { key: string }, suggestionShowing: boolean): boolean {
  return suggestionShowing && event.key === 'Escape'
}
