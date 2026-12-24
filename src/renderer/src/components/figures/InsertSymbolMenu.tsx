// Spec Rev 338 FE-5 (Prompt 309): `Insert symbol ▾` in the figure's cell format row. A small menu of the figure symbols (shared/figureSymbols.ts); a click
// inserts the symbol as text at the caret of the cell being edited, or as the whole text of the selected cell when none is being edited (the caller
// decides, `onInsert`). Keyboard: Enter / Space / Down on the button opens the menu on the first symbol; the arrows move (a grid of 5 per row), Home /
// End jump, Enter / Space insert, Esc closes and returns to the button, Tab closes. A mouse press never takes the focus, so an editing textarea keeps
// its caret.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { FIGURE_SYMBOLS, type FigureSymbol } from '../../../../shared/figureSymbols'
import './InsertSymbolMenu.css'

const PER_ROW = 5

interface Props {
  disabled: boolean
  disabledReason?: string
  onInsert: (symbol: FigureSymbol) => void
}

function InsertSymbolMenu({ disabled, disabledReason, onInsert }: Props): JSX.Element {
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const focusFirstRef = useRef(false)

  useLayoutEffect(() => {
    if (!open) return
    const rect = buttonRef.current?.getBoundingClientRect()
    if (rect) setPosition({ top: rect.bottom + 2, left: Math.max(4, Math.min(rect.left, window.innerWidth - 220)) })
  }, [open])

  useEffect(() => {
    if (!open || !position) return
    if (focusFirstRef.current) {
      focusFirstRef.current = false
      menuRef.current?.querySelector<HTMLButtonElement>('[data-symbol-id]')?.focus()
    }
    const onDown = (event: MouseEvent): void => {
      const t = event.target as Node
      if (menuRef.current?.contains(t) || buttonRef.current?.contains(t)) return
      setOpen(false)
    }
    window.addEventListener('mousedown', onDown, true)
    return () => window.removeEventListener('mousedown', onDown, true)
  }, [open, position])

  useEffect(() => {
    if (disabled) setOpen(false)
  }, [disabled])

  const choose = (symbol: FigureSymbol, viaKeyboard: boolean): void => {
    setOpen(false)
    onInsert(symbol)
    if (viaKeyboard) buttonRef.current?.focus()
  }

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const items = [...(menuRef.current?.querySelectorAll<HTMLButtonElement>('[data-symbol-id]') ?? [])]
    const at = items.indexOf(document.activeElement as HTMLButtonElement)
    const move = (to: number): void => {
      event.preventDefault()
      event.stopPropagation()
      items[Math.max(0, Math.min(items.length - 1, to))]?.focus()
    }
    if (event.key === 'ArrowRight') move(at + 1)
    else if (event.key === 'ArrowLeft') move(at - 1)
    else if (event.key === 'ArrowDown') move(at + PER_ROW)
    else if (event.key === 'ArrowUp') move(at - PER_ROW)
    else if (event.key === 'Home') move(0)
    else if (event.key === 'End') move(items.length - 1)
    else if ((event.key === 'Enter' || event.key === ' ') && at >= 0) {
      event.preventDefault()
      event.stopPropagation()
      choose(FIGURE_SYMBOLS[at], true)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
      buttonRef.current?.focus()
    } else if (event.key === 'Tab') setOpen(false)
    else event.stopPropagation() // the grid's own shortcuts must not see keys typed in the menu
  }

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={'bs-btn bs-btn--quiet bs-figure-grid-toolbar-btn bs-insert-symbol-btn' + (open ? ' bs-btn--on' : '')}
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Insert symbol"
        title={disabled ? (disabledReason ?? 'Insert symbol') : 'Insert symbol'}
        data-toolbar="insert-symbol"
        // keeps the editing textarea focused (and its caret) through the click, as Bold / Italic do
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || ((e.key === 'Enter' || e.key === ' ') && !open)) {
            e.preventDefault()
            e.stopPropagation()
            focusFirstRef.current = true
            if (open) menuRef.current?.querySelector<HTMLButtonElement>('[data-symbol-id]')?.focus()
            else setOpen(true)
          }
        }}
      >
        <span aria-hidden="true" className="bs-insert-symbol-glyph">▶</span>
        <span aria-hidden="true" className="bs-figure-grid-caret">▾</span>
      </button>
      {open &&
        position &&
        createPortal(
          <div
            ref={menuRef}
            className="bs-insert-symbol-menu"
            role="menu"
            aria-label="Insert symbol"
            data-insert-symbol-menu="true"
            style={{ top: position.top, left: position.left }}
            onKeyDown={onMenuKeyDown}
          >
            {FIGURE_SYMBOLS.map((symbol) => (
              <button
                key={symbol.id}
                type="button"
                role="menuitem"
                className="bs-btn-bare bs-insert-symbol-item"
                data-symbol-id={symbol.id}
                aria-label={symbol.label}
                title={symbol.label}
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => choose(symbol, e.detail === 0)}
              >
                {symbol.char}
              </button>
            ))}
          </div>,
          document.body
        )}
    </>
  )
}

export default InsertSymbolMenu
