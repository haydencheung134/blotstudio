// Prompt 95 — pure checks: panel-shape (Text Box / Rectangle / Oval) handle resize (§10.6.1 rev 207) and the Alt-drop cue state
// (§8.2.4 rev 207). Plain node.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-prompt95.js
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { MIN_CROP_SIZE, resizeBoxShapeByHandle, resizeRectangleByEdgeWithRotation, type RectHandle } from '../src/shared/cropGeometry'
import type { RectangleGeometry } from '../src/shared/annotationTypes'
import { dropVisual, resolveImportDropTarget } from '../src/shared/importDrop'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const near = (a: number, b: number, eps = 1e-6): boolean => Math.abs(a - b) <= eps

type P = { x: number; y: number }
const rot = (p: P, rad: number): P => ({ x: p.x * Math.cos(rad) - p.y * Math.sin(rad), y: p.x * Math.sin(rad) + p.y * Math.cos(rad) })
// World position of a point given in the box's own unit coordinates (-0.5..0.5 of width/height from the centre).
function worldOf(g: RectangleGeometry, ux: number, uy: number): P {
  const c = { x: g.x + g.width / 2, y: g.y + g.height / 2 }
  const d = rot({ x: ux * g.width, y: uy * g.height }, (g.rotationDeg * Math.PI) / 180)
  return { x: c.x + d.x, y: c.y + d.y }
}

const ANCHOR: Record<RectHandle, P> = {
  E: { x: -0.5, y: 0 }, W: { x: 0.5, y: 0 }, N: { x: 0, y: 0.5 }, S: { x: 0, y: -0.5 },
  NW: { x: 0.5, y: 0.5 }, NE: { x: -0.5, y: 0.5 }, SE: { x: -0.5, y: -0.5 }, SW: { x: 0.5, y: -0.5 }
}
const HANDLE_POS: Record<RectHandle, P> = {
  E: { x: 0.5, y: 0 }, W: { x: -0.5, y: 0 }, N: { x: 0, y: -0.5 }, S: { x: 0, y: 0.5 },
  NW: { x: -0.5, y: -0.5 }, NE: { x: 0.5, y: -0.5 }, SE: { x: 0.5, y: 0.5 }, SW: { x: -0.5, y: 0.5 }
}

let cases = 0
for (const angle of [0, 30, 90, -45]) {
  const start: RectangleGeometry = { x: 100, y: 80, width: 120, height: 50, rotationDeg: angle }
  for (const handle of Object.keys(ANCHOR) as RectHandle[]) {
    // Drag the handle by (dx, dy) measured along the box's OWN axes, then convert to a world pointer position.
    for (const [dx, dy] of [[25, 0], [-20, 0], [0, 15], [0, -12], [30, 18], [-15, -10]]) {
      const grabbed = worldOf(start, HANDLE_POS[handle].x, HANDLE_POS[handle].y)
      const shift = rot({ x: dx, y: dy }, (angle * Math.PI) / 180)
      const pointer = { x: grabbed.x + shift.x, y: grabbed.y + shift.y }
      const next = resizeBoxShapeByHandle(start, handle, pointer)
      const tag = `${handle} @${angle}deg drag (${dx},${dy})`
      assert(next.rotationDeg === start.rotationDeg, `${tag}: the angle is unchanged (${next.rotationDeg})`)
      // the anchor (opposite corner / edge midpoint) does not move on screen
      const before = worldOf(start, ANCHOR[handle].x, ANCHOR[handle].y)
      // the box may flip over its anchor (pointer past it); the anchor point is then the same physical point of the new box
      const flippedX = (handle.includes('E') || handle.includes('W')) && ((HANDLE_POS[handle].x > 0 ? 1 : -1) * (dx + (HANDLE_POS[handle].x > 0 ? start.width : -start.width)) < 0)
      const flippedY = (handle.includes('N') || handle.includes('S')) && ((HANDLE_POS[handle].y > 0 ? 1 : -1) * (dy + (HANDLE_POS[handle].y > 0 ? start.height : -start.height)) < 0)
      const ax = flippedX ? -ANCHOR[handle].x : ANCHOR[handle].x
      const ay = flippedY ? -ANCHOR[handle].y : ANCHOR[handle].y
      const after = worldOf(next, ax, ay)
      assert(near(before.x, after.x, 1e-6) && near(before.y, after.y, 1e-6), `${tag}: the anchor does not move on screen (${JSON.stringify(before)} -> ${JSON.stringify(after)})`)
      // which dimensions may change
      const widthMayChange = handle !== 'N' && handle !== 'S'
      const heightMayChange = handle !== 'E' && handle !== 'W'
      if (!widthMayChange) assert(next.width === start.width, `${tag}: width is untouched by a top/bottom handle`)
      if (!heightMayChange) assert(next.height === start.height, `${tag}: height is untouched by a left/right handle`)
      cases++
    }
  }
}
console.log(`resize: ${cases} handle / angle / drag cases: angle unchanged, anchor fixed on screen, only the right dimensions change.`)

// E/W resize exactly: dragging the east handle 25px outward along the box's own axis widens it by 25, at every angle
for (const angle of [0, 30, 90, -45]) {
  const start: RectangleGeometry = { x: 10, y: 20, width: 100, height: 40, rotationDeg: angle }
  const grabbed = worldOf(start, 0.5, 0)
  const out = rot({ x: 25, y: 0 }, (angle * Math.PI) / 180)
  const next = resizeBoxShapeByHandle(start, 'E', { x: grabbed.x + out.x, y: grabbed.y + out.y })
  assert(near(next.width, 125) && near(next.height, 40) && next.rotationDeg === angle, `E @${angle}: width 100 -> ${next.width}, height ${next.height}, angle ${next.rotationDeg}`)
  // an off-axis pointer (sideways wobble) does not change the height or swivel the box
  const wobble = rot({ x: 25, y: 18 }, (angle * Math.PI) / 180)
  const wobbled = resizeBoxShapeByHandle(start, 'W', { x: worldOf(start, -0.5, 0).x - wobble.x, y: worldOf(start, -0.5, 0).y - wobble.y })
  assert(near(wobbled.width, 125) && near(wobbled.height, 40) && wobbled.rotationDeg === angle, `W @${angle}: a sideways wobble neither changes the height nor rotates`)
}

// the OLD behaviour is what the defect was: the crop rule swivels the box (this documents why Line/Arrow-style handling must not be used here)
{
  const start: RectangleGeometry = { x: 10, y: 20, width: 100, height: 40, rotationDeg: 0 }
  const swivelled = resizeRectangleByEdgeWithRotation(start, 'E', { x: 110, y: 90 })
  assert(swivelled.rotationDeg !== 0, 'the crop E/W rule rotates a box when dragged off-axis (the defect for panel shapes)')
  const fixed = resizeBoxShapeByHandle(start, 'E', { x: 110, y: 90 })
  assert(fixed.rotationDeg === 0 && near(fixed.width, 100), 'the box-shape rule does not')
}

// minimum size
{
  const start: RectangleGeometry = { x: 0, y: 0, width: 100, height: 40, rotationDeg: 30 }
  const tiny = resizeBoxShapeByHandle(start, 'E', worldOf(start, -0.5, 0))
  assert(near(tiny.width, MIN_CROP_SIZE) && tiny.height === 40 && tiny.rotationDeg === 30, `E dragged onto its anchor stops at the minimum width (${tiny.width})`)
  const tinyH = resizeBoxShapeByHandle(start, 'S', worldOf(start, 0, -0.5))
  assert(near(tinyH.height, MIN_CROP_SIZE) && tinyH.width === 100, 'N/S stop at the minimum height')
  const tinyBoth = resizeBoxShapeByHandle(start, 'SE', worldOf(start, -0.5, -0.5))
  assert(near(tinyBoth.width, MIN_CROP_SIZE) && near(tinyBoth.height, MIN_CROP_SIZE), 'a corner stops at the minimum in both')
}
console.log('resize: end-to-end width, off-axis wobble, the old swivel, and the minimum size.')

// ---------- Alt-drop cue state (§8.2.4 rev 207): the cue follows `replace`, which follows Alt ----------
{
  const over = (alt: boolean) => resolveImportDropTarget({ rowKind: 'image', rowId: 'i', yInRow: 14, rowHeight: 28, manualOrder: true, alt })
  assert(over(false).kind === 'image' && (over(false) as { replace: boolean }).replace === false && dropVisual(over(false)).label === null, 'plain over an image row: combine cue, no label')
  assert((over(true) as { replace: boolean }).replace === true && dropVisual(over(true)).label === 'Replace' && dropVisual(over(true)).highlight === 'replace', 'Alt held: the Replace cue, label and orange highlight')
  assert((over(false) as { replace: boolean }).replace === false, 'Alt released: back to the combine cue')
  // set / folder / wedge cues are unchanged by Alt
  const target = (rowKind: 'folder' | 'set', alt: boolean) => resolveImportDropTarget({ rowKind, rowId: 'x', yInRow: 14, rowHeight: 28, manualOrder: true, alt })
  assert(target('folder', true).kind === 'folder' && target('set', true).kind === 'set', 'Alt changes nothing on folder / set rows')
  assert(resolveImportDropTarget({ rowKind: 'image', rowId: 'i', yInRow: 2, rowHeight: 28, manualOrder: true, alt: true }).kind === 'wedge', 'the wedge zone is unchanged by Alt')
}
console.log('drop cue: combine <-> replace follows Alt; folder / set / wedge cues unchanged.')

// ---------- template vs figure icon: ONE definition, a distinct accent, every place routes through TypeIcon ----------
{
  const root = join(__dirname, '..', '..')
  const read = (rel: string): string => readFileSync(join(root, rel), 'utf8')
  const icon = read('src/renderer/src/components/filesystem/TypeIcon.tsx')
  const accent = /TEMPLATE_ACCENT = '(#[0-9a-fA-F]{6})'/.exec(icon)?.[1]
  assert(accent !== undefined, 'the template accent is one named constant')
  assert(icon.includes("type === 'figurePanelTemplate'") && icon.includes('strokeDasharray'), 'the template glyph is its own branch with dashed cells')
  const row = read('src/renderer/src/components/filesystem/TreeRow.tsx')
  const others = [...row.matchAll(/color: '(#[0-9a-fA-F]{6})'/g)].map((m) => m[1].toLowerCase())
  assert(!others.includes(accent!.toLowerCase()), `the accent ${accent} is not used by another row type (${others.join(', ')})`)
  assert(/figurePanelTemplate: \{ label: 'T', color: TEMPLATE_ACCENT \}/.test(row), 'the Trash / row badge colour comes from the same constant')
  for (const rel of ['src/renderer/src/components/figures/PanelList.tsx', 'src/renderer/src/components/search/LibrarySearchOverlay.tsx', 'src/renderer/src/components/figures/FigureChooserDialog.tsx']) {
    assert(read(rel).includes('TypeIcon'), `${rel} draws its type icon through the shared TypeIcon`)
  }
  assert(read('src/renderer/src/components/figures/FigureChooserDialog.tsx').includes("'figurePanelTemplate'"), 'the Go to figure chooser shows the template glyph for templates')
}
console.log('icons: template glyph is one definition with its own accent, used by every place.')

console.log('verify-prompt95: all checks passed')
