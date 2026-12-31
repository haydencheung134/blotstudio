import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { rotate } from '../../../../shared/cropGeometry'
import { sourceToLocal } from '../../../../shared/coordinates'
import { BUBBLE_SPACING_PX, type MwMarkLayoutItem } from '../../../../shared/mwMarkGeometry'
import type { MwMarkRow } from '../../../../shared/mwMarkTypes'
import { asMwUnit, mwNumberText, parseMwValue, sameMwFamily, type MwUnit } from '../../../../shared/mwUnits'
import { showToast } from '../../state/toast'
import { SIZE_DOT, textWidth } from './ladderLayout'
import MwUnitMenu from './MwUnitMenu'
import { NO_SIZE } from './mwUnitHeading'
import type { UseMwMarksResult } from './useMwMarks'
import './SizeLabel.css'
import './MwValueBubble.css'

const DRAG_THRESHOLD_PX = 3
const TYPING_WIDTH = 46 // px of the number while it is typed
const NUMBER_SIDES = 8 // `.bs-mw-value-bubble` padding

interface MwValueBubbleProps {
  mw: UseMwMarksResult
  mark: MwMarkRow
  layout: MwMarkLayoutItem
  allLayouts: MwMarkLayoutItem[] // every mark's current layout, used to find drag-clamp siblings
  renderScale: number
  autoFocus: boolean
  isNew: boolean // placed just now: label, line and dot come in one after the other (LW-8)
}

// Prompt 335 (UN-2): the mark's number as shown in its unit (1500 of a kb mark is `1.5`), also while typing; it is exact, so an edit rounds nothing
const storedText = (mark: MwMarkRow): string => (mark.value_kda !== null ? mwNumberText(mark.value_kda, asMwUnit(mark.value_unit)) : '')

// what a mark's label shows: the number alone (LW-5: the unit stands once above the column); a mark whose unit is not the image's (possible only in an old library) keeps its own
export function mwLabelText(mark: MwMarkRow, imageUnit: MwUnit | null): string {
  if (mark.value_kda === null) return NO_SIZE
  return `${storedText(mark)}${ownUnit(mark, imageUnit)}`
}
const ownUnit = (mark: MwMarkRow, imageUnit: MwUnit | null): string => (mark.value_kda !== null && imageUnit !== null && asMwUnit(mark.value_unit) !== imageUnit ? ` ${mark.value_unit}` : '')

// A persistent value-entry bubble, one per mark, always rendered (unlike the crop name bubble's
// visible-only-while-selected convention — every mark's kDa value needs to stay readable/editable
// at a glance, since several can be on screen at once with auto-repel between them). Rotates
// rigidly with its paired crop and anchors to the dot from whichever side the mark sits on,
// growing away from the dot as its value grows. Its own border/padding area (not the text) can be
// dragged to manually reposition it — the dot and its edge-connector line never move; only the
// dot->bubble line and the bubble itself follow.
// Prompt 336 (LW-2, LW-5..LW-8): the label, its line and its dot are the ladder window's (SizeLabel.css). They stay the same elements for as long as the mark is on screen:
// typing, selecting and placing only change classes. The line from the dot to the crop's edge is drawn on the canvas (mwMarkRender.ts).
function MwValueBubble({ mw, mark, layout, allLayouts, renderScale, autoFocus, isNew }: MwValueBubbleProps): JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null)
  const labelRef = useRef<HTMLDivElement>(null)
  const unitRef = useRef<HTMLButtonElement>(null)
  const cancelledRef = useRef(false) // Escape: leaving the field stores nothing
  const [draft, setDraft] = useState(storedText(mark))
  const [editing, setEditing] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  // One unit per image: the other marks' unit; free while no other mark has a value. kb and bp can be changed for the whole image at any time (UN-4)
  const othersUnit = mw.unitOfOthers(mark.id)
  const [chosenUnit, setChosenUnit] = useState<MwUnit>(mark.value_kda !== null ? asMwUnit(mark.value_unit) : 'kDa')
  const [pendingUnit, setPendingUnit] = useState<MwUnit | null>(null) // chosen for the whole image, its marks not read back yet
  const unit: MwUnit = pendingUnit !== null ? pendingUnit : othersUnit === null ? chosenUnit : mark.value_kda !== null ? asMwUnit(mark.value_unit) : othersUnit

  // Reset the draft only when a DIFFERENT mark's bubble mounts (keyed on id alone) — an unrelated
  // update to this same mark (e.g. a position drag committing) must never clobber in-progress
  // typing.
  useEffect(() => {
    setDraft(storedText(mark))
  }, [mark.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // Prompt 333: a stored value or unit that changed elsewhere (undo, another channel) shows at once, but never while typing here.
  useEffect(() => {
    if (editing) return
    setDraft(storedText(mark))
    if (mark.value_kda !== null) setChosenUnit(asMwUnit(mark.value_unit))
  }, [mark.value_kda, mark.value_unit]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (pendingUnit !== null && othersUnit === pendingUnit) setPendingUnit(null)
  }, [pendingUnit, othersUnit])

  // Auto-focus once, the instant this bubble first mounts — which happens exactly once, the
  // moment the mark is created (every later render reuses the same component instance, since
  // marks are keyed by id and never remount on their own).
  useEffect(() => {
    if (!autoFocus) return
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [autoFocus])

  // the unit menu closed: the number is marked again, ready to be typed over
  const menuWasOpenRef = useRef(false)
  useLayoutEffect(() => {
    if (menuWasOpenRef.current && !menuOpen && editing) inputRef.current?.select()
    menuWasOpenRef.current = menuOpen
  }, [menuOpen, editing])

  // the draft holds the number in the mark's own unit
  const resting = editing ? null : parseMwValue(draft, unit)
  const shownText = resting ? mwNumberText(resting.value, resting.unit) : draft

  const commit = (): void => {
    if (cancelledRef.current) {
      cancelledRef.current = false
      setDraft(storedText(mark))
      if (mark.value_kda !== null) setChosenUnit(asMwUnit(mark.value_unit))
      return
    }
    if (draft.trim() === '') {
      if (mark.value_kda !== null) void mw.updateValue(mark.id, null)
      return
    }
    const parsed = parseMwValue(draft, unit)
    if (parsed === null) {
      setDraft(storedText(mark)) // half a number or half a unit: the value stays as it was
      return
    }
    if (othersUnit !== null && !sameMwFamily(parsed.unit, unit)) {
      // UN-5: no unit of another family on an image that has marks; the value stays as it was
      showToast(`This image has ${othersUnit} marks`)
      setDraft(storedText(mark))
      return
    }
    const nextUnit = othersUnit === null ? parsed.unit : unit // a typed kb on a bp image (or bp on a kb one) is converted to the image's unit
    setDraft(mwNumberText(parsed.value, nextUnit))
    setChosenUnit(nextUnit)
    if (parsed.value === mark.value_kda && (othersUnit !== null || nextUnit === asMwUnit(mark.value_unit))) return // nothing changed: no undo step
    void mw.updateValue(mark.id, parsed.value, nextUnit)
  }

  // The number in another unit: between kb and bp the same size (1500 bp = 1.5 kb), else the same digits (1.5 kb -> 1.5 kDa)
  const textIn = (text: string, next: MwUnit): string => {
    const size = parseMwValue(text, unit)
    if (size === null) return text
    return sameMwFamily(next, size.unit) ? mwNumberText(size.value, next) : mwNumberText(size.value, size.unit)
  }

  // LW-7: the unit is stored at once (it is the whole image's, UN-4); a number typed but not yet confirmed stays in the field, written in the new unit
  const chooseUnit = (next: MwUnit): void => {
    inputRef.current?.focus()
    setMenuOpen(false)
    if (next === unit) return
    setDraft(textIn(draft, next))
    if (othersUnit === null) {
      setChosenUnit(next)
      const stored = mark.value_kda === null ? null : parseMwValue(sameMwFamily(next, asMwUnit(mark.value_unit)) ? mwNumberText(mark.value_kda, next) : storedText(mark), next)
      if (stored) void mw.updateValue(mark.id, stored.value, next)
    } else {
      setPendingUnit(next)
      void mw.setImageUnit(next).then((ok) => {
        if (!ok) setPendingUnit(null)
      })
    }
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
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur() // a size typed in another label is stored, and Delete is for this mark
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

  // LW-6: selected (a press on the label's edge, or the marquee) = blue ring; typing = orange outline with the unit button; no size = dashed orange. Clicking away or
  // Esc ends each of them.
  const isEmpty = mark.value_kda === null
  const isSelected = mw.selectedIds.has(mark.id)
  const local = sourceToLocal(layout.bubbleWorld, renderScale)
  const dot = sourceToLocal(layout.dotWorld, renderScale)
  const suffix = editing ? '' : ownUnit(mark, mw.imageUnit)
  const state = [
    layout.side === 'left' ? 'bs-mw-value-bubble-border--left' : 'bs-mw-value-bubble-border--right',
    editing ? 'bs-mw-value-bubble-border--typing' : isEmpty ? 'bs-mw-value-bubble-border--empty' : 'bs-size-label--placed',
    isSelected && !editing ? 'bs-mw-value-bubble-border--selected' : '',
    isNew ? 'bs-mw-value-bubble-border--new' : ''
  ].filter(Boolean).join(' ')
  const outside = layout.valid ? '' : ' bs-mw-mark--outside' // §8.4: a mark level with no crop

  return (
    <>
      <svg className="bs-mw-mark-line" style={{ left: dot.x, top: dot.y }} aria-hidden="true">
        <path className={`bs-size-line${isNew ? ' bs-size-line--new' : ''}${outside}`} pathLength={1} d={`M${local.x - dot.x} ${local.y - dot.y}L0 0`} />
      </svg>
      <i
        className={`bs-size-dot bs-size-dot--placed bs-mw-mark-dot${isNew ? ' bs-size-dot--new' : ''}${isSelected ? ' bs-mw-mark-dot--selected' : ''}${outside}`}
        style={{ left: dot.x - SIZE_DOT / 2, top: dot.y - SIZE_DOT / 2 }}
        aria-hidden="true"
      />
      <div className={`bs-mw-value-bubble-pivot${editing ? ' bs-mw-value-bubble-pivot--typing' : ''}`} style={{ left: local.x, top: local.y, transform: `rotate(${layout.rotationDeg}deg)` }}>
        <div
          ref={labelRef}
          className={`bs-size-label bs-mw-value-bubble-border ${state}`}
          onMouseDown={handleBorderMouseDown}
          onFocus={() => setEditing(true)}
          onBlur={(e) => {
            // from the number to the unit button or its menu, or back
            if (e.relatedTarget && (e.currentTarget.contains(e.relatedTarget) || e.relatedTarget.closest('.bs-mw-unit-menu'))) return
            setMenuOpen(false)
            setEditing(false)
            commit()
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Escape' && (e.key !== 'Enter' || e.target !== inputRef.current)) {
              if (e.target === unitRef.current) {
                e.stopPropagation()
                if (e.key === 'ArrowDown') {
                  e.preventDefault()
                  setMenuOpen(true)
                }
              }
              return
            }
            e.stopPropagation()
            const committedValueIsValid = parseMwValue(draft, unit) !== null
            cancelledRef.current = e.key === 'Escape'
            // Esc also clears selection — the global canvas keydown handler never sees this
            // Escape at all (isEditableTarget guards it while focus is inside this input), so
            // it has to happen here directly.
            if (e.key === 'Escape') mw.select(null)
            if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
            // A valid Enter commit is confirmation too, so it should immediately leave the
            // engaged state. Empty or invalid Enter commits stay selected.
            if (e.key === 'Enter' && committedValueIsValid) mw.select(null)
          }}
        >
          <input
            ref={inputRef}
            className="bs-mw-value-bubble"
            style={{ width: editing ? Math.max(TYPING_WIDTH, textWidth(shownText, 400) + 2) : Math.max(16, textWidth(shownText || NO_SIZE, 400)) + NUMBER_SIDES }}
            value={shownText}
            placeholder={editing ? '' : NO_SIZE}
            aria-label={`Size in ${unit}`}
            inputMode="decimal"
            onMouseDown={(e) => {
              if (editing) return
              e.preventDefault() // the first press marks the whole number; the next ones move the caret
              e.currentTarget.focus()
              e.currentTarget.select()
            }}
            onChange={(e) => {
              const next = e.currentTarget.value
              // Prompt 333: a unit may be typed after the number (`1.5 kb`). Otherwise numeric-only, rejecting non-numeric input outright (same convention as every other
              // numeric field in this app) — a lone leading "-" and a trailing "." are allowed
              // transiently while typing.
              if (next === '' || /^-?\d*\.?\d*\s*(k(da?|b)?|bp?|nt?)?$/i.test(next)) {
                setDraft(next)
                const typed = /[a-z]/i.test(next) ? parseMwValue(next, unit) : null
                if (typed) setChosenUnit(typed.unit) // the choice follows a typed unit
              }
            }}
          />
          {suffix && <span className="bs-mw-value-bubble-own-unit">{suffix}</span>}
          {editing && (
            <button
              ref={unitRef}
              type="button"
              className="bs-btn-bare bs-mw-unit-button"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-label={`Unit: ${unit}`}
              onClick={() => setMenuOpen((open) => !open)}
            >
              <span data-unit-text>{unit}</span>
              <svg className="bs-mw-unit-chevron" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 4l4 4 4-4" /></svg>
            </button>
          )}
        </div>
      </div>
      {editing && menuOpen && (
        <MwUnitMenu
          unit={unit}
          numberIn={(choice) => (parseMwValue(draft, unit) ? textIn(draft, choice) : '')}
          blockedBy={(choice) => (othersUnit !== null && !sameMwFamily(choice, othersUnit) ? othersUnit : null)}
          label={labelRef}
          onChoose={chooseUnit}
          onClose={() => {
            inputRef.current?.focus()
            setMenuOpen(false)
          }}
        />
      )}
    </>
  )
}

export default MwValueBubble
