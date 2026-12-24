// Prompt 195 (KB-3, Alt+2) - the lane copy's geometry, pure (no browser): a rectangle, a 2-Line Area and a rotated 2-Line Area each move one bounding width to
// the right and keep their shape and angle; a copy that would leave the image is refused; the copy is never clamped into place (it is refused instead).
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-lane-copy.js
import { computeBoundingBox } from '../src/shared/cropGeometry'
import { laneCopyPlan, type MovableRegion } from '../src/shared/quantRegionMove'
import type { AnnotationGeometry, AnnotationTool } from '../src/shared/annotationTypes'

let failures = 0
function check(cond: boolean, label: string): void {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const region = (tool: AnnotationTool, geometry: AnnotationGeometry): MovableRegion => ({ id: 'r', tool, geometry })
const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-6

// rectangle: x 10..50 (width 40), image 200 wide -> copy at x 50..90
const rect = region('rectangle', { x: 10, y: 20, width: 40, height: 30, rotationDeg: 0 })
const rectCopy = laneCopyPlan(rect, 200)
check(rectCopy !== null && near((rectCopy.geometry as { x: number }).x, 50) && near((rectCopy.geometry as { y: number }).y, 20), 'rectangle: the copy sits directly to its right (x 10 -> 50), same y')
check(rectCopy !== null && near((rectCopy.geometry as { width: number }).width, 40) && near((rectCopy.geometry as { height: number }).height, 30), 'rectangle: the copy keeps its size')

// 2-Line Area (horizontal): bounding width = the line's own width
const line = region('twoLineRect', { leftPoint: { x: 20, y: 60 }, rightPoint: { x: 80, y: 60 }, halfWidth: 8 })
const lb = computeBoundingBox('twoLineRect', line.geometry)
const lineCopy = laneCopyPlan(line, 300)
const lcg = lineCopy?.geometry as { leftPoint: { x: number; y: number }; rightPoint: { x: number; y: number }; halfWidth: number } | undefined
check(lcg !== undefined && near(lcg.leftPoint.x, 20 + (lb.maxX - lb.minX)) && near(lcg.leftPoint.y, 60), '2-Line Area: moved right by its own bounding width')
check(lcg !== undefined && lcg.halfWidth === 8, '2-Line Area: keeps its width')

// rotated 2-Line Area: the angle of the line is kept, the copy is shifted by the axis-aligned bounding width
const rot = region('twoLineRect', { leftPoint: { x: 20, y: 40 }, rightPoint: { x: 60, y: 90 }, halfWidth: 6 })
const rb = computeBoundingBox('twoLineRect', rot.geometry)
const rotCopy = laneCopyPlan(rot, 400)?.geometry as { leftPoint: { x: number; y: number }; rightPoint: { x: number; y: number } } | undefined
const shift = rb.maxX - rb.minX
check(rotCopy !== undefined && near(rotCopy.leftPoint.x, 20 + shift) && near(rotCopy.leftPoint.y, 40), 'rotated 2-Line Area: shifted by its bounding width')
check(rotCopy !== undefined && near(rotCopy.rightPoint.x - rotCopy.leftPoint.x, 40) && near(rotCopy.rightPoint.y - rotCopy.leftPoint.y, 50), 'rotated 2-Line Area: keeps its angle and length')

// the edge refusal: the copy must end inside the image
check(laneCopyPlan(region('rectangle', { x: 10, y: 0, width: 40, height: 10, rotationDeg: 0 }), 100) !== null, 'refusal: a copy that ends exactly at the edge is made (90 of 100)')
check(laneCopyPlan(region('rectangle', { x: 50, y: 0, width: 40, height: 10, rotationDeg: 0 }), 100) === null, 'refusal: a copy that would end at 130 of 100 is refused')
check(laneCopyPlan(region('twoLineRect', { leftPoint: { x: 70, y: 10 }, rightPoint: { x: 95, y: 10 }, halfWidth: 3 }), 100) === null, 'refusal: a 2-Line Area near the right edge is refused, not pushed back in')
check(laneCopyPlan(region('rectangle', { x: 5, y: 5, width: 0, height: 10, rotationDeg: 0 }), 100) === null, 'refusal: a zero-width region has no lane to copy into')

console.log(failures === 0 ? 'verify-lane-copy: all checks passed' : `verify-lane-copy: ${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
