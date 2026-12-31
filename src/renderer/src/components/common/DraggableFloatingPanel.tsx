import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import './DraggableFloatingPanel.css'

export interface FloatingPanelPoint {
  x: number
  y: number
}

interface DraggableFloatingPanelProps {
  title: ReactNode
  children: ReactNode
  defaultPosition?: FloatingPanelPoint
  ariaLabel: string
  className?: string
  tutorialName?: string // Prompt 200: the tutorial's `data-tutorial` name for this panel (absent = none)
  positionStorageKey?: string
}

const VIEWPORT_MARGIN = 8
const DRAG_THRESHOLD = 4 // px: a shorter move on a button of the title bar is a click on it

function storedPosition(storageKey?: string): FloatingPanelPoint | null {
  if (!storageKey) return null
  try {
    // Prompt 212 (TU-17 amended): only a place the user MOVED the panel to is kept (`moved`); an old value saved on open (before Prompt 212) is ignored
    const parsed = JSON.parse(window.localStorage.getItem(storageKey) ?? 'null') as (Partial<FloatingPanelPoint> & { moved?: boolean }) | null
    return parsed && parsed.moved === true && Number.isFinite(parsed.x) && Number.isFinite(parsed.y)
      ? { x: parsed.x as number, y: parsed.y as number }
      : null
  } catch {
    return null
  }
}

// A window over the app, as big as its content (Prompt 336: no resize handle any more), moved by its title bar.
function DraggableFloatingPanel({ title, children, defaultPosition, ariaLabel, className, tutorialName, positionStorageKey }: DraggableFloatingPanelProps): JSX.Element {
  const panelRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<{ pointerId: number; offsetX: number; offsetY: number; startX: number; startY: number; moving: boolean } | null>(null)
  const [position, setPosition] = useState(() => storedPosition(positionStorageKey) ?? defaultPosition ?? { x: window.innerWidth, y: 76 })
  // Prompt 212 (TU-17 amended): until the user moves the panel it follows its default place (the canvas recomputes it when the image or the window changes)
  const movedRef = useRef(storedPosition(positionStorageKey) !== null)

  const clampPosition = useCallback((point: FloatingPanelPoint): FloatingPanelPoint => {
    const rect = panelRef.current?.getBoundingClientRect()
    return {
      x: Math.max(VIEWPORT_MARGIN, Math.min(point.x, window.innerWidth - (rect?.width ?? 0) - VIEWPORT_MARGIN)),
      y: Math.max(VIEWPORT_MARGIN, Math.min(point.y, window.innerHeight - (rect?.height ?? 0) - VIEWPORT_MARGIN))
    }
  }, [])

  useLayoutEffect(() => {
    const reclamp = (): void => setPosition((current) => {
      const next = clampPosition(current)
      return current.x === next.x && current.y === next.y ? current : next
    })
    reclamp()
    const observer = new ResizeObserver(reclamp)
    if (panelRef.current) observer.observe(panelRef.current)
    window.addEventListener('resize', reclamp)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', reclamp)
    }
  }, [clampPosition])

  const defaultX = defaultPosition?.x
  const defaultY = defaultPosition?.y
  useLayoutEffect(() => {
    if (movedRef.current || defaultX === undefined || defaultY === undefined) return
    setPosition((current) => {
      const next = clampPosition({ x: defaultX, y: defaultY })
      return current.x === next.x && current.y === next.y ? current : next
    })
  }, [defaultX, defaultY, clampPosition])

  return (
    <div
      ref={panelRef}
      className={`bs-draggable-floating-panel${className ? ` ${className}` : ''}`}
      role="dialog"
      aria-label={ariaLabel}
      data-tutorial={tutorialName}
      style={{ left: position.x, top: position.y }}
    >
      <div
        className="bs-draggable-floating-panel-titlebar"
        onPointerDown={(event) => {
          if (event.button !== 0) return
          dragRef.current = { pointerId: event.pointerId, offsetX: event.clientX - position.x, offsetY: event.clientY - position.y, startX: event.clientX, startY: event.clientY, moving: false }
        }}
        onPointerMove={(event) => {
          const drag = dragRef.current
          if (!drag || drag.pointerId !== event.pointerId) return
          if (event.buttons === 0) {
            dragRef.current = null // released outside before the drag began
            return
          }
          if (!drag.moving) {
            if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < DRAG_THRESHOLD) return
            drag.moving = true
            event.currentTarget.setPointerCapture(event.pointerId) // from here the release is no click on the title's button
          }
          movedRef.current = true
          setPosition(clampPosition({ x: event.clientX - drag.offsetX, y: event.clientY - drag.offsetY }))
        }}
        onPointerUp={(event) => {
          const drag = dragRef.current
          if (drag?.pointerId !== event.pointerId) return
          dragRef.current = null
          if (!drag.moving) return
          event.currentTarget.releasePointerCapture(event.pointerId)
          // Prompt 212: the place is stored only when the user has moved the panel
          if (positionStorageKey) {
            try {
              window.localStorage.setItem(positionStorageKey, JSON.stringify({ ...position, moved: true }))
            } catch {
              // The panel remains movable when renderer storage is unavailable.
            }
          }
        }}
        onPointerCancel={() => { dragRef.current = null }}
      >
        {title}
      </div>
      {children}
    </div>
  )
}

export default DraggableFloatingPanel
