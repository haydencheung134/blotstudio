import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CropBrowserItem } from '../../../../shared/figurePanelTypes'
import { appendUnique, indicatorText, needsNextPage, nextPageIndex, refreshLimit, visibleIndexRange } from '../../../../shared/cropBrowserScroll'
import {
  CROP_BROWSER_MODES,
  NAV_KEYS,
  modeForStop,
  modeSpec,
  nextCardIndex,
  normalizeCropBrowserViewMode,
  placeViewLabels,
  recentMarker,
  stopForMode,
  viewLabelAnchor,
  viewStopCss,
  type CropBrowserViewMode,
  type NavKey
} from '../../../../shared/cropBrowserView'
import { clickColumn, type SortColumnState } from '../filesystem/treeSort'
import { sortIndicatorFor } from '../../../../shared/sortIndicator'
import TreeColumnHeader from '../filesystem/TreeColumnHeader'
import EntrySearchBar from '../filesystem/EntrySearchBar'
import { firstMatchRange, normalizeQuery } from '../filesystem/entrySearch'
import { formatTimestampCompact } from '../filesystem/treeFormat'
import '../filesystem/FilesystemTree.css'
import TrendShapesPanel from './TrendShapesPanel'
import { useTrendShapesBridge } from './TrendShapesBridge'
import { subscribeDataChanged } from '../../state/dataInvalidation'
import { showContextMenu } from '../../state/contextMenu'
import { registerDemoContextMenu } from '../../state/demoMenus'
import { goToSourceImageMenuItem } from '../../state/navigateToImage'
import { DUPLICATE_IMAGE_LABEL, requestDuplicateImages } from '../../state/duplicateImages'
import { requestConvertFigureHelp } from '../../state/convertFigureHelp'
import { CONVERT_MENU_LABEL } from '../../../../shared/newFigureProposal'
import { isViewOnlyNow } from '../../state/viewOnly'
import type { ContextMenuEntry } from '../../state/contextMenu'
import { subscribeLibraryItemCreated } from '../../state/libraryItemCreated'
import './CropBrowser.css'
import { STORED_FILE_MISSING_TEXT } from '../../../../shared/restoreTypes'
import DelayedLoading from '../common/DelayedLoading' // MOT-8 (Prompt 280): `Loading…` only after 300 ms

interface CropBrowserProps {
  selectedId: string | null
  onSelect: (annotationId: string) => void
  // 2026-08-26 feedback — distinct from selectedId (armed-for-insertion, §10.4): purely a visual
  // pointer at whichever card corresponds to a crop cell the user just clicked in the grid.
  highlightedId?: string | null
}

// §10.0.2 rev 213 — larger thumbnails for the Cards / Large cards modes are fetched per card, lazily, after the list has already
// rendered with the 48 px one (never blocking it). Bounded renderer-side cache, keyed by crop + size + its last edit.
const bigThumbCache = new Map<string, string>()
const BIG_THUMB_CACHE_MAX = 120

function CardThumb({ item, bucket, fallback }: { item: CropBrowserItem; bucket: 144 | 300 | 48; fallback: string }): JSX.Element {
  const key = `${item.annotationId}:${bucket}:${item.lastEditedAt}`
  const [big, setBig] = useState<string | undefined>(() => bigThumbCache.get(key))
  useEffect(() => {
    if (bucket === 48) return
    const cached = bigThumbCache.get(key)
    if (cached) {
      setBig(cached)
      return
    }
    let cancelled = false
    void window.api.cropBrowser
      .thumbnail(item.annotationId, bucket)
      .then((url) => {
        if (!url) return
        bigThumbCache.set(key, url)
        if (bigThumbCache.size > BIG_THUMB_CACHE_MAX) {
          const oldest = bigThumbCache.keys().next().value
          if (oldest !== undefined) bigThumbCache.delete(oldest)
        }
        if (!cancelled) setBig(url)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [key, bucket, item.annotationId])
  const src = big ?? fallback
  if (!src && item.sourceMissing) return <span className="bs-crop-browser-card-thumb bs-crop-browser-thumb--missing">{STORED_FILE_MISSING_TEXT}</span> // Prompt 256 (RS-2)
  return src ? <img className="bs-crop-browser-card-thumb" src={src} alt="" draggable={false} /> : <span className="bs-crop-browser-card-thumb bs-crop-browser-card-thumb--empty" aria-hidden />
}

// CB-2 (Rev 298): a card's tags on one line. The tags that fit are shown; the rest are a `+N` badge (the full list is the row's hover title).
// The widths come from a hidden copy of the row (every tag and the widest badge), so nothing is clipped by the card.
const TAG_GAP_PX = 4
function CardTags({ tags }: { tags: string[] }): JSX.Element | null {
  const rowRef = useRef<HTMLSpanElement>(null)
  const measureRef = useRef<HTMLSpanElement>(null)
  const [shown, setShown] = useState(tags.length)
  const tagsKey = tags.join('')
  useLayoutEffect(() => {
    const row = rowRef.current
    const measure = measureRef.current
    if (!row || !measure) return
    const fit = (): void => {
      const widths = Array.from(measure.children, (el) => el.getBoundingClientRect().width)
      const count = tags.length
      const badge = widths[count] ?? 0
      const available = row.clientWidth
      let used = 0
      let kept = 0
      for (let i = 0; i < count; i++) {
        const withTag = used + (i > 0 ? TAG_GAP_PX : 0) + widths[i]
        const reserveBadge = i + 1 < count ? TAG_GAP_PX + badge : 0
        if (withTag + reserveBadge > available) break
        used = withTag
        kept = i + 1
      }
      setShown(kept)
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(row)
    return () => observer.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the tags are keyed by tagsKey
  }, [tagsKey])
  if (tags.length === 0) return null
  return (
    <>
      <span ref={rowRef} className="bs-crop-browser-card-tags" title={tags.join(', ')}>
        {/* no tag fits: the first one is cut with an ellipsis (its full text is the row's hover title) and the rest are `+N` */}
        {(shown === 0 ? tags.slice(0, 1) : tags.slice(0, shown)).map((tag) => (
          <span key={tag} className={`bs-crop-browser-card-tag${shown === 0 ? ' bs-crop-browser-card-tag--cut' : ''}`}>
            {tag}
          </span>
        ))}
        {shown < tags.length && <span className="bs-crop-browser-card-tag bs-crop-browser-card-tag--more">{`+${tags.length - (shown === 0 ? 1 : shown)}`}</span>}
      </span>
      <span ref={measureRef} className="bs-crop-browser-card-tags-measure" aria-hidden="true">
        {tags.map((tag) => (
          <span key={tag} className="bs-crop-browser-card-tag">
            {tag}
          </span>
        ))}
        <span className="bs-crop-browser-card-tag bs-crop-browser-card-tag--more">{`+${tags.length}`}</span>
      </span>
    </>
  )
}

// §10.0.2 rev 213 — the 4-stop discrete view slider. A native range input snaps to whole stops and is keyboard accessible (arrows,
// Home / End); the current mode's name is shown in a bubble over the thumb while it is being dragged or has the keyboard focus.
function ViewModeSlider({ mode, onChange }: { mode: CropBrowserViewMode; onChange: (mode: CropBrowserViewMode) => void }): JSX.Element {
  const stop = stopForMode(mode)
  const last = CROP_BROWSER_MODES.length - 1
  // UI-29 follow-up (user decision: nudge only on collision): the labels are measured and placed in px - on their ticks when they fit, a middle label moved just enough
  // to clear its neighbour when they would touch. Before the first measurement (and without layout) they sit on their ticks by CSS alone.
  const labelsRef = useRef<HTMLDivElement>(null)
  const [labelLefts, setLabelLefts] = useState<number[] | null>(null)
  useLayoutEffect(() => {
    const box = labelsRef.current
    if (!box) return
    const measure = (): void => {
      const widths = Array.from(box.children, (child) => (child as HTMLElement).offsetWidth)
      const next = placeViewLabels(box.clientWidth, widths)
      setLabelLefts((prev) => (prev && prev.length === next.length && prev.every((v, i) => Math.abs(v - next[i]) < 0.5) ? prev : next))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(box)
    return () => observer.disconnect()
  }, [mode]) // the active label is bold, so its width changes with the mode
  return (
    <div className="bs-crop-view-slider">
      <div className="bs-crop-view-track">
        <input
          type="range"
          min={0}
          max={last}
          step={1}
          value={stop}
          aria-label="Crop view"
          aria-valuetext={modeSpec(mode).label}
          onChange={(event) => onChange(modeForStop(Number(event.target.value)))}
        />
        <div className="bs-crop-view-ticks" aria-hidden="true">
          {CROP_BROWSER_MODES.map((spec, i) => (
            <span key={spec.mode} className={spec.mode === mode ? 'bs-crop-view-tick bs-crop-view-tick--on' : 'bs-crop-view-tick'} style={{ left: viewStopCss(i, CROP_BROWSER_MODES.length) }} />
          ))}
        </div>
      </div>
      {/* The name of each view under its tick (UI-29: placed from the real knob width; first starts at its tick, last ends at its tick); clicking a name picks that view too. */}
      <div className="bs-crop-view-labels" ref={labelsRef}>
        {CROP_BROWSER_MODES.map((spec, i) => (
          <button
            key={spec.mode}
            type="button"
            tabIndex={-1}
            className={`bs-btn-bare bs-crop-view-label bs-crop-view-label--${viewLabelAnchor(i, CROP_BROWSER_MODES.length)}${spec.mode === mode ? ' bs-crop-view-label--on' : ''}`}
            style={labelLefts ? { left: labelLefts[i], transform: 'none' } : { left: viewStopCss(i, CROP_BROWSER_MODES.length) }}
            onClick={() => onChange(spec.mode)}
          >
            {spec.label}
          </button>
        ))}
      </div>
    </div>
  )
}

// Details view: the column widths (px) of Name / Protein / Modified / Source image, adjustable by dragging the header borders.
const DETAIL_THUMB_PX = 26
const DETAIL_GAP_PX = 8
const DETAIL_MIN_COLUMN_PX = 48
const DETAIL_DEFAULT_WIDTHS = [120, 90, 76, 130]
const DETAIL_HEADERS = ['Name', 'Protein', 'Edited', 'Source image']

// Prompt 193: the Details view has ONE header row - the column titles are the sort control (it had a second row of sort buttons above it doing the same job). Name and Modified sort (the two
// columns that have a sort field); Protein and Source image are plain titles. The active sort shows the same triangle the lists use.
const DETAIL_SORT_FIELDS: Array<SortColumnState['field'] | null> = ['name', null, 'edited', null]

function DetailsHeader({
  widths,
  onResize,
  sortColumns,
  onSort,
  sortDisabled
}: {
  widths: number[]
  onResize: (index: number, width: number) => void
  sortColumns: readonly SortColumnState[]
  onSort: (field: SortColumnState['field']) => void
  sortDisabled: boolean
}): JSX.Element {
  return (
    <div className="bs-crop-details-header" role="row">
      <span />
      {DETAIL_HEADERS.map((label, index) => {
        const field = DETAIL_SORT_FIELDS[index]
        const indicator = field ? sortIndicatorFor(sortColumns, field) : null
        return (
        <span
          key={label}
          className={`bs-crop-details-header-cell${field && !sortDisabled ? ' bs-crop-details-header-cell--sortable' : ''}${indicator && indicator.state !== 'inactive' ? ' bs-crop-details-header-cell--sorted' : ''}`}
          role="columnheader"
          aria-sort={indicator ? indicator.ariaSort : undefined}
          onClick={field && !sortDisabled ? () => onSort(field) : undefined}
        >
          {label}
          {indicator && (
            <svg className={`bs-tree-col-arrow${indicator.strong ? ' bs-tree-col-arrow--active' : ''}`} width="8" height="12" viewBox="0 0 8 12" fill="currentColor" aria-hidden="true">
              {indicator.showUp && <path d="M4 0.5 7.5 5H0.5Z" />}
              {indicator.showDown && <path d="M4 11.5 0.5 7H7.5Z" />}
            </svg>
          )}
          <span
            className="bs-crop-details-resize"
            onClick={(event) => event.stopPropagation()}
            onPointerDown={(event) => {
              event.preventDefault()
              const startX = event.clientX
              const startWidth = widths[index]
              const handle = event.currentTarget
              handle.setPointerCapture(event.pointerId)
              const onMove = (move: PointerEvent): void => onResize(index, Math.max(DETAIL_MIN_COLUMN_PX, startWidth + move.clientX - startX))
              const onUp = (): void => {
                window.removeEventListener('pointermove', onMove)
                window.removeEventListener('pointerup', onUp)
              }
              window.addEventListener('pointermove', onMove)
              window.addEventListener('pointerup', onUp)
            }}
          />
        </span>
        )
      })}
    </div>
  )
}

// §7.1's crop-library List View, minimum viable form per this prompt's scope note: a plain
// paginated list (no search bar yet — nothing in this prompt's scope, crop insertion §10.4, needs
// one). Selection is lifted to the parent (MyFiguresView) as of §10.4 — FigureGridCanvas needs to
// read which crop is currently selected to drive click-to-insert.
function CropBrowser({ selectedId, onSelect, highlightedId }: CropBrowserProps): JSX.Element {
  const [activeTab, setActiveTab] = useState<'crops' | 'trendShapes'>('crops')
  // 10.7.12 - an armed Trend Shape is disarmed by leaving the Trend Shapes tab.
  const { setArmedCellShape } = useTrendShapesBridge()
  useEffect(() => {
    if (activeTab !== 'trendShapes') setArmedCellShape(null)
  }, [activeTab, setArmedCellShape])
  // UI-4 (Prompt 147): ONE continuous list - pages are loaded as the user nears the end and appended; no pager
  const [listVersion, setListVersion] = useState(0)
  const [loadingMore, setLoadingMore] = useState(false)
  const [range, setRange] = useState<{ first: number; last: number } | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const [items, setItems] = useState<CropBrowserItem[]>([])
  const [recentIds, setRecentIds] = useState<string[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [annotationsRevision, setAnnotationsRevision] = useState(0)
  const [searchValue, setSearchValue] = useState('')
  const normalizedSearchQuery = normalizeQuery(searchValue)
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState('')
  const [newItemIds, setNewItemIds] = useState<Set<string>>(() => new Set())
  // §10.0.2 rev 213 — the view mode: remembered in the app settings (default List; a missing or invalid stored value is List).
  const [viewMode, setViewMode] = useState<CropBrowserViewMode>('list')
  const mode = modeSpec(viewMode)
  // Roving focus (tabindex): which card of the current page holds the single tab stop.
  const [focusIndex, setFocusIndex] = useState(0)
  const cardRefs = useRef<Array<HTMLButtonElement | null>>([])
  // Prompt 217 (spec Rev 301 TU-45): the tutorial's demo shows a crop card's right-click menu at a point: the same entries as the card's own right-click (UI only)
  useEffect(
    () =>
      registerDemoContextMenu((x, y) => {
        const index = cardRefs.current.findIndex((card) => {
          if (!card) return false
          const r = card.getBoundingClientRect()
          return r.width > 0 && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
        })
        const item = index >= 0 ? items[index] : undefined
        return item ? cropCardMenu(item.annotationId) : null
      }),
    [items]
  )
  const [detailWidths, setDetailWidths] = useState<number[]>(DETAIL_DEFAULT_WIDTHS)
  const resizeDetailColumn = (index: number, width: number): void => setDetailWidths((current) => current.map((w, i) => (i === index ? width : w)))
  const detailsStyle =
    viewMode === 'details'
      ? ({
          '--bs-crop-details-cols': `${DETAIL_THUMB_PX}px ${detailWidths.map((w) => `${w}px`).join(' ')}`,
          '--bs-crop-details-min': `${DETAIL_THUMB_PX + detailWidths.reduce((a, b) => a + b, 0) + DETAIL_GAP_PX * detailWidths.length + 16}px`
        } as React.CSSProperties)
      : undefined
  // §10.0.2 — reuses row 37's own clickColumn state machine directly (treeSort.ts), not a second
  // parallel sort-cycling implementation. Empty array = the pane's own default (Modified
  // descending), matching this pane's pre-§10.0.2 hardcoded ordering exactly.
  const [sortColumns, setSortColumns] = useState<SortColumnState[]>([])
  const onColumnClick = (field: SortColumnState['field']): void => {
    setSortColumns((prev) => clickColumn(prev, field))
    // a changed sort restarts the list from the top (the load effect below resets on sortColumns)
  }

  useEffect(() => {
    let cancelled = false
    void window.api.fileNav
      .readSettings()
      .then((settings) => {
        if (!cancelled) setViewMode(normalizeCropBrowserViewMode(settings.cropBrowserViewMode))
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])

  const changeViewMode = (next: CropBrowserViewMode): void => {
    if (next === viewMode) return
    setViewMode(next)
    void window.api.fileNav.writeSettings({ cropBrowserViewMode: next }).catch(() => undefined)
  }

  useEffect(() => {
    const timeout = window.setTimeout(() => setDebouncedSearchQuery(normalizedSearchQuery), 150)
    return () => window.clearTimeout(timeout)
  }, [normalizedSearchQuery])

  useEffect(() => subscribeLibraryItemCreated('crops', (ids) => setNewItemIds(new Set(ids))), [])
  useEffect(() => {
    setNewItemIds((current) => current.size > 0 && !current.has(selectedId ?? '') ? new Set() : current)
  }, [selectedId])

  // My Figures stays mounted while Upload & Label is active. Refresh draggable crop cards when
  // creation or channel-membership changes replace annotation ids, otherwise a visible stale
  // card can carry an id that no longer exists and silently fail when dropped into a figure.
  // The same notification refreshes the recently-edited marker, so it moves live as crops are edited.
  useEffect(() => subscribeDataChanged('annotations', () => setAnnotationsRevision((value) => value + 1)), [])

  // A new sort / search / view mode starts the list again from the top (page 0, replacing what is shown).
  const resetKey = `${debouncedSearchQuery}|${JSON.stringify(sortColumns)}|${mode.pageSize}`
  const itemsRef = useRef<CropBrowserItem[]>([])
  useEffect(() => {
    itemsRef.current = items
  }, [items])
  const lastResetKey = useRef<string | null>(null)
  useEffect(() => {
    let cancelled = false
    const isReset = lastResetKey.current !== resetKey
    lastResetKey.current = resetKey
    // a reset shows page 0; any other trigger (a crop edit) refreshes the pages already shown, keeping the scroll position
    const limit = isReset ? mode.pageSize : refreshLimit(itemsRef.current.length, mode.pageSize)
    if (isReset) {
      setLoading(true)
      scrollRef.current?.scrollTo({ top: 0 })
    }
    void window.api.cropBrowser.list(0, limit, sortColumns, debouncedSearchQuery).then((result) => {
      if (cancelled) return
      setItems(result.items)
      setRecentIds(result.recentIds ?? [])
      setTotal(result.total)
      setLoading(false)
      if (isReset) setListVersion((v) => v + 1)
    })
    return () => {
      cancelled = true
    }
  }, [annotationsRevision, debouncedSearchQuery, sortColumns, mode.pageSize]) // eslint-disable-line react-hooks/exhaustive-deps

  // Load the next page when the user nears the end; append without duplicates. Guarded so a page that adds nothing new cannot loop.
  const loadMore = (): void => {
    const el = scrollRef.current
    if (!el || loading || loadingMore) return
    const shown = itemsRef.current.length
    if (!needsNextPage({ scrollTop: el.scrollTop, clientHeight: el.clientHeight, scrollHeight: el.scrollHeight }, shown, total, false)) return
    setLoadingMore(true)
    const startedFor = resetKey
    void window.api.cropBrowser.list(nextPageIndex(shown, mode.pageSize), mode.pageSize, sortColumns, debouncedSearchQuery).then((result) => {
      if (lastResetKey.current !== startedFor) return // the list was reset meanwhile
      const merged = appendUnique(itemsRef.current, result.items)
      setItems(merged)
      setTotal(merged.length === itemsRef.current.length ? merged.length : result.total) // nothing new: treat what is shown as everything (no endless loop)
      setLoadingMore(false)
    })
  }
  const updateRange = (): void => {
    const el = scrollRef.current
    if (!el) return
    // CB-5: the cards' positions in the scroll box's own content coordinates (offsetTop is measured from the nearest positioned ancestor, which is not the scroll box, so the footer counted the wrong cards)
    const boxTop = el.getBoundingClientRect().top - el.scrollTop
    const rects = cardRefs.current.slice(0, itemsRef.current.length).map((card) => {
      if (!card) return { top: 0, bottom: 0 }
      const r = card.getBoundingClientRect()
      return { top: r.top - boxTop, bottom: r.bottom - boxTop }
    })
    const next = visibleIndexRange(rects, el.scrollTop, el.scrollTop + el.clientHeight)
    setRange((current) => (current?.first === next?.first && current?.last === next?.last ? current : next))
  }
  const onScroll = (): void => {
    updateRange()
    loadMore()
  }
  // after every change of what is shown: refresh the indicator and top up a list that does not fill its pane
  useEffect(() => {
    updateRange()
    loadMore()
  })

  // A reset (new sort / search / mode): the tab stop goes to the armed card when it is in the list, else the first card. Appending a page never moves it.
  useEffect(() => {
    const armed = selectedId === null ? -1 : itemsRef.current.findIndex((item) => item.annotationId === selectedId)
    setFocusIndex(armed >= 0 ? armed : 0)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listVersion])

  const matchingIds = useMemo(() => items.map((item) => item.annotationId), [items])
  const navigateSearchResults = (direction: 'up' | 'down'): void => {
    const currentIndex = selectedId === null ? -1 : matchingIds.indexOf(selectedId)
    if (matchingIds.length === 0 || (direction === 'up' && currentIndex < 0)) return
    const targetIndex = direction === 'down'
      ? currentIndex < 0 ? 0 : Math.min(currentIndex + 1, matchingIds.length - 1)
      : Math.max(currentIndex - 1, 0)
    onSelect(matchingIds[targetIndex])
  }

  // §10.0.2 rev 213 — arrow-key navigation within the page's cards (the pure index math is cropBrowserView.nextCardIndex).
  // Enter / Space on a focused card is the button's own click, i.e. exactly `onSelect` (arming).
  const onGridKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (!NAV_KEYS.includes(event.key) || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
    const current = cardRefs.current.findIndex((el) => el !== null && el === document.activeElement)
    if (current < 0) return
    event.preventDefault()
    const next = nextCardIndex(current, event.key as NavKey, items.length, mode.columns)
    if (next < 0) return
    setFocusIndex(next)
    const el = cardRefs.current[next]
    el?.focus()
    el?.scrollIntoView({ block: 'nearest' })
  }

  return (
    <div className="bs-crop-browser">
      <div className="bs-crop-browser-tabs" role="tablist" aria-label="Crop pane">
        <button className="bs-btn-bare" id="bs-crops-tab" type="button" role="tab" aria-selected={activeTab === 'crops'} aria-controls="bs-crops-panel" onClick={() => setActiveTab('crops')}>
          Crops
        </button>
        <button className="bs-btn-bare" id="bs-trend-shapes-tab" type="button" role="tab" aria-selected={activeTab === 'trendShapes'} aria-controls="bs-trend-shapes-panel" onClick={() => setActiveTab('trendShapes')}>
          Shapes
        </button>
      </div>
      <div id="bs-crops-panel" role="tabpanel" aria-labelledby="bs-crops-tab" hidden={activeTab !== 'crops'} className="bs-crop-browser-tab-panel">
      <EntrySearchBar
        value={searchValue}
        onChange={setSearchValue}
        onArrowIntoResults={navigateSearchResults}
        onEnter={() => {
          if (selectedId && matchingIds.includes(selectedId)) onSelect(selectedId)
        }}
        onEsc={() => {
          setSearchValue('')
          ;(document.activeElement as HTMLElement | null)?.blur()
        }}
      />
      {/* §10.0.2 — "similar to the uploads" (§7.1.2's Filesystem tree headers), condensed into a
          row of small pill buttons rather than a wide table header (200px sidebar, §3.3). Reuses
          TreeColumnHeader's per-field rendering (label + arrow + badge + highlight) via its own
          cellClassName prop, not its multi-column table-row layout. */}
      {viewMode !== 'details' && (
      <div className="bs-crop-sort-bar">
        <TreeColumnHeader label="Name" field="name" sortColumns={sortColumns} onClick={onColumnClick} cellClassName="bs-crop-sort-btn" disabled={normalizedSearchQuery !== ''} />
        <TreeColumnHeader label="Edited" field="edited" sortColumns={sortColumns} onClick={onColumnClick} cellClassName="bs-crop-sort-btn" disabled={normalizedSearchQuery !== ''} />
        <TreeColumnHeader label="Created" field="created" sortColumns={sortColumns} onClick={onColumnClick} cellClassName="bs-crop-sort-btn" disabled={normalizedSearchQuery !== ''} />
        <TreeColumnHeader label="Tags" field="tags" sortColumns={sortColumns} onClick={onColumnClick} cellClassName="bs-crop-sort-btn" disabled={normalizedSearchQuery !== ''} />
      </div>
      )}
      <div ref={scrollRef} data-tutorial="crop-browser" className={`bs-crop-browser-scroll bs-crop-browser-scroll--${viewMode}`} style={detailsStyle} onKeyDown={onGridKeyDown} onScroll={onScroll} role="list" aria-label="Crops">
        {viewMode === 'details' && !loading && items.length > 0 && <DetailsHeader widths={detailWidths} onResize={resizeDetailColumn} sortColumns={sortColumns} onSort={onColumnClick} sortDisabled={normalizedSearchQuery !== ''} />}
        {loading ? (
          <DelayedLoading><div className="bs-crop-browser-empty">Loading…</div></DelayedLoading>
        ) : items.length === 0 ? (
          <div className="bs-crop-browser-empty">No crops yet.</div>
        ) : (
          items.map((item, index) => {
            const isSelected = selectedId === item.annotationId
            const isHighlighted = highlightedId === item.annotationId
            const isNew = newItemIds.has(item.annotationId)
            // Precedence (highest first): armed/selected > highlighted > new > recently edited (see cropBrowserView.recentMarker).
            const recent = recentMarker(recentIds, item.annotationId, { selected: isSelected, highlighted: isHighlighted, isNew })
            // A card shows ONLY the entry name and the protein (the source filename is on the native tooltip / the Details column).
            // CB-3 (Rev 298): a crop with no name at all reads `Unlabelled entry N` (muted; display only: not searched, not stored)
            const unlabelled = item.unlabelledNumber !== undefined && !item.entryName && !item.proteinName && !item.name
            const primary = item.entryName || item.proteinName || item.name || (item.unlabelledNumber !== undefined ? `Unlabelled entry ${item.unlabelledNumber}` : 'Unlabelled target')
            const secondary = item.entryName && item.proteinName ? item.proteinName : ''
            const tagList = item.tags ? item.tags.split(', ').filter((tag) => tag !== '') : []
            const nameClass = `bs-crop-browser-item-name${recent.italic ? ' bs-crop-browser-item-name--recent' : ''}${unlabelled ? ' bs-crop-browser-item-name--unlabelled' : ''}`
            const nameNode = <span className={nameClass} title={primary}>{unlabelled ? primary : renderSearchName(primary, normalizedSearchQuery)}</span>
            return (
              <button
                key={item.annotationId}
                ref={(element) => {
                  cardRefs.current[index] = element
                }}
                type="button"
                role="listitem"
                tabIndex={index === focusIndex ? 0 : -1}
                title={item.imageFilename}
                className={`bs-btn-bare bs-crop-browser-item bs-crop-browser-item--${viewMode}${isSelected ? ' bs-crop-browser-item--selected' : ''}${isHighlighted ? ' bs-crop-browser-item--highlighted' : ''}${isNew ? ' bs-crop-browser-item--new' : ''}${recent.outlineOpacity > 0 ? ' bs-crop-browser-item--recent' : ''}`}
                style={recent.outlineOpacity > 0 ? ({ '--bs-crop-recent-opacity': recent.outlineOpacity } as React.CSSProperties) : undefined}
                onClick={() => {
                  setFocusIndex(index)
                  onSelect(item.annotationId)
                }}
                // §10.0.5 — right-click offers "Go to source image" only; it never arms the card.
                onContextMenu={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  showContextMenu(e.clientX, e.clientY, cropCardMenu(item.annotationId))
                }}
                draggable
                onDragStart={(e) => {
                  // Post-launch addition — lets FigureGridCanvas's own onDrop (drag-and-drop crop
                  // insertion) read which crop this was without going through onSelect/selectedId at
                  // all; a custom MIME type so this never collides with an ordinary text/file drag.
                  e.dataTransfer.setData('application/x-blotstudio-crop-annotation-id', item.annotationId)
                  e.dataTransfer.effectAllowed = 'copy'
                }}
              >
                {viewMode === 'cards' || viewMode === 'largeCards' ? (
                  <>
                    <CardThumb item={item} bucket={mode.thumbnail} fallback={item.thumbnailDataUrl} />
                    <span className="bs-crop-browser-card-text">
                      {nameNode}
                      {secondary && <span className="bs-crop-browser-item-protein">{secondary}</span>}
                      {viewMode === 'largeCards' && <CardTags tags={tagList} />}
                    </span>
                  </>
                ) : viewMode === 'details' ? (
                  <>
                    {/* tiny thumbnail */}
                    {item.thumbnailDataUrl ? (
                      <img className="bs-crop-browser-detail-thumb" src={item.thumbnailDataUrl} alt="" width={26} height={26} draggable={false} />
                    ) : (
                      <span className="bs-crop-browser-detail-thumb bs-crop-browser-item-thumb--empty" aria-hidden={!item.sourceMissing} title={item.sourceMissing ? STORED_FILE_MISSING_TEXT : undefined} />
                    )}
                    {nameNode}
                    <span className="bs-crop-browser-detail-cell">{item.entryName ? item.proteinName : ''}</span>
                    <span className="bs-crop-browser-detail-cell bs-crop-browser-detail-cell--date">{formatTimestampCompact(item.lastEditedAt)}</span>
                    <span className="bs-crop-browser-detail-cell">{item.imageFilename}</span>
                  </>
                ) : (
                  <>
                    {/* §10.0.2 — 48x48 medium thumbnail, rasterized server-side (list()'s own
                        cache, cropBrowserRepository.ts) from the SAME §6.1 pipeline Copy as Image uses. */}
                    {item.thumbnailDataUrl ? (
                      <img className="bs-crop-browser-item-thumb" src={item.thumbnailDataUrl} alt="" width={48} height={48} draggable={false} />
                    ) : item.sourceMissing ? (
                      <span className="bs-crop-browser-item-thumb bs-crop-browser-thumb--missing">{STORED_FILE_MISSING_TEXT}</span>
                    ) : (
                      <span className="bs-crop-browser-item-thumb bs-crop-browser-item-thumb--empty" aria-hidden />
                    )}
                    <span className="bs-crop-browser-item-text">
                      {nameNode}
                      {secondary && <span className="bs-crop-browser-item-protein">{secondary}</span>}
                    </span>
                  </>
                )}
              </button>
            )
          })
        )}
      </div>
      {/* UI-4: the sticky position indicator replaces the pager */}
      {!loading && total > 0 && (
        <div className="bs-crop-browser-indicator" aria-live="polite">
          {indicatorText(range, total)}
        </div>
      )}
      <ViewModeSlider mode={viewMode} onChange={changeViewMode} />
      </div>
      <div className="bs-crop-browser-tab-panel" hidden={activeTab !== 'trendShapes'}>
        <TrendShapesPanel />
      </div>
    </div>
  )
}

// §10.0.5 `Go to source image`; Prompt 302 (DU-2): `Duplicate image` duplicates the crop's source image (not in a review package: it changes the library)
function cropCardMenu(annotationId: string): ContextMenuEntry[] {
  const entries: ContextMenuEntry[] = [goToSourceImageMenuItem(annotationId)]
  if (!isViewOnlyNow()) {
    entries.push({
      label: DUPLICATE_IMAGE_LABEL,
      onClick: () => {
        void window.api.cropBrowser.locateSourceImage(annotationId).then((imageId) => (imageId ? requestDuplicateImages([imageId]) : undefined))
      }
    })
    // Prompt 306 (AF-3): the help page with the crop's image named
    entries.push({
      label: CONVERT_MENU_LABEL,
      onClick: () => {
        void window.api.cropBrowser.locateSourceImage(annotationId).then((imageId) => (imageId ? requestConvertFigureHelp({ imageId }) : undefined))
      }
    })
  }
  return entries
}

function renderSearchName(name: string, query: string): JSX.Element | string {
  const range = firstMatchRange(name, query)
  if (!range) return name
  return <>{name.slice(0, range[0])}<mark className="bs-entry-search-match">{name.slice(range[0], range[1])}</mark>{name.slice(range[1])}</>
}

export default CropBrowser
