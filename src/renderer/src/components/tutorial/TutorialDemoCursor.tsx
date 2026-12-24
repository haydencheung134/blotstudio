// Prompt 199 (spec Rev 297 TU-11) - the tutorial's demonstration cursor: an original pointer drawing (not the real cursor) that glides through one step's
// actions once, showing each press (the cursor shrinks, a ring closes in) and release (the ring grows and fades), a drag's trail and typed text. It is drawn in the
// tutorial layer with pointer-events none, so it never takes a press; it never sends a real event and never changes anything.
// Prompt 205 (TU-21): a drag is one held press (the ring stays closed under the tip); the shape a drag draws is drawn here with cropRender's own drawing code
// (drawCropOverlay, in the canvas's own pixels: the demo's points are viewport pixels, the image's box is the stack's box); a picker's list is opened and closed
// through its own demo hooks (ToolPicker's openPickerForDemo / closePickerForDemo) as the frame says; a demo that starts at a point fades the cursor in.
// Stop rules (TU-11): the real pointer moves more than DEMO_STOP_PX from where it was when the play started, a press (not on `Show me again`) or a key stops it;
// `active` going false stops it too (a step change, the card hidden, the tour ended). Every stop fades it out over DEMO_FADE_MS.
// The listeners are registered ONCE, on mount, in the capture phase: the spotlight's blocking handler (tutorialSpotlight.ts) is registered by the parent, after
// this component's mount effects, so it runs after ours and cannot hide a press from us.
// Test clock: window.__BS_TUTORIAL_DEMO_CLOCK (ms) freezes the frame for the real-app test and the pictures; unset in the app.
// Prompt 210 (spec Rev 300 TU-24, TU-26, TU-27): a play key starts a RUN of DEMO_PLAYS plays (DEMO_REST_MS apart; the test clock is the time in the run); only a
// real press or a non-modifier key stops it (the pointer moving does not); points are resolved on every frame (they follow a resize, a scroll or a zoom), and
// the wait for them has no time limit while the step is up; a point outside the window is scrolled into view first. The cursor is 32 px, white with a near-black
// outline and a thin white halo; the press ring is 36 px in the accent colour with a white halo. The cursor carries `data-demo-play` (1 to 3) and `data-demo-t`.
import { useEffect, useRef, useState } from 'react'
import { motionReduced } from '../../state/motion'
import {
  cursorAt,
  demoAppliesBy,
  demoDurationMs,
  demoMissingPoint,
  demoPoints,
  demoRunAt,
  demoRunTotalMs,
  demoScrollsDown,
  demoSegments,
  demoStopsOn,
  DEMO_FADE_MS,
  DEMO_FIND_RETRY_MS,
  DEMO_PLAYS,
  reducedFinalFrame,
  reducedHoldAt,
  reducedHoldFrames,
  reducedHoldTotalMs,
  type DemoAction,
  type DemoDraw,
  type DemoFrame,
  type DemoMenu
} from '../../../../shared/tutorialDemo'
import type { TutorialCanonical } from '../../../../shared/tutorialSteps'
import { closeDemoContextMenu, openDemoContextMenu, requestTutorialMenu, setDemoHover } from '../../state/demoMenus'
import { DEFAULT_HALFWIDTH_FRACTION } from '../../../../shared/cropGeometry'
import { drawCropOverlay } from '../canvas/cropRender'
import { closePickerForDemo, openPickerForDemo } from '../canvas/ToolPicker'
import { setDemoSuggest } from '../../state/demoSuggest'
import { resolveDemoElement, resolveDemoPoint, showDemoCellDrag } from './tutorialDemoPoints'
import type { AnnotationGeometry, AnnotationTool } from '../../../../shared/annotationTypes'

const CURSOR_PATH = 'M3 2 L3 19 L8 14.5 L11 21.5 L14 20.2 L11 13.4 L18 13.4 Z'

export interface TutorialDemoCursorProps {
  actions: readonly DemoAction[] | null
  playKey: number // a new value starts a play from the beginning
  active: boolean // false: the demo is stopped and fades out
  onEnd: (played: boolean) => void // the demo finished (true), or it cannot play here: a point is not on screen (false)
  onStop: () => void // the user moved the pointer, pressed, or pressed a key
  // Prompt 217 (spec Rev 301 TU-47): a showcase demo: each play starts with `onPlayStart` (the step is prepared again) and each `apply` checkpoint is passed to `onApply`
  // once per play, when the play reaches it
  onPlayStart?: (play: number) => void
  onApply?: (state: TutorialCanonical) => void
  // Prompt 224 (spec Rev 302 TU-60): this run's first play is watched in full: a press or key outside the tutorial card does not stop it (the input gate holds those
  // presses back); `onFirstPlayEnd` is told once when the first play ends (reduced motion: when its one pass ends), or when the run stops another way
  holdFirst?: boolean
  onFirstPlayStart?: () => void // the run's first frame is drawn (its points were found)
  onFirstPlayEnd?: () => void
  stepIndex?: number // Prompt 224: the step the demo belongs to (`data-demo-step`, for the tests: a cursor seen after a step change is the NEW step's)
}

interface Run {
  live: true
}

function clockOverride(): number | null {
  const value = (window as unknown as { __BS_TUTORIAL_DEMO_CLOCK?: unknown }).__BS_TUTORIAL_DEMO_CLOCK
  return typeof value === 'number' ? value : null
}

// Prompt 210 (TU-27): the press ring closes from 52 px to DEMO_RING_PX (held there while pressed), then grows to 60 px and fades on release
export const DEMO_RING_PX = 36
export const DEMO_CURSOR_PX = 32
function ringSize(ring: NonNullable<DemoFrame['ring']>): { diameter: number; opacity: number } {
  if (ring.phase === 'closing') return { diameter: 52 - (52 - DEMO_RING_PX) * ring.progress, opacity: 1 }
  if (ring.phase === 'opening') return { diameter: DEMO_RING_PX + 24 * ring.progress, opacity: 1 - ring.progress }
  return { diameter: DEMO_RING_PX, opacity: 1 }
}

// Prompt 210 (TU-26): a point outside the window is brought into view before the play (the nearest scroll; nothing happens to a point already on screen)
function scrollPointsIntoView(actions: readonly DemoAction[]): void {
  if (demoScrollsDown(actions)) return // Prompt 226 (TU-66): the demo scrolls the box itself; the control is brought into view by that scroll, not before it
  for (const point of demoPoints(actions)) {
    const at = resolveDemoPoint(point)
    if (!at) continue
    if (at.x >= 0 && at.y >= 0 && at.x <= window.innerWidth && at.y <= window.innerHeight) continue
    resolveDemoElement(point)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
}

// the default Band Select width (spec 8.3.0: 2.5 % of the image's shorter side), in the viewport pixels the demo draws in
function demoHalfWidth(): number {
  const stack = document.querySelector('.bs-image-canvas-stack')
  const box = stack ? stack.getBoundingClientRect() : null
  return box && box.width > 0 && box.height > 0 ? DEFAULT_HALFWIDTH_FRACTION * Math.min(box.width, box.height) : 12
}

// draws a demo shape with the canvas's own drawing code (cropRender's drawCropOverlay; the same handles and thick line as the real canvas)
function drawDemoShape(canvas: HTMLCanvasElement, draw: DemoDraw | null): void {
  const dpr = window.devicePixelRatio || 1
  const w = window.innerWidth
  const h = window.innerHeight
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr)
    canvas.height = Math.round(h * dpr)
  }
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  if (!draw) {
    ctx.clearRect(0, 0, w, h)
    return
  }
  if (draw.kind === 'thickLine') {
    drawCropOverlay(ctx, w, h, 1, [], { kind: 'thickLine', leftPoint: draw.leftPoint, rightPoint: draw.rightPoint }, null, null)
    return
  }
  const tool = draw.tool as AnnotationTool
  const geometry = draw.geometry as unknown as AnnotationGeometry
  if (draw.selected) {
    // a shape being edited: its handles, no lock glyph (the demo's shape is not a crop)
    drawCropOverlay(ctx, w, h, 1, [{ tool, geometry, isLocked: false, isOrphaned: false, isSelected: false, showHandles: true }], null, null, null)
    return
  }
  drawCropOverlay(ctx, w, h, 1, [], { kind: 'shape', tool, geometry }, null, null)
}

export function TutorialDemoCursor({ actions, playKey, active, onEnd, onStop, onPlayStart, onApply, holdFirst = false, onFirstPlayStart, onFirstPlayEnd, stepIndex }: TutorialDemoCursorProps): JSX.Element | null {
  const [frame, setFrame] = useState<DemoFrame | null>(null)
  const [pos, setPos] = useState({ play: 1, t: 0 }) // Prompt 210: the play (1 to DEMO_PLAYS) and the time in it, for the tests (data attributes)
  const runRef = useRef<Run | null>(null)
  const endRef = useRef(onEnd)
  const stopRef = useRef(onStop)
  const playStartRef = useRef(onPlayStart)
  const applyRef = useRef(onApply)
  const holdRef = useRef(holdFirst)
  const firstEndRef = useRef(onFirstPlayEnd)
  const firstStartRef = useRef(onFirstPlayStart)
  const inFirstPlay = useRef(false) // Prompt 224 (TU-60): the run's first play is on
  const drawRef = useRef<HTMLCanvasElement>(null)
  const openedPicker = useRef<DemoFrame['pickerGroup']>(null)
  useEffect(() => {
    endRef.current = onEnd
    stopRef.current = onStop
    playStartRef.current = onPlayStart
    applyRef.current = onApply
    holdRef.current = holdFirst
    firstEndRef.current = onFirstPlayEnd
    firstStartRef.current = onFirstPlayStart
  })

  // mount-only listeners (see the header: registered before the spotlight's). Prompt 210 (TU-26): a pointer move never stops a demo; a press or a key does
  useEffect(() => {
    const stop = (): void => {
      if (runRef.current === null) return
      runRef.current = null
      stopRef.current()
    }
    // Prompt 224 (TU-60): during a held first play only a press on the tutorial card stops it (the gate holds every other press back)
    const held = (event: Event): boolean => holdRef.current && inFirstPlay.current && !(event.target instanceof Element && event.target.closest('.bs-tutorial-card') !== null)
    const onDown = (event: Event): void => {
      if (event.target instanceof Element && event.target.closest('.bs-tutorial-show-again')) return // the button that replays the demo
      if (held(event)) return
      if (demoStopsOn({ kind: 'pointerDown' })) stop()
    }
    const onKey = (event: KeyboardEvent): void => {
      if (held(event)) return
      if (demoStopsOn({ kind: 'key', key: event.key })) stop()
    }
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [])

  // a run: wait for the points (a missing one is looked for again while the step is up), then step the frame on each animation frame, DEMO_PLAYS plays
  useEffect(() => {
    if (!active || !actions) return
    let raf = 0
    let retryTimer = 0
    const begin = (): void => {
      const origin = { x: window.innerWidth * 0.5, y: window.innerHeight * 0.5 }
      scrollPointsIntoView(actions)
      if (demoMissingPoint(actions, resolveDemoPoint)) {
        retryTimer = window.setTimeout(begin, DEMO_FIND_RETRY_MS)
        return
      }
      const segments = demoSegments(actions)
      const reduced = motionReduced() // MOT-3 (Prompt 276): Motion Reduced / Off (or Windows' animations off): the cursor jumps between held frames
      const playMs = demoDurationMs(segments)
      // reduced motion: static key frames (Prompt 205), each held DEMO_REDUCED_HOLD_MS, played once (Prompt 210)
      const holds = reduced ? reducedHoldFrames(segments, origin, resolveDemoPoint, demoHalfWidth()) : []
      const holdsHaveFinal = reduced && reducedFinalFrame(segments, origin, resolveDemoPoint, demoHalfWidth()) !== null
      const total = reduced ? reducedHoldTotalMs(holds, holdsHaveFinal) : demoRunTotalMs(playMs, DEMO_PLAYS)
      const started = performance.now()
      runRef.current = { live: true }
      inFirstPlay.current = true
      firstStartRef.current?.()
      let firstEnded = false
      const endFirst = (): void => {
        if (firstEnded) return
        firstEnded = true
        inFirstPlay.current = false
        firstEndRef.current?.()
      }
      // Prompt 217 (TU-47): the plays started and the checkpoints fired so far in this run (each once per play)
      const playsStarted = new Set<number>()
      const fired = new Set<string>()
      const tick = (now: number): void => {
        const override = clockOverride()
        const t = override ?? now - started
        let next: DemoFrame | null = null
        let play = 1
        let local = t
        if (reduced) next = reducedHoldAt(holds, holdsHaveFinal, t)
        else {
          const at = demoRunAt(t, playMs, DEMO_PLAYS)
          if (!at || at.play > 0 || at.rest) endFirst() // Prompt 224 (TU-60): the first play has ended
          if (at) {
            play = at.play + 1
            local = at.local
            // every frame resolves its points again (TU-26: a resize, a scroll or a zoom moves them)
            next = at.rest ? null : cursorAt(segments, at.local, origin, resolveDemoPoint, demoHalfWidth())
            if (!at.rest && override === null) {
              if (!playsStarted.has(play)) {
                playsStarted.add(play)
                playStartRef.current?.(play)
              }
              for (const a of demoAppliesBy(segments, at.local)) {
                const key = `${play}:${a.index}`
                if (fired.has(key)) continue
                fired.add(key)
                applyRef.current?.(a.state)
              }
            }
          }
        }
        setFrame(next)
        setPos({ play, t: Math.round(local) })
        if (override === null && t >= total) {
          endFirst()
          runRef.current = null
          setFrame(null) // the run's end: the cursor and any shape go, and an open list closes
          endRef.current(true)
          return
        }
        raf = window.requestAnimationFrame(tick)
      }
      raf = window.requestAnimationFrame(tick)
    }
    begin()
    return () => {
      window.cancelAnimationFrame(raf)
      window.clearTimeout(retryTimer)
      runRef.current = null
      inFirstPlay.current = false
    }
  }, [active, actions, playKey])

  // Prompt 210 (TU-25): another step's actions: the last step's frame goes at once (no demo of one step is ever drawn on another)
  useEffect(() => {
    setFrame(null)
  }, [actions])

  // a stopped demo stays on screen for DEMO_FADE_MS while it fades, then it is removed
  useEffect(() => {
    if (active) return
    const timer = window.setTimeout(() => setFrame(null), DEMO_FADE_MS)
    return () => window.clearTimeout(timer)
  }, [active])

  // the picker's list follows the frame (Prompt 205): open while the demo rests on it, closed at once when the demo stops
  const wantPicker = active && frame ? frame.pickerGroup : null
  useEffect(() => {
    if (wantPicker === openedPicker.current) return
    if (openedPicker.current) closePickerForDemo(openedPicker.current)
    if (wantPicker) openPickerForDemo(wantPicker)
    openedPicker.current = wantPicker
  }, [wantPicker])
  useEffect(() => {
    return () => {
      if (openedPicker.current) closePickerForDemo(openedPicker.current)
      openedPicker.current = null
    }
  }, [])
  // Prompt 211 (TU-33): the label field's suggestion list follows the frame the same way (UI only), and closes as soon as the demo stops
  // Prompt 218 (TU-48): and the letters the demo types appear IN the field (frame.fieldText of the field fieldZone), the list under it
  const wantSuggestList = active && frame ? (frame.suggestText ?? null) : null
  const wantField = active && frame ? (frame.fieldText ?? null) : null
  const wantZone = active && frame ? (frame.fieldZone ?? null) : null
  useEffect(() => {
    setDemoSuggest(wantZone !== null && (wantField !== null || wantSuggestList !== null) ? { zone: wantZone, field: wantField, list: wantSuggestList } : null)
  }, [wantSuggestList, wantField, wantZone])
  useEffect(() => () => setDemoSuggest(null), [])

  // Prompt 217 (spec Rev 301 TU-45): the UI-only menus follow the frame too: `Finish ▾` opened without a press, a right-click menu at a point, a row's hover look; all
  // close as soon as the demo stops or ends (a step change stops it). The menus the demo opens take no press.
  const wantMenu: DemoMenu | null = active && frame ? (frame.menu ?? null) : null
  const openedMenu = useRef<DemoMenu | null>(null)
  useEffect(() => {
    if (wantMenu === openedMenu.current) return
    if (openedMenu.current) requestTutorialMenu({ menu: openedMenu.current, open: false, demo: true })
    if (wantMenu) requestTutorialMenu({ menu: wantMenu, open: true, demo: true })
    openedMenu.current = wantMenu
  }, [wantMenu])
  const contextAt = active && frame ? (frame.contextAt ?? null) : null
  // Prompt 247 (R-5): the menu follows its point. Read once, it stayed where it opened while the figure under it was still being laid out (scrolled, fitted), so it could
  // end up drawn over the toolbar's `Borders` with its cell elsewhere; now it opens again at the point whenever the point has moved (the cursor follows it the same way)
  const contextPoint = contextAt ? resolveDemoPoint(contextAt) : null
  const contextKey = contextAt ? `${JSON.stringify(contextAt)}@${contextPoint ? `${Math.round(contextPoint.x)},${Math.round(contextPoint.y)}` : '-'}` : ''
  useEffect(() => {
    if (!contextAt) {
      closeDemoContextMenu()
      return
    }
    if (contextPoint && !openDemoContextMenu(contextPoint.x, contextPoint.y)) closeDemoContextMenu() // nothing with a menu at the point now: no menu left elsewhere
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contextKey])
  const hoverRow = active && frame ? (frame.hoverRow ?? null) : null
  const hoverKey = hoverRow ? JSON.stringify(hoverRow) : ''
  useEffect(() => {
    setDemoHover(hoverRow ? resolveDemoElement(hoverRow) : null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hoverKey])
  // Prompt 219 (spec Rev 301 TU-50): a sideways scroll of a list (the library tree, to show its Tags column): a view change only, set on each frame of the scroll
  // Prompt 226 (TU-65, P-5; TU-66): `axis: 'y'` scrolls the box down (the Quantification inspector). The place the box was at when the demo first scrolled it is put back as soon as the
  // scrolling is over (a play's end, or a press that stops the demo where it is), so a press during the sort demo never leaves the tree scrolled to Tags
  const scroll = active && frame ? (frame.scroll ?? null) : null
  const scrollKey = scroll ? `${JSON.stringify(scroll.in)}:${scroll.x.toFixed(3)}:${scroll.axis ?? 'x'}` : ''
  const scrolledBox = useRef<{ el: Element; axis: 'x' | 'y'; origin: number } | null>(null)
  useEffect(() => {
    if (!scroll) {
      const had = scrolledBox.current
      if (had) {
        if (had.axis === 'y') had.el.scrollTop = had.origin
        else had.el.scrollLeft = had.origin
        scrolledBox.current = null
      }
      return
    }
    const el = resolveDemoElement(scroll.in)
    if (!el) return
    const axis = scroll.axis ?? 'x'
    if (!scrolledBox.current || scrolledBox.current.el !== el) scrolledBox.current = { el, axis, origin: axis === 'y' ? el.scrollTop : el.scrollLeft }
    if (axis === 'y') el.scrollTop = Math.round(scroll.x * Math.max(0, el.scrollHeight - el.clientHeight))
    else el.scrollLeft = Math.round(scroll.x * Math.max(0, el.scrollWidth - el.clientWidth))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollKey])
  useEffect(
    () => () => {
      const had = scrolledBox.current
      if (had) {
        if (had.axis === 'y') had.el.scrollTop = had.origin
        else had.el.scrollLeft = had.origin
        scrolledBox.current = null
      }
    },
    []
  )
  useEffect(
    () => () => {
      if (openedMenu.current) requestTutorialMenu({ menu: openedMenu.current, open: false, demo: true })
      openedMenu.current = null
      closeDemoContextMenu()
      setDemoHover(null)
    },
    []
  )

  // Prompt 227 (spec Rev 302 TU-67): a figure cell's handle drag follows the frame: the figure shows its own live preview of that drag while the play is on (from the press to
  // the play's end); a stop, the play's end or a step change ends it (the figure is drawn from its data again). Nothing is written.
  const cellDrag = active && frame ? (frame.cellDrag ?? null) : null
  const cellDragKey = cellDrag ? `${Math.round(cellDrag.from.x)},${Math.round(cellDrag.from.y)}:${Math.round(cellDrag.at.x)},${Math.round(cellDrag.at.y)}:${Math.floor(pos.t / 150)}` : '' // redrawn about every 150 ms, so a redraw of the figure cannot wipe the preview
  const cellDragOn = useRef(false)
  useEffect(() => {
    if (cellDrag) {
      cellDragOn.current = true
      showDemoCellDrag(cellDrag)
    } else if (cellDragOn.current) {
      cellDragOn.current = false
      showDemoCellDrag(null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cellDragKey])
  useEffect(
    () => () => {
      if (cellDragOn.current) showDemoCellDrag(null)
      cellDragOn.current = false
    },
    []
  )

  // the shape layer: drawn from the frame, in the viewport's pixels
  const draw = frame && active ? frame.draw : null
  useEffect(() => {
    if (drawRef.current) drawDemoShape(drawRef.current, draw)
  }, [draw])

  if (!frame) return null
  const shown = active ? 1 : 0
  const ring = frame.ring ? ringSize(frame.ring) : null
  const drawVisible = draw ? shown * frame.drawOpacity : 0
  return (
    <>
      {frame.trail && frame.trail.length > 1 && (
        <svg className="bs-tutorial-trail" aria-hidden="true" style={{ opacity: shown * frame.trailOpacity }}>
          <polyline points={frame.trail.map((p) => `${p.x},${p.y}`).join(' ')} />
        </svg>
      )}
      <canvas ref={drawRef} className="bs-tutorial-demo-draw" aria-hidden="true" data-testid="tutorial-demo-shape" style={{ opacity: drawVisible }} />
      <div className="bs-tutorial-demo" aria-hidden="true" data-testid="tutorial-demo-cursor" data-demo-play={pos.play} data-demo-t={pos.t} data-demo-step={stepIndex} style={{ left: frame.x, top: frame.y, opacity: shown * frame.opacity }}>
        {frame.ring && ring && (
          <span className="bs-tutorial-demo-ring" style={{ width: ring.diameter, height: ring.diameter, opacity: ring.opacity * shown }} />
        )}
        <svg className="bs-tutorial-demo-cursor" width={DEMO_CURSOR_PX} height={DEMO_CURSOR_PX} viewBox="0 0 24 24" style={{ transform: `scale(${frame.scale})` }}>
          <path className="bs-tutorial-demo-cursor-halo" d={CURSOR_PATH} />
          <path className="bs-tutorial-demo-cursor-body" d={CURSOR_PATH} />
        </svg>
        {frame.caption && <span className="bs-tutorial-demo-caption">{frame.caption}</span>}
        {frame.keycap && <kbd className="bs-tutorial-demo-keycap">{frame.keycap}</kbd>}
      </div>
    </>
  )
}

