// rev 232 - the film strip's maths: a clamped, resizable height, the card size that height gives (the SAME card as in `All`, larger than the old
// thumbnails), and horizontal virtualisation (only the cards near the viewport are mounted). Pure.
export const STRIP_MIN_HEIGHT = 150
export const STRIP_MAX_HEIGHT = 320
export const DEFAULT_STRIP_HEIGHT = 210
export const STRIP_GAP = 10
export const STRIP_PAD = 8
const HANDLE = 8
const SCROLLBAR = 14
const CARD_INFO = 22 + 17 + 10 // title + date + padding (matches the grid card)
const RENDER_RATIO = 0.72

export function clampStripHeight(value: unknown): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? value : DEFAULT_STRIP_HEIGHT
  return Math.min(STRIP_MAX_HEIGHT, Math.max(STRIP_MIN_HEIGHT, Math.round(n)))
}

export function stripCardMetrics(stripHeight: number): { width: number; renderHeight: number; height: number } {
  const h = clampStripHeight(stripHeight)
  const renderHeight = Math.max(40, h - HANDLE - STRIP_PAD * 2 - SCROLLBAR - CARD_INFO)
  return { width: Math.round(renderHeight / RENDER_RATIO), renderHeight, height: renderHeight + CARD_INFO }
}

// The strip height whose cards are as wide as the grid's cards at `cardWidth` (clamped), so the size slider drives the film strip too.
export function stripHeightForCardWidth(cardWidth: number): number {
  return clampStripHeight(cardWidth * RENDER_RATIO + HANDLE + STRIP_PAD * 2 + SCROLLBAR + CARD_INFO)
}

export function stripPitch(cardWidth: number): number {
  return cardWidth + STRIP_GAP
}
export function stripContentWidth(count: number, cardWidth: number): number {
  return count <= 0 ? 0 : count * stripPitch(cardWidth) - STRIP_GAP + STRIP_PAD * 2
}

// The index range [start, end) to mount for the scroll position, with `overscan` extra cards each side.
export function stripWindow(scrollLeft: number, viewport: number, cardWidth: number, count: number, overscan = 3): { start: number; end: number } {
  if (count <= 0) return { start: 0, end: 0 }
  const pitch = stripPitch(cardWidth)
  const first = Math.floor(Math.max(0, scrollLeft - STRIP_PAD) / pitch)
  const last = Math.ceil((scrollLeft + viewport - STRIP_PAD) / pitch)
  return { start: Math.max(0, first - overscan), end: Math.min(count, Math.max(first + 1, last) + overscan) }
}

// The scrollLeft that brings card `index` fully into view (unchanged when it already is).
export function stripScrollToReveal(index: number, scrollLeft: number, viewport: number, cardWidth: number): number {
  const left = STRIP_PAD + index * stripPitch(cardWidth)
  const right = left + cardWidth
  if (left < scrollLeft) return Math.max(0, left - STRIP_PAD)
  if (right > scrollLeft + viewport) return right + STRIP_PAD - viewport
  return scrollLeft
}
