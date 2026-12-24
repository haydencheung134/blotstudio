// §10.8's exact algorithm. Trigger point: the cell editor's commit (blur / plain Enter), never on
// every keystroke (so `\a` isn't replaced before the user finishes typing `\alpha`). Also re-run
// at render time (§10.1.1's draw-loop pseudocode calls it on cell.text_value again) — idempotent
// on an already-substituted string, and a defensive pass for any text_value that reached the DB
// through some other path without going through the commit trigger.

import { shiftRangesAcrossEdit, type ShiftOptions } from './verticalScriptRanges'

const GREEK_MAP: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε',
  zeta: 'ζ', eta: 'η', theta: 'θ', iota: 'ι', kappa: 'κ',
  lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', omicron: 'ο',
  pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', upsilon: 'υ',
  phi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Alpha: 'Α', Beta: 'Β', Gamma: 'Γ', Delta: 'Δ', Epsilon: 'Ε',
  Zeta: 'Ζ', Eta: 'Η', Theta: 'Θ', Iota: 'Ι', Kappa: 'Κ',
  Lambda: 'Λ', Mu: 'Μ', Nu: 'Ν', Xi: 'Ξ', Omicron: 'Ο',
  Pi: 'Π', Rho: 'Ρ', Sigma: 'Σ', Tau: 'Τ', Upsilon: 'Υ',
  Phi: 'Φ', Chi: 'Χ', Psi: 'Ψ', Omega: 'Ω'
}

// §8.3.10 — comparison form for text suggestions: Greek letters become their Latin names
// (`α-tubulin` -> `alpha-tubulin`) so `alpha-tub` finds `α-tubulin` and vice versa. Reuses the one
// GREEK_MAP above (reversed), so the app has a single Greek table. Not a substitution: the text
// the user sees and stores is never changed by this.
const GREEK_NAME_BY_LETTER: Record<string, string> = Object.fromEntries(Object.entries(GREEK_MAP).map(([name, letter]) => [letter, name.toLowerCase()]))

export function greekLettersToNames(text: string): string {
  let result = ''
  for (const character of text) result += GREEK_NAME_BY_LETTER[character] ?? character
  return result
}

export function substituteGreek(text: string): string {
  return text.replace(/\\([A-Za-z]+)/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(GREEK_MAP, name) ? GREEK_MAP[name] : match
  )
}

// §10.7.3.1 — commit-time Greek substitution also changes text length, so `editingScriptRanges`
// has to be shifted through the exact same primitive (shiftRangesAcrossEdit) substitution uses,
// not a separate one. Matches are collected once via matchAll (not .replace) since this needs each
// match's own exact position, not just its replacement text; processed RIGHT-TO-LEFT (highest
// match.index first) so every earlier (lower-index) match's own position in `text` is still valid
// when its turn comes — no running offset/delta bookkeeping needed, unlike a left-to-right pass.
// §10.7.11 — generic over the range type and given the same ShiftOptions, so the style ranges go through the identical
// substitution (call it once per list; the resulting text is the same).
export function substituteGreekWithRanges<T extends { start: number; end: number }>(
  text: string,
  ranges: T[],
  options: ShiftOptions = {}
): { text: string; ranges: T[] } {
  const matches = Array.from(text.matchAll(/\\([A-Za-z]+)/g))
  let resultText = text
  let resultRanges = ranges
  for (let i = matches.length - 1; i >= 0; i--) {
    const match = matches[i]
    const name = match[1]
    if (!Object.prototype.hasOwnProperty.call(GREEK_MAP, name)) continue // left as literal text, unchanged — same existing rule
    const replacement = GREEK_MAP[name]
    const matchIndex = match.index as number
    const oldSegment = resultText
    const newSegment = oldSegment.slice(0, matchIndex) + replacement + oldSegment.slice(matchIndex + match[0].length)
    resultRanges = shiftRangesAcrossEdit(resultRanges, oldSegment, newSegment, options)
    resultText = newSegment
  }
  return { text: resultText, ranges: resultRanges }
}
