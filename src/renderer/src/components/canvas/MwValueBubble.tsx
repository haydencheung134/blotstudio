import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { rotate } from '../../../../shared/cropGeometry'
import { sourceToLocal } from '../../../../shared/coordinates'
import { BUBBLE_SPACING_PX, type MwMarkLayoutItem } from '../../../../shared/mwMarkGeometry'
import type { MwMarkRow } from '../../../../shared/mwMarkTypes'
import type { UseMwMarksResult } from './useMwMarks'
import './MwValueBubble.css'

const PLACEHOLDER = 'Unlabelled'
const DRAG_THRESHOLD_PX = 3

interface MwValueBubbleProps {
  mw: UseMwMarksResult
  mark: MwMarkRow
  layout: MwMarkLayoutItem
  allLayouts: MwMarkLayoutItem[] // every mark's current layout, used to find drag-clamp siblings
  renderScale: number
  autoFocus: boolean
}

// A persistent value-entry bubble, one per mark, always rendered (unlike the crop name bubble's
// visible-only-while-selected convention — every mark's kDa value needs to stay readable/editable
// at a glance, since several can be on screen at once with auto-repel between them). Rotates
// rigidly with its paired crop and anchors to the dot from whichever side the mark sits on,
// growing away from the dot as its value grows. Its own border/padding area (not the text) can be
// dragged to manually reposition it — the dot and its edge-connector line never move; only the
// dot->bubble line and the bubble itself follow.
function MwValueBubble({ mw, mark, layout, allLayouts, renderScale, autoFocus }: MwValueBubbleProps): JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null)
  const measureRef = useRef<HTMLSpanElement>(null)
  const [measuredWidth, setMeasuredWidth] = useState<number | null>(null)
  const [draft, setDraft] = useState(mark.value_kda !== null ? String(mark.value_kda) : '')

  // Reset the draft only when a DIFFERENT mark's bubble mounts (keyed on id alone) — an unrelated
  // update to this same mark (e.g. a position drag committing) must never clobber in-progress
  // typing.
  useEffect(() => {
    setDraft(mark.value_kda !== null ? String(mark.value_kda) : '')
  }, [mark.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-focus once, the instant this bubble first mounts — which happens exactly once, the
  // moment the mark is created (every later render reuses the same component instance, since
  // marks are keyed by id and never remount on their own).
  useEffect(() => {
    if (!autoFocus) return
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [autoFocus])

  useLayoutEffect(() => {
    if (measureRef.current) setMeasuredWidth(measureRef.current.offsetWidth)
  }, [draft])

  const commit = (): void => {
    const trimmed = draft.trim()
    if (trimmed === '') {
      void mw.updateValue(mark.id, null)
      return
    }
    const parsed = Number(trimmed)
    void mw.updateValue(mark.id, Number.isFinite(parsed) ? parsed : null)
  }

  // Dragging the border/padding area (not the text) repositions the bubble — a plain vanilla
  // mousemove/mouseup drag (not routed through the canvas's own pointer handlers, since this is a
  // real DOM element sitting on top of it). Only the perpendicular (band-height) axis is clamped
  // against sibling bubbles sharing the same crop edge — "no movement until the drag clears the
  // overlap zone," not a reshuffle of the other, currently-stationary bubbles; the outward axis
  // (how far from the crop) is unconstrained.
  const handleBorderMouseDown = (e: React.MouseEvent<HTMLDivElement>): void => {
    if (e.target !== e.currentTarget) return
    e.preventDefault()
    mw.select(mark.id)

    const startClientX = e.clientX
    const startClientY = e.clientY
    const rad = (layout.rotationDeg * Math.PI) / 180
    const perp = { x: -Math.sin(rad), y: Math.cos(rad) } // the crop's local +Y axis, expressed in world terms
    const startScalarY = layout.bubbleWorld.x * perp.x + layout.bubbleWorld.y * perp.y
    const spacingWorld = BUBBLE_SPACING_PX / renderScale

    const siblingScalarYs = allLayouts
      .filter((l) => l.markId !== mark.id && l.cropId === layout.cropId && l.side === layout.side)
      .map((l) => l.bubbleWorld.x * perp.x + l.bubbleWorld.y * perp.y)

    const existingOffsetX = mark.label_offset_x
    const existingOffsetY = mark.label_offset_y

    let moved = false
    let lastOffset = { x: existingOffsetX, y: existingOffsetY }

    function onMove(ev: MouseEvent): void {
      const dxScreen = ev.clientX - startClientX
      const dyScreen = ev.clientY - startClientY
      if (!moved && Math.hypot(dxScreen, dyScreen) < DRAG_THRESHOLD_PX) return
      moved = true

      const localDelta = rotate({ x: dxScreen / renderScale, y: dyScreen / renderScale }, -rad)
      const candidateOffsetX = existingOffsetX + localDelta.x
      const candidateOffsetY = existingOffsetY + localDelta.y

      // A pure local +Y offset projects onto the world `perp` axis as exactly itself (rotation
      // preserves dot products), so the dragged bubble's candidate scalar position is the
      // existing one shifted by the CHANGE in offsetY — directly comparable to the frozen
      // siblings' own perp-projected positions.
      let candidateScalarY = startScalarY + (candidateOffsetY - existingOffsetY)
      for (const otherY of siblingScalarYs) {
        if (Math.abs(candidateScalarY - otherY) < spacingWorld) {
          candidateScalarY = candidateScalarY >= otherY ? otherY + spacingWorld : otherY - spacingWorld
        }
      }
      const clampedOffsetY = existingOffsetY + (candidateScalarY - startScalarY)

      lastOffset = { x: candidateOffsetX, y: clampedOffsetY }
      mw.setLiveDragOffset(mark.id, lastOffset)
    }

    function onUp(): void {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      if (moved) void mw.updateLabelOffset(mark.id, lastOffset.x, lastOffset.y)
      mw.setLiveDragOffset(mark.id, null)
    }

    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  // Border colour signals: orange whenever there's no value yet (regardless of engagement), OR
  // whenever this mark is "engaged" (selected — a border click, pending Delete/Backspace — or
  // focused for typing, via the CSS :focus-within rule) — clicking away or pressing Esc clears
  // the selection (existing behaviour), reverting the colour.
  const isEmpty = mark.value_kda === null
  const isEngaged = mw.selectedId === mark.id
  const local = sourceToLocal(layout.bubbleWorld, renderScale)
  const sideClass = layout.side === 'left' ? 'bs-mw-value-bubble-border--left' : 'bs-mw-value-bubble-border--right'

  return (
    <div className="bs-mw-value-bubble-pivot" style={{ left: local.x, top: local.y, transform: `rotate(${layout.rotationDeg}deg)` }}>
      <div
        className={`bs-mw-value-bubble-border ${sideClass}${isEmpty || isEngaged ? ' bs-mw-value-bubble-border--attention' : ''}`}
        onMouseDown={handleBorderMouseDown}
      >
        <input
          ref={inputRef}
          className="bs-mw-value-bubble"
          style={measuredWidth !== null ? { width: measuredWidth } : undefined}
          value={draft}
          placeholder={PLACEHOLDER}
          inputMode="decimal"
          onChange={(e) => {
            const next = e.currentTarget.value
            // Numeric-only, rejecting non-numeric input outright (same convention as every other
            // numeric field in this app) — a lone leading "-" and a trailing "." are allowed
            // transiently while typing.
            if (next === '' || /^-?\d*\.?\d*$/.test(next)) setDraft(next)
          }}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === 'Escape') {
              e.stopPropagation()
              const trimmed = draft.trim()
              const committedValueIsValid = trimmed !== '' && Number.isFinite(Number(trimmed))
              // Esc also clears selection — the global canvas keydown handler never sees this
              // Escape at all (isEditableTarget guards it while focus is inside this input), so
              // reverting the "engaged" orange border on Esc has to happen here directly.
              if (e.key === 'Escape') mw.select(null)
              e.currentTarget.blur()
              // A valid Enter commit is confirmation too, so it should immediately leave the
              // engaged state. Empty or invalid Enter commits remain engaged/attention-grabbed.
              if (e.key === 'Enter' && committedValueIsValid) mw.select(null)
            }
          }}
        />
      </div>
      <span ref={measureRef} className="bs-mw-value-bubble-measure" aria-hidden="true">
        {draft || PLACEHOLDER}
      </span>
    </div>
  )
}

export default MwValueBubble
