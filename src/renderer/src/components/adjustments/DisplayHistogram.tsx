import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { HISTOGRAM_LAYOUT, fitAxisTicks, curvePoints, diamondValue, dragHandle, fractionToValue, histogramColumns, overlayColumns, valueToFraction, type HandleKind, type HistogramStats, type XScale } from '../../../../shared/displayHistogram'
import { GAMMA_KNOB_R, HANDLE_GLYPH, glyphPath, nearestEdge, pickHandleAt, resetPatchFor, type HandleName } from '../../../../shared/histogramHandles'
import { histogramGeometry } from '../../../../shared/displayLayout'
import type { DisplayParams } from '../../../../shared/displayModel'
import type { FieldScale } from '../../../../shared/displayPanel'
import type { PixelFormat } from '../../../../shared/floatWindow'
import { durationMs, easeEnter, effectiveMotion } from '../../state/motion'
import './DisplayHistogram.css'

// §8.6B.2 (Prompt 135, reshaped by Prompts 142, 150, 152 and 157): the histogram of the WHOLE image (stored `image_stats.hist_bins` - never the crop, never a pixel re-read) with the
// live transfer curve, three draggable handles (Min / Max rounded right triangles, the Gamma knob), an x-axis scale under the handle strip and the `Zoom to window` glyph in a slim
// row above the plot. Always log-y (DP-2). DP-21 (Prompt 157): the plot spans the panel's content width; the svg reaches into the panel padding (`bleed`) so a handle at either end of
// the axis is drawn ON TOP, overhanging the plot end but never closer than 2 px to the strip border (`histogramGeometry`). DP-29: with two or more targeted channels the graph is their
// histograms OVERLAID on one shared axis, each in its tint ink. Every drag reports the new numbers through `onChange`.
export interface HistogramOverlay {
  stats: HistogramStats
  color: string // the channel's tint ink (CH-5); `Original` = neutral grey
}
interface DisplayHistogramProps {
  stats: HistogramStats // the lead's (the handles, the double-click reset)
  overlays?: HistogramOverlay[] // DP-29: two or more = the combined graph
  params: DisplayParams
  scale: FieldScale
  format: PixelFormat
  zoomToWindow: boolean
  onToggleZoom: () => void
  logX: boolean // 2026-12-17: the x axis on a log scale (0 1 10 100 1000 ...)
  onToggleLogX: () => void
  disabled: boolean
  // DP-28: the statistics shown belong to the previous target (the new ones are loading) - drawn as they are, but nothing can be dragged or stepped (no dimming, no flash)
  frozen?: boolean
  onChange: (partial: Partial<DisplayParams>) => void
  // DP-10: a held drag is one gesture (end(true) = Escape: restore, write nothing)
  onGestureBegin: () => void
  onGestureEnd: (cancel: boolean) => void
  // AS-5 (Prompt 338): goes up with each Auto / Reset: the next change of the numbers is drawn as a glide
  glide: number
}

const { W: W0, PLOT_H, HANDLE_H, TICK_H, TICK_LIFT } = HISTOGRAM_LAYOUT
const TOTAL_H = PLOT_H + HANDLE_H // the svg ends under the handle strip; the scale labels are an HTML row below it (DP-16)
const HANDLE_Y = PLOT_H + 3 // the top of the glyphs; the hit strip is HANDLE_H tall from the plot's bottom edge
const FOCUS_PAD = 3

// a very light ink (a White tint on black) would vanish on the light plot: its outline is drawn in a neutral grey instead (the fill keeps the ink)
function outlineFor(color: string): string {
  const m = /^#([0-9a-f]{6})$/i.exec(color)
  if (!m) return color
  const n = parseInt(m[1], 16)
  const luminance = (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255
  return luminance > 0.8 ? '#6b7280' : color
}

function DisplayHistogram({ stats, overlays, params, scale, format, zoomToWindow, onToggleZoom, logX, onToggleLogX, disabled, frozen = false, onChange, onGestureBegin, onGestureEnd, glide }: DisplayHistogramProps): JSX.Element {
  const svgRef = useRef<SVGSVGElement | null>(null)
  const wrapRef = useRef<HTMLDivElement | null>(null)
  // 1 svg unit = 1 CSS px at every strip width, so the handle glyphs and hit targets keep their pixel size (Prompt 150, DP-11); the wrapper is exactly the content width
  const [measured, setMeasured] = useState(0)
  useLayoutEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const measure = (): void => setMeasured(Math.floor(el.clientWidth))
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    measure()
    return () => observer.disconnect()
  }, [])
  const contentW = measured >= 60 ? measured : W0
  const geo = histogramGeometry(contentW)
  const W = geo.plotWidth
  const [active, setActive] = useState<HandleName | null>(null)
  const [hover, setHover] = useState<HandleName | null>(null)
  const dragEnd = useRef<((cancel: boolean) => void) | null>(null)
  // a drag still open when the component goes away ends (commits) with it
  useEffect(() => () => dragEnd.current?.(false), [])
  const inert = disabled || frozen
  const combined = overlays !== undefined && overlays.length >= 2

  const xScale: XScale = logX ? 'log' : 'linear'
  const single = useMemo(() => (combined ? null : histogramColumns(stats, params, { zoomToWindow, logY: true, xScale })), [combined, stats, params.min, params.max, zoomToWindow, xScale]) // eslint-disable-line react-hooks/exhaustive-deps
  const multi = useMemo(() => (combined && overlays ? overlayColumns(overlays.map((o) => o.stats), params, { zoomToWindow, xScale }) : null), [combined, overlays, params.min, params.max, zoomToWindow, xScale]) // eslint-disable-line react-hooks/exhaustive-deps
  const lo = (single ?? multi)!.lo
  const hi = (single ?? multi)!.hi

  // AS-5 (Prompt 338, spec Rev 354): after Auto / Reset the numbers, the image and what a press acts on are new at once; only the drawing of the handles, their lines and the
  // curve goes from the old place to the new one. `glided` = the numbers drawn in this frame; null = the real ones. Any other change of the numbers ends it. A second Auto
  // starts from where the handles are drawn.
  const [glided, setGlided] = useState<DisplayParams | null>(null)
  const drawnRef = useRef(params)
  const armedRef = useRef<{ until: number; stats: HistogramStats } | null>(null)
  const frameRef = useRef(0)
  const stopGlide = (): void => {
    cancelAnimationFrame(frameRef.current)
    setGlided(null)
  }
  useLayoutEffect(() => {
    if (glide > 0) armedRef.current = { until: performance.now() + 500, stats }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new Auto / Reset arms it, not new statistics
  }, [glide])
  useLayoutEffect(() => {
    const armed = armedRef.current
    armedRef.current = null
    const from = drawnRef.current
    const ms = durationMs('--bs-dur-base')
    stopGlide()
    if (!armed || armed.stats !== stats || performance.now() > armed.until || effectiveMotion() !== 'full' || ms <= 0) return
    const place = (value: number): number => Math.max(0, Math.min(1, valueToFraction(value, lo, hi, xScale)))
    const between = (a: number, b: number, t: number): number => fractionToValue(place(a) + (place(b) - place(a)) * t, lo, hi, xScale)
    const startedAt = performance.now()
    const step = (now: number): void => {
      const t = easeEnter((now - startedAt) / ms)
      if (t >= 1) return setGlided(null)
      setGlided({ ...params, min: between(from.min, params.min, t), max: between(from.max, params.max, t), gamma: from.gamma + (params.gamma - from.gamma) * t })
      frameRef.current = requestAnimationFrame(step)
    }
    step(startedAt)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the numbers are the trigger; the axis is read as it is when they change
  }, [params.min, params.max, params.gamma])
  useEffect(() => () => cancelAnimationFrame(frameRef.current), [])
  const shown = glided ?? params
  useLayoutEffect(() => {
    drawnRef.current = shown
  })
  const xOf = (value: number): number => Math.max(0, Math.min(W, valueToFraction(value, lo, hi, xScale) * W))

  const bars = useMemo(() => {
    if (!single) return ''
    const n = single.heights.length
    const w = W / n
    let d = ''
    single.heights.forEach((h, i) => {
      if (h > 0) d += `M${(i * w).toFixed(2)} ${PLOT_H}h${w.toFixed(2)}v${(-h * (PLOT_H - 2)).toFixed(2)}h${(-w).toFixed(2)}z`
    })
    return d
  }, [single, W])
  // DP-29: each channel as a filled step area (semi-transparent) with its top contour
  const layers = useMemo(() => {
    if (!multi || !overlays) return []
    return multi.series.map((heights, k) => {
      const n = heights.length
      const w = W / n
      let top = ''
      heights.forEach((h, i) => {
        const y = (PLOT_H - h * (PLOT_H - 2)).toFixed(2)
        top += `${i === 0 ? 'M' : 'L'}${(i * w).toFixed(2)} ${y}L${((i + 1) * w).toFixed(2)} ${y}`
      })
      return { key: k, color: overlays[k].color, outline: outlineFor(overlays[k].color), area: `M0 ${PLOT_H}${top.replace(/^M/, 'L')}L${W.toFixed(2)} ${PLOT_H}Z`, top }
    })
  }, [multi, overlays, W])

  const curve = useMemo(
    () =>
      curvePoints(shown, lo, hi, 64, xScale)
        .map((p) => `${(p.x * W).toFixed(1)},${(PLOT_H - p.y * (PLOT_H - 2) - 1).toFixed(1)}`)
        .join(' '),
    [shown.min, shown.max, shown.gamma, shown.inverted, lo, hi, W, xScale] // eslint-disable-line react-hooks/exhaustive-deps
  )
  // the labels sit in the content box: plot of width W inset by `geo.inset` on both sides
  const ticks = useMemo(() => fitAxisTicks(lo, hi, format, W, geo.inset, { xScale }), [lo, hi, format, W, geo.inset, xScale])

  // where a press finds the handles (the real numbers), and where they are drawn
  const positions: Record<HandleName, number> = { min: xOf(params.min), max: xOf(params.max), gamma: xOf(diamondValue(params)) }
  const minX = xOf(shown.min)
  const maxX = xOf(shown.max)
  const drawn: Record<HandleName, number> = { min: minX, max: maxX, gamma: xOf(diamondValue(shown)) }
  const plotXOf = (clientX: number): number => {
    const rect = svgRef.current!.getBoundingClientRect()
    return ((clientX - rect.left) / rect.width) * geo.svgWidth - geo.plotX // svg units -> inside the plot
  }

  // DP-10: a drag is ONE gesture (begin here, end on release / capture lost / blur / Escape = cancel / unmount). The axis (lo / hi) and the other numbers are frozen at the
  // start: only the dragged handle moves, and in Zoom to window the axis depends on Min / Max, so a moving axis would chase the handle. `grabOffset` keeps the pointer at the
  // same place on the glyph it grabbed (a press on the plot itself jumps the handle to the pointer: offset 0).
  function startDrag(kind: HandleName, event: React.PointerEvent<SVGElement>, jump: boolean): void {
    if (inert || dragEnd.current) return
    event.preventDefault()
    const target = event.currentTarget
    target.setPointerCapture(event.pointerId)
    const frozenParams = { ...params }
    const axis = { lo, hi }
    const grabOffset = jump ? 0 : plotXOf(event.clientX) - positions[kind]
    stopGlide()
    onGestureBegin()
    setActive(kind)
    const apply = (clientX: number): void => {
      const fraction = Math.max(0, Math.min(1, (plotXOf(clientX) - grabOffset) / W))
      onChange(dragHandle(kind, fractionToValue(fraction, axis.lo, axis.hi, xScale), frozenParams, scale))
    }
    if (jump) apply(event.clientX)
    const move = (e: PointerEvent): void => apply(e.clientX)
    const up = (): void => finish(false)
    const lost = (): void => finish(false)
    const keydown = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      finish(true)
    }
    function finish(cancel: boolean): void {
      if (!dragEnd.current) return
      dragEnd.current = null
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      window.removeEventListener('keydown', keydown, true)
      target.removeEventListener('lostpointercapture', lost)
      try {
        target.releasePointerCapture(event.pointerId)
      } catch {
        // already released
      }
      setActive(null)
      onGestureEnd(cancel)
    }
    dragEnd.current = finish
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    window.addEventListener('keydown', keydown, true)
    target.addEventListener('lostpointercapture', lost)
  }

  const onStripDown = (event: React.PointerEvent<SVGElement>): void => {
    const kind = pickHandleAt(plotXOf(event.clientX), positions)
    if (kind) startDrag(kind, event, false)
  }
  const onPlotDown = (event: React.PointerEvent<SVGElement>): void => startDrag(nearestEdge(plotXOf(event.clientX), positions.min, positions.max), event, true)
  // double-click a handle: reset only that handle (one gesture = one undo step)
  const onStripDouble = (event: React.MouseEvent<SVGElement>): void => {
    if (inert) return
    const kind = pickHandleAt(plotXOf(event.clientX), positions)
    if (!kind) return
    const patch = resetPatchFor(kind, stats.dataMin, stats.dataMax)
    onGestureBegin()
    onChange(kind === 'gamma' ? patch : dragHandle(kind, (kind === 'min' ? patch.min : patch.max) as number, params, scale))
    onGestureEnd(false)
  }
  const onStripMove = (event: React.PointerEvent<SVGElement>): void => setHover(inert ? null : pickHandleAt(plotXOf(event.clientX), positions))

  const key = (kind: HandleKind) => (event: React.KeyboardEvent): void => {
    if (inert) return
    const dir = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    if (!dir) return
    event.preventDefault()
    const step = (event.shiftKey ? 10 : 1) * scale.step
    const current = kind === 'min' ? params.min : kind === 'max' ? params.max : diamondValue(params)
    onChange(dragHandle(kind, current + dir * step * (kind === 'gamma' ? Math.max(1, (hi - lo) / 400 / scale.step) : 1), params, scale))
  }
  // DP-23: hover / active / focus show on the GLYPH only (accent fill, a focus ring round the glyph); the hit area is never painted
  const glyph = (kind: HandleName, label: string, now: number): JSX.Element => {
    const x = drawn[kind]
    const state = active === kind ? ' bs-display-histogram__handle--active' : hover === kind ? ' bs-display-histogram__handle--hover' : ''
    const { w, h } = HANDLE_GLYPH
    return (
      <g role="slider" tabIndex={inert ? -1 : 0} aria-label={label} aria-valuenow={now} onKeyDown={key(kind)} className={`bs-display-histogram__handle bs-display-histogram__handle--${kind}${state}`}>
        {kind === 'gamma' ? (
          <>
            <circle className="bs-display-histogram__focus" cx={x} cy={HANDLE_Y + GAMMA_KNOB_R + 1} r={GAMMA_KNOB_R + FOCUS_PAD} />
            <circle className="bs-display-histogram__knob" cx={x} cy={HANDLE_Y + GAMMA_KNOB_R + 1} r={GAMMA_KNOB_R} />
          </>
        ) : (
          <>
            <rect className="bs-display-histogram__focus" x={(kind === 'min' ? x - w : x) - FOCUS_PAD} y={HANDLE_Y - FOCUS_PAD} width={w + 2 * FOCUS_PAD} height={h + 2 * FOCUS_PAD} rx={4} />
            <path className="bs-display-histogram__glyph" d={glyphPath(kind, x, HANDLE_Y)} />
          </>
        )}
      </g>
    )
  }

  return (
    <div className="bs-display-histogram-wrap" ref={wrapRef}>
      {/* DP-17: Zoom to window in a slim row ABOVE the graph, at the content's top-right corner (never over the plot, the curve or a handle); beside it the log x axis switch */}
      <div className="bs-display-histogram__top">
        <button type="button" className={`bs-btn bs-btn--quiet bs-btn--sm bs-display-zoom-glyph bs-display-logx${logX ? ' bs-display-zoom-glyph--on bs-btn--on' : ''}`} aria-pressed={logX} aria-label="Log x axis" title={logX ? 'Log x axis (on): 0 1 10 100 1000 …' : 'Log x axis (off): linear'} disabled={disabled} onClick={onToggleLogX}>
          log x
        </button>
        <button type="button" className={`bs-btn bs-btn--quiet bs-btn--sm bs-display-zoom-glyph${zoomToWindow ? ' bs-display-zoom-glyph--on bs-btn--on' : ''}`} aria-pressed={zoomToWindow} aria-label="Zoom to window" title="Zoom to window" disabled={disabled} onClick={onToggleZoom}>
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <path d="M3.5 2.5H1.5v11h2M12.5 2.5h2v11h-2" fill="none" stroke="currentColor" strokeWidth="1.3" />
            <circle cx="7.2" cy="7" r="2.8" fill="none" stroke="currentColor" strokeWidth="1.3" />
            <path d="M9.3 9.2 11.6 11.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        </button>
      </div>
      <svg
        ref={svgRef}
        className={`bs-display-histogram${disabled ? ' bs-display-histogram--disabled' : ''}`}
        width={geo.svgWidth}
        height={TOTAL_H}
        viewBox={`0 0 ${geo.svgWidth} ${TOTAL_H}`}
        style={{ marginLeft: -geo.bleed, marginRight: -geo.bleed }}
        role="group"
        aria-label={combined ? 'Histograms of the targeted channels with Min, Gamma and Max handles' : 'Histogram with Min, Gamma and Max handles'}
      >
        <g transform={`translate(${geo.plotX} 0)`}>
          <rect x={0} y={0} width={W} height={PLOT_H} className="bs-display-histogram__plot" />
          {single && <path d={bars} className="bs-display-histogram__bars" />}
          {layers.map((layer) => (
            <g key={layer.key} className="bs-display-histogram__layer">
              <path d={layer.area} fill={layer.color} className="bs-display-histogram__layer-fill" />
              <path d={layer.top} stroke={layer.outline} className="bs-display-histogram__layer-line" />
            </g>
          ))}
          <rect x={0} y={0} width={minX} height={PLOT_H} className="bs-display-histogram__outside" />
          <rect x={maxX} y={0} width={Math.max(0, W - maxX)} height={PLOT_H} className="bs-display-histogram__outside" />
          <polyline points={curve} className="bs-display-histogram__curve" />
          <line x1={minX} x2={minX} y1={0} y2={PLOT_H} className="bs-display-histogram__edge" />
          <line x1={maxX} x2={maxX} y1={0} y2={PLOT_H} className="bs-display-histogram__edge" />
          {/* DP-11: a press anywhere on the plot takes the NEAREST of Min / Max and drags it (this includes the 10-unit strips on the edge lines); the handle strip below picks by hit span */}
          <rect x={-geo.plotX} y={0} width={geo.svgWidth} height={PLOT_H} className="bs-display-histogram__plot-hit" onPointerDown={onPlotDown} />
          <rect x={-geo.plotX} y={PLOT_H} width={geo.svgWidth} height={HANDLE_H} className="bs-display-histogram__strip-hit" onPointerDown={onStripDown} onDoubleClick={onStripDouble} onPointerMove={onStripMove} onPointerLeave={() => setHover(null)} />
          {glyph('gamma', 'Gamma handle', params.gamma)}
          {glyph('min', 'Min handle', params.min)}
          {glyph('max', 'Max handle', params.max)}
        </g>
      </svg>
      {/* DP-16: the x-axis scale as HTML text (11 px, theme muted colour) in its own row under the handle strip, inside the content box */}
      <div className="bs-display-histogram__ticks" style={{ height: TICK_H }} aria-hidden="true">
        {ticks.map((tick) => (
          <span key={tick.value} className="bs-display-histogram__tick-label" style={{ left: tick.x, top: -TICK_LIFT }}>
            {tick.label}
          </span>
        ))}
      </div>
    </div>
  )
}

export default DisplayHistogram
