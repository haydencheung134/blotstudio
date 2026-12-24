import { useLayoutEffect, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { splitForHighlight, type TextCandidate } from '../../../../shared/textSuggest'
import '../common/SuggestInput.css'

// §8.3.10 rev 209 — the (up to 6 rows) suggestion dropdown under whichever cell editing surface has the focus. Reuses
// SuggestInput's list styling. NOT arrow-navigable (arrows commit-and-move in the inline overlay): a row is picked with the mouse
// (mousedown + preventDefault, so the textarea keeps its focus and its blur-commit never runs first), or the top one with Tab.
export default function CellSuggestList({
  candidates,
  surfaces,
  onPick
}: {
  candidates: TextCandidate[]
  // The overlay and the entry bar textareas; the list anchors under the one that is focused.
  surfaces: ReadonlyArray<RefObject<HTMLTextAreaElement | null>>
  onPick: (candidate: TextCandidate) => void
}): JSX.Element | null {
  const [anchor, setAnchor] = useState<{ left: number; top: number; width: number } | null>(null)
  // Measures the DOM after every render; the setState is guarded by an equality check, so it settles immediately.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const element = surfaces.map((ref) => ref.current).find((el) => el !== null && el === document.activeElement) ?? surfaces.map((ref) => ref.current).find((el) => el !== null) ?? null
    if (!element) return
    const rect = element.getBoundingClientRect()
    if (!anchor || anchor.left !== rect.left || anchor.top !== rect.bottom || anchor.width !== rect.width) {
      setAnchor({ left: rect.left, top: rect.bottom, width: rect.width })
    }
  })
  if (candidates.length === 0 || !anchor) return null
  return createPortal(
    <ul className="bs-suggest-list" role="listbox" aria-label="Suggestions" style={{ left: anchor.left, top: anchor.top + 2, minWidth: Math.max(anchor.width, 140) }}>
      {candidates.map((candidate, index) => {
        const parts = splitForHighlight(candidate)
        return (
          <li
            key={candidate.text}
            role="option"
            aria-selected={index === 0}
            className={`bs-suggest-option${index === 0 ? ' bs-suggest-option--active' : ''}`}
            onMouseDown={(event) => {
              event.preventDefault()
              onPick(candidate)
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
  )
}
