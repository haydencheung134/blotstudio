// §8.3.10 — checks for the pure text-suggestion helpers. Plain node, no DB/Electron.
import { COMMON_PROTEIN_NAMES } from '../src/shared/commonProteinNames'
import { isPredictionEnabled, resetPredictionSettingsForTests, setMasterPredictionEnabled, setPredictionKindEnabled } from '../src/renderer/src/state/predictionSettings'
import {
  cellEscapeDismisses,
  suggestKeyAction,
  isCellTextCandidate,
  MAX_TEXT_SUGGESTIONS,
  acceptWholeCandidate,
  mergeCorpusEntries,
  computeGhost,
  currentWordAt,
  normaliseForMatch,
  rankCandidates,
  splitWords,
  type CorpusEntry
} from '../src/shared/textSuggest'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const entry = (text: string, count: number, lastUsedAt: string): CorpusEntry => ({ text, count, lastUsedAt })
const texts = (list: readonly { text: string }[]): string[] => list.map((c) => c.text)

// --- words -------------------------------------------------------------------------------------
assert(JSON.stringify(splitWords('a b,c  d').map((s) => s.word)) === '["a","b","c","d"]', 'split on whitespace and commas')
assert(currentWordAt('20260830 Bio', 12)?.word === 'Bio', 'caret at end is in the last word')
assert(currentWordAt('20260830 Bio', 4)?.word === '20260830', 'caret mid-word is in that word')
assert(currentWordAt('abc ', 4) === null, 'caret after a separator has no current word')
assert(currentWordAt('', 0) === null, 'empty field has no current word')

// --- word-level match ---------------------------------------------------------------------------
const library = [entry('20260820 Biotin, 600 LT', 1, '2026-08-20')]
const found = rankCandidates('20260830 Bio', 12, library)
assert(texts(found).join() === '20260820 Biotin, 600 LT', 'a later word matches although the date prefix differs')
assert(found[0].tier === 2 && found[0].matchedWordIndex === 1, 'matched on the second word -> tier 2')

// --- tiering -------------------------------------------------------------------------------------
const tiered = rankCandidates('bio', 3, [entry('Total Biotin', 9, '2026-09-01'), entry('Biotin 2', 1, '2026-01-01')])
assert(texts(tiered).join() === 'Biotin 2,Total Biotin', 'tier 1 (first word) before tier 2 (later word), even with lower frequency')

// --- library over starter, frequency then recency then alphabetical -------------------------------
const mixed = rankCandidates('gap', 3, [entry('GAP-43', 1, '2026-01-01')], ['GAPDH'])
assert(texts(mixed).join() === 'GAP-43,GAPDH', 'library before starter within the same tier')
assert(mixed[1].source === 'starter', 'starter entries are flagged')
const order = rankCandidates(
  'p',
  1,
  [entry('p-b', 2, '2026-01-01'), entry('p-a', 2, '2026-01-01'), entry('p-old', 3, '2025-01-01'), entry('p-new', 2, '2026-06-01'), entry('p-low', 1, '2026-12-01')]
)
assert(texts(order).join() === 'p-old,p-new,p-a,p-b,p-low', `frequency, then recency, then alphabetical: ${texts(order)}`)
assert(texts(rankCandidates('gapdh', 5, [entry('GAPDH', 1, 'x')], ['GAPDH'])).join() === 'GAPDH', 'a starter entry already in the library is not repeated')

// --- own value excluded, case-insensitive match --------------------------------------------------
assert(rankCandidates('GAPDH', 5, [entry('GAPDH', 3, 'x')]).length === 0, "the field's own current value is never offered back")
assert(texts(rankCandidates('gapdh', 5, [entry('GAPDH', 3, 'x')])).join() === 'GAPDH', 'matching is case-insensitive')

// --- Greek normalisation -------------------------------------------------------------------------
assert(normaliseForMatch('α-Tubulin') === 'alpha-tubulin', 'Greek letters fold to their Latin names')
assert(texts(rankCandidates('alpha-tub', 9, [entry('α-tubulin', 1, 'x')])).join() === 'α-tubulin', '`alpha-tub` finds `α-tubulin`')
assert(texts(rankCandidates('α-tub', 5, [entry('alpha-tubulin', 1, 'x')])).join() === 'alpha-tubulin', 'and the other way round')

// --- ghost + whole accept (§8.3.10 rev 236: ONE accept rule; no word-by-word accept) -----------------------------------
const biotin = entry('20260820 Biotin, 600 LT', 1, 'x')
let value = '20260830 Bio'
const ranked = rankCandidates(value, value.length, [biotin])
const ghost = computeGhost(value, value.length, ranked, null)
assert(ghost?.text === 'tin, 600 LT', `ghost is the rest of the word and the remaining words: ${ghost?.text}`)
const first = acceptWholeCandidate(value, value.length, ghost!.candidate)
assert(first.value === '20260830 Biotin, 600 LT' && first.caret === first.value.length && first.chain === null, `one accept takes the WHOLE suggestion: "${first.value}"`)
value = first.value
assert(computeGhost(value, value.length, rankCandidates(value, value.length, [biotin]), first.chain) === null, 'after accepting there is no ghost, so the next Tab reaches the host')
assert(suggestKeyAction({ key: 'Tab' }, { hasGhost: computeGhost(value, value.length, rankCandidates(value, value.length, [biotin]), null) !== null, highlightedRow: false }) === 'none', 'accept-whole then Tab falls through')
// A stale chain stops applying when the user types something else.
assert(computeGhost('20260830 Biotin, X', 18, [], { candidate: biotin.text ? ranked[0] : ranked[0], nextWordIndex: 2, appended: '600 ' }) === null, 'a diverging edit drops the chain')

// Casing replacement: typing `gapdh` and accepting yields the candidate's own casing.
{
  const r = rankCandidates('gapdh', 5, [], ['GAPDH'])
  const g = computeGhost('gapdh', 5, r, null)
  assert(g === null, 'nothing left to ghost when the word is already fully typed')
  const r2 = rankCandidates('gap', 3, [], ['GAPDH'])
  const g2 = computeGhost('gap', 3, r2, null)
  assert(g2?.text === 'DH', 'ghost is the remainder of the word')
  assert(acceptWholeCandidate('gap', 3, g2!.candidate).value === 'GAPDH', "accepting replaces the partial word with the candidate's own casing")
}
assert(computeGhost('GAP', 2, rankCandidates('GAP', 2, [], ['GAPDH']), null) === null, 'no ghost unless the caret is at the end')

// --- whole-candidate accept keeps what came before the matched word -------------------------------
const whole = acceptWholeCandidate('20260830 Bio', 12, rankCandidates('20260830 Bio', 12, [biotin])[0])
assert(whole.value === '20260830 Biotin, 600 LT' && whole.caret === whole.value.length, `whole accept: "${whole.value}"`)
const wholeFirst = acceptWholeCandidate('gap', 3, rankCandidates('gap', 3, [], ['GAPDH'])[0])
assert(wholeFirst.value === 'GAPDH', 'whole accept on a first-word match replaces the partial word')

// --- cap ----------------------------------------------------------------------------------------
const many = Array.from({ length: 20 }, (_, i) => entry(`tag${String(i).padStart(2, '0')}`, 1, '2026-01-01'))
assert(rankCandidates('tag', 3, many).length === MAX_TEXT_SUGGESTIONS, 'list capped at 6')

// --- starter list sanity ---------------------------------------------------------------------------
assert(COMMON_PROTEIN_NAMES.length >= 100 && COMMON_PROTEIN_NAMES.length <= 150, `starter list size ${COMMON_PROTEIN_NAMES.length}`)
assert(new Set(COMMON_PROTEIN_NAMES.map((name) => normaliseForMatch(name))).size === COMMON_PROTEIN_NAMES.length, 'starter list has no duplicates')
assert(texts(rankCandidates('GAP', 3, [], COMMON_PROTEIN_NAMES))[0] === 'GAPDH', 'GAP finds GAPDH from the starter list')

// --- channelTitle kind (rev 203): channel titles + crop protein names + the protein starter list -------------------------
{
  const titles = [entry('Actin', 3, '2026-08-01'), entry('anti GAPDH', 1, '2026-08-02')]
  const proteins = [entry('actin', 2, '2026-08-05'), entry('Tubulin', 4, '2026-08-03')]
  const merged = mergeCorpusEntries(titles, proteins)
  const actin = merged.find((row) => normaliseForMatch(row.text) === normaliseForMatch('actin'))
  assert(merged.length === 3 && actin && actin.text === 'Actin' && actin.count === 5 && actin.lastUsedAt === '2026-08-05', 'same text ignoring case merges: first spelling, counts add, latest use wins')
  // ranked exactly like the other kinds: library before starter, then frequency, then recency
  const ranked = texts(rankCandidates('act', 3, merged, COMMON_PROTEIN_NAMES))
  assert(ranked[0] === 'Actin', `library entry first: ${ranked}`)
  assert(!ranked.slice(1).includes('Actin'), 'a library entry is never repeated from the starter list')
  assert(texts(rankCandidates('tub', 3, merged, COMMON_PROTEIN_NAMES))[0] === 'Tubulin', 'crop protein names are candidates')
  assert(texts(rankCandidates('GAP', 3, merged, COMMON_PROTEIN_NAMES)).includes('anti GAPDH') && texts(rankCandidates('GAP', 3, [], COMMON_PROTEIN_NAMES))[0] === 'GAPDH', 'channel titles and the starter list are both offered')
}

// --- used tags (rev 205): library names, then used tags, then the starter list ---------------------------------------------
{
  const library = [entry('GAPDH loading', 1, '2026-08-01')]
  const tags = [entry('Gapped', 9, '2026-01-01'), entry('Gaps tag', 2, '2026-09-01')]
  const starter = ['GAPDH', 'Gap junction']
  const ranked = rankCandidates('gap', 3, library, starter, 10, tags)
  assert(texts(ranked).join('|') === 'GAPDH loading|Gapped|Gaps tag|Gap junction|GAPDH', `tier order library, tags, starter: ${texts(ranked)}`)
  assert(ranked.map((c) => c.source).join() === 'library,tag,tag,starter,starter', 'sources are labelled')

  // within the tag tier: frequency (items using the tag) first, then recency, then alphabetical
  const t = rankCandidates('t', 1, [], [], 10, [entry('tb', 2, '2026-01-01'), entry('ta', 5, '2026-01-01'), entry('tc', 2, '2026-06-01'), entry('td', 2, '2026-06-01')])
  assert(texts(t).join() === 'ta,tc,td,tb', `tag frequency, recency, alphabetical: ${texts(t)}`)

  // a tag with the same text as a library name (any case) collapses to ONE candidate: the library entry
  const dup = rankCandidates('act', 3, [entry('Actin', 1, '2026-01-01')], [], 10, [entry('actin', 7, '2026-09-01')])
  assert(dup.length === 1 && dup[0].source === 'library' && dup[0].text === 'Actin', `tag/library duplicate collapses to the library entry: ${JSON.stringify(dup)}`)
  // a tag that is also in the starter list: the tag wins (one candidate)
  const dup2 = rankCandidates('gapd', 4, [], ['GAPDH'], 10, [entry('gapdh', 1, '2026-01-01')])
  assert(dup2.length === 1 && dup2[0].source === 'tag', 'tag/starter duplicate collapses to the tag')
  // matching rules unchanged: a later-word match is still tier 2; a tag never matches mid-word
  const m = rankCandidates('blot', 4, [], [], 10, [entry('western blot', 1, ''), entry('immunoblot', 1, '')])
  assert(texts(m).join() === 'western blot' && m[0].tier === 2, `matching rules unchanged: ${texts(m)}`)
  // no tags passed = exactly the old behaviour
  assert(texts(rankCandidates('gap', 3, library, starter)).join() === texts(rankCandidates('gap', 3, library, starter, 6, [])).join(), 'no tags: unchanged')
}

// --- cellText kind (rev 209): figure-cell strings (library tier), crop protein names, tags, starter list ----------------------
{
  const cells = [entry('Lane 1 lysate', 3, '2026-08-01'), entry('Lane 2 lysate', 3, '2026-09-01'), entry('Lanes', 9, '2026-01-01'), entry('anti-GAPDH', 1, '2026-02-01')]
  const proteins = [entry('GAPDH', 7, '2026-05-01'), entry('Lane protein', 2, '2026-05-01')]
  const tags = [entry('lane tag', 4, '2026-04-01')]
  const ranked = rankCandidates('lan', 3, cells, ['Lane starter'], 10, tags, proteins)
  // first-word-match tier outermost, then source (figure text = library, then crop protein, then tag, then starter),
  // then frequency, then recency, then alphabetical
  assert(texts(ranked).join('|') === 'Lanes|Lane 2 lysate|Lane 1 lysate|Lane protein|lane tag|Lane starter', `cellText tiers: ${texts(ranked)}`)
  assert(ranked.map((c) => c.source).join() === 'library,library,library,cropProtein,tag,starter', 'sources are labelled')
  // frequency = the number of cells using exactly that string (9 beats 3), recency breaks a tie (2026-09 before 2026-08)
  assert(ranked[0].text === 'Lanes' && ranked[1].text === 'Lane 2 lysate', 'frequency by cell count, then recency')
  // a crop protein name equal to a figure string collapses to the figure string; a tag equal to either collapses too
  const dup = rankCandidates('gap', 3, [entry('GAPDH', 1, '2026-01-01')], [], 10, [entry('gapdh', 5, '2026-09-01')], [entry('Gapdh', 7, '2026-09-01')])
  assert(dup.length === 1 && dup[0].source === 'library', `one candidate, the figure string: ${JSON.stringify(dup)}`)
  // Greek folding and word-level matching are unchanged: `alpha` finds a cell string with α; a later word matches (tier 2)
  assert(texts(rankCandidates('alpha', 5, [entry('α-tubulin', 1, '')], [], 6, [], [])).join() === 'α-tubulin', 'Greek folding applies to cell text')
  const later = rankCandidates('lys', 3, cells, [], 6, [], [])
  assert(later.length === 2 && later.every((c) => c.tier === 2), 'a later word matches (tier 2)')
  // matching on the word containing the caret, in the middle of a multi-line cell
  const multi = rankCandidates('first line\nlan second', 14, cells, [], 6, [], [])
  assert(texts(multi)[0] === 'Lanes', 'the word at the caret is matched, not the whole text')
  assert(rankCandidates('first line ', 11, cells, [], 6, [], []).length === 0, 'a caret in whitespace offers nothing')
}

// --- which strings feed the corpus: single line, at most 80 characters --------------------------------------------------------
{
  assert(isCellTextCandidate('Lane 1') && isCellTextCandidate('  padded  '), 'trimmed single lines qualify')
  assert(isCellTextCandidate('x'.repeat(80)) && !isCellTextCandidate('x'.repeat(81)), 'the limit is 80 characters (after trimming)')
  assert(!isCellTextCandidate('two\nlines') && !isCellTextCandidate('a\r\nb'), 'multi-line text is excluded')
  assert(!isCellTextCandidate('') && !isCellTextCandidate('   \n  '), 'blank text is excluded')
  assert(isCellTextCandidate('x'.repeat(78) + '  '), 'trailing whitespace does not count towards the limit')
}

// --- the Tab / Esc decisions of the two cell surfaces ---------------------------------------------------------------------------
{
  const key = (k: string, mods: Record<string, boolean> = {}) => ({ key: k, ...mods })
  const ghostOn = { hasGhost: true, highlightedRow: false }
  const rowOn = { hasGhost: false, highlightedRow: true }
  const nothing = { hasGhost: false, highlightedRow: false }
  assert(suggestKeyAction(key('Tab'), ghostOn) === 'accept-whole', 'Tab with a ghost accepts the whole suggestion')
  assert(suggestKeyAction(key('Tab'), rowOn) === 'accept-whole', 'Tab with a highlighted row accepts it')
  assert(suggestKeyAction(key('Tab'), nothing) === 'none', 'Tab with nothing to accept is NOT intercepted (the host commits and moves)')
  assert(suggestKeyAction(key('Tab', { shiftKey: true }), ghostOn) === 'none' && suggestKeyAction(key('Tab', { ctrlKey: true }), ghostOn) === 'none' && suggestKeyAction(key('Tab', { metaKey: true }), rowOn) === 'none' && suggestKeyAction(key('Tab', { altKey: true }), ghostOn) === 'none', 'Shift+Tab and any modified Tab never accept')
  assert(suggestKeyAction(key('ArrowRight'), ghostOn) === 'none', 'Right-arrow NEVER accepts')
  assert(suggestKeyAction(key('Enter'), ghostOn) === 'none' && suggestKeyAction(key('ArrowDown'), rowOn) === 'none' && suggestKeyAction(key('Escape'), ghostOn) === 'none', 'only Tab accepts')
  assert(suggestKeyAction(key('Tab'), { ...ghostOn, enabled: false }) === 'none', 'a disabled surface (Settings off-switch) never accepts')
  assert(cellEscapeDismisses(key('Escape'), true), 'Esc dismisses an open dropdown first')
  assert(!cellEscapeDismisses(key('Escape'), false), 'Esc with none showing cancels the edit as before (not intercepted)')
  assert(!cellEscapeDismisses(key('Tab'), true), 'only Esc dismisses')
}

// --- the prediction switch (Prompt 97's Settings window drives it): every kind defaults to ON ----------------------------------
{
  resetPredictionSettingsForTests()
  const kinds = ['proteinName', 'entryName', 'figureTitle', 'imageSetTitle', 'channelTitle', 'cellText', 'tags'] as const
  assert(kinds.every((kind) => isPredictionEnabled(kind)), 'every kind defaults to enabled')
  setPredictionKindEnabled('cellText', false)
  assert(!isPredictionEnabled('cellText') && isPredictionEnabled('proteinName'), 'switching one kind off leaves the others on')
  setMasterPredictionEnabled(false)
  assert(kinds.every((kind) => !isPredictionEnabled(kind)), 'the master switch turns every kind off')
  setMasterPredictionEnabled(true)
  assert(!isPredictionEnabled('cellText') && isPredictionEnabled('tags'), 'and back on, the individual states were preserved')
  setPredictionKindEnabled('cellText', true)
  resetPredictionSettingsForTests()
  assert(kinds.every((kind) => isPredictionEnabled(kind)), 'the defaults are all on')
}

console.log('verify-text-suggest: all checks passed')
