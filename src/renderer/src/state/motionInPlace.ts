import { durationMs, effectiveMotion } from './motion'

// MOT-4, MOT-7, MOT-8 (Prompt 280, spec Rev 328): the motion that explains a change, for every menu, dialog, toast, drag and thumbnail at once, without touching each
// component. The entrances are CSS (styles/motion-in-place.css: a keyframe that plays when the element first gets a box, so a menu is clickable in the same frame);
// this module adds only what CSS cannot know:
//   - MOT-4 a menu's transform-origin is the trigger: the pointer that opened it (or the focused control when the keyboard did), clamped into the menu's box;
//   - MOT-4 the close: React removes a closed menu / dialog / toast at once, so the removed node is put back where it was as an inert, attribute-stripped ghost that fades
//     out in --bs-dur-exit and is then removed. It takes no input (pointer-events none, inert), so nothing waits for it. None with Motion Off. One closed while it was
//     still opening goes on from the size and opacity it had reached (AS-2, Prompt 338);
//   - MOT-7 drag lift: the dragged element gets data-motion-lifted (--bs-shadow-lift at once; the browser's drag image follows the pointer, never eased) and settles
//     on drop in --bs-dur-fast (data-motion-settling);
//   - MOT-8 thumbnails fade in once loaded (bs-motion-thumb-in), in the box they already have. The canvas image is never one of them.
export const MENU_SELECTOR = [
  '.bs-context-menu',
  '.bs-display-auto__menu',
  '.bs-ladder-picker',
  '.bs-figure-grid-toolbar-popover',
  '.bs-gallery-savemenu',
  '.bs-panel-list-newmenu',
  '.bs-import-strip-places-menu',
  '.bs-colour-picker__popover',
  '.bs-topbar-history-menu',
  '.bs-mw-unit-menu'
].join(', ')
const BACKDROP_SELECTOR = '.bs-modal-overlay, .bs-split-overlay, .bs-paused-overlay'
const STANDALONE_DIALOG_SELECTOR = '[role="dialog"][aria-modal="true"], [role="alertdialog"]'
const TOAST_SELECTOR = '.bs-toast'
const EXIT_SELECTOR = `${MENU_SELECTOR}, ${BACKDROP_SELECTOR}, ${STANDALONE_DIALOG_SELECTOR}, ${TOAST_SELECTOR}`
export const THUMB_SELECTOR = [
  '.bs-crop-browser-card-thumb',
  '.bs-crop-browser-item-thumb',
  '.bs-crop-browser-detail-thumb',
  '.bs-gallery-card img',
  '.bs-gallery-strip img',
  '.bs-row-hover-preview img',
  '.bs-panel-hover-preview img',
  '.bs-clip-thumb',
  '.bs-dup-modal-thumb'
].join(', ')
const GHOST_CLASS = 'bs-motion-ghost'
// a pointer older than this did not open the menu (a menu opened from the keyboard, or by a timer, takes the focused control instead)
const POINTER_FRESH_MS = 1500

let installed = false
let lastPointer: { x: number; y: number; at: number } | null = null

// MOT-4: the menu grows from its trigger. The CSS default origin is the top-left corner, so the box measured here is the unscaled one at its own place.
export function originFor(menu: HTMLElement): void {
  if (menu.closest(`.${GHOST_CLASS}`)) return
  const rect = menu.getBoundingClientRect()
  const width = menu.offsetWidth
  const height = menu.offsetHeight
  if (width === 0 && height === 0) return
  let point: { x: number; y: number } | null = null
  if (lastPointer && performance.now() - lastPointer.at < POINTER_FRESH_MS) point = lastPointer
  else {
    const focused = document.activeElement
    if (focused instanceof HTMLElement && focused !== document.body && !menu.contains(focused)) {
      const r = focused.getBoundingClientRect()
      point = { x: r.left + r.width / 2, y: r.top + r.height / 2 }
    }
  }
  if (!point) return
  const ox = Math.round(Math.max(0, Math.min(width, point.x - rect.left)))
  const oy = Math.round(Math.max(0, Math.min(height, point.y - rect.top)))
  menu.style.setProperty('--bs-motion-origin', `${ox}px ${oy}px`)
  menu.dataset.motionOrigin = `${ox} ${oy}`
}

// AS-2 (Prompt 338): when a menu / dialog / toast arrived, so a close during its entrance can go on from there. A removed node has no running animation any more, but put
// back in the page its entrance starts again: set to the time it had been showing, the computed values are the ones the user just saw.
const arrivedAt = new WeakMap<Element, number>()
function holdEntrance(node: HTMLElement): void {
  const since = arrivedAt.get(node)
  if (since === undefined) return
  const elapsed = performance.now() - since
  if (elapsed > durationMs('--bs-dur-base') + 20) return // every entrance is over
  const running = node.getAnimations({ subtree: true }).filter((a) => a instanceof CSSAnimation && a.animationName.startsWith('bs-') && elapsed < Number(a.effect?.getComputedTiming().endTime ?? 0))
  const seen = running.flatMap((a) => {
    const target = (a.effect as KeyframeEffect).target
    if (!(target instanceof HTMLElement) || a.effect?.getComputedTiming().iterations === Infinity) return []
    a.currentTime = elapsed
    const { opacity, scale, translate } = getComputedStyle(target)
    return [{ target, opacity, scale, translate }]
  })
  for (const { target, opacity, scale, translate } of seen) {
    if (target === node) target.style.setProperty('--bs-ghost-from', opacity)
    else target.style.opacity = opacity
    target.style.scale = scale
    target.style.translate = translate
  }
}

function stripForGhost(root: Element): void {
  for (const el of [root, ...root.querySelectorAll('*')]) {
    for (const name of [...el.getAttributeNames()]) {
      if (name === 'id' || name === 'role' || name === 'name' || name === 'for' || name === 'tabindex' || name.startsWith('aria-') || name.startsWith('data-')) el.removeAttribute(name)
    }
  }
  root.setAttribute('aria-hidden', 'true')
  root.setAttribute('inert', '')
  root.classList.add(GHOST_CLASS)
}

// MOT-4 close: the removed node, back in its place, fading out. Only the node that IS the menu / dialog backdrop / toast (never a bigger subtree that held one).
function ghostOut(node: Element, parent: Node, nextSibling: Node | null): void {
  // a node React only moved (removed and put back elsewhere in the same batch) is connected again: not a close
  if (!(node instanceof HTMLElement) || node.isConnected || node.classList.contains(GHOST_CLASS) || !parent.isConnected) return
  if (!node.matches(EXIT_SELECTOR) || node.closest('.bs-tool-picker')) return
  if (node.dataset.demoOwned === 'true') return // a tutorial demo's menu closes as the demo says
  const exitMs = durationMs('--bs-dur-exit')
  if (exitMs <= 0) return
  parent.insertBefore(node, nextSibling && nextSibling.parentNode === parent ? nextSibling : null)
  holdEntrance(node)
  stripForGhost(node)
  const remove = (): void => node.remove()
  // only the ghost's own fade: an entrance inside it that ends first bubbles here too
  node.addEventListener('animationend', (event) => {
    if (event.target === node && event.animationName === 'bs-fade-out') remove()
  })
  window.setTimeout(remove, exitMs + 40)
}

function onMutations(records: MutationRecord[]): void {
  const motion = effectiveMotion()
  for (const record of records) {
    if (motion !== 'off') {
      for (const node of record.removedNodes) if (node instanceof Element) ghostOut(node, record.target, record.nextSibling)
    }
    for (const node of record.addedNodes) {
      if (!(node instanceof HTMLElement) || node.classList.contains(GHOST_CLASS)) continue
      const menus = node.matches(MENU_SELECTOR) ? [node] : [...node.querySelectorAll<HTMLElement>(MENU_SELECTOR)]
      for (const menu of menus) originFor(menu)
      for (const el of node.matches(EXIT_SELECTOR) ? [node] : node.querySelectorAll(EXIT_SELECTOR)) if (!arrivedAt.has(el)) arrivedAt.set(el, performance.now())
    }
  }
}

// MOT-8: a thumbnail that arrives after it was drawn fades in; one already decoded when shown is simply there
function onLoad(event: Event): void {
  const img = event.target
  if (!(img instanceof HTMLImageElement) || !img.matches(THUMB_SELECTOR) || img.closest(`.${GHOST_CLASS}`)) return
  if (effectiveMotion() === 'off') return
  img.classList.remove('bs-motion-thumb-in')
  void img.offsetWidth // restart the fade when the same element gets a new picture
  img.classList.add('bs-motion-thumb-in')
}

// MOT-7: the dragged thing lifts at once and settles on drop
let lifted: HTMLElement | null = null
function onDragStart(event: DragEvent): void {
  const el = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>('[draggable="true"]') : null
  if (!el) return
  lifted = el
  delete el.dataset.motionSettling
  el.dataset.motionLifted = 'true'
}
function onDragEnd(): void {
  const el = lifted
  lifted = null
  if (!el) return
  delete el.dataset.motionLifted
  if (effectiveMotion() === 'off') return
  el.dataset.motionSettling = 'true'
  window.setTimeout(() => {
    if (lifted !== el) delete el.dataset.motionSettling
  }, durationMs('--bs-dur-fast') + 40)
}

export function installMotionInPlace(): void {
  if (installed || typeof MutationObserver === 'undefined') return
  installed = true
  const remember = (event: MouseEvent): void => {
    lastPointer = { x: event.clientX, y: event.clientY, at: performance.now() }
  }
  window.addEventListener('pointerdown', remember, true)
  window.addEventListener('contextmenu', remember, true)
  // a menu that opens on hover (the figure toolbar's popovers) grows from where the pointer is
  window.addEventListener('pointermove', remember, { capture: true, passive: true })
  // a key press means the next menu was opened from the keyboard: its origin is the focused control
  window.addEventListener('keydown', () => (lastPointer = null), true)
  document.addEventListener('load', onLoad, true)
  window.addEventListener('dragstart', onDragStart, true)
  window.addEventListener('dragend', onDragEnd, true)
  new MutationObserver(onMutations).observe(document.body, { childList: true, subtree: true })
}
