// Prompt 199 (spec Rev 297 TU-11) - the tutorial's demonstration cursor, as PURE data and timing (no React, no DOM, no Electron), so the node test can check it.
// Prompt 205 (spec Rev 298 TU-21): a drag is ONE held press (pressed look and closed ring for the whole move, released at the end); a step that starts with a
// press or a drag starts at that point (fade in); the demo draws the shape the real tool draws while it drags (same drawing code, see tutorialDemoShape.ts), holds it
// for 1 s after the release and fades it in 300 ms; `hover` opens a picker's list through its own open state (UI only), `pick` chooses a row and closes it.
//
// A step's optional `demo` is a list of actions. A point is named in coordinates of a zone (a `data-tutorial` value, a registered area such as
// `first-empty-cell`, or `document` for an element found anywhere on the page, such as a picker row), optionally narrowed to one element inside the zone by
// `selector`; x and y are fractions (0 to 1) of that box (default: the centre). Points are resolved when the cursor reaches them (the layout may have moved since
// the step was written). A `pick` row is not checked before a play: it only exists once the list is open.
//
// Hand-written examples (the format is for Prompts 200, 201 and 205 too):
//   demo: [
//     { do: 'hover', target: { zone: 'crop-tool', selector: '.bs-tool-picker__entry' }, group: 'crop' }, // rest on the picker: its list opens
//     { do: 'pick', row: { zone: 'document', selector: '[data-tool-row="lineCrop"]' } }, // the cursor clicks that row; the list closes
//     { do: 'drag', from: { zone: 'image-canvas', selector: '.bs-image-canvas-stack', x: 0.06, y: 0.62 }, to: { zone: 'image-canvas', selector: '.bs-image-canvas-stack', x: 0.94, y: 0.62 }, shape: 'lineCrop' },
//     { do: 'move', to: { zone: 'image-canvas', x: 0.5, y: 0.5 } }, // a move after a 2-Line Area's drag sets its width
//     { do: 'click' }, // press + release: commits a shape that is waiting for its width
//     { do: 'drag', from: ..., to: ..., handle: 'S', seed: { from: ..., to: ... } }, // a handle drag on a shape the demo starts with
//     { do: 'type', text: 'GAP' }, // a caption beside the cursor
//     { do: 'pause', ms: 300 }
//   ]
// Prompt 227 (spec Rev 302 TU-67): a drag with `cell: true` drags a figure cell's alignment handle (its `from` is the handle): the figure draws the drag's live preview itself
// (the crop window turns, the MW labels follow), exactly as a real handle drag shows it, from the drag's start to the end of the play; nothing is written.
// Durations are the DEFAULTs below; a `move` may set its own `ms` (base ms: it is scaled by DEMO_SPEED like the rest). One play is at most DEMO_MAX_MS (node test).
// Nothing here sends a real event: the demo only draws.
import type { PickerGroup } from './toolbarPicker'
import { perpendicularHalfWidth, resizeRectangleByCorner, resizeRectangleByEdge, resizeRectangleByEdgeWithRotation, type RectCornerHandle, type RectEWHandle, type RectHandle, type RectNSHandle } from './cropGeometry'
import type { RectangleGeometry } from './annotationTypes'
import type { TutorialCanonical } from './tutorialSteps'

// Prompt 217 (spec Rev 301 TU-45): the menus a demo may open UI-only (no real press; closed when the demo or the step ends)
export type DemoMenu = 'finish'

export interface DemoPoint {
  zone: string
  selector?: string // one element inside the zone (its box is then the one measured)
  x?: number // 0 to 1 of the box's width (default 0.5)
  y?: number // 0 to 1 of the box's height (default 0.5)
}

export type DemoShapeTool = 'lineCrop' | 'twoLineRect' | 'rectangle'
// Prompt 218 (TU-48): the field a `suggest` action types in when it names no zone (the basics' protein name field)
export const DEMO_SUGGEST_DEFAULT_ZONE = 'protein-name'

export interface DemoSeed {
  from: DemoPoint
  to: DemoPoint
}

export type DemoAction =
  | { do: 'move'; to: DemoPoint; ms?: number }
  | { do: 'press' }
  | { do: 'release' }
  | { do: 'click' } // press + release, at the cursor's place
  | { do: 'drag'; from: DemoPoint; to: DemoPoint; via?: readonly DemoPoint[]; shape?: DemoShapeTool; handle?: RectHandle; seed?: DemoSeed; key?: string; endMark?: boolean; cell?: boolean } // moves to `from` (none when it is the first action), presses, draws the trail through `via` to `to`, releases; `shape` names the tool that draws; `handle` edits the `seed` rectangle; Prompt 212 (TU-37): `key` is a key held through the press, the drag and the release (its key cap shows beside the cursor: an Alt-drag)
  | { do: 'hover'; target: DemoPoint; group: PickerGroup; ms?: number } // moves to `target` and rests `ms` there; the picker's list opens (UI only)
  | { do: 'pick'; row: DemoPoint; fill?: string } // moves to a row of the open list, presses and releases: the list closes (no choice is made); Prompt 218: `fill` is the text the field then shows (a picked suggestion)
  | { do: 'type'; text: string }
  | { do: 'suggest'; text: string; zone?: string } // Prompt 211: types `text`, then the field's suggestion list for that text opens (UI only) and stays until a `pick` closes it. Prompt 218 (TU-48): the letters appear IN the field (`zone`: its `data-tutorial` value, default `protein-name`), not as a caption; the field's own value is never touched
  | { do: 'pause'; ms: number }
  // Prompt 217 (spec Rev 301 TU-45): UI-only demo actions. `openMenu` opens a menu (the Finish ▾ list) without a press; `contextMenu` moves to `at`, shows a RIGHT press
  // there and opens that place's right-click menu (a crop card, a figure cell, a crop on the canvas); `hoverRow` rests on a row of an open list with its hover look
  // (a preview), before the click that confirms. A click on an item of a menu the demo opened is drawn, never run. Points named after an `openMenu` / `contextMenu`
  // only exist once that menu is open, so they are not checked before a play.
  | { do: 'openMenu'; menu: DemoMenu }
  | { do: 'contextMenu'; at: DemoPoint }
  | { do: 'hoverRow'; row: DemoPoint; ms?: number }
  // Prompt 217 (TU-47): a showcase checkpoint (card-only steps only): at this point of each play the planned state `state` is applied (through the repositories, as
  // the step's canonical would), so the demo shows a real result. Each play starts from the step's prepared state again.
  | { do: 'apply'; state: TutorialCanonical }
  // Prompt 219 (spec Rev 301 TU-50): the list at `in` scrolls sideways to `x` (0 to 1 of its sideways scroll range) over `ms` (base ms; default a move's): a view change only
  // (the library tree's Tags column comes into view); nothing is pressed or written
  // Prompt 226 (TU-66): `axis: 'y'` scrolls the box DOWN instead (`x` is then the share of its vertical range: the Quantification chart step scrolls the inspector)
  | { do: 'scroll'; in: DemoPoint; x: number; ms?: number; axis?: 'x' | 'y' }

export interface Pt {
  x: number
  y: number
}

// DEFAULTs (spec TU-11): a move is 700 ms eased in and out; press 150 ms (cursor to 90 %, the ring closes in); release 250 ms (ring grows and fades, cursor back to 100 %).
// Prompt 210 (spec Rev 300 TU-24): every timed part of a demo is DEMO_SPEED times its base duration (25 % slower): moves, presses, holds, hover rests, typing,
// pauses (an action's own `ms` too), the shape's hold and fade, the intro fade, and the reduced-motion holds. The base values stay here for the node test.
export const DEMO_SPEED = 1.25
export const DEMO_BASE_MS = { move: 700, press: 150, release: 250, drag: 900, type: 600, hoverRest: 900, introFade: 200, reducedHold: 800, reducedFinal: 1000, shapeHold: 1000, shapeFade: 300 } as const
export const DEMO_MOVE_MS = DEMO_BASE_MS.move * DEMO_SPEED
export const DEMO_PRESS_MS = DEMO_BASE_MS.press * DEMO_SPEED
export const DEMO_RELEASE_MS = DEMO_BASE_MS.release * DEMO_SPEED
export const DEMO_DRAG_MS = DEMO_BASE_MS.drag * DEMO_SPEED
export const DEMO_TYPE_MS = DEMO_BASE_MS.type * DEMO_SPEED
export const DEMO_HOVER_REST_MS = DEMO_BASE_MS.hoverRest * DEMO_SPEED // Prompt 205: the cursor rests on a picker before its list opens (the app opens it at 400 ms; the demo waits longer)
// Prompt 210 (TU-24): a step's demo plays DEMO_PLAYS times with DEMO_REST_MS between plays, DEMO_START_DELAY_MS after the step's control is found (DEFAULTs).
// DEMO_MAX_MS is no longer a cap on anything that plays (TU-26: no timer cuts a demo); it is the node test's bound on ONE play of a step's demo.
export const DEMO_PLAYS = 3
export const DEMO_REST_MS = 700
export const DEMO_START_DELAY_MS = 500 // Prompt 224 (spec Rev 302 TU-59): half the old 1000 ms
export const DEMO_MAX_MS = 9000 * DEMO_SPEED // Prompt 205 (was 6000): a 2-Line Area demo holds its shape and walks the width; Prompt 210: x DEMO_SPEED
export const DEMO_PRESS_SCALE = 0.9
export const DEMO_FIND_RETRY_MS = 200 // Prompt 205 DEFAULT: a demo whose point is not on screen yet (a picker still opening, an image still loading) is looked for again
// Prompt 210 (TU-26): ...for as long as the step is on screen (the old 4 s give-up is gone: a slow image in a small window still gets its demo)
export const DEMO_FADE_MS = 150 // the cursor fades out when a demo stops
export const DEMO_INTRO_FADE_MS = DEMO_BASE_MS.introFade * DEMO_SPEED // Prompt 205: a demo that starts with a press or a drag fades the cursor in at that point
export const DEMO_REDUCED_HOLD_MS = DEMO_BASE_MS.reducedHold * DEMO_SPEED // reduced motion: each press point in turn, static ring (Prompt 210: 25 % longer, played once)
export const DEMO_REDUCED_FINAL_MS = DEMO_BASE_MS.reducedFinal * DEMO_SPEED // Prompt 205: reduced motion holds the finished shape this long (spec TU-21)
export const DEMO_SHAPE_HOLD_MS = DEMO_BASE_MS.shapeHold * DEMO_SPEED // Prompt 205 (TU-21): a drawn shape stays this long after its commit...
export const DEMO_SHAPE_FADE_MS = DEMO_BASE_MS.shapeFade * DEMO_SPEED // ...then fades in this long
export const DEMO_SHAPE_TAIL_MS = DEMO_SHAPE_HOLD_MS + DEMO_SHAPE_FADE_MS
export const DEMO_KEYCAP_NAMES: readonly string[] = ['Tab', 'Enter', 'Esc', 'Shift', 'Ctrl', 'Alt', 'Alt+1', 'Alt+2'] // Prompt 201: the Quantify keys
// Prompt 217 (TU-45): a UI-only menu takes this long to open before the cursor moves on; a right press shows this key cap; a showcase checkpoint holds this long
export const DEMO_MENU_OPEN_MS = 400 * DEMO_SPEED
export const DEMO_RIGHT_PRESS = 'Right-click'
export const DEMO_APPLY_MS = 600 * DEMO_SPEED

// how the release of a press ends: a click commits a shape waiting for its width; a drag's own release is handled by the drag; a pick closes the list
export type ReleaseRole = 'click' | 'drag' | 'pick'

export type DemoSegment =
  | { kind: 'move'; start: number; end: number; to: DemoPoint; intro?: boolean }
  | { kind: 'press'; start: number; end: number; key?: string }
  | { kind: 'release'; start: number; end: number; role: ReleaseRole; key?: string; fill?: string }
  | { kind: 'drag'; start: number; end: number; path: readonly DemoPoint[]; shape?: DemoShapeTool; handle?: RectHandle; seed?: DemoSeed; key?: string; cell?: boolean }
  | { kind: 'rest'; start: number; end: number; group: PickerGroup }
  | { kind: 'type'; start: number; end: number; text: string; field?: string } // Prompt 218: `field` = typed IN that field (a zone), not as a caption
  | { kind: 'suggest'; start: number; end: number; text: string; zone: string } // Prompt 211: the suggestion list of the typed text is open
  | { kind: 'pause'; start: number; end: number }
  | { kind: 'menu'; start: number; end: number; menu: DemoMenu } // Prompt 217 (TU-45): a UI-only menu opens (it stays open to the demo's end)
  | { kind: 'context'; start: number; end: number; at: DemoPoint } // the right-click menu of `at` opens (it stays open to the demo's end)
  | { kind: 'hoverRow'; start: number; end: number; row: DemoPoint } // the cursor rests on a row with its hover look
  | { kind: 'apply'; start: number; end: number; state: TutorialCanonical } // Prompt 217 (TU-47): a showcase checkpoint (fired once per play at its start)
  | { kind: 'scroll'; start: number; end: number; in: DemoPoint; from: number; to: number; axis?: 'x' | 'y' } // Prompt 219 (TU-50): a sideways scroll of a list, from one share of its range to another

// the drawing a demo shows (the component draws it with cropRender's own drawing code); null when nothing is drawn
export type DemoDraw =
  | { kind: 'thickLine'; leftPoint: Pt; rightPoint: Pt }
  | { kind: 'shape'; tool: DemoShapeTool; geometry: DemoGeometry; selected: boolean }

export type DemoGeometry = { leftPoint: Pt; rightPoint: Pt; halfWidth: number } | { x: number; y: number; width: number; height: number; rotationDeg: number }

// what the cursor looks like at one moment (what the component draws)
export interface DemoFrame {
  x: number
  y: number
  scale: number // the cursor's scale (1, or DEMO_PRESS_SCALE while pressed)
  opacity: number // 0 to 1 (the fade in of a demo that starts at a point)
  ring: { phase: 'closing' | 'opening' | 'static'; progress: number } | null
  trail: readonly Pt[] | null // a drag's path so far (or all of it while it fades after the release)
  trailOpacity: number
  caption: string | null // typed text, shown beside the cursor
  keycap: string | null // a key name (Tab, Enter, ...) shown as a key cap
  draw: DemoDraw | null // the shape being drawn or just drawn (Prompt 205)
  drawOpacity: number
  pickerGroup: PickerGroup | null // the picker whose list is open at this moment (Prompt 205)
  suggestText?: string | null // Prompt 211: the typed text whose suggestion list is open at this moment (a `suggest` action), null / absent = none
  fieldText?: string | null // Prompt 218 (TU-48): the text shown IN the field `fieldZone` at this moment (typed letters, then a picked suggestion), null / absent = the field's own value
  fieldZone?: string | null
  menu?: DemoMenu | null // Prompt 217 (TU-45): the UI-only menu open at this moment
  contextAt?: DemoPoint | null // the place whose right-click menu is open at this moment
  hoverRow?: DemoPoint | null // the row shown with its hover look at this moment
  scroll?: { in: DemoPoint; x: number; axis?: 'x' | 'y' } | null // Prompt 219 (TU-50): the list scrolled sideways at this moment (0 to 1 of its range), null / absent = not touched
  cellDrag?: { from: Pt; at: Pt } | null // Prompt 227 (TU-67): a figure cell's handle dragged from `from` to `at` (viewport px) at this moment (the figure shows the preview)
}

export type DemoResolve = (point: DemoPoint) => Pt | null

// the time-ordered primitive segments of a demo (a click is a press then a release; a drag is a move to its start, a press, the drag, a release)
export function demoSegments(actions: readonly DemoAction[]): DemoSegment[] {
  const out: DemoSegment[] = []
  let t = 0
  let drawn = false
  let scrolled = 0 // Prompt 219: where the demo's last sideways scroll left the list (a share of its range)
  const push = (seg: DistributiveOmit<DemoSegment, 'start' | 'end'>, ms: number): DemoSegment => {
    const end = t + ms
    const made = { ...seg, start: t, end } as DemoSegment
    out.push(made)
    t = end
    return made
  }
  actions.forEach((action, index) => {
    switch (action.do) {
      case 'move':
        push({ kind: 'move', to: action.to }, action.ms !== undefined ? action.ms * DEMO_SPEED : DEMO_MOVE_MS)
        break
      case 'press':
        push({ kind: 'press' }, DEMO_PRESS_MS)
        break
      case 'release':
        push({ kind: 'release', role: 'click' }, DEMO_RELEASE_MS)
        break
      case 'click':
        push({ kind: 'press' }, DEMO_PRESS_MS)
        push({ kind: 'release', role: 'click' }, DEMO_RELEASE_MS)
        break
      case 'drag': {
        // a demo that starts with a drag starts at its point (no travel from the window centre, Prompt 205 TU-21)
        const intro = index === 0
        const first = push({ kind: 'move', to: action.from }, intro ? 0 : DEMO_MOVE_MS)
        if (intro && first.kind === 'move') first.intro = true
        push({ kind: 'press', key: action.key }, DEMO_PRESS_MS)
        push({ kind: 'drag', path: [action.from, ...(action.via ?? []), action.to], shape: action.shape, handle: action.handle, seed: action.seed, key: action.key, cell: action.cell }, DEMO_DRAG_MS)
        push({ kind: 'release', role: 'drag', key: action.key }, DEMO_RELEASE_MS)
        if (action.shape || action.handle) drawn = true
        break
      }
      case 'hover':
        push({ kind: 'move', to: action.target }, DEMO_MOVE_MS)
        push({ kind: 'rest', group: action.group }, action.ms !== undefined ? action.ms * DEMO_SPEED : DEMO_HOVER_REST_MS)
        break
      case 'pick':
        push({ kind: 'move', to: action.row }, DEMO_MOVE_MS)
        push({ kind: 'press' }, DEMO_PRESS_MS)
        push({ kind: 'release', role: 'pick', fill: action.fill }, DEMO_RELEASE_MS)
        break
      case 'type':
        push({ kind: 'type', text: action.text }, DEMO_TYPE_MS)
        break
      case 'suggest': {
        const zone = action.zone ?? DEMO_SUGGEST_DEFAULT_ZONE
        push({ kind: 'type', text: action.text, field: zone }, DEMO_TYPE_MS)
        push({ kind: 'suggest', text: action.text, zone }, DEMO_HOVER_REST_MS)
        break
      }
      case 'pause':
        push({ kind: 'pause' }, action.ms * DEMO_SPEED)
        break
      case 'openMenu':
        push({ kind: 'menu', menu: action.menu }, DEMO_MENU_OPEN_MS)
        break
      case 'contextMenu':
        push({ kind: 'move', to: action.at }, DEMO_MOVE_MS)
        push({ kind: 'press', key: DEMO_RIGHT_PRESS }, DEMO_PRESS_MS)
        push({ kind: 'release', role: 'click', key: DEMO_RIGHT_PRESS }, DEMO_RELEASE_MS)
        push({ kind: 'context', at: action.at }, DEMO_MENU_OPEN_MS)
        break
      case 'hoverRow':
        push({ kind: 'move', to: action.row }, DEMO_MOVE_MS)
        push({ kind: 'hoverRow', row: action.row }, action.ms !== undefined ? action.ms * DEMO_SPEED : DEMO_HOVER_REST_MS)
        break
      case 'apply':
        push({ kind: 'apply', state: action.state }, DEMO_APPLY_MS)
        break
      case 'scroll':
        push({ kind: 'scroll', in: action.in, from: scrolled, to: action.x, axis: action.axis }, action.ms !== undefined ? action.ms * DEMO_SPEED : DEMO_MOVE_MS)
        scrolled = action.x
        break
      default:
        action satisfies never
    }
  })
  // a drawn shape is held and faded after the demo's last action, so the tail is part of the demo
  if (drawn) push({ kind: 'pause' }, DEMO_SHAPE_TAIL_MS)
  return out
}

type DistributiveOmit<T, K extends keyof T> = T extends unknown ? Omit<T, K> : never

export function demoDurationMs(segments: readonly DemoSegment[]): number {
  return segments.length === 0 ? 0 : segments[segments.length - 1].end
}

// every point a demo names that must be on screen before a play (a `pick` row only exists once its list is open, so it is checked when reached)
// Prompt 217 (TU-45): a point named after a UI-only menu opened (its items) or a `hoverRow` row is not checked either: it exists only once its menu or list is open
export function demoPoints(actions: readonly DemoAction[]): DemoPoint[] {
  const out: DemoPoint[] = []
  let menuOpen = false
  for (const action of actions) {
    if (action.do === 'openMenu') menuOpen = true
    if (action.do === 'contextMenu') {
      out.push(action.at)
      menuOpen = true
      continue
    }
    if (menuOpen) continue
    if (action.do === 'move') out.push(action.to)
    else if (action.do === 'scroll') out.push(action.in)
    else if (action.do === 'hover') out.push(action.target)
    else if (action.do === 'drag') out.push(action.from, ...(action.via ?? []), action.to)
  }
  return out
}

export function demoMissingPoint(actions: readonly DemoAction[], resolve: DemoResolve): boolean {
  return demoPoints(actions).some((p) => resolve(p) === null)
}

// ease in and out (smoothstep-like cubic), t in 0..1
export function easeInOut(t: number): number {
  const c = Math.max(0, Math.min(1, t))
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2
}

// The timeline's state at time t (ms). It is a pure function of the clock: a finished segment carries its result forward, the one in progress is drawn.
// `shapeHalfWidth` is the default width of a Band Select (the real tool's DEFAULT_HALFWIDTH_FRACTION of the image's shorter side, in viewport pixels).
// `origin` is where the cursor starts; a point that cannot be resolved right now keeps the cursor where it was (the caller checks every point before a play).
interface DrawState {
  kind: 'width' | 'committed' | 'seed'
  tool: DemoShapeTool
  left: Pt
  right: Pt
  halfWidth: number
  geometry: DemoGeometry | null
  at: number // the time the shape was committed (-Infinity: it is shown from the start, until it is replaced)
}

export function demoStateAt(segments: readonly DemoSegment[], t: number, origin: Pt, resolve: DemoResolve, shapeHalfWidth: number): DemoFrame {
  let pos = origin
  let pressed = false
  let drag: readonly Pt[] | null = null
  let dragOpacity = 0
  let picker: PickerGroup | null = null
  let suggest: string | null = null
  let fieldText: string | null = null
  let fieldZone: string | null = null
  let menu: DemoMenu | null = null
  let contextAt: DemoPoint | null = null
  let scroll: { in: DemoPoint; x: number; axis?: 'x' | 'y' } | null = null
  let cellDrag: { from: Pt; at: Pt } | null = null // Prompt 227: a cell handle drag shown from its start to the end of the play
  let draw: DrawState | null = null
  // a demo that edits a shape it starts with shows that shape (selected, with its handles) from the start
  const seedSeg = segments.find((s) => s.kind === 'drag' && s.seed !== undefined)
  if (seedSeg && seedSeg.kind === 'drag' && seedSeg.seed) {
    const from = resolve(seedSeg.seed.from)
    const to = resolve(seedSeg.seed.to)
    if (from && to) draw = { kind: 'seed', tool: 'rectangle', left: from, right: to, halfWidth: 0, geometry: rectFromCorners(from, to), at: -Infinity }
  }
  const intro = segments.length > 0 && segments[0].kind === 'move' && segments[0].intro === true
  const opacityAt = (): number => (intro ? Math.max(0, Math.min(1, t / DEMO_INTRO_FADE_MS)) : 1)
  const finish = (seg: DemoSegment): void => {
    if (seg.kind === 'move') {
      pos = resolve(seg.to) ?? pos
      if (draw && draw.kind === 'width') draw.halfWidth = perpendicularHalfWidth(draw.left, draw.right, pos)
    } else if (seg.kind === 'press') pressed = true
    else if (seg.kind === 'release') {
      pressed = false
      if (seg.role === 'click' && draw && draw.kind === 'width') draw = { ...draw, kind: 'committed', at: seg.end, geometry: twoLineGeometry(draw) }
      if (seg.role === 'pick') {
        picker = null
        suggest = null
        fieldText = seg.fill !== undefined ? seg.fill : null // a picked suggestion fills the field (UI only)
      }
    } else if (seg.kind === 'drag') {
      const pts = seg.path.map((p) => resolve(p)).filter((p): p is Pt => p !== null)
      if (pts.length > 0) {
        pos = pts[pts.length - 1]
        drag = pts
        dragOpacity = 0.6
        if (seg.cell === true) cellDrag = { from: pts[0], at: pts[pts.length - 1] }
      }
      if ((seg.shape || seg.handle) && pts.length > 0) draw = commitDrag(seg, pts, seg.end + DEMO_RELEASE_MS, draw, shapeHalfWidth) // a drawn shape is committed when the release is over (its hold starts then)
    } else if (seg.kind === 'rest') picker = seg.group
    else if (seg.kind === 'type' && seg.field !== undefined) {
      fieldZone = seg.field
      fieldText = seg.text
    } else if (seg.kind === 'suggest') {
      suggest = seg.text
      fieldZone = seg.zone
      fieldText = seg.text
    }
    else if (seg.kind === 'menu') menu = seg.menu
    else if (seg.kind === 'context') contextAt = seg.at
    else if (seg.kind === 'scroll') scroll = { in: seg.in, x: seg.to, axis: seg.axis }
  }
  for (const seg of segments) {
    if (t >= seg.end) {
      finish(seg)
      continue
    }
    const local = Math.max(0, Math.min(1, (t - seg.start) / (seg.end - seg.start)))
    const base = { x: pos.x, y: pos.y, opacity: opacityAt(), scale: pressed ? DEMO_PRESS_SCALE : 1, ring: null as DemoFrame['ring'], trail: drag, trailOpacity: dragOpacity, caption: null, keycap: null }
    const out = (over: Partial<DemoFrame>): DemoFrame => ({ ...base, draw: currentDraw(draw, t), drawOpacity: drawOpacityAt(draw, t), pickerGroup: picker, suggestText: suggest, fieldText, fieldZone, menu, contextAt, hoverRow: null, scroll, cellDrag, ...over })
    switch (seg.kind) {
      case 'move': {
        const to = resolve(seg.to) ?? pos
        const e = easeInOut(local)
        const here = { x: pos.x + (to.x - pos.x) * e, y: pos.y + (to.y - pos.y) * e }
        let shown = draw
        if (draw && draw.kind === 'width') shown = { ...draw, halfWidth: perpendicularHalfWidth(draw.left, draw.right, here) }
        return { ...out({ x: here.x, y: here.y, trail: null, trailOpacity: 0 }), draw: currentDraw(shown, t), drawOpacity: drawOpacityAt(shown, t) }
      }
      case 'press':
        return out({ scale: 1 - (1 - DEMO_PRESS_SCALE) * local, ring: { phase: 'closing', progress: local }, keycap: seg.key ?? null })
      case 'release':
        return out({ scale: DEMO_PRESS_SCALE + (1 - DEMO_PRESS_SCALE) * local, ring: { phase: 'opening', progress: local }, trailOpacity: dragOpacity * (1 - local), keycap: seg.key ?? null })
      case 'drag': {
        const pts = seg.path.map((p) => resolve(p)).filter((p): p is Pt => p !== null)
        if (pts.length === 0) return out({})
        const legs = Math.max(1, pts.length - 1)
        const along = easeInOut(local) * legs
        const i = Math.min(legs - 1, Math.floor(along))
        const f = pts.length === 1 ? 0 : along - i
        const a = pts[Math.min(i, pts.length - 1)]
        const b = pts[Math.min(i + 1, pts.length - 1)]
        const here = { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f }
        const trail = [pts[0], ...pts.slice(1, i + 1), here]
        const preview = seg.shape || seg.handle ? dragPreview(seg, pts[0], here, draw) : null
        // the held ring travels with the tip (Prompt 205 TU-21): closed for the whole drag
        const cell = seg.cell === true ? { cellDrag: { from: pts[0], at: here } } : {}
        return { ...out({ x: here.x, y: here.y, ring: { phase: 'closing', progress: 1 }, trail, trailOpacity: 0.6, keycap: seg.key ?? null, ...cell }), draw: preview ?? currentDraw(draw, t), drawOpacity: preview ? 1 : drawOpacityAt(draw, t) }
      }
      case 'rest':
        return out({ pickerGroup: seg.group })
      case 'suggest':
        return out({ suggestText: seg.text, fieldText: seg.text, fieldZone: seg.zone })
      case 'type': {
        const key = DEMO_KEYCAP_NAMES.includes(seg.text) ? seg.text : null
        // Prompt 218: typed IN a field: the letters appear one by one in the field; no caption beside the cursor
        if (seg.field !== undefined) {
          const shown = seg.text.slice(0, Math.max(1, Math.ceil(seg.text.length * Math.min(1, local * 1.6))))
          return out({ caption: null, keycap: null, fieldText: shown, fieldZone: seg.field })
        }
        return out({ caption: key ? null : seg.text, keycap: key })
      }
      case 'pause':
      case 'apply':
        return out({})
      case 'menu':
        return out({ menu: seg.menu }) // the menu opens as the segment starts (it takes the segment's time to draw)
      case 'context':
        return out({ contextAt: seg.at })
      case 'hoverRow':
        return out({ hoverRow: seg.row })
      case 'scroll':
        return out({ scroll: { in: seg.in, x: seg.from + (seg.to - seg.from) * easeInOut(local), axis: seg.axis } })
      default:
        seg satisfies never
        return null as never
    }
  }
  // after the last segment: the state at the end (cursorAt stops the demo at demoDurationMs)
  return { x: pos.x, y: pos.y, opacity: opacityAt(), scale: 1, ring: null, trail: drag, trailOpacity: 0, caption: null, keycap: null, draw: currentDraw(draw, t), drawOpacity: drawOpacityAt(draw, t), pickerGroup: picker, suggestText: suggest, fieldText, fieldZone, menu, contextAt, hoverRow: null, scroll, cellDrag }
}

// the frame at time t (ms from the start), or null when the demo is over
export function cursorAt(segments: readonly DemoSegment[], t: number, origin: Pt, resolve: DemoResolve, shapeHalfWidth = 12): DemoFrame | null {
  if (segments.length === 0 || t >= demoDurationMs(segments)) return null
  return demoStateAt(segments, t, origin, resolve, shapeHalfWidth)
}

// reduced motion (DEFAULT): no movement; the cursor shows at each press point in turn, static ring, DEMO_REDUCED_HOLD_MS each
export function pressPoints(segments: readonly DemoSegment[], origin: Pt, resolve: DemoResolve): Pt[] {
  const out: Pt[] = []
  let pos = origin
  for (const seg of segments) {
    if (seg.kind === 'move') pos = resolve(seg.to) ?? pos
    else if (seg.kind === 'press') out.push(pos)
    else if (seg.kind === 'drag') {
      const pts = seg.path.map((p) => resolve(p)).filter((p): p is Pt => p !== null)
      if (pts.length > 0) pos = pts[pts.length - 1]
    }
  }
  return out
}

export function reducedFrameAt(points: readonly Pt[], t: number): DemoFrame | null {
  const i = Math.floor(t / DEMO_REDUCED_HOLD_MS)
  if (t < 0 || i >= points.length) return null
  const p = points[i]
  return { x: p.x, y: p.y, opacity: 1, scale: DEMO_PRESS_SCALE, ring: { phase: 'static', progress: 1 }, trail: null, trailOpacity: 0, caption: null, keycap: null, draw: null, drawOpacity: 0, pickerGroup: null }
}

// reduced motion: the shape the demo ends with, shown for DEMO_REDUCED_FINAL_MS after the press points (Prompt 205); null when the demo draws nothing
export function reducedFinalFrame(segments: readonly DemoSegment[], origin: Pt, resolve: DemoResolve, shapeHalfWidth: number): DemoFrame | null {
  const duration = demoDurationMs(segments)
  if (!segments.some((s) => s.kind === 'drag' && s.shape) || duration < DEMO_SHAPE_TAIL_MS) return null
  const frame = demoStateAt(segments, duration - DEMO_SHAPE_TAIL_MS, origin, resolve, shapeHalfWidth)
  return frame.draw ? { ...frame, ring: null, trail: null, trailOpacity: 0, scale: 1, drawOpacity: 1 } : null
}

// Prompt 205: reduced motion holds a static frame at each key moment, DEMO_REDUCED_HOLD_MS each: each press (the cursor at 90 %, the ring closed under it), each
// rest on a picker (its list open, the cursor on the picker), and the finished shape at the end (when the demo draws one). Nothing moves between them.
export function reducedHoldFrames(segments: readonly DemoSegment[], origin: Pt, resolve: DemoResolve, shapeHalfWidth: number): DemoFrame[] {
  const out: DemoFrame[] = []
  for (const seg of segments) {
    if (seg.kind === 'press') {
      const f = demoStateAt(segments, seg.end, origin, resolve, shapeHalfWidth)
      out.push({ ...f, scale: DEMO_PRESS_SCALE, ring: { phase: 'static', progress: 1 }, trail: null, trailOpacity: 0 })
    } else if (seg.kind === 'rest' || seg.kind === 'suggest' || seg.kind === 'menu' || seg.kind === 'context' || seg.kind === 'hoverRow') {
      const f = demoStateAt(segments, seg.start + 1, origin, resolve, shapeHalfWidth)
      out.push({ ...f, scale: 1, ring: null, trail: null, trailOpacity: 0 })
    } else if (seg.kind === 'scroll') {
      const f = demoStateAt(segments, seg.end, origin, resolve, shapeHalfWidth) // Prompt 219: reduced motion shows where the scroll ends
      out.push({ ...f, scale: 1, ring: null, trail: null, trailOpacity: 0 })
    }
  }
  const finalFrame = reducedFinalFrame(segments, origin, resolve, shapeHalfWidth)
  if (finalFrame) out.push(finalFrame)
  return out
}

// the reduced-motion frame at time t: each key frame holds DEMO_REDUCED_HOLD_MS, the finished shape (last, when there is one) DEMO_REDUCED_FINAL_MS; null when over
export function reducedHoldAt(frames: readonly DemoFrame[], hasFinal: boolean, t: number): DemoFrame | null {
  if (t < 0) return null
  let start = 0
  for (let i = 0; i < frames.length; i++) {
    const hold = hasFinal && i === frames.length - 1 ? DEMO_REDUCED_FINAL_MS : DEMO_REDUCED_HOLD_MS
    if (t < start + hold) return frames[i]
    start += hold
  }
  return null
}

export function reducedHoldTotalMs(frames: readonly DemoFrame[], hasFinal: boolean): number {
  return frames.length === 0 ? 0 : (frames.length - 1) * DEMO_REDUCED_HOLD_MS + (hasFinal ? DEMO_REDUCED_FINAL_MS : DEMO_REDUCED_HOLD_MS)
}

// the stop rules. Prompt 210 (spec Rev 300 TU-26): only a real press (mouse, touch, pen) or a key that is not a modifier stops a demo; the pointer moving does NOT
// (the user's mouse resting on or crossing the window cut demos short, C-6). `pointerMove` stays in the type so callers can ask; it never stops.
export type DemoEvent = { kind: 'pointerMove'; base: Pt; now: Pt } | { kind: 'pointerDown' } | { kind: 'key'; key?: string }
export const DEMO_MODIFIER_KEYS: readonly string[] = ['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'Fn', 'OS']

export function demoStopsOn(event: DemoEvent): boolean {
  if (event.kind === 'pointerMove') return false
  if (event.kind === 'key') return event.key === undefined || !DEMO_MODIFIER_KEYS.includes(event.key)
  return true
}

// Prompt 210 (TU-24): a run is DEMO_PLAYS plays of one demo with DEMO_REST_MS between them. The position in the run at time t (ms from the run's start): the play
// (0-based) and the time inside it, `rest` between two plays, or null once the run is over. Pure, so the node test checks it.
export function demoRunTotalMs(playMs: number, plays: number = DEMO_PLAYS): number {
  return plays <= 0 || playMs <= 0 ? 0 : plays * playMs + (plays - 1) * DEMO_REST_MS
}
export function demoRunAt(t: number, playMs: number, plays: number = DEMO_PLAYS): { play: number; local: number; rest: boolean } | null {
  if (t < 0 || playMs <= 0 || t >= demoRunTotalMs(playMs, plays)) return null
  const period = playMs + DEMO_REST_MS
  const play = Math.min(plays - 1, Math.floor(t / period))
  const local = t - play * period
  return local < playMs ? { play, local, rest: false } : { play, local: playMs, rest: true }
}

// Prompt 210 (spec Rev 300 TU-28): the guide a drag step shows while it is up: the dotted path of every drag (start, via, end; a 2-Line Area's width move after its
// drag is a second part) and the press points (every click and press, and each drag's start). Points stay DemoPoints: the overlay resolves them on every frame, so
// the guide follows the image when it is panned, zoomed or resized. A picker row's press is not marked (the row only exists while the list is open).
export interface DemoGuide {
  paths: DemoPoint[][]
  presses: DemoPoint[]
}
export function demoGuide(actions: readonly DemoAction[]): DemoGuide {
  const paths: DemoPoint[][] = []
  const presses: DemoPoint[] = []
  let at: DemoPoint | null = null // where the cursor is (null: a place that is not marked, such as a picker row)
  let widthFrom: DemoPoint | null = null // the end of a 2-Line Area drag that waits for its width
  for (const action of actions) {
    switch (action.do) {
      case 'move':
        if (widthFrom) paths.push([widthFrom, action.to])
        widthFrom = null
        at = action.to
        break
      case 'hover':
        at = action.target
        widthFrom = null
        break
      case 'pick':
      case 'hoverRow':
        at = null
        widthFrom = null
        break
      case 'contextMenu':
        presses.push(action.at) // Prompt 217: the right press is a press point too
        at = action.at
        widthFrom = null
        break
      case 'press':
      case 'click':
        if (at) presses.push(at)
        widthFrom = null
        break
      case 'drag':
        paths.push([action.from, ...(action.via ?? []), action.to])
        presses.push(action.from)
        if (action.endMark === true) presses.push(action.to) // Prompt 225 (TU-63): the release is a numbered circle too (1 = press, 2 = release, then the click)
        at = action.to
        widthFrom = action.shape === 'twoLineRect' ? action.to : null
        break
      default:
        break
    }
  }
  return { paths, presses }
}
export function demoHasDrag(actions: readonly DemoAction[] | undefined): boolean {
  return actions !== undefined && actions.some((a) => a.do === 'drag')
}
// Prompt 226 (TU-66): a demo that scrolls a box DOWN (the Quantification chart step): the step then does not bring its own control into view first (the demo shows the scroll)
export function demoScrollsDown(actions: readonly DemoAction[] | undefined): boolean {
  return actions !== undefined && actions.some((a) => a.do === 'scroll' && a.axis === 'y')
}
// Prompt 217 (TU-47): a showcase demo (it applies planned states at checkpoints); each play starts from the step's prepared state again
export function demoIsShowcase(actions: readonly DemoAction[] | undefined): boolean {
  return actions !== undefined && actions.some((a) => a.do === 'apply')
}
// Prompt 217 (TU-47): the checkpoints a play has passed at time t (indexes into the segments), in order
export function demoAppliesBy(segments: readonly DemoSegment[], t: number): Array<{ index: number; state: TutorialCanonical }> {
  const out: Array<{ index: number; state: TutorialCanonical }> = []
  segments.forEach((seg, index) => {
    if (seg.kind === 'apply' && t >= seg.start) out.push({ index, state: seg.state })
  })
  return out
}

// a handle edit of a crop rectangle: the same dispatch as the crop canvas (useCropCanvasInteraction computeHandleResult): corners, N/S, and E/W which also turn it
function resizeRect(geometry: DemoGeometry, handle: RectHandle, at: Pt): DemoGeometry {
  if (!('width' in geometry)) return geometry
  const rect = geometry as RectangleGeometry
  if (handle === 'N' || handle === 'S') return resizeRectangleByEdge(rect, handle as RectNSHandle, at)
  if (handle === 'E' || handle === 'W') return resizeRectangleByEdgeWithRotation(rect, handle as RectEWHandle, at)
  return resizeRectangleByCorner(rect, handle as RectCornerHandle, at)
}

// ---- the shape a drag draws (pure geometry; the component draws it with cropRender's drawCropOverlay) ----

// a rectangle from two corners (unrotated)
export function rectFromCorners(a: Pt, b: Pt): DemoGeometry {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y), rotationDeg: 0 }
}

function twoLineGeometry(draw: DrawState): DemoGeometry {
  return { leftPoint: draw.left, rightPoint: draw.right, halfWidth: draw.halfWidth }
}

// the shape while a drag is in progress (null: nothing to draw from this drag)
function dragPreview(seg: Extract<DemoSegment, { kind: 'drag' }>, from: Pt, here: Pt, draw: DrawState | null): DemoDraw | null {
  if (seg.handle && draw && draw.geometry && draw.kind !== 'width') {
    return { kind: 'shape', tool: 'rectangle', geometry: resizeRect(draw.geometry, seg.handle, here), selected: true }
  }
  if (seg.shape === 'rectangle') return { kind: 'shape', tool: 'rectangle', geometry: rectFromCorners(from, here), selected: false }
  if (seg.shape === 'lineCrop' || seg.shape === 'twoLineRect') return { kind: 'thickLine', leftPoint: from, rightPoint: here }
  return null
}

// the state a drag leaves behind when it ends (a Line Crop and a rectangle commit on release; a 2-Line Area waits for its width; a handle edit commits)
function commitDrag(seg: Extract<DemoSegment, { kind: 'drag' }>, pts: readonly Pt[], at: number, draw: DrawState | null, shapeHalfWidth: number): DrawState | null {
  const from = pts[0]
  const to = pts[pts.length - 1]
  if (seg.handle && draw && draw.geometry) {
    return { kind: 'committed', tool: 'rectangle', left: from, right: to, halfWidth: 0, geometry: resizeRect(draw.geometry, seg.handle, to), at }
  }
  if (seg.shape === 'twoLineRect') return { kind: 'width', tool: 'twoLineRect', left: from, right: to, halfWidth: 0, geometry: null, at: Infinity }
  if (seg.shape === 'lineCrop') return { kind: 'committed', tool: 'lineCrop', left: from, right: to, halfWidth: shapeHalfWidth, geometry: { leftPoint: from, rightPoint: to, halfWidth: shapeHalfWidth }, at }
  if (seg.shape === 'rectangle') return { kind: 'committed', tool: 'rectangle', left: from, right: to, halfWidth: 0, geometry: rectFromCorners(from, to), at }
  return draw
}

// what is drawn at time t: a waiting 2-Line Area (its thick line, then its width), or a shape that is held and fades
function currentDraw(draw: DrawState | null, t: number): DemoDraw | null {
  if (!draw) return null
  if (draw.kind === 'width') {
    return draw.halfWidth > 0 ? { kind: 'shape', tool: 'twoLineRect', geometry: twoLineGeometry(draw), selected: false } : { kind: 'thickLine', leftPoint: draw.left, rightPoint: draw.right }
  }
  if (!draw.geometry) return null
  if (draw.kind === 'seed') return { kind: 'shape', tool: 'rectangle', geometry: draw.geometry, selected: true }
  if (drawOpacityAt(draw, t) <= 0) return null
  return { kind: 'shape', tool: draw.tool, geometry: draw.geometry, selected: false }
}

function drawOpacityAt(draw: DrawState | null, t: number): number {
  if (!draw) return 0
  if (draw.kind === 'width' || draw.kind === 'seed' || draw.at === -Infinity) return 1
  const since = t - draw.at
  if (since < 0) return 1
  if (since <= DEMO_SHAPE_HOLD_MS) return 1
  return Math.max(0, 1 - (since - DEMO_SHAPE_HOLD_MS) / DEMO_SHAPE_FADE_MS)
}
