import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { noteTutorialToolList } from '../../state/tutorial'
import { durationMs, motionReduced } from '../../state/motion'
import {
  CLOSE_GRACE_MS,
  HOLD_OPEN_MS,
  HOVER_OPEN_MS,
  GROUP_BAR_PREFIX,
  ROW_HEIGHT,
  RETRACT_BLEED,
  SETTLE_MS,
  SLIDE_MS,
  retractInset,
  settleOffset,
  listPlacement,
  moveHighlight,
  rowOffsets,
  type ListRow,
  type PickerGroup
} from '../../../../shared/toolbarPicker'

interface ToolPickerProps {
  group: PickerGroup
  // The static word in front of the entry (`Crop:`). Plain text: NOT part of the button, never moves.
  prefix: string
  // The current entry (the only moving, clickable part of the bar); null = nothing selected.
  entry: string | null
  // The radio entry currently shown (null = none, Quantify's region picker only).
  currentId: string | null
  // The entry is highlighted (soft blue) while its tool is active.
  barActive: boolean
  // A small coloured dot after the prefix (Crop: `Full image` is on).
  dot?: boolean
  rows: ListRow[]
  toggleChecked?: boolean
  toggleDisabled?: boolean
  // Quick click on the entry: never opens the list.
  onQuickClick: () => void
  // A radio entry was chosen (hover-click, or press-hold-drag-release).
  onChoose: (id: string) => void
  // The toggle row (Full image) was activated.
  onToggle?: () => void
  // Prompt 184 (RP-16): a picker that cannot act (a review package): it keeps showing its current entry, does not open and does not respond; `title` says why.
  disabled?: boolean
  disabledTitle?: string
  // Prompt 195 (KB-3): a tooltip for the enabled picker (Quantify's Region picker names Alt+2)
  title?: string
  // Prompt 240 (IR-18): a small ▾ right of the entry's text that opens the list on a click (hover / long press still do); a quick click on the text keeps its native behaviour
  arrow?: boolean
}

type OpenMode = 'hover' | 'hold' | 'keyboard'

// Prompt 205 (TU-21): the tutorial's demonstration cursor opens and closes a picker's list through these (UI only: no choice, no data, no synthetic event).
// Each mounted picker registers itself under its group; a demo asks for its group's list by name.
interface DemoPickerHandle {
  open: () => void
  close: () => void
}
const demoPickers = new Map<PickerGroup, DemoPickerHandle>()
export function openPickerForDemo(group: PickerGroup): boolean {
  const handle = demoPickers.get(group)
  if (!handle) return false
  handle.open()
  return true
}
export function closePickerForDemo(group: PickerGroup): void {
  demoPickers.get(group)?.close()
}

// §8.3 pop-up picker (rev 197): NOT a conventional drop-down. The bar is a static prefix plus the current entry;
// hovering ~400 ms or pressing-and-holding ~250 ms fans the whole fixed-order list out around the entry, with
// the current row exactly on it. The list is a free-floating overlay (a portal with fixed positioning), so it
// may extend beyond the canvas and covers everything else; it is flush (no extra padding) and defines its own
// left/right boundaries. All decisions live in shared/toolbarPicker.ts; this component only wires pointer and
// keyboard events (pointer capture for press-hold-drag-release) to them.
function ToolPicker({ group, prefix, entry, currentId, barActive, dot, rows, toggleChecked, toggleDisabled, onQuickClick, onChoose, onToggle, disabled = false, disabledTitle, title, arrow = false }: ToolPickerProps): JSX.Element {
  const wrapperRef = useRef<HTMLDivElement>(null)
  const barRef = useRef<HTMLButtonElement>(null)
  const roomRef = useRef<HTMLSpanElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const rowRefs = useRef<Array<HTMLButtonElement | null>>([])
  const hoverTimer = useRef<number | null>(null)
  const closeTimer = useRef<number | null>(null)
  const holdTimer = useRef<number | null>(null)
  const holding = useRef(false)
  const suppressClick = useRef(false)
  const settleTimer = useRef<number | null>(null)
  const [slide, setSlide] = useState<number | null>(null)
  const [retract, setRetract] = useState<{ top: number; bottom: number } | null>(null)
  const [open, setOpen] = useState<OpenMode | null>(null)
  const [highlight, setHighlight] = useState<number | null>(null)
  // The list's fixed position in the viewport (it overlays everything, so it is not clipped by the canvas).
  const [box, setBox] = useState<{ left: number; top: number; width: number; originY: number } | null>(null)
  const [slideFrom, setSlideFrom] = useState<-1 | 1>(1)

  const { tops, height } = rowOffsets(rows)
  const currentIndex = Math.max(0, rows.findIndex((row) => row.kind === 'entry' && row.id === currentId))

  const clearTimers = useCallback((): void => {
    for (const timer of [hoverTimer, closeTimer, holdTimer, settleTimer]) {
      if (timer.current !== null) window.clearTimeout(timer.current)
      timer.current = null
    }
  }, [])

  const close = useCallback(
    (returnFocus: boolean): void => {
      clearTimers()
      holding.current = false
      setSlide(null)
      setRetract(null)
      setOpen(null)
      setHighlight(null)
      if (returnFocus) barRef.current?.focus()
    },
    [clearTimers]
  )

  const demoOwned = useRef(false) // Prompt 210 (TU-26): the list on screen was opened by the demo (a run now lasts three plays while the user may act)
  const openList = (mode: OpenMode, fromDemo = false): void => {
    const bar = barRef.current
    if (!bar) return
    const rect = bar.getBoundingClientRect()
    // Viewport coordinates: the list may leave the canvas; it only slides down/up to stay inside the window.
    const placement = listPlacement({
      barTop: rect.top,
      currentRowTop: tops[currentIndex] ?? 0,
      listHeight: height,
      paneHeight: window.innerHeight
    })
    const top = rect.top + placement.offsetFromBar
    // R-4: with the triangle the entry is only as wide as its word; the list keeps the width of the widest row
    const column = roomRef.current?.getBoundingClientRect() ?? rect
    setBox({ left: column.left, top, width: column.width, originY: rect.top - top + ROW_HEIGHT / 2 })
    setHighlight(mode === 'keyboard' ? currentIndex : null)
    if (!fromDemo) noteTutorialToolList() // Prompt 204 (TU-20): drawing tour step 1 is done when the list opens (a demo's open does not count)
    demoOwned.current = fromDemo // Prompt 210: the demo closes only a list it opened itself (a user's own open list is left alone)
    setOpen(mode)
  }

  useEffect(() => clearTimers, [clearTimers])

  // Prompt 205: the demo's hooks; the latest closures are read at call time
  const demoOpenRef = useRef<() => void>(() => undefined)
  const demoCloseRef = useRef<() => void>(() => undefined)
  useEffect(() => {
    demoOpenRef.current = () => {
      if (!disabled && open === null) openList('hover', true)
    }
    demoCloseRef.current = () => {
      if (demoOwned.current) close(false)
      demoOwned.current = false
    }
  })
  useEffect(() => {
    const handle: DemoPickerHandle = { open: () => demoOpenRef.current(), close: () => demoCloseRef.current() }
    demoPickers.set(group, handle)
    return () => {
      if (demoPickers.get(group) === handle) demoPickers.delete(group)
    }
  }, [group])

  // Esc closes an open list FIRST (and is swallowed); with no list open Esc keeps its app-wide meaning.
  useEffect(() => {
    if (open === null) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      close(true)
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [open, close])

  // Keyboard-opened list: focus follows the highlighted row.
  useLayoutEffect(() => {
    if (open === 'keyboard' && highlight !== null) rowRefs.current[highlight]?.focus()
  }, [open, highlight])

  const rowIdAt = (x: number, y: number): number | null => {
    const element = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-picker-row]')
    if (!element || !listRef.current?.contains(element)) return null
    return Number(element.dataset.pickerRow)
  }

  const activateRow = (index: number): void => {
    const row = rows[index]
    if (!row) return
    if (row.kind === 'toggle') {
      if (toggleDisabled) {
        close(false)
        return
      }
      close(open === 'keyboard')
      onToggle?.()
      return
    }
    if (slide !== null) return // already settling
    if (index !== currentIndex) setSlideFrom(index < currentIndex ? -1 : 1)
    const returnFocus = open === 'keyboard'
    onChoose(row.id)
    // The whole list first slides to put the chosen row in line with the bar; only then does it collapse.
    const offset = settleOffset(tops[currentIndex] ?? 0, tops[index] ?? 0)
    if (offset === 0 || motionReduced()) { // MOT-3 (Prompt 276): Motion Reduced / Off closes at once
      close(returnFocus)
      return
    }
    // Slide the list into line with the bar and, at the same time, retract the unused rows into the chosen one.
    setSlide(offset)
    setRetract(retractInset(tops, height, index))
    if (settleTimer.current !== null) window.clearTimeout(settleTimer.current)
    settleTimer.current = window.setTimeout(() => close(returnFocus), durationMs('--bs-dur-exit') * (SETTLE_MS / SLIDE_MS)) // the list's own (scaled) retraction time
  }

  const keepOpen = (): void => {
    if (closeTimer.current !== null) window.clearTimeout(closeTimer.current)
    closeTimer.current = null
  }
  const scheduleClose = (): void => {
    if (hoverTimer.current !== null) window.clearTimeout(hoverTimer.current)
    hoverTimer.current = null
    if (open !== null && open !== 'keyboard' && !holding.current) closeTimer.current = window.setTimeout(() => close(false), CLOSE_GRACE_MS)
  }

  const list =
    open !== null && box !== null
      ? createPortal(
          <div
            ref={listRef}
            className={`bs-tool-picker__list${slide !== null ? ' bs-tool-picker__list--settling' : ''}`}
            role="menu"
            aria-label={GROUP_BAR_PREFIX[group]}
            style={{ left: box.left, top: box.top, minWidth: box.width, transformOrigin: `0 ${box.originY}px`, transform: slide !== null ? `translateY(${slide}px)` : undefined, clipPath: retract ? `inset(${retract.top}px -${RETRACT_BLEED}px ${retract.bottom}px -${RETRACT_BLEED}px)` : `inset(-${RETRACT_BLEED}px)` }}
            // (The portal is outside the wrapper in the DOM but inside it in React's tree, where enter/leave
            // are computed, so hovering the list counts as hovering the picker.) For the same reason its clicks and
            // presses would bubble to the bar and count as a SECOND quick-click that switches the tool off again:
            // choosing an entry must never act on the bar itself, so they stop here.
            onClick={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
            onPointerUp={(event) => event.stopPropagation()}
            onPointerMove={(event) => event.stopPropagation()}
          >
            {rows.map((row, index) => {
              const isToggle = row.kind === 'toggle'
              const checked = isToggle ? toggleChecked === true : row.id === currentId
              return (
                <div key={row.id} className="bs-tool-picker__row-wrap">
                  {row.dividerBefore && <div className="bs-tool-picker__divider" role="separator" />}
                  <button
                    ref={(element) => {
                      rowRefs.current[index] = element
                    }}
                    type="button"
                    role={isToggle ? 'menuitemcheckbox' : 'menuitemradio'}
                    aria-checked={checked}
                    disabled={isToggle && toggleDisabled === true}
                    tabIndex={-1}
                    data-picker-row={index}
                    data-tool-row={row.id}
                    className={['bs-btn-bare', 
                      'bs-tool-picker__row',
                      checked ? 'bs-tool-picker__row--checked' : '',
                      isToggle && checked ? 'bs-tool-picker__row--on' : '',
                      highlight === index ? 'bs-tool-picker__row--highlight' : ''
                    ].filter(Boolean).join(' ')}
                    onClick={() => activateRow(index)}
                    onKeyDown={(event) => {
                      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                        event.preventDefault()
                        setHighlight(moveHighlight(rows.length, index, event.key === 'ArrowDown' ? 1 : -1))
                      } else if (event.key === 'Tab') {
                        close(false)
                      }
                    }}
                  >
                    <span>{row.label}</span>
                    {/* The toggle always reserves its tick's width, so the list never changes width. */}
                    {isToggle && <span aria-hidden="true" style={{ visibility: checked ? 'visible' : 'hidden' }}>✓</span>}
                  </button>
                </div>
              )
            })}
          </div>,
          document.body
        )
      : null

  const onPointerDown = (event: React.PointerEvent): void => {
    if (disabled || event.button !== 0) return
    if (hoverTimer.current !== null) window.clearTimeout(hoverTimer.current)
    hoverTimer.current = null
    const pointerId = event.pointerId
    holdTimer.current = window.setTimeout(() => {
      holdTimer.current = null
      holding.current = true
      try {
        wrapperRef.current?.setPointerCapture(pointerId)
      } catch {
        // a pointer that is already gone: the release below simply never arrives
      }
      openList('hold')
    }, HOLD_OPEN_MS)
  }

  const onPointerUp = (event: React.PointerEvent): void => {
    if (holdTimer.current !== null) {
      window.clearTimeout(holdTimer.current)
      holdTimer.current = null
    }
    if (!holding.current) return
    // Press-hold-drag-release: choose the row under the pointer; outside the list cancels.
    const index = rowIdAt(event.clientX, event.clientY)
    holding.current = false
    suppressClick.current = true // the browser still fires a click on the capturing element: swallow it
    try {
      wrapperRef.current?.releasePointerCapture(event.pointerId)
    } catch {
      // already released
    }
    if (index === null) close(false)
    else activateRow(index)
  }

  // Hidden copies of every row, with the row's padding: they give the list's width, so the open list lines up with the word and never sticks out over its neighbours.
  const sizers = rows.map((row) => (
    <span key={row.id} className="bs-tool-picker__sizer" aria-hidden="true">
      {row.label}
      {row.kind === 'toggle' && <span>✓</span>}
    </span>
  ))
  const entryButton = (
    <button
      ref={barRef}
      type="button"
      className={`bs-btn-bare bs-tool-picker__entry${entry === null ? ' bs-tool-picker__entry--none' : ''}`}
      aria-haspopup="menu"
      aria-expanded={open !== null}
      disabled={disabled}
      onPointerEnter={() => {
        if (disabled) return
        keepOpen()
        if (open === null && !holding.current && hoverTimer.current === null) hoverTimer.current = window.setTimeout(() => { hoverTimer.current = null; openList('hover') }, HOVER_OPEN_MS)
      }}
      onPointerLeave={() => {
        if (hoverTimer.current !== null) window.clearTimeout(hoverTimer.current)
        hoverTimer.current = null
      }}
      onKeyDown={(event) => {
        if (!disabled && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
          event.preventDefault()
          openList('keyboard')
        }
      }}
    >
      {!arrow && sizers}
      <span key={entry ?? 'none'} className="bs-tool-picker__label" style={{ ['--bs-picker-slide-from' as string]: `${slideFrom * 100}%` }}>
        {entry ?? 'none'}
      </span>
    </button>
  )

  // Everything between the dividers is the hit box: the prefix and the entry are one target.
  return (
    <div
      ref={wrapperRef}
      className={`bs-tool-picker${barActive ? ' bs-tool-picker--active' : ''}${disabled ? ' bs-tool-picker--disabled' : ''}`}
      aria-disabled={disabled || undefined}
      title={disabled ? disabledTitle : title}
      // The prefix and the padding never open the list on hover (only the entry does); they only keep an open
      // list from closing while the pointer is over this picker or its list.
      onPointerEnter={keepOpen}
      onPointerLeave={scheduleClose}
      onPointerDown={onPointerDown}
      onPointerMove={(event) => {
        if (holding.current) setHighlight(rowIdAt(event.clientX, event.clientY))
      }}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        if (holdTimer.current !== null) window.clearTimeout(holdTimer.current)
        holdTimer.current = null
        if (holding.current) close(false)
      }}
      onClick={() => {
        if (disabled) return
        if (suppressClick.current) {
          suppressClick.current = false
          return
        }
        if (open !== null) close(false)
        onQuickClick()
      }}
    >
      <span className="bs-tool-picker__prefix">
        {prefix}
        {dot && <span className="bs-tool-picker__dot" aria-label="Full image is on" title="Full image is on" />}
      </span>
      {!arrow ? (
        entryButton
      ) : (
        // R-4: the slot keeps the width of the widest row plus the triangle; the triangle follows the word and the spare width comes after it
        <span className="bs-tool-picker__slot">
          <span ref={roomRef} className="bs-tool-picker__room" aria-hidden="true">
            {sizers}
          </span>
          <span className="bs-tool-picker__line">
            {entryButton}
            <button
              type="button"
              className="bs-btn-bare bs-tool-picker__more"
              data-tool-more={group}
              aria-label={`${GROUP_BAR_PREFIX[group]} shapes`}
              aria-haspopup="menu"
              aria-expanded={open !== null}
              disabled={disabled}
              title="Show the list"
              // it must never act as a quick click on the bar (that switches the tool on or off) or start the hold timer
              onPointerDown={(event) => event.stopPropagation()}
              onPointerUp={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation()
                if (disabled) return
                if (open !== null) close(false)
                else openList('hover')
              }}
            >
              ▾
            </button>
          </span>
        </span>
      )}
      {list}
    </div>
  )
}

export default ToolPicker
