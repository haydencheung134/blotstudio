import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { MW_UNITS, type MwUnit } from '../../../../shared/mwUnits'

interface MwUnitMenuProps {
  unit: MwUnit
  numberIn: (unit: MwUnit) => string // the size being typed, written in that unit
  blockedBy: (unit: MwUnit) => MwUnit | null // the unit of the image's other labels, where it rules this one out
  label: React.RefObject<HTMLElement> // the size label being typed: the menu lines up with its number and its unit
  onChoose: (unit: MwUnit) => void
  onClose: () => void
}

const NUMBER_INSET = 10 // the border and padding of `.bs-mw-unit-menu` and of `.bs-mw-unit-choice`: from the menu's edge to its numbers
const SPACE = 4

// LW-7 (Prompt 336, spec Rev 354): the unit menu of a size label: the number, then the unit, exactly under those being typed; the tick on the right. In a layer of its own
// (a portal), so the canvas never cuts it off. Arrow keys, Enter and Escape.
function MwUnitMenu({ unit, numberIn, blockedBy, label, onChoose, onClose }: MwUnitMenuProps): JSX.Element {
  const menuRef = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState<{ left: number; top: number; column: number } | null>(null)
  const closeRef = useRef(onClose)
  useLayoutEffect(() => {
    closeRef.current = onClose
  }, [onClose])

  useLayoutEffect(() => {
    const box = label.current?.getBoundingClientRect()
    const number = label.current?.querySelector('input')?.getBoundingClientRect()
    const unitText = label.current?.querySelector('[data-unit-text]')?.getBoundingClientRect()
    const height = menuRef.current?.offsetHeight ?? 0
    if (!box || !number || !unitText) return
    const below = box.bottom + SPACE
    setPlace({ left: number.left - NUMBER_INSET, top: below + height <= window.innerHeight - SPACE ? below : box.top - SPACE - height, column: Math.max(0, unitText.left - number.left) })
  }, [label])

  const placed = place !== null
  useLayoutEffect(() => {
    if (placed) menuRef.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus({ preventScroll: true })
  }, [placed])

  useLayoutEffect(() => {
    const close = (event: Event): void => {
      if (event.target instanceof Node && (menuRef.current?.contains(event.target) || (event.type === 'pointerdown' && label.current?.contains(event.target)))) return
      closeRef.current()
    }
    const types = ['pointerdown', 'wheel', 'scroll'] as const
    for (const type of types) window.addEventListener(type, close, { capture: true, passive: true })
    window.addEventListener('resize', close)
    return () => {
      for (const type of types) window.removeEventListener(type, close, true)
      window.removeEventListener('resize', close)
    }
  }, [label])

  return createPortal(
    <div
      ref={menuRef}
      className="bs-mw-unit-menu"
      role="menu"
      aria-label="Unit"
      style={place ? { left: place.left, top: place.top, '--bs-unit-column': `${place.column}px` } as React.CSSProperties : { visibility: 'hidden' }}
      onMouseDown={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        e.stopPropagation() // the canvas has its own Escape, Enter and arrow keys
        if (e.key === 'Escape' || e.key === 'Tab') {
          e.preventDefault()
          onClose()
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault()
          const choices = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitemradio"]:not([aria-disabled="true"])')]
          const from = choices.indexOf(document.activeElement as HTMLElement)
          choices[(from + (e.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length]?.focus()
        }
      }}
    >
      {MW_UNITS.map((choice) => {
        const other = blockedBy(choice)
        return (
          <button
            key={choice}
            type="button"
            role="menuitemradio"
            className="bs-btn-bare bs-mw-unit-choice"
            aria-checked={choice === unit}
            aria-disabled={other !== null}
            tabIndex={-1}
            title={other !== null ? `Other labels on this image are in ${other}` : undefined}
            onClick={() => other === null && onChoose(choice)}
          >
            <span>{other === null ? numberIn(choice) : '–'}</span>
            <b>{choice}</b>
            {choice === unit && <svg className="bs-mw-unit-tick" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 6.5l3 3 5-7" /></svg>}
          </button>
        )
      })}
    </div>,
    document.body
  )
}

export default MwUnitMenu
