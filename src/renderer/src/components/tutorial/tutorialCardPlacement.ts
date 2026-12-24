// Prompt 204 (TU-20, TU-23): where the tutorial card sits and when its arrow is drawn. Pure (no React, no DOM), so the node test can check it.
export interface Rect {
  left: number
  top: number
  width: number
  height: number
}

const CARD_MARGIN = 16 // the card's gap to the window's edge and to the control (DEFAULT, spec TU-23)
const ARROW_MIN_PX = 24 // an arrow line shorter than this is not drawn (the arrowhead would show alone) (DEFAULT, spec TU-20)

// Prompt 204 (TU-20): the arrow is drawn only when its line is at least ARROW_MIN_PX long and its end is not under the card
export function arrowVisible(path: { x1: number; y1: number; x2: number; y2: number }, card: Rect): boolean {
  const length = Math.hypot(path.x2 - path.x1, path.y2 - path.y1)
  const endUnderCard = path.x2 >= card.left && path.x2 <= card.left + card.width && path.y2 >= card.top && path.y2 <= card.top + card.height
  return length >= ARROW_MIN_PX && !endUnderCard
}

// Prompt 204 (TU-23): the card's corner: the first of bottom right, bottom left, top right, top left whose box (padded by CARD_MARGIN) overlaps none of the
// `avoid` boxes; when none fits, the corner with the least overlap. Pure, so the node test can check it.
export type CardCorner = 'br' | 'bl' | 'tr' | 'tl'
export function cardCornerFor(size: { width: number; height: number }, viewport: { width: number; height: number }, avoid: readonly Rect[]): { corner: CardCorner; left: number; top: number } {
  const { width: w, height: h } = size
  const spots: Array<{ corner: CardCorner; left: number; top: number }> = [
    { corner: 'br', left: viewport.width - w - CARD_MARGIN, top: viewport.height - h - CARD_MARGIN },
    { corner: 'bl', left: CARD_MARGIN, top: viewport.height - h - CARD_MARGIN },
    { corner: 'tr', left: viewport.width - w - CARD_MARGIN, top: CARD_MARGIN },
    { corner: 'tl', left: CARD_MARGIN, top: CARD_MARGIN }
  ]
  const overlapArea = (spot: { left: number; top: number }): number => {
    let area = 0
    for (const r of avoid) {
      const x = Math.min(spot.left + w + CARD_MARGIN, r.left + r.width) - Math.max(spot.left - CARD_MARGIN, r.left)
      const y = Math.min(spot.top + h + CARD_MARGIN, r.top + r.height) - Math.max(spot.top - CARD_MARGIN, r.top)
      if (x > 0 && y > 0) area += x * y
    }
    return area
  }
  let best = spots[0]
  let bestArea = Infinity
  for (const spot of spots) {
    const area = overlapArea(spot)
    if (area === 0) return spot
    if (area < bestArea) {
      best = spot
      bestArea = area
    }
  }
  return best
}

// ---- Prompt 210 (spec Rev 300 TU-29, TU-32): the card's dotted arrows and the callout labels ----
export const ARROW_GAP_PX = 8 // the arrow's head stops this far outside the start ring's edge, or outside its target's box (DEFAULT, spec TU-29)

export interface ArrowLine {
  x1: number
  y1: number
  x2: number
  y2: number
}

// the point of a box nearest to (x, y) (the point itself when it is inside)
function nearestOnBox(box: Rect, x: number, y: number): { x: number; y: number } {
  return { x: Math.max(box.left, Math.min(x, box.left + box.width)), y: Math.max(box.top, Math.min(y, box.top + box.height)) }
}
function inside(box: Rect, x: number, y: number): boolean {
  return x >= box.left && x <= box.left + box.width && y >= box.top && y <= box.top + box.height
}

// TU-29: an arrow from the card's edge to a circle (the start ring of a drag): it aims at the ring's centre and its head stops ARROW_GAP_PX outside the ring's edge.
// null when the ring's centre is under the card.
export function arrowToCircle(card: Rect, centre: { x: number; y: number }, radius: number, gap: number = ARROW_GAP_PX): ArrowLine | null {
  if (inside(card, centre.x, centre.y)) return null
  const from = nearestOnBox(card, centre.x, centre.y)
  const dx = centre.x - from.x
  const dy = centre.y - from.y
  const length = Math.hypot(dx, dy)
  const stop = radius + gap
  if (length <= stop) return null
  return { x1: from.x, y1: from.y, x2: centre.x - (dx / length) * stop, y2: centre.y - (dy / length) * stop }
}

// TU-29 / TU-32: an arrow from the card's edge to a box (a control, or a callout's target): its head stops ARROW_GAP_PX outside the box. null when the card and the
// padded box touch (there is no line to draw).
export function arrowToBox(card: Rect, box: Rect, gap: number = ARROW_GAP_PX): ArrowLine | null {
  const padded = { left: box.left - gap, top: box.top - gap, width: box.width + 2 * gap, height: box.height + 2 * gap }
  const centre = { x: box.left + box.width / 2, y: box.top + box.height / 2 }
  const from = nearestOnBox(card, centre.x, centre.y)
  if (inside(padded, from.x, from.y)) return null
  const to = nearestOnBox(padded, from.x, from.y)
  return { x1: from.x, y1: from.y, x2: to.x, y2: to.y }
}

function overlaps(a: Rect, b: Rect): boolean {
  return a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height
}

// TU-32: where each callout's label goes: beside its target, on the first side (right, left, below, above; LABEL_GAP_PX away, centred on that side) that is inside
// the window and clear of the card, of every target and of the labels already placed; when no side is clear, the side with the least overlap. Pure.
export const LABEL_GAP_PX = 8
// Prompt 217 (spec Rev 301 TU-40): a callout's arrow runs from its LABEL to its target, so the label sits this far from the target (the arrow between them is at least
// ARROW_MIN_PX long once its head stops ARROW_GAP_PX outside the target)
export const CALLOUT_LABEL_GAP_PX = 40
export function placeCalloutLabels(targets: readonly Rect[], sizes: readonly { width: number; height: number }[], card: Rect | null, viewport: { width: number; height: number }, gap: number = LABEL_GAP_PX): Rect[] {
  const placed: Rect[] = []
  targets.forEach((t, i) => {
    const { width: w, height: h } = sizes[i] ?? { width: 0, height: 0 }
    const cx = t.left + t.width / 2
    const cy = t.top + t.height / 2
    const sides: Rect[] = [
      { left: t.left + t.width + gap, top: cy - h / 2, width: w, height: h },
      { left: t.left - gap - w, top: cy - h / 2, width: w, height: h },
      { left: cx - w / 2, top: t.top + t.height + gap, width: w, height: h },
      { left: cx - w / 2, top: t.top - gap - h, width: w, height: h }
    ]
    const blockers: Rect[] = [...targets, ...placed, ...(card ? [card] : [])]
    const score = (r: Rect): number => {
      let s = 0
      if (r.left < 0 || r.top < 0 || r.left + r.width > viewport.width || r.top + r.height > viewport.height) s += 1e9
      for (const b of blockers) {
        if (!overlaps(r, b)) continue
        const x = Math.min(r.left + r.width, b.left + b.width) - Math.max(r.left, b.left)
        const y = Math.min(r.top + r.height, b.top + b.height) - Math.max(r.top, b.top)
        s += x * y
      }
      return s
    }
    let best = sides[0]
    let bestScore = Infinity
    for (const side of sides) {
      const s = score(side)
      if (s === 0) {
        best = side
        break
      }
      if (s < bestScore) {
        best = side
        bestScore = s
      }
    }
    // kept inside the window
    placed.push({ ...best, left: Math.max(0, Math.min(viewport.width - w, best.left)), top: Math.max(0, Math.min(viewport.height - h, best.top)) })
  })
  return placed
}
