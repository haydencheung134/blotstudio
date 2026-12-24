import { useCallback, useEffect, useRef, useState, type CSSProperties, type MutableRefObject } from 'react'
import { createPortal } from 'react-dom'
import './CellTextReveal.css'

// Replaces the native `title` tooltip on every tree cell (Name / Edited / Created / Tags). When a
// cell's text is actually clipped, hovering it paints the FULL text inline — the truncated text
// simply continues, in the row's own background colour, over whatever columns sit to its right; a
// value clipped by the pane's own border keeps going past it as a floating pill. Nothing shows
// when the text already fits. The figure-panel / image thumbnail hover previews are unaffected.

// A short delay before a cold reveal (a light echo of the native tooltip's own delay); once one
// is showing, moving to another clipped cell swaps with no delay.
const REVEAL_COLD_DELAY_MS = 300

export interface RevealState {
  key: string
  left: number
  top: number
  height: number
  minWidth: number
  padLeft: number
  text: string
  background: string
  color: string
  font: string
}

export interface UseCellTextRevealResult {
  reveal: RevealState | null
  revealRef: MutableRefObject<HTMLDivElement | null>
  onCellRevealEnter: (key: string, element: HTMLElement, text: string) => void
  onCellRevealLeave: (key: string) => void
}

// The reveal must sit on an OPAQUE fill so the column text it covers can't bleed through. The row
// is always in its hover state while a reveal is up, so its own computed background is the right
// colour; walk up for the first non-transparent one, falling back to the hover token.
function solidRowBackground(el: Element | null): string {
  let node: Element | null = el
  while (node) {
    const bg = getComputedStyle(node).backgroundColor
    if (bg && bg !== 'transparent' && !bg.startsWith('rgba(0, 0, 0, 0)')) return bg
    node = node.parentElement
  }
  return '#f0f0f0'
}

export function useCellTextReveal(): UseCellTextRevealResult {
  const [reveal, setReveal] = useState<RevealState | null>(null)
  const revealRef = useRef<HTMLDivElement | null>(null)
  const sourceElRef = useRef<HTMLElement | null>(null)
  const pendingRef = useRef<{ key: string; timeoutId: number } | null>(null)
  const hoveredKeyRef = useRef<string | null>(null)
  const wasShowingRef = useRef(false)

  const clearPending = useCallback(() => {
    if (pendingRef.current) {
      window.clearTimeout(pendingRef.current.timeoutId)
      pendingRef.current = null
    }
  }, [])

  const dismiss = useCallback(() => {
    clearPending()
    hoveredKeyRef.current = null
    wasShowingRef.current = false
    sourceElRef.current = null
    setReveal(null)
  }, [clearPending])

  useEffect(() => () => clearPending(), [clearPending])

  // A shown reveal is `pointer-events: none`, so the source cell keeps the pointer and never fires
  // its own mouseleave. Dismiss once the pointer is outside BOTH the reveal and its source cell,
  // and on any scroll (the fixed-position rect would otherwise drift out from under the row).
  useEffect(() => {
    if (!reveal) return
    const onMove = (event: PointerEvent): void => {
      const rr = revealRef.current?.getBoundingClientRect()
      const sr = sourceElRef.current?.getBoundingClientRect()
      const x = event.clientX
      const y = event.clientY
      const inReveal = !!rr && x >= rr.left - 3 && x <= rr.right + 3 && y >= rr.top - 3 && y <= rr.bottom + 3
      const inSource = !!sr && x >= sr.left - 1 && x <= sr.right + 1 && y >= sr.top - 1 && y <= sr.bottom + 1
      if (!inReveal && !inSource) dismiss()
    }
    document.addEventListener('pointermove', onMove, true)
    window.addEventListener('scroll', dismiss, true)
    window.addEventListener('wheel', dismiss, { passive: true })
    return () => {
      document.removeEventListener('pointermove', onMove, true)
      window.removeEventListener('scroll', dismiss, true)
      window.removeEventListener('wheel', dismiss)
    }
  }, [reveal, dismiss])

  const onCellRevealEnter = useCallback(
    (key: string, element: HTMLElement, text: string) => {
      const trimmed = text.trim()
      const rowEl = element.closest('.bs-panel-list-row, .bs-tree-row')

      // Pointer running along a shown reveal, into the column(s) it overlaps: keep it, don't let
      // the cell now under the pointer take over. Same row as the reveal's source + horizontal
      // overlap with the reveal box.
      const activeRect = revealRef.current?.getBoundingClientRect()
      if (
        activeRect &&
        hoveredKeyRef.current !== null &&
        hoveredKeyRef.current !== key &&
        sourceElRef.current?.closest('.bs-panel-list-row, .bs-tree-row') === rowEl
      ) {
        const er = element.getBoundingClientRect()
        if (er.left < activeRect.right && er.right > activeRect.left) return
      }

      hoveredKeyRef.current = key
      clearPending()

      const cs = getComputedStyle(element)
      const elRect = element.getBoundingClientRect()
      const rowRect = rowEl?.getBoundingClientRect() ?? elRect
      const paneRight = rowEl
        ?.closest('.bs-panel-list, .bs-fstree')
        ?.querySelector('.bs-fstree-header-viewport')
        ?.getBoundingClientRect().right

      // Reveal when the cell's value is not fully readable as it sits: clipped by the cell's own
      // box, OR running off the pane's visible right edge (the border case the user describes).
      // A fully-visible value — including the Created column's deliberately-compact date — gets
      // nothing.
      const clippedByCell = element.scrollWidth > element.clientWidth + 1
      const clippedByPane = paneRight !== undefined && elRect.right > paneRight + 1
      if (!trimmed || (!clippedByCell && !clippedByPane)) {
        // fully visible already — do nothing
        if (!revealRef.current) sourceElRef.current = null
        setReveal(null)
        return
      }

      // The Name reveal must hide EVERY column to its right, not just as far as the name text
      // happens to reach — extend its opaque fill to the pane's own right content edge (the header
      // strip's clipped right edge, same anchor the thumbnail preview uses). `white-space: nowrap`
      // still lets it grow past that, and past the pane border, when the name itself is longer.
      // Date / Tags reveals keep their natural text width so a border-clipped value reads as a
      // pill poking out.
      let coverWidth = elRect.width
      if (key.endsWith(':name') && paneRight !== undefined) {
        coverWidth = Math.max(coverWidth, paneRight - elRect.left)
      }

      const next: RevealState = {
        key,
        left: elRect.left,
        top: rowRect.top,
        height: rowRect.height,
        minWidth: coverWidth,
        padLeft: parseFloat(cs.paddingLeft) || 0,
        text: trimmed,
        background: solidRowBackground(rowEl),
        color: cs.color,
        font: cs.font || `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
      }

      const show = (): void => {
        pendingRef.current = null
        if (!element.isConnected || hoveredKeyRef.current !== key) return
        sourceElRef.current = element
        wasShowingRef.current = true
        setReveal(next)
      }

      if (wasShowingRef.current) {
        show()
        return
      }
      pendingRef.current = { key, timeoutId: window.setTimeout(show, REVEAL_COLD_DELAY_MS) }
    },
    [clearPending]
  )

  const onCellRevealLeave = useCallback(
    (key: string) => {
      // Only aborts a not-yet-shown reveal. A visible one is `pointer-events: none`, so this leave
      // never fires for it — the pointer-tracking effect owns its dismissal.
      if (pendingRef.current?.key === key) clearPending()
      if (!revealRef.current) {
        if (hoveredKeyRef.current === key) hoveredKeyRef.current = null
        wasShowingRef.current = false
      }
    },
    [clearPending]
  )

  return { reveal, revealRef, onCellRevealEnter, onCellRevealLeave }
}

function CellTextReveal({
  reveal,
  innerRef
}: {
  reveal: RevealState | null
  innerRef: MutableRefObject<HTMLDivElement | null>
}): JSX.Element | null {
  if (!reveal || typeof document === 'undefined') return null
  const style: CSSProperties = {
    left: reveal.left,
    top: reveal.top,
    height: reveal.height,
    minWidth: reveal.minWidth,
    maxWidth: Math.max(60, window.innerWidth - reveal.left - 6),
    paddingLeft: reveal.padLeft,
    background: reveal.background,
    color: reveal.color,
    font: reveal.font
  }
  return createPortal(
    <div ref={innerRef} className="bs-cell-text-reveal" style={style}>
      {reveal.text}
    </div>,
    document.body
  )
}

export default CellTextReveal
