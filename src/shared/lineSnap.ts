// §10.6.1 (rev 204) — Shift snaps a Line / Arrow to the nearest multiple of 45 degrees (horizontal, vertical, both
// diagonals), keeping the pointer's DISTANCE from the anchor as the length. Used while drawing (the anchor is the
// mouse-down point) and while dragging an existing endpoint handle (the anchor is the OTHER, fixed endpoint). Pure.
export interface SnapPoint {
  x: number
  y: number
}

const STEP = Math.PI / 4
const tidy = (v: number): number => (Math.abs(v) < 1e-9 ? 0 : v)

export function snapTo45(anchor: SnapPoint, pointer: SnapPoint): SnapPoint {
  const dx = pointer.x - anchor.x
  const dy = pointer.y - anchor.y
  const length = Math.hypot(dx, dy)
  if (length === 0) return { x: pointer.x, y: pointer.y }
  const angle = Math.round(Math.atan2(dy, dx) / STEP) * STEP
  return { x: anchor.x + tidy(length * Math.cos(angle)), y: anchor.y + tidy(length * Math.sin(angle)) }
}

// The pointer position actually used: snapped while Shift is held, untouched (free movement) otherwise.
export function lineEndWithShift(anchor: SnapPoint, pointer: SnapPoint, shift: boolean): SnapPoint {
  return shift ? snapTo45(anchor, pointer) : { x: pointer.x, y: pointer.y }
}
