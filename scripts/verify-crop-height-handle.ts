// Prompt 126 - the pure height-handle geometry (shared/cropHeightHandle.ts, spec 10.5.2). Plain node.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-crop-height-handle.js
import { computeHeightHandleFrame, HEIGHT_DRAG_INWARD_GROWS, HEIGHT_MAX, HEIGHT_MIN, inwardDeltaFor, rowOverrideAfterHeightDrag } from '../src/shared/cropHeightHandle'
import type { CropFrame } from '../src/shared/figureCellFrame'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
function near(a: number, b: number, eps = 1e-6): boolean {
  return Math.abs(a - b) <= eps
}

assert(HEIGHT_DRAG_INWARD_GROWS === true, 'the named constant holds the user-specified direction (inward = taller)')

function frameAt(angleDeg: number, length: number, centre = { x: 400, y: 300 }): CropFrame {
  const a = (angleDeg * Math.PI) / 180
  const dx = (Math.cos(a) * length) / 2
  const dy = (Math.sin(a) * length) / 2
  return { leftEdgeCenter: { x: centre.x - dx, y: centre.y - dy }, rightEdgeCenter: { x: centre.x + dx, y: centre.y + dy } }
}
const lengthOf = (f: CropFrame): number => Math.hypot(f.rightEdgeCenter.x - f.leftEdgeCenter.x, f.rightEdgeCenter.y - f.leftEdgeCenter.y)
const angleOf = (f: CropFrame): number => Math.atan2(f.rightEdgeCenter.y - f.leftEdgeCenter.y, f.rightEdgeCenter.x - f.leftEdgeCenter.x)
// The source-space position of the window's TOP / BOTTOM edge centre (the "up" normal of the frame, y down in the image).
function edgeCentre(f: CropFrame, cellWidthPx: number, heightPx: number, which: 'top' | 'bottom'): { x: number; y: number } {
  const len = lengthOf(f)
  const ux = (f.rightEdgeCenter.x - f.leftEdgeCenter.x) / len
  const uy = (f.rightEdgeCenter.y - f.leftEdgeCenter.y) / len
  const upX = uy
  const upY = -ux
  const s = cellWidthPx / len
  const centre = { x: (f.leftEdgeCenter.x + f.rightEdgeCenter.x) / 2, y: (f.leftEdgeCenter.y + f.rightEdgeCenter.y) / 2 }
  const k = (which === 'top' ? 1 : -1) * (heightPx / (2 * s))
  return { x: centre.x + upX * k, y: centre.y + upY * k }
}

const CELL_W = 200
const START_H = 120

for (const angle of [0, 30, 90, -45, 180]) {
  const start = frameAt(angle, 160)
  // top inward grows the TOP only: the bottom edge stays on the same source row
  const grow = computeHeightHandleFrame(start, CELL_W, 'top', 40, START_H)
  assert(grow.dh === 40 && grow.frameHeightPx === START_H + 40, `[${angle}] top inward grows the height by dh`)
  assert(near(lengthOf(grow.frame), lengthOf(start)) && near(angleOf(grow.frame), angleOf(start)), `[${angle}] length (so scale) and angle are unchanged`)
  const bottomBefore = edgeCentre(start, CELL_W, START_H, 'bottom')
  const bottomAfter = edgeCentre(grow.frame, CELL_W, grow.frameHeightPx, 'bottom')
  assert(near(bottomBefore.x, bottomAfter.x) && near(bottomBefore.y, bottomAfter.y), `[${angle}] top handle: the bottom edge keeps showing exactly the same image row`)
  const topBefore = edgeCentre(start, CELL_W, START_H, 'top')
  const topAfter = edgeCentre(grow.frame, CELL_W, grow.frameHeightPx, 'top')
  const moved = Math.hypot(topAfter.x - topBefore.x, topAfter.y - topBefore.y)
  assert(near(moved, 40 / (CELL_W / 160)), `[${angle}] the top edge moved by dh / s source pixels (more image exposed)`)

  // bottom inward grows the BOTTOM only
  const growB = computeHeightHandleFrame(start, CELL_W, 'bottom', 25, START_H)
  const topB = edgeCentre(growB.frame, CELL_W, growB.frameHeightPx, 'top')
  assert(growB.dh === 25 && near(topB.x, topBefore.x) && near(topB.y, topBefore.y), `[${angle}] bottom handle: the top edge keeps showing the same image row`)

  // outward shrinks
  const shrink = computeHeightHandleFrame(start, CELL_W, 'top', -30, START_H)
  assert(shrink.dh === -30 && shrink.frameHeightPx === START_H - 30, `[${angle}] outward shrinks`)
  const bottomS = edgeCentre(shrink.frame, CELL_W, shrink.frameHeightPx, 'bottom')
  assert(near(bottomS.x, bottomBefore.x) && near(bottomS.y, bottomBefore.y), `[${angle}] shrinking at the top leaves the bottom edge where it was`)

  // round trip: +dh then -dh restores the original frame (from the grown frame, with the grown height)
  const back = computeHeightHandleFrame(grow.frame, CELL_W, 'top', -40, grow.frameHeightPx)
  assert(near(back.frame.leftEdgeCenter.x, start.leftEdgeCenter.x) && near(back.frame.leftEdgeCenter.y, start.leftEdgeCenter.y) && near(back.frame.rightEdgeCenter.x, start.rightEdgeCenter.x) && near(back.frame.rightEdgeCenter.y, start.rightEdgeCenter.y) && back.frameHeightPx === START_H, `[${angle}] +dh then -dh restores the original frame`)
}

// zero-angle sanity in plain terms: image y grows downwards, so growing the TOP moves the centre line UP (smaller y)
{
  const f = computeHeightHandleFrame(frameAt(0, 100), 100, 'top', 10, 50)
  assert(near(f.frame.leftEdgeCenter.y, 300 - 5) && near(f.frame.leftEdgeCenter.x, 350), 'angle 0, s = 1: the centre line moves up by dh / 2')
  const g = computeHeightHandleFrame(frameAt(0, 100), 100, 'bottom', 10, 50)
  assert(near(g.frame.leftEdgeCenter.y, 300 + 5), 'angle 0, s = 1: growing the bottom moves the centre line down by dh / 2')
}

// clamps
{
  const start = frameAt(20, 160)
  const tooSmall = computeHeightHandleFrame(start, CELL_W, 'top', -9999, START_H)
  assert(tooSmall.frameHeightPx === HEIGHT_MIN && tooSmall.dh === HEIGHT_MIN - START_H, 'the minimum height is MIN_SIZE (5 px) and dh is the clamped change')
  const tooBig = computeHeightHandleFrame(start, CELL_W, 'bottom', 99999, START_H)
  assert(tooBig.frameHeightPx === HEIGHT_MAX && tooBig.dh === HEIGHT_MAX - START_H, 'the maximum clamps dh too')
  const capped = computeHeightHandleFrame(start, CELL_W, 'top', 500, START_H, 200)
  assert(capped.frameHeightPx === 200 && capped.dh === 80, 'a caller-supplied maximum is honoured')
  const none = computeHeightHandleFrame(start, CELL_W, 'top', 0, START_H)
  assert(none.dh === 0 && near(none.frame.leftEdgeCenter.x, start.leftEdgeCenter.x), 'a zero drag changes nothing')
}

// pointer direction: down is inward for the top handle, up is inward for the bottom handle
assert(inwardDeltaFor('top', 12) === 12 && inwardDeltaFor('top', -12) === -12, 'top handle: dragging down is inward')
assert(inwardDeltaFor('bottom', 12) === -12 && inwardDeltaFor('bottom', -12) === 12, 'bottom handle: dragging up is inward')

// zoom-level correction: the caller divides the screen delta by zoom/100 (as 10.5 does), so the same logical drag gives the same dh at any zoom
for (const zoom of [50, 100, 200]) {
  const screenDy = 40 * (zoom / 100)
  const r = computeHeightHandleFrame(frameAt(0, 160), CELL_W, 'top', inwardDeltaFor('top', screenDy / (zoom / 100)), START_H)
  assert(r.dh === 40, `zoom ${zoom}: the zoom-corrected drag gives the same height change`)
}

// row override rule
{
  assert(rowOverrideAfterHeightDrag(null, 30, 150).override === null && !rowOverrideAfterHeightDrag(null, 30, 150).changed, 'no override: untouched')
  const grown = rowOverrideAfterHeightDrag(200, 50, 150)
  assert(grown.override === 250 && grown.changed, 'an override moves by the same dh and is kept while above the new content height')
  const cleared = rowOverrideAfterHeightDrag(120, 50, 180)
  assert(cleared.override === null && cleared.changed, 'an override not above the new content height is cleared to NULL')
  const shrunk = rowOverrideAfterHeightDrag(200, -50, 60)
  assert(shrunk.override === 150 && shrunk.changed, 'shrinking moves it down by dh')
  assert(!rowOverrideAfterHeightDrag(200, 0, 60).changed, 'a zero drag never changes the override')
}

console.log('verify-crop-height-handle: all checks passed')
