import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import './DraggableFloatingPanel.css'

export interface FloatingPanelPoint {
  x: number
  y: number
}

interface DraggableFloatingPanelProps {
  title: ReactNode
  children: ReactNode
  contentSize: { width: number; height: number }
  defaultPosition?: FloatingPanelPoint
  ariaLabel: string
  className?: string
  tutorialName?: string // Prompt 200: the tutorial's `data-tutorial` name for this panel (absent = none)
  positionStorageKey?: string
  sizeStorageKey?: string
  resizable?: boolean
  minContentSize?: { width: number; height: number }
  maxContentSize?: { width: number; height: number }
}

const VIEWPORT_MARGIN = 8

function initialPosition(width: number, requested?: FloatingPanelPoint): FloatingPanelPoint {
  if (requested) return requested
  return { x: Math.max(VIEWPORT_MARGIN, window.innerWidth - width - 24), y: 76 }
}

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

function storedSize(storageKey?: string): { width: number; height: number } | null {
  if (!storageKey) return null
  try {
    const parsed = JSON.parse(window.localStorage.getItem(storageKey) ?? 'null') as Partial<{ width: number; height: number }> | null
    return parsed && Number.isFinite(parsed.width) && Number.isFinite(parsed.height)
      ? { width: parsed.width as number, height: parsed.height as number }
      : null
  } catch {
    return null
  }
}

function DraggableFloatingPanel({
  title,
  children,
  contentSize,
  defaultPosition,
  ariaLabel,
  className,
  tutorialName,
  positionStorageKey,
  sizeStorageKey,
  resizable = false,
  minContentSize = contentSize,
  maxContentSize = contentSize
}: DraggableFloatingPanelProps): JSX.Element {
  const panelRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<{ pointerId: number; offsetX: number; offsetY: number } | null>(null)
  const resizeRef = useRef<{
    pointerId: number
    clientX: number
    clientY: number
    width: number
    height: number
    latestSize: { width: number; height: number }
  } | null>(null)
  const [position, setPosition] = useState(() => storedPosition(positionStorageKey) ?? initialPosition(contentSize.width, defaultPosition))
  // Prompt 212 (TU-17 amended): until the user moves the panel it follows its default place (the canvas recomputes it when the image or the window changes)
  const movedRef = useRef(storedPosition(positionStorageKey) !== null)
  const [size, setSize] = useState(() => storedSize(sizeStorageKey) ?? contentSize)

  const clampPosition = useCallback((point: FloatingPanelPoint): FloatingPanelPoint => {
    const rect = panelRef.current?.getBoundingClientRect()
    const panelWidth = rect?.width ?? size.width
    const panelHeight = rect?.height ?? size.height
    return {
      x: Math.max(VIEWPORT_MARGIN, Math.min(point.x, window.innerWidth - panelWidth - VIEWPORT_MARGIN)),
      y: Math.max(VIEWPORT_MARGIN, Math.min(point.y, window.innerHeight - panelHeight - VIEWPORT_MARGIN))
    }
  }, [size.height, size.width])

  const clampSize = useCallback((next: { width: number; height: number }) => ({
    width: Math.max(minContentSize.width, Math.min(next.width, maxContentSize.width, window.innerWidth - position.x - VIEWPORT_MARGIN)),
    height: Math.max(minContentSize.height, Math.min(next.height, maxContentSize.height, window.innerHeight - position.y - 40 - VIEWPORT_MARGIN))
  }), [maxContentSize.height, maxContentSize.width, minContentSize.height, minContentSize.width, position.x, position.y])

  useLayoutEffect(() => {
    const reclamp = (): void => setPosition((current) => clampPosition(current))
    reclamp()
    window.addEventListener('resize', reclamp)
    return () => window.removeEventListener('resize', reclamp)
  }, [clampPosition])

  useLayoutEffect(() => {
    setSize((current) => {
      const next = {
        width: Math.max(minContentSize.width, Math.min(current.width, maxContentSize.width)),
        height: Math.max(minContentSize.height, Math.min(current.height, maxContentSize.height))
      }
      return next.width === current.width && next.height === current.height ? current : next
    })
  }, [maxContentSize.height, maxContentSize.width, minContentSize.height, minContentSize.width])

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
      style={{ left: position.x, top: position.y, width: size.width }}
    >
      <div
        className="bs-draggable-floating-panel-titlebar"
        onPointerDown={(event) => {
          if ((event.target as HTMLElement).closest('button, input, select, textarea, a, [data-floating-panel-no-drag]')) return
          event.preventDefault()
          event.currentTarget.setPointerCapture(event.pointerId)
          dragRef.current = {
            pointerId: event.pointerId,
            offsetX: event.clientX - position.x,
            offsetY: event.clientY - position.y
          }
        }}
        onPointerMove={(event) => {
          const drag = dragRef.current
          if (!drag || drag.pointerId !== event.pointerId) return
          movedRef.current = true
          setPosition(clampPosition({ x: event.clientX - drag.offsetX, y: event.clientY - drag.offsetY }))
        }}
        onPointerUp={(event) => {
          if (dragRef.current?.pointerId !== event.pointerId) return
          dragRef.current = null
          event.currentTarget.releasePointerCapture(event.pointerId)
          // Prompt 212: the place is stored only when the user has moved the panel
          if (positionStorageKey && movedRef.current) {
            try {
              window.localStorage.setItem(positionStorageKey, JSON.stringify({ ...position, moved: true }))
            } catch {
              // The panel remains movable when renderer storage is unavailable.
            }
          }
        }}
        onPointerCancel={() => { dragRef.current = null }}
      >
        <div className="bs-draggable-floating-panel-title">{title}</div>
      </div>
      <div
        className="bs-draggable-floating-panel-content"
        style={{ width: '100%', height: size.height }}
      >
        {children}
      </div>
      {resizable && (
        <div
          className="bs-draggable-floating-panel-resize-handle"
          aria-label="Resize panel"
          role="separator"
          onPointerDown={(event) => {
            event.preventDefault()
            event.currentTarget.setPointerCapture(event.pointerId)
            resizeRef.current = {
              pointerId: event.pointerId,
              clientX: event.clientX,
              clientY: event.clientY,
              ...size,
              latestSize: size
            }
          }}
          onPointerMove={(event) => {
            const resize = resizeRef.current
            if (!resize || resize.pointerId !== event.pointerId) return
            const nextSize = clampSize({
              width: resize.width + event.clientX - resize.clientX,
              height: resize.height + event.clientY - resize.clientY
            })
            resize.latestSize = nextSize
            setSize(nextSize)
          }}
          onPointerUp={(event) => {
            if (resizeRef.current?.pointerId !== event.pointerId) return
            const completedResize = resizeRef.current
            resizeRef.current = null
            if (sizeStorageKey) {
              try {
                window.localStorage.setItem(sizeStorageKey, JSON.stringify(completedResize.latestSize))
              } catch {
                // Resizing still works when renderer storage is unavailable.
              }
            }
            event.currentTarget.releasePointerCapture(event.pointerId)
          }}
          onPointerCancel={() => { resizeRef.current = null }}
        />
      )}
    </div>
  )
}

export default DraggableFloatingPanel
