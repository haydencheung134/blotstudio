import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import type { HistoryListEntry } from '../../../shared/historyTypes'
import { VIEW_ONLY_TIP } from '../state/viewOnly'

// K-2 (Prompt 282, spec Rev 330): Undo and Redo as split buttons (the BTN-1 split look). The main part acts as Ctrl+Z / Ctrl+Shift+Z; the joined ▾ opens the
// last 10 steps of that stack, newest first, named in plain words. Choosing an entry goes down to it and including it (the entries above it are highlighted with it
// while it is pointed at, so the reach is visible). The list is a menu: arrows, Home / End, Enter, Esc; it closes after a choice. Disabled in a review package and
// with an empty stack, as the main part is.
export const HISTORY_ARROW = '▾'

interface HistorySplitButtonProps {
  kind: 'undo' | 'redo'
  icon: ReactNode
  enabled: boolean
  viewOnly: boolean
  onMain: () => void
  loadEntries: () => Promise<HistoryListEntry[]>
  onChoose: (entry: HistoryListEntry) => void
}

function HistorySplitButton({ kind, icon, enabled, viewOnly, onMain, loadEntries, onChoose }: HistorySplitButtonProps): JSX.Element {
  const [entries, setEntries] = useState<HistoryListEntry[] | null>(null)
  const [active, setActive] = useState(0)
  const wrapRef = useRef<HTMLSpanElement>(null)
  const menuRef = useRef<HTMLUListElement>(null)
  const arrowRef = useRef<HTMLButtonElement>(null)
  const open = entries !== null
  const label = kind === 'undo' ? 'Undo' : 'Redo'
  const verb = kind === 'undo' ? 'Undo to here' : 'Redo to here'
  const disabled = !enabled || viewOnly

  const close = (refocus: boolean): void => {
    setEntries(null)
    if (refocus) arrowRef.current?.focus()
  }

  // a disabled stack (an undo elsewhere emptied it, a package opened) closes the list
  useEffect(() => {
    if (disabled && open) setEntries(null)
  }, [disabled, open])

  useEffect(() => {
    if (!open) return undefined
    const onPointerDown = (event: PointerEvent): void => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) setEntries(null)
    }
    window.addEventListener('pointerdown', onPointerDown, true)
    return () => window.removeEventListener('pointerdown', onPointerDown, true)
  }, [open])

  // the keyboard lands on the first entry when the list opens
  useEffect(() => {
    if (open) menuRef.current?.querySelector<HTMLButtonElement>(`[data-history-index="${active}"]`)?.focus()
  }, [open, active])

  const toggle = async (): Promise<void> => {
    if (open) {
      close(false)
      return
    }
    const list = await loadEntries()
    if (list.length === 0) return
    setActive(0)
    setEntries(list)
  }

  const choose = (entry: HistoryListEntry): void => {
    close(true)
    onChoose(entry)
  }

  const onMenuKey = (event: KeyboardEvent<HTMLUListElement>): void => {
    if (!entries) return
    const last = entries.length - 1
    if (event.key === 'ArrowDown') setActive((i) => (i >= last ? 0 : i + 1))
    else if (event.key === 'ArrowUp') setActive((i) => (i <= 0 ? last : i - 1))
    else if (event.key === 'Home') setActive(0)
    else if (event.key === 'End') setActive(last)
    else if (event.key === 'Escape') close(true)
    else if (event.key === 'Tab') close(false)
    else return
    if (event.key !== 'Tab') event.preventDefault()
    event.stopPropagation()
  }

  const mainTitle = viewOnly ? VIEW_ONLY_TIP : kind === 'undo' ? 'Undo (Ctrl/Cmd+Z)' : 'Redo (Ctrl/Cmd+Shift+Z)'
  return (
    <span className="bs-topbar-history-split" ref={wrapRef} data-history-split={kind}>
      <button
        type="button"
        className="bs-btn bs-btn--quiet bs-btn--sm bs-btn--split-main bs-topbar-history-btn bs-topbar-icon-btn"
        onClick={onMain}
        disabled={disabled}
        title={mainTitle}
        aria-label={label}
      >
        {icon}
      </button>
      <button
        ref={arrowRef}
        type="button"
        className="bs-btn bs-btn--quiet bs-btn--sm bs-btn--split-arrow bs-topbar-history-btn bs-topbar-history-arrow"
        onClick={() => void toggle()}
        disabled={disabled}
        title={viewOnly ? VIEW_ONLY_TIP : kind === 'undo' ? 'The last 10 actions: undo several at once' : 'The last 10 undone actions: redo several at once'}
        aria-label={`${label} list`}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        {HISTORY_ARROW}
      </button>
      {entries && (
        <ul className="bs-topbar-history-menu" role="menu" aria-label={kind === 'undo' ? 'Undo actions' : 'Redo actions'} ref={menuRef} onKeyDown={onMenuKey}>
          {entries.map((entry, i) => (
            <li key={entry.seq} role="none">
              <button
                type="button"
                role="menuitem"
                tabIndex={i === active ? 0 : -1}
                className={`bs-btn-bare bs-topbar-history-item${i <= active ? ' bs-topbar-history-item--reach' : ''}`}
                data-history-index={i}
                data-history-seq={entry.seq}
                title={i === 0 ? `${verb}: 1 action` : `${verb}: ${i + 1} actions`}
                onPointerEnter={() => setActive(i)}
                onClick={() => choose(entry)}
              >
                {entry.name}
              </button>
            </li>
          ))}
        </ul>
      )}
    </span>
  )
}

export default HistorySplitButton
