import { Fragment, useEffect, useRef, useState } from 'react'
import { hideContextMenu, isContextMenuCustom, isContextMenuDivider, useContextMenuState } from '../state/contextMenu'
import { moveMenuFocus } from '../state/menuArrows'
import './ContextMenu.css'

const WIDTH_ESTIMATE = 220
const ROW_HEIGHT_ESTIMATE = 28

// Prompt 335: the choices stand to the right of their entry, or to its left / moved up where they would leave the window
function placeChoices(el: HTMLDivElement | null): void {
  if (!el) return
  const box = el.getBoundingClientRect()
  if (box.right > window.innerWidth - 4) {
    el.style.left = 'auto'
    el.style.right = '100%'
  }
  if (box.bottom > window.innerHeight - 4) el.style.top = `${window.innerHeight - 8 - box.bottom}px`
}

// Generic reusable right-click menu: position at cursor, dismiss on outside click/Escape,
// disabled items with tooltips. No feature-specific knowledge — callers (TreeRow today; crop
// canvas items later) supply their own entries via showContextMenu().
function ContextMenu(): JSX.Element | null {
  const state = useContextMenuState()
  const menuRef = useRef<HTMLDivElement>(null)
  const [openChoices, setOpenChoices] = useState<string | null>(null) // Prompt 335: the entry (by label) whose choices are shown beside it
  useEffect(() => setOpenChoices(null), [state])

  useEffect(() => {
    if (!state || state.demo === true) return // Prompt 217 (TU-45): a demo's menu is closed by the demo, never by a press

    function onPointerDown(e: PointerEvent): void {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) hideContextMenu()
    }
    function onKeyDown(e: KeyboardEvent): void {
      if (e.key === 'Escape') hideContextMenu()
    }
    // Prompt 284 (K-12): Up / Down walk the entries (the format row is one stop; Left / Right inside it are its own). Captured, so the view under the menu does not move too.
    function onArrow(e: KeyboardEvent): void {
      const active = document.activeElement as HTMLElement | null
      const choices = active?.closest<HTMLElement>('.bs-context-menu-choices') ?? null
      if (e.key === 'ArrowRight' && active?.getAttribute('aria-haspopup') === 'menu' && menuRef.current?.contains(active)) {
        e.preventDefault()
        e.stopPropagation()
        setOpenChoices(active.dataset['menuLabel'] ?? null)
        window.requestAnimationFrame(() => moveMenuFocus(menuRef.current?.querySelector<HTMLElement>('.bs-context-menu-choices') ?? null, 'ArrowDown'))
        return
      }
      if (e.key === 'ArrowLeft' && choices) {
        e.preventDefault()
        e.stopPropagation()
        choices.parentElement?.querySelector<HTMLButtonElement>('button')?.focus()
        setOpenChoices(null)
        return
      }
      if (choices && (e.key === 'ArrowDown' || e.key === 'ArrowUp') && moveMenuFocus(choices, e.key)) {
        e.preventDefault()
        e.stopPropagation()
        return
      }
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && moveMenuFocus(menuRef.current, e.key)) {
        e.preventDefault()
        e.stopPropagation()
      }
    }
    // Capture phase so this closes the menu before any other click handler underneath runs.
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keydown', onArrow, true)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keydown', onArrow, true)
    }
  }, [state])

  if (!state) return null
  const anyIcon = state.entries.some((entry) => !isContextMenuDivider(entry) && !isContextMenuCustom(entry) && entry.icon !== undefined)

  // Clamp so the menu never renders off-screen near the edges.
  const estimatedHeight = state.entries.length * ROW_HEIGHT_ESTIMATE + 8
  const left = Math.max(4, Math.min(state.x, window.innerWidth - WIDTH_ESTIMATE - 4))
  const top = Math.max(4, Math.min(state.y, window.innerHeight - estimatedHeight - 4))

  return (
    // Prompt 217 (TU-45): a menu the tutorial's demo opened is drawn the same but takes no press (its clicks are drawn by the demo, never run)
    <div className="bs-context-menu" ref={menuRef} role="menu" style={state.demo === true ? { left, top, pointerEvents: 'none' } : { left, top }} data-demo-owned={state.demo === true ? 'true' : undefined}>
      {state.entries.map((entry, i) =>
        isContextMenuDivider(entry) ? (
          <div key={`divider-${i}`} className="bs-context-menu-divider" />
        ) : isContextMenuCustom(entry) ? (
          <Fragment key={`custom-${entry.key}`}>{entry.custom}</Fragment>
        ) : entry.choices ? (
          <div key={entry.label} className="bs-context-menu-parent" onMouseEnter={() => setOpenChoices(entry.label)} onMouseLeave={() => setOpenChoices(null)}>
            <button type="button" role="menuitem" className="bs-btn-bare bs-context-menu-item" data-menu-label={entry.label} aria-haspopup="menu" aria-expanded={openChoices === entry.label} onClick={() => setOpenChoices(entry.label)}>
              {anyIcon && <span className="bs-context-menu-icon" aria-hidden="true">{entry.icon}</span>}
              {entry.label}
              <svg className="bs-context-menu-more" viewBox="0 0 12 12" aria-hidden="true"><path d="M4.5 2.5 8 6l-3.5 3.5" /></svg>
            </button>
            {openChoices === entry.label && (
              <div className="bs-context-menu bs-context-menu-choices" role="menu" aria-label={entry.label} ref={placeChoices}>
                {entry.choices.map((choice) => (
                  <Fragment key={choice.label}>
                    {choice.action && <div className="bs-context-menu-divider" />}
                    <button
                      type="button"
                      role={choice.action ? 'menuitem' : 'menuitemradio'}
                      aria-checked={choice.action ? undefined : choice.checked}
                      className="bs-btn-bare bs-context-menu-item"
                      data-menu-label={choice.label}
                      disabled={choice.disabled}
                      onClick={() => {
                        hideContextMenu()
                        choice.onClick()
                      }}
                    >
                      <span className="bs-context-menu-icon" aria-hidden="true">{choice.checked && <svg className="bs-context-menu-tick" viewBox="0 0 12 12"><path d="m2.5 6.5 2.5 2.5 4.5-6" /></svg>}</span>
                      <span>
                        <span className="bs-context-menu-choice-label">{choice.label}</span>
                        {choice.note && <span className="bs-context-menu-note">{choice.note}</span>}
                      </span>
                    </button>
                  </Fragment>
                ))}
              </div>
            )}
          </div>
        ) : (
          <button
            key={entry.label}
            type="button"
            role="menuitem"
            className="bs-btn-bare bs-context-menu-item"
            data-menu-label={entry.label}
            disabled={entry.disabled}
            title={entry.disabled ? entry.disabledReason : undefined}
            onClick={() => {
              hideContextMenu()
              entry.onClick()
            }}
          >
            {anyIcon && <span className="bs-context-menu-icon" aria-hidden="true">{entry.icon}</span>}
            {entry.label}
            {entry.hint}
          </button>
        )
      )}
    </div>
  )
}

export default ContextMenu
