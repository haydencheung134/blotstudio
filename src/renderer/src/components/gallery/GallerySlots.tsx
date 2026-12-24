// rev 232 - the slots of a split view (1 / 2 / 3 / 2x2): this replaces the separate viewer and compare screens. Each slot shows the 960 px render (swapping
// to the full-resolution render once zoomed past it), with a title + edited-date caption, `<-` / `->` through the current list, an `x` to empty it, and an
// accent border when it is the ACTIVE slot (click a slot to activate it). A film-strip card dropped on a slot occupies / replaces it; a slot dragged onto
// another swaps. Zoom `+` / `-` / wheel, `F` fit, `1` = 100 %, drag to pan, synced zoom / pan (toggle, default on) and `Same scale`, all as before.
// Layout 1 also steps the active slot with `<-` / `->`. Read-only.
import { useEffect, useRef, useState } from 'react'
import { CARD_DRAG_TYPE } from './GalleryGrid'
import { applyToViews, baseScales, FIT_VIEW, panView, slotPlacement, stepSlot, zoomView, type ViewState } from '../../../../shared/galleryCompare'
import { columnsOf, type ViewMode } from '../../../../shared/galleryView'
import type { GalleryFigure, GalleryFigureMeta } from '../../../../shared/galleryTypes'
import { ensureFigureMeta, ensureRendition } from './galleryRenditions'
import { formatGalleryDate } from '../../../../shared/galleryDates'
import { PickedIcon } from '../pickedIcons'

interface Props {
  active: boolean // the Gallery tab is the visible tab (keys are only taken then)
  mode: 1 | 2 | 3 | 4
  slots: Array<string | null> // exactly the shown slots
  activeSlot: number
  order: readonly string[] // the current filtered, sorted list (ids)
  figures: ReadonlyMap<string, GalleryFigure>
  onActivate: (index: number) => void
  onDrop: (figureId: string, index: number) => void
  onSwap: (a: number, b: number) => void
  onEmpty: (index: number) => void
  onStep: (index: number, figureId: string) => void
  onContext: (event: React.MouseEvent, figureId: string) => void
  onToggleStar: (figureId: string) => void
}

interface SlotImages {
  view?: { url: string; width: number }
  full?: { url: string; width: number }
}


function loadImage(url: string): Promise<{ url: string; width: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve({ url, width: img.naturalWidth })
    img.onerror = () => reject(new Error('image failed to load'))
    img.src = url
  })
}

const NO_VIEWS: ViewState[] = [FIT_VIEW, FIT_VIEW, FIT_VIEW, FIT_VIEW]

function GallerySlots({ active, mode, slots, activeSlot, order, figures, onActivate, onDrop, onSwap, onEmpty, onStep, onContext, onToggleStar }: Props): JSX.Element {
  const [synced, setSynced] = useState(true)
  const [sameScale, setSameScale] = useState(false)
  const [views, setViews] = useState<ViewState[]>(NO_VIEWS)
  const [images, setImages] = useState<Record<string, SlotImages>>({})
  const [metas, setMetas] = useState<Record<string, GalleryFigureMeta>>({})
  const [failed, setFailed] = useState<Record<string, true>>({})
  const [cell, setCell] = useState({ width: 0, height: 0 })
  const [over, setOver] = useState<number | null>(null)
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const drag = useRef<{ index: number; x: number; y: number } | null>(null)
  const swapFrom = useRef<number | null>(null)

  useEffect(() => {
    const el = bodyRef.current
    if (!el) return
    const observer = new ResizeObserver(() => setCell({ width: el.clientWidth, height: el.clientHeight }))
    observer.observe(el)
    setCell({ width: el.clientWidth, height: el.clientHeight })
    return () => observer.disconnect()
  }, [mode])

  // Load each shown figure's 960 px render and its full-render size.
  const slotKey = slots.join('|')
  useEffect(() => {
    let live = true
    for (const id of slots) {
      if (!id) continue
      void (async () => {
        try {
          const url = await ensureRendition(id, 'view')
          if (!live) return
          if (!url) throw new Error('no render')
          const view = await loadImage(url)
          const meta = await ensureFigureMeta(id)
          if (!live) return
          setImages((prev) => (prev[id]?.view ? prev : { ...prev, [id]: { ...prev[id], view } }))
          if (meta) setMetas((prev) => (prev[id] ? prev : { ...prev, [id]: meta }))
        } catch {
          if (live) setFailed((prev) => ({ ...prev, [id]: true }))
        }
      })()
    }
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slotKey])

  const sizes = slots.map((id) => (id && metas[id] ? { width: metas[id].fullWidth, height: metas[id].fullHeight } : null))
  const bases = baseScales(sizes, cell, sameScale)

  // Zoomed past the 960 px render's own resolution: fetch the full-resolution render for that slot.
  const wantFull = slots
    .map((id, i) => {
      if (!id || !sizes[i] || !images[id]?.view || images[id]?.full) return null
      const shownWidth = sizes[i]!.width * bases[i] * views[i].zoom
      return shownWidth * window.devicePixelRatio > images[id]!.view!.width * 1.05 ? id : null
    })
    .filter((id): id is string => id !== null)
    .join('|')
  useEffect(() => {
    if (!wantFull) return
    let live = true
    for (const id of wantFull.split('|')) {
      void ensureRendition(id, 'full')
        .then((url) => (url ? loadImage(url) : null))
        .then((full) => {
          if (live && full) setImages((prev) => ({ ...prev, [id]: { ...prev[id], full } }))
        })
        .catch(() => undefined)
    }
    return () => {
      live = false
    }
  }, [wantFull])

  const setView = (index: number, next: ViewState): void => setViews((prev) => applyToViews(prev, index, next, synced))
  const resetViews = (): void => setViews(NO_VIEWS)
  const zoomActive = (factor: number): void => setView(activeSlot, zoomView(views[activeSlot], factor, 0, 0))
  // `1` = 100 %: one device pixel per pixel of the figure's FULL render.
  const actualSize = (): void => {
    const base = bases[activeSlot]
    if (!sizes[activeSlot] || !base) return
    setView(activeSlot, { zoom: 1 / window.devicePixelRatio / base, panX: 0, panY: 0 })
  }

  useEffect(() => {
    if (!active) return
    const onKey = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return
      if (event.ctrlKey || event.metaKey || event.altKey) return
      const id = slots[activeSlot] ?? null
      if (event.key === '+' || event.key === '=') zoomActive(1.25)
      else if (event.key === '-' || event.key === '_') zoomActive(0.8)
      else if (event.key === 'f' || event.key === 'F') resetViews()
      else if (event.key === '1') actualSize()
      else if ((event.key === 's' || event.key === 'S') && id) onToggleStar(id)
      else if (mode === 1 && (event.key === 'ArrowLeft' || event.key === 'ArrowRight') && id) {
        const next = stepSlot(slots, activeSlot, event.key === 'ArrowLeft' ? -1 : 1, order)
        if (next) onStep(activeSlot, next)
      } else return
      event.preventDefault()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })

  const columns = columnsOf(mode as ViewMode)
  const rows = Math.ceil(mode / columns)
  const accepts = (e: React.DragEvent): boolean => swapFrom.current !== null || e.dataTransfer.types.includes(CARD_DRAG_TYPE)

  return (
    <div className="bs-gallery-slots">
      <div className="bs-gallery-slots-top">
        <span className="bs-gallery-viewer-zoom">
          <button className="bs-btn bs-btn--sm" type="button" onClick={() => zoomActive(0.8)} aria-label="Zoom out" title="Zoom out (-)">−</button>
          <span>{Math.round((bases[activeSlot] ?? 1) * (views[activeSlot]?.zoom ?? 1) * 100)}%</span>
          <button className="bs-btn bs-btn--sm" type="button" onClick={() => zoomActive(1.25)} aria-label="Zoom in" title="Zoom in (+)">+</button>
          {/* Prompt 287 (I-25 option 1): four corners */}
          <button className="bs-btn bs-btn--sm bs-btn--icon" type="button" onClick={resetViews} title="Fit (F)" aria-label="Fit">
            <PickedIcon name="fit" />
          </button>
          <button className="bs-btn bs-btn--sm" type="button" onClick={actualSize} title="100 % (1)">100%</button>
        </span>
        {mode > 1 && (
          <>
            <label className="bs-gallery-check-label"><input type="checkbox" checked={synced} onChange={(e) => setSynced(e.target.checked)} /> Synced zoom</label>
            <label className="bs-gallery-check-label"><input type="checkbox" checked={sameScale} onChange={(e) => setSameScale(e.target.checked)} /> Same scale</label>
          </>
        )}
      </div>
      <div className="bs-gallery-compare-grid" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))` }}>
        {slots.map((id, i) => {
          const fig = id ? figures.get(id) : undefined
          const size = sizes[i]
          const img = id ? images[id]?.full ?? images[id]?.view : undefined
          const place = size ? slotPlacement(size, bases[i], cell, views[i]) : null
          return (
            <div
              key={i}
              className={`bs-gallery-slot${i === activeSlot ? ' is-active' : ''}${over === i ? ' is-over' : ''}`}
              onPointerDownCapture={() => onActivate(i)}
              onDragOver={(e) => {
                if (!accepts(e)) return
                e.preventDefault()
                if (over !== i) setOver(i)
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver((o) => (o === i ? null : o))
              }}
              onDrop={(e) => {
                e.preventDefault()
                setOver(null)
                const from = swapFrom.current
                swapFrom.current = null
                const card = e.dataTransfer.getData(CARD_DRAG_TYPE)
                if (from !== null) onSwap(from, i)
                else if (card) onDrop(card, i)
              }}
            >
              <div className="bs-gallery-slot-head" draggable={!!id} onDragStart={(e) => { swapFrom.current = i; e.dataTransfer.setData('text/plain', fig?.title ?? ''); e.dataTransfer.effectAllowed = 'move' }} onDragEnd={() => { swapFrom.current = null; setOver(null) }}>
                <button type="button" onClick={() => { const prev = stepSlot(slots, i, -1, order); if (prev) onStep(i, prev) }} disabled={!id || stepSlot(slots, i, -1, order) === null} aria-label="Previous figure" title="Previous in the list" className="bs-btn bs-btn--quiet bs-btn--icon bs-btn--glyph bs-gallery-slot-step">‹</button>
                <span className="bs-gallery-slot-title" title={fig ? `${fig.title} - drag onto another slot to swap` : undefined}>
                  <strong>{fig ? fig.title : `Slot ${i + 1}`}</strong>
                  {fig && <small>{formatGalleryDate(fig.editedAt)}</small>}
                </span>
                <button type="button" onClick={() => { const next = stepSlot(slots, i, 1, order); if (next) onStep(i, next) }} disabled={!id || stepSlot(slots, i, 1, order) === null} aria-label="Next figure" title="Next in the list" className="bs-btn bs-btn--quiet bs-btn--icon bs-btn--glyph bs-gallery-slot-step">›</button>
                <button type="button" className="bs-btn bs-btn--quiet bs-btn--icon bs-btn--glyph bs-gallery-slot-x" onClick={() => onEmpty(i)} disabled={!id} aria-label="Empty this slot" title="Empty this slot">×</button>
              </div>
              <div
                ref={i === 0 ? bodyRef : undefined}
                className="bs-gallery-slot-body"
                onWheel={(e) => {
                  if (!size) return
                  const r = e.currentTarget.getBoundingClientRect()
                  setView(i, zoomView(views[i], Math.exp(-e.deltaY * 0.0015), e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2))
                }}
                onPointerDown={(e) => {
                  if (e.button !== 0 || !size) return
                  e.currentTarget.setPointerCapture(e.pointerId)
                  drag.current = { index: i, x: e.clientX, y: e.clientY }
                }}
                onPointerMove={(e) => {
                  const d = drag.current
                  if (!d || d.index !== i) return
                  setView(i, panView(views[i], e.clientX - d.x, e.clientY - d.y))
                  drag.current = { index: i, x: e.clientX, y: e.clientY }
                }}
                onPointerUp={() => { drag.current = null }}
                onDoubleClick={() => setView(i, FIT_VIEW)}
                onContextMenu={(e) => {
                  e.preventDefault()
                  if (id) onContext(e, id)
                }}
              >
                {img && place && size && id ? (
                  <img src={img.url} alt={fig?.title ?? ''} draggable={false} style={{ position: 'absolute', left: 0, top: 0, width: size.width, height: size.height, transformOrigin: '0 0', transform: `translate(${place.x}px, ${place.y}px) scale(${place.scale})` }} />
                ) : id ? (
                  <div className="bs-gallery-slot-note">{failed[id] ? 'Unavailable' : 'Rendering…'}</div>
                ) : (
                  <div className="bs-gallery-slot-empty">Click a card below, or drag one here</div>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

export default GallerySlots
