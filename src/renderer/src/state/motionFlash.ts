import { effectiveMotion } from './motion'

// MOT-6 (Prompt 280, spec Rev 328): an item just added (`+ Row`, `+ Column`, a paste, an imported card, a crop, a share's items) and, after Undo / Redo, the item that
// changed flash once: an accent-soft wash fading out over --bs-dur-highlight (600 ms). The action marks that its next visible change is to be shown; the view that
// draws the change takes the mark when it finds what changed. The flash never takes input; a second change restarts it. Motion Off: none.
const FRESH_MS = 4000
let markedAt = 0

export function markChangeToShow(): void {
  markedAt = performance.now()
}

export function changeToShowPending(): boolean {
  return markedAt > 0 && performance.now() - markedAt < FRESH_MS && effectiveMotion() !== 'off'
}

export function takeChangeToShow(): void {
  markedAt = 0
}

// a DOM item (a card, a row): the wash on its own background, restarted when it is already running
export function flashElement(el: HTMLElement | null | undefined): void {
  if (!el || effectiveMotion() === 'off') return
  el.classList.remove('bs-motion-flash')
  void el.offsetWidth
  el.classList.add('bs-motion-flash')
  const done = (event: AnimationEvent): void => {
    if (event.target !== el || event.animationName !== 'bs-motion-flash') return
    el.classList.remove('bs-motion-flash')
    el.removeEventListener('animationend', done)
  }
  el.addEventListener('animationend', done)
}
