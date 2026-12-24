import { useEffect, useMemo, useState } from 'react'
import { COMMON_PROTEIN_NAMES } from '../../../../shared/commonProteinNames'
import { computeGhost, currentWordAt, rankCandidates, type CorpusEntry, type TextCandidate } from '../../../../shared/textSuggest'
import { usePredictionEnabled } from '../../state/predictionSettings'
import { cachedCorpus, cachedTags, loadCorpus, loadTags, subscribeCorpusInvalidation, wireSuggestionInvalidation } from '../../state/suggestionCorpus'

// §8.3.10 rev 209 — text prediction for the two editing surfaces of a figure text cell (the inline grid overlay and the docked
// entry bar; both are native textareas sharing one editingText). The matching / ranking is the shared pure code
// (textSuggest.ts); this hook only supplies the corpora (fetched when an edit starts, never per keystroke), the dismissal
// state, and what the surfaces need to render. Candidates: the plain text already used in figure cells (the library tier), then
// crop protein names, used tag names, then the starter list.
export interface CellTextSuggest {
  ranked: TextCandidate[]
  // A suggestion is showing (the dropdown is open): Tab accepts the top one, Esc dismisses it.
  showing: boolean
  // The greyed completion for the top suggestion, only when the caret is at the END of the text (where a surface can draw it
  // exactly); null otherwise — the dropdown is always available regardless.
  ghostText: string | null
  dismiss: () => void
}

export function useCellTextSuggest(opts: { active: boolean; value: string; selection: { start: number; end: number } | null }): CellTextSuggest {
  const { active, value, selection } = opts
  const enabled = usePredictionEnabled('cellText')
  wireSuggestionInvalidation()
  const [corpus, setCorpus] = useState<CorpusEntry[]>(() => cachedCorpus('cellText') ?? [])
  const [proteins, setProteins] = useState<CorpusEntry[]>(() => cachedCorpus('proteinName') ?? [])
  const [tags, setTags] = useState<CorpusEntry[]>(() => cachedTags() ?? [])
  const [dismissedWord, setDismissedWord] = useState<string | null>(null)

  // Fetch when an edit starts (or the corpus is invalidated — throttled in suggestionCorpus); off => no fetch at all.
  useEffect(() => {
    if (!active || !enabled) return
    const refresh = (): void => {
      void loadCorpus('cellText').then(setCorpus)
      void loadCorpus('proteinName').then(setProteins)
      void loadTags().then(setTags)
    }
    refresh()
    return subscribeCorpusInvalidation(refresh)
  }, [active, enabled])

  // A collapsed caret only: a highlighted range is being formatted / replaced, not completed.
  const caret = selection === null ? value.length : selection.start === selection.end ? selection.end : null
  const ranked = useMemo(
    () => (active && enabled && caret !== null ? rankCandidates(value, caret, corpus, COMMON_PROTEIN_NAMES, undefined, tags, proteins) : []),
    [active, enabled, caret, value, corpus, tags, proteins]
  )
  const currentWord = caret !== null ? currentWordAt(value, caret) : null
  // The dismissal belongs to the current word; it returns when the word changes.
  useEffect(() => {
    if (dismissedWord !== null && currentWord?.word !== dismissedWord) setDismissedWord(null)
  }, [currentWord?.word, dismissedWord])
  const dismissed = currentWord !== null && dismissedWord === currentWord.word
  const showing = ranked.length > 0 && !dismissed
  const ghostText = showing && caret === value.length ? (computeGhost(value, caret, ranked, null)?.text ?? null) : null

  return {
    ranked: showing ? ranked : [],
    showing,
    ghostText,
    dismiss: () => {
      if (currentWord) setDismissedWord(currentWord.word)
    }
  }
}
