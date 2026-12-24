// §10A.2 - the virtualised thumbnail grid: fixed-height rows (a header row per group + card rows) mounted only near the viewport, a pinned group
// header, arrow-key focus across the grid, and the report of which figures are on screen (which drives the background render queue).
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type MouseEvent } from 'react'
import { highlightSegments, moveGridFocus, type GalleryGroup, type SearchResult } from '../../../../shared/galleryQuery'
import { buildGridRows, columnsFor, GRID_GAP, GRID_PAD, rowForFlatIndex, scrollToReveal, stickyHeader, visibleRows } from '../../../../shared/galleryGridLayout'
import { plainCardClick } from '../../../../shared/gallerySelection'
import { GALLERY_SIZE_PX } from '../../../../shared/galleryTypes'
import { cardsVersion, getCardState, retryFigure, setVisibleFigures, subscribeCards, type CardState } from './galleryRenditions'
import { formatGalleryDate } from '../../../../shared/galleryDates'
import { useViewOnly, VIEW_ONLY_TIP } from '../../state/viewOnly'

export const CARD_DRAG_TYPE = 'application/x-bs-gallery-figure'

export function cardMetrics(sizeStop: number): { width: number; renderHeight: number; height: number } {
  const width = GALLERY_SIZE_PX[sizeStop] ?? GALLERY_SIZE_PX[1]
  const renderHeight = Math.round(width * 0.72)
  const infoHeight = 22 + 17 // title + date edited: cards always show both (rev 232)
  return { width, renderHeight, height: renderHeight + infoHeight + 10 }
}


interface CardProps {
  result: SearchResult
  state: CardState | undefined
  width: number
  renderHeight: number
  focused: boolean
  searching: boolean
  onOpen: () => void
  onFocus: () => void
  onContext: (event: MouseEvent) => void
  onToggleStar: () => void
  checked: boolean
  anyChecked: boolean
  plainClickTicks?: boolean // UI-36: select mode in the grid - a plain click ticks the card
  onSelect: (mode: "toggle" | "range") => void
  // rev 232: the film strip uses this SAME card; dragging it onto a slot carries the figure id, and `current` marks the strip's active figure.
  dragId?: string
  current?: boolean
}

export const GalleryCard = memo(function GalleryCard({ result, state, width, renderHeight, focused, searching, onOpen, onFocus, onContext, onToggleStar, checked, anyChecked, onSelect, dragId, current, plainClickTicks = false }: CardProps): JSX.Element {
  const { figure } = result
  const viewOnly = useViewOnly() // Prompt 184 (RP-16): stars are the author's - the star keeps showing, greyed, `View only`
  const url = state?.url ?? state?.staleUrl ?? null
  const updating = state?.status === 'queued' || state?.status === 'rendering'
  const isEmpty = figure.cropCount === 0 && figure.cellText === ''
  const segments = searching ? highlightSegments(figure.title, result.match.titleRanges) : [{ text: figure.title, hit: false }]
  return (
    <div
      className={`bs-gallery-card${focused ? ' bs-gallery-card--focused' : ''}${checked ? ' bs-gallery-card--checked' : ''}${anyChecked ? ' bs-gallery-card--selecting' : ''}${current ? ' bs-gallery-card--current' : ''}`}
      style={{ width }}
      draggable={dragId !== undefined}
      onDragStart={dragId !== undefined ? (e) => { e.dataTransfer.setData(CARD_DRAG_TYPE, dragId); e.dataTransfer.effectAllowed = 'copyMove' } : undefined}
      role="gridcell"
      aria-label={figure.title}
      data-figure-id={figure.id}
      aria-selected={checked}
      onClick={(e) => {
        // Ctrl/Cmd-click toggles the check, Shift-click checks a range in the current order; a plain click only moves focus (UI-36: in select mode it ticks the card).
        if (e.shiftKey) onSelect("range")
        else if (e.ctrlKey || e.metaKey) onSelect("toggle")
        else if (plainClickTicks) onSelect("toggle")
        onFocus()
      }}
      onDoubleClick={onOpen}
      onContextMenu={onContext}
    >
      {/* Star: top-right (§10A.4). Checkbox: top-left, visible on hover or once anything is checked (§10A.5). */}
      <div className="bs-gallery-card-render" style={{ height: renderHeight }}>
        <button
          type="button"
          role="checkbox"
          aria-checked={checked}
          className={`bs-btn-bare bs-gallery-check${checked ? ' is-on' : ''}`}
          aria-label={`Select ${figure.title}`}
          title="Select (Ctrl-click toggles, Shift-click selects a range)"
          onClick={(e) => { e.stopPropagation(); onSelect(e.shiftKey ? "range" : "toggle"); onFocus() }}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          {checked ? "✓" : ""}
        </button>
        <button
          type="button"
          className={`bs-btn-bare bs-gallery-star${figure.starred ? ' is-on' : ''}`}
          aria-pressed={figure.starred}
          aria-label={figure.starred ? `Unstar ${figure.title}` : `Star ${figure.title}`}
          title={viewOnly ? VIEW_ONLY_TIP : figure.starred ? 'Unstar' : 'Star'}
          disabled={viewOnly}
          aria-disabled={viewOnly || undefined}
          onClick={(e) => { e.stopPropagation(); onToggleStar() }}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          {figure.starred ? '★' : '☆'}
        </button>
        {url ? <img src={url} alt="" draggable={false} /> : state?.status === 'error' ? null : <div className={`bs-gallery-card-placeholder${updating ? ' bs-gallery-card-placeholder--busy' : ''}`}>{isEmpty ? 'Empty figure' : ''}</div>}
        {state?.status === 'error' && (
          <div className="bs-gallery-card-error">
            <span>Unavailable</span>
            <button className="bs-btn bs-btn--sm" type="button" onClick={(e) => { e.stopPropagation(); retryFigure(figure.id) }} title={state.error ?? undefined}>Retry</button>
          </div>
        )}
        {url && updating && <span className="bs-gallery-card-updating">Updating</span>}
      </div>
      <div className="bs-gallery-card-title" title={figure.title}>
        {segments.map((s, i) => (s.hit ? <mark key={i}>{s.text}</mark> : <span key={i}>{s.text}</span>))}
      </div>
      <div className="bs-gallery-card-meta">{formatGalleryDate(figure.editedAt)}</div>
    </div>
  )
})

interface GridProps {
  active: boolean
  groups: GalleryGroup[]
  showHeaders: boolean
  sizeStop: number
  searching: boolean
  showing: boolean // false while a split view is on: the grid stays mounted (scroll position kept) but reports nothing visible
  focusIndex: number
  onFocusIndex: (index: number) => void
  onOpen: (flatIndex: number) => void
  onContext: (event: MouseEvent, result: SearchResult, flatIndex: number) => void
  onToggleStar: (figureId: string) => void
  selected: ReadonlySet<string>
  onSelect: (figureId: string, mode: "toggle" | "range") => void
  onSelectAll: () => void
  selecting: boolean // UI-36: select mode (or anything ticked): a tick box on every card
  gridRef: React.MutableRefObject<HTMLDivElement | null>
}

function GalleryGrid({ active, groups, showHeaders, sizeStop, searching, showing, focusIndex, onFocusIndex, onOpen, onContext, onToggleStar, selected, onSelect, onSelectAll, selecting, gridRef }: GridProps): JSX.Element {
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [scrollTop, setScrollTop] = useState(0)
  const savedScroll = useRef(0)
  useSyncExternalStore(subscribeCards, cardsVersion)

  useEffect(() => {
    const el = gridRef.current
    if (!el) return
    const observer = new ResizeObserver(() => setSize({ width: el.clientWidth, height: el.clientHeight }))
    observer.observe(el)
    setSize({ width: el.clientWidth, height: el.clientHeight })
    return () => observer.disconnect()
  }, [gridRef])

  // A hidden tab loses the scroll offset; put it back when the tab is shown again.
  useLayoutEffect(() => {
    if (active && showing && gridRef.current) gridRef.current.scrollTop = savedScroll.current
  }, [active, showing, gridRef])

  const flat = useMemo(() => groups.flatMap((g) => g.items), [groups])
  const metrics = cardMetrics(sizeStop)
  const columns = columnsFor(size.width, metrics.width)
  const layout = useMemo(
    () => buildGridRows(groups.map((g) => ({ key: g.key, label: g.label, count: g.items.length })), columns, metrics.height, showHeaders),
    [groups, columns, metrics.height, showHeaders]
  )
  const range = visibleRows(layout, scrollTop, size.height)
  const mounted = layout.rows.slice(range.start, range.end)
  const sticky = showHeaders ? stickyHeader(layout, scrollTop) : null

  // Tell the render queue which figures are on screen, in on-screen order.
  const visibleIds: string[] = []
  for (const row of mounted) {
    if (row.kind !== 'cards') continue
    for (let i = 0; i < row.length; i += 1) {
      const id = flat[row.flatStart + i]?.figure.id
      if (id && !visibleIds.includes(id)) visibleIds.push(id)
    }
  }
  const visibleKey = visibleIds.join('|')
  useEffect(() => {
    if (!showing) return // the film strip owns the visible set while a split view is on
    setVisibleFigures(active && visibleKey ? visibleKey.split('|') : [])
  }, [visibleKey, active, showing])

  const revealIndex = useCallback(
    (index: number): void => {
      const el = gridRef.current
      const row = rowForFlatIndex(layout, index)
      if (!el || !row) return
      const next = scrollToReveal(row, el.scrollTop, el.clientHeight, showHeaders ? 34 : 0)
      if (next !== el.scrollTop) el.scrollTop = next
    },
    [layout, gridRef, showHeaders]
  )
  useEffect(() => {
    if (focusIndex >= 0) revealIndex(focusIndex)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusIndex])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (flat.length === 0) return
    const key = event.key
    if (key === 'ArrowLeft' || key === 'ArrowRight' || key === 'ArrowUp' || key === 'ArrowDown' || key === 'Home' || key === 'End') {
      event.preventDefault()
      onFocusIndex(focusIndex < 0 ? 0 : moveGridFocus(focusIndex, key, columns, flat.length))
    } else if ((key === 'a' || key === 'A') && (event.ctrlKey || event.metaKey)) {
      event.preventDefault()
      onSelectAll()
    } else if ((key === 'x' || key === 'X') && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault()
      const r = flat[focusIndex]
      if (r) onSelect(r.figure.id, "toggle")
    } else if ((key === 's' || key === 'S') && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault()
      const r = flat[focusIndex]
      if (r) onToggleStar(r.figure.id)
    } else if (key === 'Enter' || key === ' ') {
      event.preventDefault()
      if (focusIndex >= 0) onOpen(focusIndex)
    }
  }

  return (
    <div
      ref={gridRef}
      className="bs-gallery-grid"
      tabIndex={0}
      role="grid"
      aria-label="Figures"
      onKeyDown={onKeyDown}
      onScroll={(e) => {
        savedScroll.current = e.currentTarget.scrollTop
        setScrollTop(e.currentTarget.scrollTop)
      }}
    >
      {sticky && scrollTop > sticky.top && (
        <div className="bs-gallery-sticky">
          <div className="bs-gallery-group-header">
            {sticky.label} <span>{sticky.groupCount}</span>
          </div>
        </div>
      )}
      <div style={{ height: layout.total, position: 'relative' }}>
        {mounted.map((row) =>
          row.kind === 'header' ? (
            <div key={`h-${row.groupKey}`} className="bs-gallery-group-header" style={{ position: 'absolute', top: row.top, left: 0, right: 0, height: row.height }}>
              {row.label} <span>{row.groupCount}</span>
            </div>
          ) : (
            <div key={`r-${row.groupKey}-${row.flatStart}`} role="row" className="bs-gallery-row" style={{ position: 'absolute', top: row.top, left: GRID_PAD, height: row.height, gap: GRID_GAP } as CSSProperties}>
              {Array.from({ length: row.length }, (_, i) => {
                const index = row.flatStart + i
                const result = flat[index]
                return (
                  <GalleryCard
                    key={`${row.groupKey}-${result.figure.id}`}
                    result={result}
                    state={getCardState(result.figure.id)}
                    width={metrics.width}
                    renderHeight={metrics.renderHeight}
                    focused={index === focusIndex}
                    searching={searching}
                    onOpen={() => onOpen(index)}
                    onToggleStar={() => onToggleStar(result.figure.id)}
                    checked={selected.has(result.figure.id)}
                    anyChecked={selecting}
                    plainClickTicks={plainCardClick(selecting) === 'toggle'}
                    onSelect={(mode) => onSelect(result.figure.id, mode)}
                    onFocus={() => {
                      onFocusIndex(index)
                      gridRef.current?.focus({ preventScroll: true })
                    }}
                    onContext={(e) => {
                      e.preventDefault()
                      onFocusIndex(index)
                      onContext(e, result, index)
                    }}
                  />
                )
              })}
            </div>
          )
        )}
      </div>
    </div>
  )
}

export default GalleryGrid
