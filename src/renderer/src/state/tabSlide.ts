import { durationMs, easeEnter, effectiveMotion } from './motion'
import { tutorialSession } from './tutorial'

// AS-4 (Prompt 338, spec Rev 354): changing between Prepare, Assemble and Gallery. The new page comes in from the side its tab is on, over the old one, which moves a little the
// other way and fades. The new page is the real one from the first frame: it is open, takes the clicks and has the keyboard. The old one is only kept on show (fixed, inert)
// until the movement ends; React has already hidden it. Reduced, Off and a running tutorial (it points at things on the page): the page simply changes.
const OLD_PAGE_SHIFT = 30 // per cent of its width
interface Moving {
  el: HTMLElement
  from: number // per cent of the page's width
  to: number
  fadeFrom: number
  fadeTo: number
}
let current: { pages: Moving[]; startedAt: number; ms: number; timer: number } | null = null

function placeOf(el: HTMLElement): { x: number; opacity: number } | null {
  const page = current?.pages.find((p) => p.el === el)
  if (!current || !page) return null
  const done = easeEnter((performance.now() - current.startedAt) / current.ms)
  return { x: page.from + (page.to - page.from) * done, opacity: page.fadeFrom + (page.fadeTo - page.fadeFrom) * done }
}

function clear(el: HTMLElement): void {
  delete el.dataset.tabSlide
  el.removeAttribute('inert')
  for (const name of ['--bs-tab-from', '--bs-tab-to', '--bs-tab-fade-from', '--bs-tab-fade-to', '--bs-tab-top', '--bs-tab-height']) el.style.removeProperty(name)
}

export function endTabSlide(): void {
  if (!current) return
  window.clearTimeout(current.timer)
  for (const page of current.pages) clear(page.el)
  current = null
}

function start(page: Moving, role: 'in' | 'out'): void {
  page.el.style.setProperty('--bs-tab-from', `${page.from}%`)
  page.el.style.setProperty('--bs-tab-to', `${page.to}%`)
  page.el.style.setProperty('--bs-tab-fade-from', String(page.fadeFrom))
  page.el.style.setProperty('--bs-tab-fade-to', String(page.fadeTo))
  page.el.dataset.tabSlide = role
}

// `side`: 1 = the new page's tab is right of the old one's, -1 = left of it. Called when React has shown `to` and hidden `from`, before the next paint.
export function slideTabs(from: HTMLElement, to: HTMLElement, side: 1 | -1): void {
  // a change during a change goes on from where the two pages are (AS-2)
  const fromPlace = placeOf(from) ?? { x: 0, opacity: 1 }
  const toPlace = placeOf(to) ?? { x: side * 100, opacity: 1 }
  endTabSlide()
  const ms = durationMs('--bs-dur-max')
  if (effectiveMotion() !== 'full' || ms <= 0 || tutorialSession() !== null) return
  const box = to.getBoundingClientRect() // the old page stood in the same place
  if (box.width === 0) return
  from.style.setProperty('--bs-tab-top', `${box.top}px`)
  from.style.setProperty('--bs-tab-height', `${box.height}px`)
  from.setAttribute('inert', '')
  const pages: Moving[] = [
    { el: from, from: fromPlace.x, to: -side * OLD_PAGE_SHIFT, fadeFrom: fromPlace.opacity, fadeTo: 0 },
    { el: to, from: toPlace.x, to: 0, fadeFrom: toPlace.opacity, fadeTo: 1 }
  ]
  start(pages[0], 'out')
  start(pages[1], 'in')
  current = { pages, startedAt: performance.now(), ms, timer: window.setTimeout(endTabSlide, ms + 40) }
}
