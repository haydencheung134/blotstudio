import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { centreFraction, scrollForCentreFraction } from '../../../../shared/zoomAnchor'

// §3.5 exact constants.
export const ZOOM_MIN = 10
export const ZOOM_MAX = 400
export const ZOOM_STEP = 10

// (A module-level setter: the scroll offsets belong to the DOM element, not to React state.)
function setScroll(el: HTMLElement, left: number, top: number): void {
  el.scrollLeft = left
  el.scrollTop = top
}

function clamp(v: number): number {
  return Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, v))
}

// §3.5 (rev 204) — what the hook needs to keep the centre of the visible frame fixed through a zoom change: the scroll
// container and the content's pixel size at any zoom (the canvases' own sizing formulas).
export interface MagnificationAnchor {
  scrollerRef: RefObject<HTMLElement | null>
  contentSizeAt: (zoom: number) => { width: number; height: number }
}

// Shared zoom-state hook — same underlying math for the Upload-and-Label canvas AND the My Figures grid canvas. zoomLevel is
// per-canvas UI state only, never persisted (§3.5). Callers reset to fit-to-pane themselves (via resetToFit) whenever their
// own content identity changes (e.g. a new image opens) — this hook doesn't guess when that should happen.
//
// With an `anchor`, EVERY zoom change from any path (the +/- buttons, the typed field, the keyboard shortcuts, programmatic
// setZoomLevel) keeps the content point at the centre of the visible viewport at the centre: the scroll offset is corrected in
// the same layout pass the new size lands in, so there is no visible jump. Fit is unchanged (it re-fits and re-centres as
// before). No wheel / pinch handling exists or is added.
export function useMagnification(
  computeFitZoom: () => number,
  anchor?: MagnificationAnchor
): {
  zoomLevel: number
  zoomIn: () => void
  zoomOut: () => void
  setZoomLevel: (v: number) => void
  resetToFit: () => void
} {
  const [zoomLevel, setZoomLevelRaw] = useState<number>(100)
  const zoomRef = useRef(100)
  const pendingRef = useRef<{ fx: number; fy: number } | null>(null)
  const anchorRef = useRef(anchor)
  useEffect(() => {
    anchorRef.current = anchor
  })

  // Remember which fraction of the content is at the viewport centre BEFORE the size changes (kept if several changes land
  // before one render, so the first one's centre wins).
  const captureCentre = useCallback((): void => {
    if (pendingRef.current) return
    const a = anchorRef.current
    const el = a?.scrollerRef.current
    if (!a || !el) return
    const size = a.contentSizeAt(zoomRef.current)
    pendingRef.current = {
      fx: centreFraction(el.scrollLeft, el.clientWidth, size.width),
      fy: centreFraction(el.scrollTop, el.clientHeight, size.height)
    }
  }, [])

  const applyZoom = useCallback(
    (next: number, anchored: boolean): void => {
      const value = clamp(next)
      if (value === zoomRef.current) return
      if (anchored) captureCentre()
      zoomRef.current = value
      setZoomLevelRaw(value)
    },
    [captureCentre]
  )

  // After the new size has been laid out, put the remembered centre back at the centre of the viewport.
  useLayoutEffect(() => {
    const pending = pendingRef.current
    if (!pending) return
    pendingRef.current = null
    const a = anchorRef.current
    const el = a?.scrollerRef.current
    if (!a || !el) return
    const size = a.contentSizeAt(zoomLevel)
    setScroll(el, scrollForCentreFraction(pending.fx, el.clientWidth, size.width), scrollForCentreFraction(pending.fy, el.clientHeight, size.height))
  }, [zoomLevel])

  const setZoomLevel = useCallback((v: number) => applyZoom(v, true), [applyZoom])
  const zoomIn = useCallback(() => applyZoom(zoomRef.current + ZOOM_STEP, true), [applyZoom])
  const zoomOut = useCallback(() => applyZoom(zoomRef.current - ZOOM_STEP, true), [applyZoom])
  // Clamped like every other setter here — computeFitZoom can legitimately return something
  // outside [ZOOM_MIN, ZOOM_MAX] (most commonly 0, from computeFitToPaneZoomPercent seeing a
  // not-yet-measured 0x0 pane before the caller's ResizeObserver has fired its first callback),
  // and resetToFit must never leave zoomLevel outside the range the rest of this hook enforces.
  // Fit re-fits and re-centres exactly as before (not centre-anchored).
  const resetToFit = useCallback(() => applyZoom(computeFitZoom(), false), [applyZoom, computeFitZoom])

  return { zoomLevel, zoomIn, zoomOut, setZoomLevel, resetToFit }
}
