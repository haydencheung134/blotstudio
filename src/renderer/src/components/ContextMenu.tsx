import { Fragment, useEffect, useRef } from 'react'
import { hideContextMenu, isContextMenuCustom, isContextMenuDivider, useContextMenuState } from '../state/contextMenu'
import { moveMenuFocus } from '../state/menuArrows'
import './ContextMenu.css'

const WIDTH_ESTIMATE = 220
const ROW_HEIGHT_ESTIMATE = 28

// Generic reusable right-click menu: position at cursor, dismiss on outside click/Escape,
// disabled items with tooltips. No feature-specific knowledge — callers (TreeRow today; crop
// canvas items later) supply their own entries via showContextMenu().
function ContextMenu(): JSX.Element | null {
  const state = useContextMenuState()
  const menuRef = useRef<HTMLDivElement>(null)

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
