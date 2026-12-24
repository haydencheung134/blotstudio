// rev 232 - the film strip under the slots of a split view: the CURRENT filtered, sorted list as the SAME cards as `All` (render, title, edited date),
// taller than the old thumbnails, virtualised horizontally, kept scrolled to the active figure, resizable from its top edge. One click puts a figure in
// the first free slot (all full = the active slot); dragging a card onto a slot is handled by the slot.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type MouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { GalleryCard } from './GalleryGrid'
import { cardsVersion, getCardState, setVisibleFigures, subscribeCards } from './galleryRenditions'
import type { SearchResult } from '../../../../shared/galleryQuery'
import { clampStripHeight, STRIP_PAD, stripCardMetrics, stripContentWidth, stripPitch, stripScrollToReveal, stripWindow } from '../../../../shared/galleryStrip'

interface Props {
  active: boolean
  results: SearchResult[] // each figure once
  height: number
  onHeight: (height: number, commit: boolean) => void
  currentId: string | null // the active slot's figure: kept in view and marked
  shownIds: ReadonlySet<string> // figures currently in a slot
  searching: boolean
  selected: ReadonlySet<string>
  onSelect: (figureId: string, mode: 'toggle' | 'range') => void
  selecting: boolean // UI-36: select mode (or anything ticked): a tick box on every card
  onPick: (figureId: string) => void
  onContext: (event: MouseEvent, result: SearchResult) => void
  onToggleStar: (figureId: string) => void
}

function GalleryFilmstrip({ active, results, height, onHeight, currentId, shownIds, searching, selected, onSelect, selecting, onPick, onContext, onToggleStar }: Props): JSX.Element {
  const scroller = useRef<HTMLDivElement | null>(null)
  const [scrollLeft, setScrollLeft] = useState(0)
  const [viewport, setViewport] = useState(0)
  const resize = useRef<{ y: number; h: number } | null>(null)
  useSyncExternalStore(subscribeCards, cardsVersion)
  const metrics = stripCardMetrics(height)

  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    const observer = new ResizeObserver(() => setViewport(el.clientWidth))
    observer.observe(el)
    setViewport(el.clientWidth)
    return () => observer.disconnect()
  }, [])

  const range = stripWindow(scrollLeft, viewport, metrics.width, results.length)
  const ids = results.slice(range.start, range.end).map((r) => r.figure.id)
  const key = ids.join('|')
  // The strip's cards drive the render queue while it is on screen (the 320 px renditions the grid uses; never the full render).
  useEffect(() => {
    if (!active) return
    setVisibleFigures(key ? key.split('|') : [])
    return () => setVisibleFigures([])
  }, [key, active])

  // Keep the active figure in view (when it changes, or the strip resizes / the list changes).
  const currentIndex = currentId ? results.findIndex((r) => r.figure.id === currentId) : -1
  useEffect(() => {
    const el = scroller.current
    if (!el || currentIndex < 0) return
    const next = stripScrollToReveal(currentIndex, el.scrollLeft, el.clientWidth, metrics.width)
    if (next !== el.scrollLeft) el.scrollLeft = next
  }, [currentIndex, currentId, metrics.width])

  const onHandleDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>): void => {
      if (e.button !== 0) return
      e.currentTarget.setPointerCapture(e.pointerId)
      resize.current = { y: e.clientY, h: height }
    },
    [height]
  )
  const onHandleMove = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const r = resize.current
    if (r) onHeight(clampStripHeight(r.h + (r.y - e.clientY)), false) // dragging up makes it taller
  }
  const onHandleUp = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const r = resize.current
    resize.current = null
    if (r) onHeight(clampStripHeight(r.h + (r.y - e.clientY)), true)
  }

  return (
    <div className="bs-gallery-strip" style={{ height }} aria-label="Figures in the current list">
      <div className="bs-gallery-strip-handle" role="separator" aria-orientation="horizontal" aria-label="Resize the film strip" title="Drag to resize" onPointerDown={onHandleDown} onPointerMove={onHandleMove} onPointerUp={onHandleUp} onDoubleClick={() => onHeight(clampStripHeight(undefined), true)} />
      <div ref={scroller} className="bs-gallery-strip-scroll" role="grid" onScroll={(e) => setScrollLeft(e.currentTarget.scrollLeft)}>
        <div role="row" style={{ position: 'relative', width: stripContentWidth(results.length, metrics.width), height: metrics.height + STRIP_PAD }}>
          {results.slice(range.start, range.end).map((result, i) => {
            const index = range.start + i
            const id = result.figure.id
            return (
              <div key={id} style={{ position: 'absolute', left: STRIP_PAD + index * stripPitch(metrics.width), top: STRIP_PAD / 2 }}>
                <GalleryCard
                  result={result}
                  state={getCardState(id)}
                  width={metrics.width}
                  renderHeight={metrics.renderHeight}
                  focused={shownIds.has(id)}
                  current={id === currentId}
                  searching={searching}
                  dragId={id}
                  onOpen={() => onPick(id)}
                  onFocus={() => onPick(id)}
                  onContext={(e) => { e.preventDefault(); onContext(e, result) }}
                  onToggleStar={() => onToggleStar(id)}
                  checked={selected.has(id)}
                  anyChecked={selecting}
                  onSelect={(mode) => onSelect(id, mode)}
                />
              </div>
            )
          })}
        </div>
      </div>
      {results.length === 0 && <div className="bs-gallery-strip-empty">No figures match.</div>}
    </div>
  )
}

export default GalleryFilmstrip
