import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  KIND_LABELS,
  describeEditsCounts,
  timeAgo,
  type ClipboardEntry,
  type CellRangePreview,
  type CropPreview,
  type EditsPreview,
  type ShapePreview
} from '../../../shared/clipboardHistory'
import { CLIPBOARD_WINDOW_CLASS } from '../../../shared/selectionScope'
import { availabilityFor, clipboardHistory, pasteClipboardEntry, useClipboardContext, useClipboardHistory } from '../state/clipboardHistoryStore'
import './ClipboardWindow.css'

// §3.7 (rev 209) — the Clipboard mini window: a small, NON-MODAL floating window showing the latest in-app copies as graphic cards,
// newest first (capped at 6 by the history). It never takes focus from the canvas or a text editor (every press inside it
// is default-prevented, so a text edit in progress is not blurred), only its own rectangle receives pointer events, and a click on
// a card pastes it through the normal paste path (clipboardHistoryStore's pasters).

const WIDTH = 220
const MARGIN = 8
// Remembered for the session only (module state: it survives the window being toggled closed and open again).
let savedPosition: { x: number; y: number } | null = null
let savedCollapsed = false

function clamp(position: { x: number; y: number }, width: number, height: number): { x: number; y: number } {
  return {
    x: Math.max(MARGIN, Math.min(position.x, window.innerWidth - width - MARGIN)),
    y: Math.max(MARGIN, Math.min(position.y, window.innerHeight - height - MARGIN))
  }
}

const thumbnailCache = new Map<string, string | null>()

function CropThumb({ preview }: { preview: CropPreview }): JSX.Element {
  const [url, setUrl] = useState<string | null | undefined>(() => thumbnailCache.get(preview.annotationId))
  useEffect(() => {
    if (thumbnailCache.has(preview.annotationId)) return
    let cancelled = false
    void window.api.cropBrowser
      .thumbnail(preview.annotationId)
      .then((value) => {
        thumbnailCache.set(preview.annotationId, value ?? null)
        if (!cancelled) setUrl(value ?? null)
      })
      .catch(() => {
        if (!cancelled) setUrl(null)
      })
    return () => {
      cancelled = true
    }
  }, [preview.annotationId])
  return url ? <img className="bs-clip-thumb" src={url} alt="" /> : <span className="bs-clip-thumb bs-clip-thumb--empty" aria-hidden="true" />
}

const MAX_GRID_COLUMNS = 8
const MAX_GRID_ROWS = 5

function MiniGrid({ preview }: { preview: CellRangePreview }): JSX.Element {
  const columns = Math.min(preview.columns, MAX_GRID_COLUMNS)
  const rows = Math.min(preview.rows, MAX_GRID_ROWS)
  return (
    <div className="bs-clip-grid" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${rows}, 16px)` }}>
      {preview.cells
        .filter((cell) => cell.column < columns && cell.row < rows)
        .map((cell) => (
          <span
            key={`${cell.row}:${cell.column}`}
            className="bs-clip-grid-cell"
            style={{
              gridColumn: `${cell.column + 1} / span ${Math.min(cell.columnSpan, columns - cell.column)}`,
              gridRow: `${cell.row + 1} / span ${Math.min(cell.rowSpan, rows - cell.row)}`,
              background: cell.fill ?? undefined
            }}
          >
            {cell.text}
          </span>
        ))}
      {(preview.columns > columns || preview.rows > rows) && <span className="bs-clip-grid-more">…</span>}
    </div>
  )
}

function ShapeGlyph({ preview }: { preview: ShapePreview }): JSX.Element {
  const common = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6 } as const
  return (
    <svg className="bs-clip-shape" width="44" height="30" viewBox="0 0 44 30" aria-hidden="true">
      {preview.shapeType === 'rectangle' && <rect x="5" y="5" width="34" height="20" rx="1.5" {...common} />}
      {preview.shapeType === 'oval' && <ellipse cx="22" cy="15" rx="17" ry="10" {...common} />}
      {preview.shapeType === 'line' && <path d="M5 24L39 6" {...common} strokeLinecap="round" />}
      {preview.shapeType === 'arrow' && <path d="M5 24L37 8M37 8l-9 0.5M37 8l-3.5 8" {...common} strokeLinecap="round" strokeLinejoin="round" />}
      {preview.shapeType === 'chart' && <path d="M8 25V5M8 25H38M13 25V15h5v10M22 25V9h5v16M31 25V18h5v7" {...common} strokeLinecap="round" strokeLinejoin="round" />}
      {preview.shapeType === 'textBox' && (
        <>
          <rect x="5" y="5" width="34" height="20" rx="1.5" {...common} strokeDasharray="3 2" />
          <text x="22" y="20" textAnchor="middle" fontSize="13" fontWeight="700" fill="currentColor">T</text>
        </>
      )}
    </svg>
  )
}

function EntryBody({ entry }: { entry: ClipboardEntry }): JSX.Element {
  switch (entry.kind) {
    case 'crop':
      return <CropThumb preview={entry.preview as CropPreview} />
    case 'cellRange': {
      const preview = entry.preview as CellRangePreview
      return (
        <div className="bs-clip-grid-wrap">
          <MiniGrid preview={preview} />
          <span className="bs-clip-dims">{preview.rows} × {preview.columns}</span>
        </div>
      )
    }
    case 'shape':
      return <ShapeGlyph preview={entry.preview as ShapePreview} />
    case 'edits':
      return <span className="bs-clip-counts">{describeEditsCounts(entry.preview as EditsPreview)}</span>
  }
}

function ClipboardWindow({ isOpen }: { isOpen: boolean }): JSX.Element | null {
  const entries = useClipboardHistory()
  const context = useClipboardContext()
  const rootRef = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState<{ x: number; y: number }>(() => savedPosition ?? { x: window.innerWidth - WIDTH - 24, y: 56 })
  const [collapsed, setCollapsed] = useState(savedCollapsed)
  const [now, setNow] = useState(() => Date.now())
  const drag = useRef<{ dx: number; dy: number } | null>(null)

  // "time ago" refreshes while the window is open.
  useEffect(() => {
    if (!isOpen) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 20000)
    return () => window.clearInterval(timer)
  }, [isOpen])

  // Keep the window inside the app window after any size change (its own height changes with the number of cards).
  useLayoutEffect(() => {
    const el = rootRef.current
    if (!el) return
    const keepInside = (): void => {
      const next = clamp(position, el.offsetWidth, el.offsetHeight)
      if (next.x !== position.x || next.y !== position.y) {
        setPosition(next)
        savedPosition = next
      }
    }
    keepInside()
    window.addEventListener('resize', keepInside)
    return () => window.removeEventListener('resize', keepInside)
  })

  if (!isOpen) return null

  const onHeaderPointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    event.preventDefault() // never take focus from the canvas / a text editor
    if ((event.target as HTMLElement).closest('button')) return
    drag.current = { dx: event.clientX - position.x, dy: event.clientY - position.y }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const onHeaderPointerMove = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (!drag.current || !rootRef.current) return
    const next = clamp({ x: event.clientX - drag.current.dx, y: event.clientY - drag.current.dy }, rootRef.current.offsetWidth, rootRef.current.offsetHeight)
    setPosition(next)
    savedPosition = next
  }
  const onHeaderPointerUp = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (!drag.current) return
    drag.current = null
    event.currentTarget.releasePointerCapture(event.pointerId)
  }
  const toggleCollapsed = (): void => {
    setCollapsed((current) => {
      savedCollapsed = !current
      return !current
    })
  }

  return (
    <div
      ref={rootRef}
      className={`${CLIPBOARD_WINDOW_CLASS}${collapsed ? ' bs-clipboard-window--collapsed' : ''}`}
      style={{ left: position.x, top: position.y, width: collapsed ? undefined : WIDTH }}
      role="region"
      aria-label="Clipboard"
      // Pressing anywhere inside must not move focus (a text edit in progress keeps its caret, selection and pending text).
      onMouseDown={(event) => event.preventDefault()}
    >
      <div className="bs-clipboard-header" onPointerDown={onHeaderPointerDown} onPointerMove={onHeaderPointerMove} onPointerUp={onHeaderPointerUp}>
        <span className="bs-clipboard-title">Clipboard{entries.length > 0 ? ` (${entries.length})` : ''}</span>
        {!collapsed && entries.length > 0 && (
          <button type="button" className="bs-btn bs-btn--quiet bs-btn--sm bs-clipboard-clear" onClick={() => clipboardHistory.clear()}>
            Clear
          </button>
        )}
        <button type="button" className="bs-btn bs-btn--quiet bs-btn--sm bs-btn--icon bs-clipboard-collapse" onClick={toggleCollapsed} aria-label={collapsed ? 'Expand Clipboard' : 'Collapse Clipboard'} title={collapsed ? 'Expand' : 'Collapse'}>
          {collapsed ? '▸' : '▾'}
        </button>
      </div>
      {!collapsed && (
        <div className="bs-clipboard-list">
          {entries.length === 0 ? (
            <p className="bs-clipboard-empty">Nothing copied yet. Crops, cell ranges, shapes and edits you copy appear here.</p>
          ) : (
            entries.map((entry) => {
              const availability = availabilityFor(entry, context)
              return (
                <div
                  key={entry.id}
                  className={`bs-clip-card${availability.enabled ? '' : ' bs-clip-card--disabled'}`}
                  role="button"
                  aria-disabled={!availability.enabled}
                  title={availability.hint ?? 'Click to paste'}
                  onClick={() => {
                    if (availability.enabled) pasteClipboardEntry(entry)
                  }}
                >
                  <button
                    type="button"
                    className="bs-btn bs-btn--quiet bs-btn--sm bs-btn--icon bs-btn--glyph bs-clip-remove"
                    aria-label="Remove from clipboard history"
                    title="Remove"
                    onClick={(event) => {
                      event.stopPropagation()
                      clipboardHistory.remove(entry.id)
                    }}
                  >
                    ×
                  </button>
                  <div className="bs-clip-body">
                    <EntryBody entry={entry} />
                  </div>
                  <div className="bs-clip-meta">
                    <span className="bs-clip-kind">{KIND_LABELS[entry.kind]}</span>
                    <span className="bs-clip-source">{entry.source}</span>
                    <span className="bs-clip-time">{timeAgo(entry.createdAt, now)}</span>
                  </div>
                  {!availability.enabled && availability.hint && <div className="bs-clip-hint">{availability.hint}</div>}
                </div>
              )
            })
          )}
        </div>
      )}
    </div>
  )
}

export default ClipboardWindow
