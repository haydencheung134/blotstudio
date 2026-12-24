import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import TypeIcon, { type TypeIconType } from '../filesystem/TypeIcon'
import { goToSourceImage, requestNavigateToImage } from '../../state/navigateToImage'
import { requestNavigateToFigure } from '../../state/navigateToFigure'
import {
  LIBRARY_SEARCH_GROUP_ORDER,
  type LibrarySearchChip,
  type LibrarySearchKind,
  type LibrarySearchResponse,
  type LibrarySearchRow
} from '../../../../shared/librarySearchTypes'
import { effectiveMotion } from '../../state/motion'
import './LibrarySearchOverlay.css'

// §7.1.10 — the global advanced-search overlay: one field, kind chips, grouped ranked results. It only
// reads (librarySearch:query) and then hands the chosen result to the one-shot navigation requests of
// §10.0.5 / navigateToFigure.ts; it holds no app state and the tab underneath is untouched while open.

const DEBOUNCE_MS = 150
const SPINNER_DELAY_MS = 300
const GROUP_PAGE = 25
const FETCH_LIMIT = 200

const CHIPS: Array<{ id: LibrarySearchChip; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'imagesAndSets', label: 'Images & sets' },
  { id: 'folders', label: 'Folders' },
  { id: 'figures', label: 'Figures' },
  { id: 'crops', label: 'Crops' },
  { id: 'figureText', label: 'Figure text' }
]
const GROUP_LABEL: Record<LibrarySearchKind, string> = {
  imagesAndSets: 'Images & sets',
  figures: 'Figures',
  crops: 'Crops',
  folders: 'Folders',
  figureText: 'Figure text'
}

function iconFor(row: LibrarySearchRow): TypeIconType {
  switch (row.kind) {
    case 'imageSet': return 'imageSet'
    case 'folder': return 'folder'
    case 'figure': return 'figurePanel'
    case 'template': return 'figurePanelTemplate'
    case 'figureText': return 'figurePanel'
    default: return 'image' // image and crop
  }
}

type Entry = { type: 'row'; row: LibrarySearchRow } | { type: 'more'; group: LibrarySearchKind; remaining: number }

function openResult(row: LibrarySearchRow): void {
  switch (row.kind) {
    case 'image':
    case 'imageSet':
    case 'folder':
      requestNavigateToImage({ imageId: row.id })
      return
    case 'crop':
      void goToSourceImage(row.id)
      return
    default:
      requestNavigateToFigure({ panelId: row.id, name: row.title, isTemplate: row.isTemplate === true || row.kind === 'template', cellId: row.cellId, shapeId: row.shapeId })
  }
}

function Highlighted({ text, range }: { text: string; range: [number, number] }): JSX.Element {
  if (range[1] <= range[0]) return <>{text}</>
  return (
    <>
      {text.slice(0, range[0])}
      <mark className="bs-lsearch-hit">{text.slice(range[0], range[1])}</mark>
      {text.slice(range[1])}
    </>
  )
}

function LibrarySearchOverlay({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }): JSX.Element | null {
  // Unmounted when closed so every opening starts clean (empty field, All chip).
  return isOpen ? <OverlayBody onClose={onClose} /> : null
}

function OverlayBody({ onClose }: { onClose: () => void }): JSX.Element {
  const [query, setQuery] = useState('')
  const [chip, setChip] = useState<LibrarySearchChip>('all')
  const [response, setResponse] = useState<LibrarySearchResponse | null>(null)
  const [pending, setPending] = useState(false)
  const [showSpinner, setShowSpinner] = useState(false)
  const [failed, setFailed] = useState(false)
  const [expanded, setExpanded] = useState<Set<LibrarySearchKind>>(new Set())
  const [highlight, setHighlight] = useState(0)
  const requestSeq = useRef(0)
  const listRef = useRef<HTMLDivElement>(null)

  const trimmed = query.trim()

  // Debounced query; a response is applied only if it is still the latest request (no stale results).
  useEffect(() => {
    const seq = ++requestSeq.current
    if (trimmed === '') {
      setResponse(null)
      setPending(false)
      setShowSpinner(false)
      setFailed(false)
      return
    }
    const kinds: LibrarySearchKind[] = chip === 'all' ? [...LIBRARY_SEARCH_GROUP_ORDER] : [chip]
    let spinnerTimer: number | undefined
    const timer = window.setTimeout(() => {
      setPending(true)
      spinnerTimer = window.setTimeout(() => {
        if (requestSeq.current === seq) setShowSpinner(true)
      }, SPINNER_DELAY_MS)
      window.api.librarySearch
        .query({ q: trimmed, kinds, limit: FETCH_LIMIT })
        .then((result) => {
          if (requestSeq.current !== seq) return
          setResponse(result)
          setFailed(false)
        })
        .catch(() => {
          if (requestSeq.current === seq) setFailed(true)
        })
        .finally(() => {
          if (requestSeq.current !== seq) return
          window.clearTimeout(spinnerTimer)
          setPending(false)
          setShowSpinner(false)
        })
    }, DEBOUNCE_MS)
    return () => {
      window.clearTimeout(timer)
      window.clearTimeout(spinnerTimer)
    }
  }, [trimmed, chip])

  // Group -> shown entries (25 per group until expanded, then a "Show N more" row).
  const groups = useMemo(() => {
    if (!response) return []
    return LIBRARY_SEARCH_GROUP_ORDER.map((group) => {
      const rows = response.rows.filter((row) => row.group === group)
      const total = response.totals[group]
      const visible = expanded.has(group) ? rows : rows.slice(0, GROUP_PAGE)
      const entries: Entry[] = visible.map((row) => ({ type: 'row', row }))
      if (!expanded.has(group) && total > GROUP_PAGE) entries.push({ type: 'more', group, remaining: total - GROUP_PAGE })
      return { group, total, shownRows: rows.length, entries }
    }).filter((group) => group.total > 0)
  }, [response, expanded])
  const flat = useMemo(() => groups.flatMap((group) => group.entries), [groups])

  useEffect(() => {
    setHighlight(0)
  }, [response, chip])
  useEffect(() => {
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [highlight, flat])

  const activate = useCallback(
    (entry: Entry | undefined): void => {
      if (!entry) return
      if (entry.type === 'more') {
        setExpanded((current) => new Set([...current, entry.group]))
        return
      }
      onClose()
      openResult(entry.row)
    },
    [onClose]
  )

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      onClose()
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      setHighlight((current) => Math.min(flat.length - 1, current + 1))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setHighlight((current) => Math.max(0, current - 1))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      activate(flat[highlight])
    }
  }

  let entryIndex = -1
  return (
    <div className="bs-modal-overlay bs-lsearch-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()} onKeyDown={onKeyDown}>
      <div className="bs-lsearch" role="dialog" aria-modal="true" aria-label="Search library">
        <div className="bs-lsearch-field">
          <input
            autoFocus
            className="bs-lsearch-input"
            type="text"
            value={query}
            placeholder="Search names, tags, notes, crops, figure text…"
            aria-label="Search library"
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => setQuery(event.currentTarget.value)}
          />
          {/* D-2 (Prompt 282): the spinner keeps turning under Reduced (it says work is happening); under Off it is the static `Loading…` text */}
          {showSpinner && (effectiveMotion() === 'off' ? <span className="bs-lsearch-loading" role="status" aria-label="Searching">Loading…</span> : <span className="bs-lsearch-spinner" role="status" aria-label="Searching" />)}
        </div>
        <div className="bs-lsearch-chips" role="group" aria-label="Result kinds">
          {CHIPS.map((entry) => (
            <button key={entry.id} type="button" className={`bs-btn-bare bs-lsearch-chip${chip === entry.id ? ' bs-lsearch-chip--active' : ''}`} aria-pressed={chip === entry.id} onClick={() => setChip(entry.id)}>
              {entry.label}
            </button>
          ))}
        </div>
        <div className="bs-lsearch-results" ref={listRef}>
          {trimmed === '' ? (
            <p className="bs-lsearch-hint">Type to search every name, tag, note, crop and figure text in the library. Use several words to narrow (each must match).</p>
          ) : failed ? (
            <p className="bs-lsearch-hint" role="alert">Search failed. Try again.</p>
          ) : response && flat.length === 0 && !pending ? (
            <p className="bs-lsearch-hint">No results</p>
          ) : (
            groups.map((group) => (
              <section key={group.group} className="bs-lsearch-group">
                <h3 className="bs-lsearch-group-title">
                  {GROUP_LABEL[group.group]} <span className="bs-lsearch-count">{group.total}</span>
                </h3>
                {group.entries.map((entry) => {
                  entryIndex += 1
                  const active = entryIndex === highlight
                  const index = entryIndex
                  if (entry.type === 'more') {
                    return (
                      <button key={`more-${group.group}`} type="button" className={`bs-btn-bare bs-lsearch-more${active ? ' bs-lsearch-row--active' : ''}`} data-active={active} onMouseEnter={() => setHighlight(index)} onClick={() => activate(entry)}>
                        Show {entry.remaining} more
                      </button>
                    )
                  }
                  const { row } = entry
                  return (
                    <button
                      key={`${row.kind}-${row.id}-${row.cellId ?? row.shapeId ?? ''}`}
                      type="button"
                      className={`bs-btn-bare bs-lsearch-row${active ? ' bs-lsearch-row--active' : ''}`}
                      data-active={active}
                      onMouseEnter={() => setHighlight(index)}
                      onClick={() => activate(entry)}
                    >
                      <TypeIcon type={iconFor(row)} size={16} className="bs-lsearch-icon" />
                      <span className="bs-lsearch-text">
                        <span className="bs-lsearch-title">{row.title}</span>
                        <span className="bs-lsearch-snippet">
                          matched in {row.matchedField}: <Highlighted text={row.snippet} range={row.highlight} />
                        </span>
                        {row.path && <span className="bs-lsearch-path">{row.path}</span>}
                      </span>
                    </button>
                  )
                })}
                {expanded.has(group.group) && group.total > group.shownRows && (
                  <p className="bs-lsearch-capnote">Showing the first {group.shownRows} of {group.total}. Refine the search to narrow further.</p>
                )}
              </section>
            ))
          )}
        </div>
      </div>
    </div>
  )
}

export default LibrarySearchOverlay
