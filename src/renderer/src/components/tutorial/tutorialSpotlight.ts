// Prompt 187 (spec Rev 287 TU-5) - the tutorial's spotlight: everything that is not relevant to the current step is dimmed and does nothing.
//
// How the blocking works (no change to App): while a step's control is on screen the overlay listens, in the CAPTURE phase on the window, to every press-type event
// (pointer / mouse down and up, click, double click, context menu, drag, drop, key presses) and stops the ones whose target is not in an allowed region. An allowed
// region is:
//   - the tutorial layer itself (the card, the step list, Back / Skip / Exit, the pill - always live);
//   - an element marked `data-tutorial="<name>"` for a name in the step's `allow` list or in TUTORIAL_ALWAYS_ALLOWED (the view controls);
//   - anything rendered outside the app's root, directly under <body>: the menus, pickers, popovers and suggestion lists the target opens (`Export figure ▾`, the Crop
//     picker, the colour picker, ...) are portals, and nothing but an allowed control could have opened one;
//   - the whole modal window (`.bs-modal-overlay`) that holds the step's control (a step that lives in the Settings window).
// Wheel, scroll and ctrl+wheel zoom are never blocked (they do not press anything), and neither are Tab, Escape and a middle-button pan. The OS file dialogs are not part of
// the page at all. The dim is drawn separately: the whole window masked by the allowed regions' rectangles.
import { TUTORIAL_ALWAYS_ALLOWED, TUTORIAL_EXPECT_RADIUS, TUTORIAL_FINISH_REAL, TUTORIAL_QUANT_KEYS, TUTORIAL_SHADED_VIEW_CONTROLS, TUTORIAL_TARGET_ATTRIBUTE, type TutorialExpect } from '../../../../shared/tutorialSteps'
import { resolveDemoPoint } from './tutorialDemoPoints'
import type { DemoMenu } from '../../../../shared/tutorialDemo'

export const BLOCKED_EVENTS = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'auxclick', 'contextmenu', 'dragstart', 'dragenter', 'dragover', 'drop', 'keydown', 'keyup'] as const
const ALWAYS_KEYS = new Set(['Escape', 'Tab', 'Shift', 'Control', 'Alt', 'Meta'])

export function allowedNames(allow: readonly string[]): string[] {
  return [...new Set([...allow, ...TUTORIAL_ALWAYS_ALLOWED])]
}

// Prompt 210: an empty list (TUTORIAL_ALWAYS_ALLOWED is empty since TU-31) matches nothing (an empty selector would throw)
function zoneSelector(names: readonly string[]): string {
  return names.length === 0 ? ':not(*)' : names.map((name) => `[${TUTORIAL_TARGET_ATTRIBUTE}="${name}"]`).join(',')
}

function hasSize(el: Element): boolean {
  const r = el.getBoundingClientRect()
  return r.width > 0 && r.height > 0
}

// the modal window (if any) that holds the step's control
function modalOfTarget(target: string): Element | null {
  for (const el of document.querySelectorAll(`[${TUTORIAL_TARGET_ATTRIBUTE}="${target}"]`)) {
    const modal = el.closest('.bs-modal-overlay')
    if (modal && hasSize(el)) return modal
  }
  return null
}

// a node directly under <body> that is not the app root: a portal (menu, picker, popover) or a library-level overlay
function isBodyPortal(el: Element): boolean {
  let top: Element | null = el
  while (top && top.parentElement !== document.body) top = top.parentElement
  if (!top) return false
  return top.id !== 'root' && top.tagName !== 'SCRIPT' && !top.classList.contains('bs-tutorial-layer')
}

export function isAllowedTarget(node: EventTarget | null, allow: readonly string[], target: string): boolean {
  const el = node instanceof Element ? node : node instanceof Node ? node.parentElement : null
  if (!el) return true // the document or window itself (a key press with nothing focused is judged by the caller)
  if (el.closest('.bs-tutorial-layer')) return true
  if (el.closest(zoneSelector(allowedNames(allow)))) return true
  if (isBodyPortal(el)) return true
  const modal = modalOfTarget(target)
  return modal !== null && modal.contains(el)
}

// Prompt 204 (TU-18): the drag events follow their press (judged by the allow list), and a release or click follows the press that was let through.
const DRAG_EVENTS = new Set(['dragstart', 'dragenter', 'dragover', 'drop', 'dragend', 'dragleave'])
const PRESS_EVENTS = new Set(['pointerdown', 'mousedown'])
const RELEASE_EVENTS = new Set(['pointerup', 'mouseup', 'click', 'dblclick', 'auxclick'])
// whether the last press (pointer or mouse down) was let through: its release and click then pass too, wherever the pointer is when it is let go
let pressOpen = false

// Prompt 204 (TU-18): whether a press at (x, y) on `el` is one the step expects: an entry matches when its zone and selector hold the element, and (with `at`) the press
// starts within `radius` px of the resolved point. A press with no matching entry is stopped.
export function expectAccepts(el: Element, x: number, y: number, expect: readonly TutorialExpect[], altKey?: boolean): boolean {
  return expectMatch(el, x, y, expect, altKey) !== null
}

// Prompt 212: the entry a press matches (null = none). `alt` entries need the Alt key held (an Alt-drag); `altKey` undefined = not checked (a caller with no event)
export function expectMatch(el: Element, x: number, y: number, expect: readonly TutorialExpect[], altKey?: boolean): TutorialExpect | null {
  for (const entry of expect) {
    if (entry.zone === undefined && entry.selector === undefined) continue
    if (entry.alt === true && altKey === false) continue
    if (entry.zone !== undefined && !el.closest(zoneSelector([entry.zone]))) continue
    if (entry.selector !== undefined && !el.closest(entry.selector)) continue
    if (entry.at) {
      const point = resolveDemoPoint(entry.at)
      if (!point || Math.hypot(x - point.x, y - point.y) > (entry.radius ?? TUTORIAL_EXPECT_RADIUS)) continue
    }
    return entry
  }
  return null
}

// Prompt 224 (spec Rev 302 TU-68): what else decides a step's input. `free`: the zones of a card-only step's `freePresses` (only single left presses pass there);
// `right`: the step takes a right press (its demo shows a context menu; any other step refuses one, so no menu opens where a left press was asked for).
export interface SpotlightOptions {
  free?: readonly string[]
  right?: boolean
}

// Prompt 224 (TU-68): a key reaches the app only where a step expects input: in the tutorial's own layer, or with the focus on an element an expected entry names (a field the
// step types in). Every other key (Ctrl+O, Delete, Enter on a focused row, ...) is refused; a card-only step refuses them all.
const FIELD_SHORTCUTS = new Set(['a', 'c', 'v', 'x', 'z', 'y'])
function keyBlocked(event: KeyboardEvent, focus: Element | null, allow: readonly string[], target: string, expect: readonly TutorialExpect[] | undefined, options: SpotlightOptions): boolean {
  if (focus !== null && focus.closest('.bs-tutorial-layer')) return false
  if (options.free !== undefined) return true
  // a shortcut (Ctrl+O, Ctrl+N, ...) never reaches the app, even from a field; a field keeps its own editing keys (select all, copy, paste, cut, undo)
  if ((event.ctrlKey || event.metaKey) && !FIELD_SHORTCUTS.has(event.key.toLowerCase())) return true
  if (expect === undefined) return focus === null || !isAllowedTarget(focus, allow, target)
  if (focus === null) return true
  return !expect.some((e) => (e.zone !== undefined || e.selector !== undefined) && (e.zone === undefined || focus.closest(zoneSelector([e.zone])) !== null) && (e.selector === undefined || focus.closest(e.selector) !== null))
}

// whether one event is stopped (exported for the test): a press-type event on something not allowed. Prompt 204: with `expect` (a step that names the presses it accepts)
// a mouse press is judged by those entries only, and the tutorial's own card and the always-live view controls stay live.
// Prompt 224 (TU-68): a card-only step passes `expect: []` (nothing outside the card is taken), keys follow keyBlocked, a context menu needs a press that was let through,
// and a free zone takes single left presses only (no double press, drag or key).
export function shouldBlock(event: Event, allow: readonly string[], target: string, expect?: readonly TutorialExpect[], options: SpotlightOptions = {}): boolean {
  if (event instanceof KeyboardEvent) {
    if (ALWAYS_KEYS.has(event.key)) return false
    // Prompt 201 (TU-16): Alt+1 / Alt+2 (Quantify) pass only in a step that allows the Quantify keys
    if (event.altKey && (event.code === 'Digit1' || event.code === 'Digit2' || event.key === '1' || event.key === '2')) return !allow.includes(TUTORIAL_QUANT_KEYS)
    const focus = event.target instanceof Element && event.target !== document.body && event.target !== document.documentElement ? event.target : null
    return keyBlocked(event, focus, allow, target, expect, options) // nothing focused: shortcuts (Ctrl+Z, Delete, ...) are blocked
  }
  if (!(event instanceof MouseEvent)) return !isAllowedTarget(event.target, allow, target)
  if (event.button === 1) return false // a middle-button pan
  if (event.type === 'contextmenu') return !(pressOpen && (options.right === true || isLiveAlways(event.target))) && !isInLayer(event.target)
  if (options.free !== undefined && (event.type === 'dblclick' || DRAG_EVENTS.has(event.type))) return !isInLayer(event.target)
  if (DRAG_EVENTS.has(event.type)) return !isAllowedTarget(event.target, allow, target) // a drag follows its press (judged below)
  if (PRESS_EVENTS.has(event.type)) {
    // Prompt 219 (bug fix): the mousedown of a press whose pointerdown was let through is the same press. Judged again, an ORDERED press (the files tour's channel
    // choice, a DOM control) was refused at its mousedown: the pointerdown had already moved the step's order on, so the entry was no longer live, and its click never came
    if (event.type === 'mousedown' && pressOpen) return false
    const blocked = pressBlocked(event, allow, target, expect, options)
    pressOpen = !blocked
    return blocked
  }
  if (RELEASE_EVENTS.has(event.type) && event.type !== 'click' || event.type === 'click' && event.detail !== 0) {
    if (pressOpen) {
      if (event.type === 'click') pressOpen = false
      return false
    }
    if (expect === undefined && options.free === undefined) return !isAllowedTarget(event.target, allow, target)
    return !isLiveAlways(event.target)
  }
  return !isAllowedTarget(event.target, allow, target) // a keyboard-made click: the focus rule
}

// Prompt 204 (TU-18): the tutorial's card and the always-live controls (view controls) are never judged by the step's expected presses
function isLiveAlways(node: EventTarget | null): boolean {
  const el = node instanceof Element ? node : node instanceof Node ? node.parentElement : null
  return el !== null && (el.closest('.bs-tutorial-layer') !== null || el.closest(zoneSelector(TUTORIAL_ALWAYS_ALLOWED)) !== null)
}

function isInLayer(node: EventTarget | null): boolean {
  const el = node instanceof Element ? node : node instanceof Node ? node.parentElement : null
  return el !== null && el.closest('.bs-tutorial-layer') !== null
}

// Prompt 224 (TU-68): what a free press may never do, even in a free zone (its control's name says so)
const HARMFUL_LABEL = /delete|remove|rename|trash|import|move|new folder|library/i // Prompt 226 (TU-65, P-3): `move` (Move, Move to...) as well
function harmful(el: Element): boolean {
  const control = el.closest('button, [role="button"], [role="menuitem"], a')
  const name = control ? `${control.getAttribute('aria-label') ?? ''} ${control.getAttribute('title') ?? ''} ${control.textContent ?? ''}` : ''
  return HARMFUL_LABEL.test(name)
}

// a press is blocked: by the allow list when the step names no expected presses, else by the entries it names
// Prompt 224 (TU-68): a right press only on a step that takes one; a free zone (card-only `freePresses`) takes a single left press that is not on a harmful control
function pressBlocked(event: MouseEvent, allow: readonly string[], target: string, expect: readonly TutorialExpect[] | undefined, options: SpotlightOptions = {}): boolean {
  if (isLiveAlways(event.target)) return false
  const el = event.target instanceof Element ? event.target : event.target instanceof Node ? event.target.parentElement : null
  if (options.free !== undefined) {
    if (el === null || event.button !== 0 || event.detail > 1) return true
    return el.closest(zoneSelector(options.free)) === null || harmful(el)
  }
  if (expect === undefined) return !isAllowedTarget(event.target, allow, target)
  if (event.button === 2 && options.right !== true) return true
  return el === null || !expectAccepts(el, event.clientX, event.clientY, expect, event.altKey)
}

// Prompt 204 (TU-18): undo and redo are refused for the whole tutorial (keys, and the Undo / Redo buttons by their names): a press or key of them is stopped
// and reported as 'undo'; any other refused press is reported as 'press' (the card shows its one-line hint).
export function isUndoEvent(event: Event): boolean {
  if (event instanceof KeyboardEvent) {
    if (event.type !== 'keydown' || !(event.ctrlKey || event.metaKey)) return false
    const key = event.key.toLowerCase()
    const isUndoKey = key === 'z' || key === 'y'
    const el = event.target instanceof Element ? event.target : null
    return isUndoKey && !(el !== null && el.matches('input, textarea, [contenteditable="true"]')) // a text field keeps its own undo
  }
  if (event instanceof MouseEvent && (event.type === 'pointerdown' || event.type === 'mousedown' || event.type === 'click')) {
    const el = event.target instanceof Element ? event.target : null
    return el !== null && el.closest('button[aria-label="Undo"], button[aria-label="Redo"]') !== null
  }
  return false
}

// Start blocking; returns the stop function. `active` decides at each event whether a spotlight is on (no target on screen = nothing blocked, so the user is never
// trapped). `onRefuse` is told each refusal once (the press or key, not its release). Prompt 210 (TU-30): `onAccept` is told each press or key (not a modifier)
// that reaches the app while a spotlight is on, outside the tutorial's own layer: the card's orange border clears on it.
// Prompt 217 (spec Rev 301 TU-39): `onOpen` - a press the step accepts with an entry that `opens` a menu is taken by the tutorial: the press, its release and its click
// never reach the control (nothing runs), it counts as accepted, and the menu is opened for the user instead.
// Prompt 224 (spec Rev 302 TU-60, TU-68): `watch` - the step's FIRST demo play is on: every press and key outside the tutorial's layer is held back (nothing happens) and
// `onWatch` is told (the card says `Watch first`); `free` / `right` - see SpotlightOptions.
export function startSpotlightBlocking(
  getStep: () => { allow: readonly string[]; target: string; active: boolean; expect?: readonly TutorialExpect[]; free?: readonly string[]; right?: boolean; watch?: boolean },
  onRefuse?: (kind: 'press' | 'undo', event: Event) => void,
  onAccept?: (event: Event) => void,
  onOpen?: (menu: DemoMenu) => void,
  // Prompt 218 (spec Rev 301 TU-48): `onOption` - a press on an option of `Finish ▾` (an expect entry with `takes: 'finishOption'`) is counted; `real` options (the Copy ones) then reach
  // the app and run; every other option is taken like an `opens` press (nothing runs; the caller shows what it would do)
  onOption?: (id: string, real: boolean) => void,
  onWatch?: (event: Event) => void
): () => void {
  let taken = false // the press under way was taken by the tutorial (its release and click are stopped too)
  const stop = (event: Event): void => {
    event.stopPropagation()
    event.stopImmediatePropagation()
    if (event.cancelable) event.preventDefault()
  }
  const handler = (event: Event): void => {
    const primary = event.type === 'pointerdown' || event.type === 'keydown'
    if (isUndoEvent(event)) {
      event.stopPropagation()
      event.stopImmediatePropagation()
      if (event.cancelable) event.preventDefault()
      if (primary || event.type === 'click') onRefuse?.('undo', event)
      return
    }
    const step = getStep()
    if (taken && event instanceof MouseEvent && (RELEASE_EVENTS.has(event.type) || event.type === 'click')) {
      stop(event)
      if (event.type === 'click') taken = false
      return
    }
    if (!step.active) return
    // Prompt 224 (TU-60): during the first demo play nothing outside the card reaches the app (modifier keys, Tab and Escape aside: they press nothing)
    if (step.watch === true && !isInLayer(event.target) && !(event instanceof KeyboardEvent && ALWAYS_KEYS.has(event.key)) && !(event instanceof MouseEvent && event.button === 1)) {
      stop(event)
      if (event.type === 'dragenter' || event.type === 'dragover') {
        const dt = (event as DragEvent).dataTransfer
        if (dt) dt.dropEffect = 'none'
      }
      pressOpen = false
      if (primary) onWatch?.(event)
      return
    }
    // a keyboard-made click (Enter or Space on a focused option) is the same press: counted, and taken unless the option is a real one
    if (event instanceof MouseEvent && event.type === 'click' && event.detail === 0 && step.expect?.some((e) => e.takes === 'finishOption') === true) {
      const option = event.target instanceof Element ? event.target.closest('[data-finish-entry]') : null
      if (option) {
        const id = option.getAttribute('data-finish-entry') ?? ''
        const real = TUTORIAL_FINISH_REAL.includes(id)
        onAccept?.(event)
        onOption?.(id, real)
        if (!real) stop(event)
        return
      }
    }
    if (event instanceof MouseEvent && PRESS_EVENTS.has(event.type) && step.expect && event.button === 0) {
      const el = event.target instanceof Element ? event.target : null
      const entry = el && !isLiveAlways(el) ? expectMatch(el, event.clientX, event.clientY, step.expect, event.altKey) : null
      if (entry?.takes === 'finishOption') {
        const id = el?.closest('[data-finish-entry]')?.getAttribute('data-finish-entry') ?? ''
        const real = TUTORIAL_FINISH_REAL.includes(id)
        if (event.type === 'pointerdown') {
          onAccept?.(event)
          onOption?.(id, real)
        }
        if (!real) {
          stop(event)
          taken = true
          pressOpen = false
          return
        }
      }
      if (entry?.opens) {
        stop(event)
        taken = true
        pressOpen = false
        if (event.type === 'pointerdown') {
          onAccept?.(event)
          onOpen?.(entry.opens)
        }
        return
      }
    }
    if (!shouldBlock(event, step.allow, step.target, step.expect, { free: step.free, right: step.right })) {
      const inLayer = event.target instanceof Element && event.target.closest('.bs-tutorial-layer') !== null
      const modifier = (event instanceof KeyboardEvent && ALWAYS_KEYS.has(event.key)) || (event instanceof MouseEvent && event.button === 1) // a modifier, or a middle-button pan
      if (primary && !inLayer && !modifier) onAccept?.(event)
      return
    }
    event.stopPropagation()
    event.stopImmediatePropagation()
    if (event.type === 'dragenter' || event.type === 'dragover') {
      const dt = (event as DragEvent).dataTransfer
      if (dt) dt.dropEffect = 'none'
      return
    }
    if (event.cancelable) event.preventDefault()
    if (primary) onRefuse?.('press', event)
  }
  for (const type of BLOCKED_EVENTS) window.addEventListener(type, handler, true)
  return () => {
    for (const type of BLOCKED_EVENTS) window.removeEventListener(type, handler, true)
  }
}

export interface HoleRect {
  left: number
  top: number
  right: number
  bottom: number
}

// the rectangles left undimmed: every allowed zone that has a size, every portal that has a size, and the modal holding the target
export function spotlightHoles(allow: readonly string[], target: string, pad: number): HoleRect[] {
  const holes: HoleRect[] = []
  const add = (el: Element, extra: number): void => {
    const r = el.getBoundingClientRect()
    if (r.width > 0 && r.height > 0) holes.push({ left: r.left - extra, top: r.top - extra, right: r.right + extra, bottom: r.bottom + extra })
  }
  // Prompt 210 (TU-31): the zoom pill is live but shaded: it never opens a hole of its own (unless the step names it)
  const shadedPill = allow.includes(TUTORIAL_SHADED_VIEW_CONTROLS) ? [] : [TUTORIAL_SHADED_VIEW_CONTROLS]
  for (const el of document.querySelectorAll(zoneSelector(allowedNames(allow).filter((n) => !shadedPill.includes(n))))) {
    add(el, pad)
    // Prompt 212 (TU-35): a part of an allowed zone that reaches outside the zone's own box (the ladder panel's list) is left clear too
    for (const part of el.querySelectorAll('[data-tutorial-hole]')) add(part, 0)
  }
  for (const child of document.body.children) {
    if (child.id === 'root' || child.tagName === 'SCRIPT' || child.classList.contains('bs-tutorial-layer')) continue
    add(child, 0)
    for (const inner of child.children) add(inner, 0) // a portal wrapper is often zero-sized; its popup is the child
  }
  const modal = modalOfTarget(target)
  if (modal) add(modal, 0)
  return holes
}

// Prompt 210 (TU-31): the boxes shaded again inside a hole: the zoom pill (it sits inside the image's zone), unless the step names it. Shaded, not blocked: it stays live.
export function spotlightShaded(allow: readonly string[]): HoleRect[] {
  if (allow.includes(TUTORIAL_SHADED_VIEW_CONTROLS)) return []
  const out: HoleRect[] = []
  for (const el of document.querySelectorAll(zoneSelector([TUTORIAL_SHADED_VIEW_CONTROLS]))) {
    const r = el.getBoundingClientRect()
    // Prompt 221: an open toolbar menu (e.g. `Finish ▾`) lies over the pill; the pill is not shaded again there, or its dim would be drawn over the menu's text
    const under = Array.from(document.querySelectorAll('.bs-figure-grid-toolbar-popover')).some((m) => {
      const b = m.getBoundingClientRect()
      return b.left < r.right && b.right > r.left && b.top < r.bottom && b.bottom > r.top
    })
    if (r.width > 0 && r.height > 0 && !under) out.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom })
  }
  return out
}

// The dim is one rectangle over the window with a mask: white = dimmed, a black rectangle per hole (holes may overlap, so a mask - not an even-odd path - is used)
export function clipHole(h: HoleRect, width: number, height: number): HoleRect | null {
  const out = { left: Math.max(0, h.left), top: Math.max(0, h.top), right: Math.min(width, h.right), bottom: Math.min(height, h.bottom) }
  return out.right > out.left && out.bottom > out.top ? out : null
}
