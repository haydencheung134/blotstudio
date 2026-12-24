import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type InputHTMLAttributes,
  type KeyboardEvent
} from 'react'
import { createPortal } from 'react-dom'
import { COMMON_PROTEIN_NAMES } from '../../../../shared/commonProteinNames'
import type { SuggestionKind } from '../../../../shared/suggestionTypes'
import {
  acceptWholeCandidate,
  suggestKeyAction,
  computeGhost,
  currentWordAt,
  rankCandidates,
  splitForHighlight,
  type CompletionChain,
  type CorpusEntry,
  type TextCandidate
} from '../../../../shared/textSuggest'
import { cachedCorpus, cachedTags, loadCorpus, loadTags, subscribeCorpusInvalidation, wireSuggestionInvalidation } from '../../state/suggestionCorpus'
import { usePredictionEnabled } from '../../state/predictionSettings'
import { DEMO_SUGGEST_ZONES, useDemoSuggest } from '../../state/demoSuggest'
import './SuggestInput.css'

// §8.3.10 — the shared text input with an inline ghost layer and a suggestion list, used by every
// field that edits a protein name, entry name, figure title or image-set title. The text-field
// counterpart of TagInput (§8.3.8.1), with the same discipline: no stale results (matching runs
// locally against a corpus fetched once, so there is no per-key response to go stale), mouse picks
// commit on mousedown with preventDefault so the field never blurs first, Escape layering, and no
// canvas shortcuts from typing. Accepting a suggestion only edits the text: persistence stays with
// each host's own commit (blur / Enter), which this component never replaces.

interface SuggestInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'defaultValue'> {
  kind: SuggestionKind
  value: string
  onValueChange: (value: string) => void
  // Extra class on the wrapper (the wrapper is `display: block` by default).
  wrapperClassName?: string
  // The input is auto-sized to its text (bubble, toolbar title): the ghost may extend past its box
  // instead of being clipped by it.
  overflowGhost?: boolean
}

const SuggestInput = forwardRef<HTMLInputElement, SuggestInputProps>(function SuggestInput(
  { kind, value, onValueChange, wrapperClassName, overflowGhost = false, className, onKeyDown, onFocus, onBlur, onSelect, onClick, onKeyUp, ...inputProps },
  forwardedRef
) {
  const inputRef = useRef<HTMLInputElement>(null)
  useImperativeHandle(forwardedRef, () => inputRef.current as HTMLInputElement)
  const [corpus, setCorpus] = useState<CorpusEntry[]>(() => cachedCorpus(kind) ?? [])
  const [tags, setTags] = useState<CorpusEntry[]>(() => cachedTags() ?? [])
  const [focused, setFocused] = useState(false)
  const [caret, setCaret] = useState(value.length)
  const [highlight, setHighlight] = useState(-1)
  // The current word for which the ghost/list were dismissed with Escape; it only returns when the
  // current word changes.
  const [dismissedWord, setDismissedWord] = useState<string | null>(null)
  const [chain, setChain] = useState<CompletionChain | null>(null)
  const [scrollLeft, setScrollLeft] = useState(0)
  const [anchor, setAnchor] = useState<{ left: number; top: number; width: number } | null>(null)
  const pendingCaret = useRef<number | null>(null)
  const mouseCommittedAt = useRef(0)
  const focusedRef = useRef(false)

  wireSuggestionInvalidation()
  // §3.7 — a kind switched off offers nothing and fetches nothing.
  const predictionOn = usePredictionEnabled(kind)

  const refresh = useCallback((): void => {
    if (!predictionOn) return
    void loadCorpus(kind).then((entries) => setCorpus(entries))
    void loadTags().then((entries) => setTags(entries))
  }, [kind, predictionOn])

  // Refetch when the kind's data changes while this field is focused (other fields refetch on focus).
  useEffect(() => {
    const listener = (): void => {
      if (focusedRef.current) refresh()
    }
    return subscribeCorpusInvalidation(listener)
  }, [refresh])

  const currentWord = currentWordAt(value, caret)
  const ranked: TextCandidate[] = useMemo(
    () => (focused && predictionOn ? rankCandidates(value, caret, corpus, kind === 'proteinName' || kind === 'channelTitle' ? COMMON_PROTEIN_NAMES : [], undefined, tags) : []),
    [focused, predictionOn, value, caret, corpus, tags, kind]
  )
  // Prompt 211 (TU-33): the tutorial's demo may open the label field's list for a typed text (UI only; the field's own value is not changed)
  // Prompt 218 (TU-48): the demo's typed letters are shown IN the field (its value stays as it was) and its list opens under the field, in the real list's own place
  const demoState = useDemoSuggest()
  const zone = (inputProps as { 'data-tutorial'?: string })['data-tutorial']
  const demoMine = demoState !== null && zone !== undefined && demoState.zone === zone && DEMO_SUGGEST_ZONES.includes(zone)
  const demoText = demoMine ? demoState.list : null
  const demoField = demoMine ? demoState.field : null
  const demoOn = demoMine && predictionOn
  useEffect(() => {
    if (demoOn) refresh()
  }, [demoOn, refresh])
  const demoRanked: TextCandidate[] = useMemo(
    () => (demoOn && demoText !== null ? rankCandidates(demoText, demoText.length, corpus, kind === 'proteinName' ? COMMON_PROTEIN_NAMES : [], undefined, tags) : []),
    [demoOn, demoText, corpus, tags, kind]
  )
  const dismissed = currentWord !== null && dismissedWord === currentWord.word
  const listRanked = demoOn ? demoRanked : ranked
  const showList = demoOn ? demoRanked.length > 0 : focused && !dismissed && ranked.length > 0
  const ghost = focused && !dismissed ? computeGhost(value, caret, ranked, chain) : null

  // The dismissal and the highlight belong to the current word.
  useEffect(() => {
    setHighlight(-1)
    if (dismissedWord !== null && currentWord?.word !== dismissedWord) setDismissedWord(null)
  }, [currentWord?.word, dismissedWord, ranked.length])

  // Put the caret where an accept left it, after React has written the new value.
  useLayoutEffect(() => {
    if (pendingCaret.current === null) return
    inputRef.current?.setSelectionRange(pendingCaret.current, pendingCaret.current)
    pendingCaret.current = null
  })

  // Keep the ghost layer lined up with a horizontally scrolled input, and the list under the input.
  // Measures the DOM after every render; each setState below is guarded by an equality check, so it
  // settles immediately.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const input = inputRef.current
    if (!input) return
    if (input.scrollLeft !== scrollLeft) setScrollLeft(input.scrollLeft)
    if (showList) {
      const rect = input.getBoundingClientRect()
      if (!anchor || anchor.left !== rect.left || anchor.top !== rect.bottom || anchor.width !== rect.width) {
        setAnchor({ left: rect.left, top: rect.bottom, width: rect.width })
      }
    }
  })
  useEffect(() => {
    if (!showList) return
    const reposition = (): void => {
      const rect = inputRef.current?.getBoundingClientRect()
      if (rect) setAnchor({ left: rect.left, top: rect.bottom, width: rect.width })
    }
    window.addEventListener('scroll', reposition, true)
    window.addEventListener('resize', reposition)
    return () => {
      window.removeEventListener('scroll', reposition, true)
      window.removeEventListener('resize', reposition)
    }
  }, [showList])

  const syncCaret = (): void => {
    const input = inputRef.current
    if (input) setCaret(input.selectionStart ?? input.value.length)
  }

  const apply = (next: { value: string; caret: number; chain: CompletionChain | null }): void => {
    pendingCaret.current = next.caret
    setChain(next.chain)
    setCaret(next.caret)
    setDismissedWord(null)
    onValueChange(next.value)
  }

  const acceptWhole = (candidate: TextCandidate): void => {
    apply(acceptWholeCandidate(value, caret, candidate))
    inputRef.current?.focus()
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    const input = event.currentTarget
    const collapsedAtEnd = input.selectionStart === input.selectionEnd && input.selectionStart === input.value.length
    const claim = (): void => {
      event.preventDefault()
      event.stopPropagation()
    }
    // §8.3.10 (rev 236): the ONE accept rule (shared with the figure-cell surfaces). Tab with a ghost or a highlighted row accepts the WHOLE
    // suggestion and stays here; Right-arrow never accepts; with nothing to accept Tab falls through to the host.
    const highlightedRow = showList && highlight >= 0
    if (suggestKeyAction(event, { hasGhost: Boolean(ghost) && collapsedAtEnd, highlightedRow }) === 'accept-whole') {
      claim()
      const candidate = highlightedRow ? ranked[highlight] : ghost!.candidate
      apply(acceptWholeCandidate(value, input.selectionStart ?? value.length, candidate))
      return
    }
    if (event.key === 'ArrowDown' && showList) {
      claim()
      setHighlight((current) => Math.min(ranked.length - 1, current + 1))
      return
    }
    if (event.key === 'ArrowUp' && showList && highlight >= 0) {
      claim()
      setHighlight((current) => current - 1)
      return
    }
    // Enter is intercepted ONLY for a highlighted row; otherwise it is the host's normal commit, and
    // a ghost is never accepted by it.
    if (event.key === 'Enter' && showList && highlight >= 0) {
      claim()
      acceptWhole(ranked[highlight])
      return
    }
    if (event.key === 'Escape' && (ghost || showList) && currentWord) {
      claim()
      setDismissedWord(currentWord.word)
      setHighlight(-1)
      return
    }
    onKeyDown?.(event)
  }

  const wrapperClasses = ['bs-suggest', overflowGhost ? 'bs-suggest--overflow' : '', wrapperClassName ?? ''].filter(Boolean).join(' ')

  return (
    <span className={wrapperClasses}>
      <input
        {...inputProps}
        ref={inputRef}
        className={className}
        value={demoMine && demoField !== null ? demoField : value}
        data-demo-typing={demoMine && demoField !== null ? 'true' : undefined}
        autoComplete="off"
        role="combobox"
        aria-autocomplete="both"
        aria-expanded={showList}
        onChange={(event) => {
          setChain(null)
          setCaret(event.currentTarget.selectionStart ?? event.currentTarget.value.length)
          onValueChange(event.currentTarget.value)
        }}
        onFocus={(event) => {
          focusedRef.current = true
          setFocused(true)
          syncCaret()
          refresh()
          onFocus?.(event)
        }}
        onBlur={(event) => {
          focusedRef.current = false
          setFocused(false)
          setHighlight(-1)
          onBlur?.(event)
        }}
        onSelect={(event) => {
          syncCaret()
          onSelect?.(event)
        }}
        onClick={(event) => {
          syncCaret()
          onClick?.(event)
        }}
        onKeyUp={(event) => {
          syncCaret()
          onKeyUp?.(event)
        }}
        onKeyDown={handleKeyDown}
      />
      {ghost && (
        <span aria-hidden="true" className={`${className ?? ''} bs-suggest-ghost-layer`}>
          <span className="bs-suggest-ghost-content" style={{ marginLeft: -scrollLeft }}>
            <span className="bs-suggest-ghost-typed">{value}</span>
            <span className="bs-suggest-ghost-text">{ghost.text}</span>
          </span>
        </span>
      )}
      {showList &&
        anchor &&
        createPortal(
          <ul
            className={`bs-suggest-list${demoOn ? ' bs-suggest-list--demo' : ''}`}
            role="listbox"
            aria-label="Suggestions"
            style={{ left: anchor.left, top: anchor.top + 2, minWidth: anchor.width }}
          >
            {listRanked.map((candidate, index) => {
              const parts = splitForHighlight(candidate)
              return (
                <li
                  key={candidate.text}
                  role="option"
                  data-suggest-text={candidate.text}
                  aria-selected={index === highlight}
                  className={`bs-suggest-option${index === highlight ? ' bs-suggest-option--active' : ''}`}
                  // mousedown + preventDefault keeps focus in the field, so the host's blur-commit
                  // never runs before the pick lands.
                  onMouseDown={(event) => {
                    event.preventDefault()
                    mouseCommittedAt.current = Date.now()
                    acceptWhole(candidate)
                  }}
                  onMouseEnter={() => setHighlight(index)}
                  onClick={() => {
                    // Keyboard / assistive activation; skipped when mousedown already handled this gesture.
                    if (Date.now() - mouseCommittedAt.current < 750) return
                    acceptWhole(candidate)
                  }}
                >
                  {parts.before}
                  <strong>{parts.matched}</strong>
                  {parts.after}
                </li>
              )
            })}
          </ul>,
          document.body
        )}
    </span>
  )
})

export default SuggestInput
