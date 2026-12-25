import { useCallback, useRef, useState, type ReactNode } from 'react'
import './CollapsibleResizablePane.css'

export interface CollapsibleResizablePaneProps {
  // 'bottom' — R3-PANELS Task 1b (the quantification results strip) — resizes along the vertical
  // axis instead of horizontal; the width/minWidth/maxWidth props below are reused unchanged as
  // "size along the resize axis" (px) rather than renamed to size/minSize/maxSize, so the existing
  // left/right callers (ThreePaneLayout.tsx) need no changes.
  side: 'left' | 'right' | 'bottom'
  initialWidth: number
  minWidth: number
  maxWidth: number
  label: string
  paneClassName: string
  children: ReactNode
  // Prompt 322 (WN-1): shown collapsed while true (Prepare's Inspector while the welcome page shows), with no collapse button; the user's own collapsed / open state and width
  // are kept and come back when it turns false
  forceCollapsed?: boolean
}

// §3.2's one generic collapse/resize mechanism. The component intentionally knows only which
// side of the canvas it sits on; every pane-specific concern stays with its child content.
function CollapsibleResizablePane({
  side,
  initialWidth,
  minWidth,
  maxWidth,
  label,
  paneClassName,
  children,
  forceCollapsed = false
}: CollapsibleResizablePaneProps): JSX.Element {
  const vertical = side === 'bottom'
  const [size, setSize] = useState(initialWidth)
  const [ownCollapsed, setCollapsed] = useState(false)
  const collapsed = ownCollapsed || forceCollapsed
  const dragState = useRef<{ start: number; startSize: number } | null>(null)
  // MOT-2 (Prompt 276): while the divider is dragged the pane follows the pointer with no easing (the collapse tween is off)
  const [resizing, setResizing] = useState(false)
  // Wave 320 end check: when `forceCollapsed` flips (the welcome page goes because an image was picked) the pane jumps to its width with no tween. With the tween the
  // canvas is measured while the pane is still opening, and the picture's one fit-to-pane per image is computed for a canvas wider than it ends up.
  // The flag stays on until the user's own collapse or divider drag, which tween as before.
  const [lastForced, setLastForced] = useState(forceCollapsed)
  const [jump, setJump] = useState(false)
  if (lastForced !== forceCollapsed) {
    setLastForced(forceCollapsed)
    setJump(true)
  }

  const onDividerPointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      dragState.current = { start: vertical ? event.clientY : event.clientX, startSize: size }
      setResizing(true)
      setJump(false)
      event.currentTarget.setPointerCapture(event.pointerId)
    },
    [vertical, size]
  )

  const onDividerPointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (!dragState.current) return
      const delta = (vertical ? event.clientY : event.clientX) - dragState.current.start
      // Same "divider sits on the pane's leading edge" reasoning for all three sides: dragging
      // toward the pane shrinks it, dragging away grows it. left's divider trails the pane (grow
      // on positive delta); right's and bottom's divider leads it (grow on negative delta, i.e.
      // dragging left/up away from the pane below/beside it).
      const sizeDelta = side === 'left' ? delta : -delta
      setSize(Math.min(maxWidth, Math.max(minWidth, dragState.current.startSize + sizeDelta)))
    },
    [side, vertical, minWidth, maxWidth]
  )

  const onDividerPointerUp = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    dragState.current = null
    setResizing(false)
    event.currentTarget.releasePointerCapture(event.pointerId)
  }, [])

  const pane = (
    <div
      className={`bs-pane bs-collapsible-pane${vertical ? ' bs-collapsible-pane--vertical' : ''}${resizing || jump ? ' bs-collapsible-pane--resizing' : ''} ${paneClassName}`}
      style={
        vertical
          ? { height: collapsed ? 0 : size, minHeight: collapsed ? 0 : minWidth }
          : { width: collapsed ? 0 : size, minWidth: collapsed ? 0 : minWidth }
      }
    >
      {!collapsed && children}
    </div>
  )

  const collapseGlyph = vertical ? (collapsed ? '˄' : '˅') : side === 'left' ? (collapsed ? '›' : '‹') : collapsed ? '‹' : '›'
  const boundary = forceCollapsed ? null : (
    <div className={`bs-pane-boundary bs-pane-boundary--${side}${collapsed ? ' bs-pane-boundary--collapsed' : ''}`}>
      <button
        type="button"
        className={collapsed ? 'bs-btn-bare bs-collapse-bump' : 'bs-btn-bare bs-collapse-chevron'}
        onClick={() => {
          setJump(false)
          setCollapsed((current) => !current)
        }}
        aria-label={`${collapsed ? 'Expand' : 'Collapse'} ${label}`}
      >
        {collapsed ? (
          <>
            <span className="bs-collapse-bump__label">{label}</span>
            <span className="bs-collapse-bump__triangle" aria-hidden="true" />
          </>
        ) : (
          collapseGlyph
        )}
      </button>
      {!collapsed && (
        <div
          className="bs-divider"
          onPointerDown={onDividerPointerDown}
          onPointerMove={onDividerPointerMove}
          onPointerUp={onDividerPointerUp}
        />
      )}
    </div>
  )

  return side === 'left' ? (
    <>
      {pane}
      {boundary}
    </>
  ) : (
    <>
      {boundary}
      {pane}
    </>
  )
}

export default CollapsibleResizablePane
