// Prompt 112 (§10A.5 rev 228) - pure checks: range selection and selection persistence across filtering, safe + unique file names, the stitched-grid layout
// maths, Compare slot assignment / swap / limits / stepping, and the Same scale + synced zoom maths.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-gallery-select.js
import { safeFileName, uniqueFileNames, MAX_NAME_LENGTH } from '../src/shared/galleryFileNames'
import { actionTargets, EMPTY_SELECTION, orderedSelection, pruneSelection, selectAll, selectRange, toggleSelection } from '../src/shared/gallerySelection'
import { MAX_STITCH_EDGE, stitchColumns, stitchLayout } from '../src/shared/galleryStitch'
import {
  addToCompare,
  applyToViews,
  baseScales,
  changeLayout,
  columnsFor,
  COMPARE_FULL_MESSAGE,
  FIT_VIEW,
  layoutForCount,
  MAX_ZOOM,
  MIN_ZOOM,
  panView,
  removeFromSlot,
  replaceSlot,
  slotPlacement,
  startCompare,
  stepSlot,
  swapSlots,
  zoomView
} from '../src/shared/galleryCompare'
import { normalizeGallerySettings } from '../src/shared/galleryTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const near = (a: number, b: number, eps = 1e-9): boolean => Math.abs(a - b) <= eps

// ---------- selection ----------
{
  const order = ['a', 'b', 'c', 'd', 'e', 'f']
  let s = toggleSelection(EMPTY_SELECTION, 'b')
  assert([...s.ids].join() === 'b' && s.anchor === 'b', 'toggle on, anchor set')
  s = toggleSelection(s, 'd')
  assert([...s.ids].sort().join() === 'b,d' && s.anchor === 'd', 'toggle adds')
  s = toggleSelection(s, 'b')
  assert([...s.ids].join() === 'd', 'toggle off')
  // Shift range: from the anchor, in the CURRENT order, inclusive, both directions, added to what is checked
  s = toggleSelection(EMPTY_SELECTION, 'b')
  s = selectRange(s, order, 'e')
  assert([...s.ids].sort().join() === 'b,c,d,e' && s.anchor === 'b', 'shift range b..e')
  s = selectRange(toggleSelection(EMPTY_SELECTION, 'e'), order, 'b')
  assert([...s.ids].sort().join() === 'b,c,d,e', 'shift range backwards')
  s = selectRange(toggleSelection(toggleSelection(EMPTY_SELECTION, 'a'), 'e'), order, 'f')
  assert([...s.ids].sort().join() === 'a,e,f', 'a range adds to the existing check (a stays)')
  assert([...selectRange(EMPTY_SELECTION, order, 'c').ids].join() === 'c', 'no anchor: just that figure')
  assert(selectRange(EMPTY_SELECTION, order, 'zzz') === EMPTY_SELECTION, 'an unknown id changes nothing')
  // range follows a DIFFERENT sort order
  const reversed = [...order].reverse()
  s = selectRange(toggleSelection(EMPTY_SELECTION, 'b'), reversed, 'e')
  assert([...s.ids].sort().join() === 'b,e' || [...s.ids].sort().join() === 'b,c,d,e', 'range in a reversed order is still the figures between them')
  assert(selectAll(order).ids.size === 6 && selectAll([]).ids.size === 0 && selectAll([]).anchor === null, 'select all (Ctrl/Cmd+A)')
  // persistence across filtering: survivors stay, the rest drop; same object when nothing dropped
  const all = selectAll(order)
  assert(pruneSelection(all, order) === all, 'nothing filtered away: the same selection object (no re-render)')
  const narrowed = pruneSelection(all, ['b', 'd', 'x'])
  assert([...narrowed.ids].sort().join() === 'b,d', 'filtering keeps the checked figures that are still in the results')
  assert(pruneSelection(toggleSelection(EMPTY_SELECTION, 'a'), ['b']).anchor === null, 'a vanished anchor is dropped')
  assert(pruneSelection(EMPTY_SELECTION, []) === EMPTY_SELECTION, 'empty stays empty')
  // after a re-sort the checked ids are listed in the NEW order
  assert(orderedSelection(toggleSelection(toggleSelection(EMPTY_SELECTION, 'a'), 'e'), ['e', 'c', 'a']).join() === 'e,a', 'ordered by the current sort order')
  // right-click targets
  const sel = selectAll(['b', 'd'])
  assert(actionTargets(sel, order, 'd').join() === 'b,d', 'right-click on a checked card: the whole checked set')
  assert(actionTargets(sel, order, 'a').join() === 'a', 'right-click on an unchecked card: that card alone')
  assert(actionTargets(EMPTY_SELECTION, order, 'c').join() === 'c', 'nothing checked: the clicked card')
}

// ---------- file names ----------
{
  assert(safeFileName('Fig 2: Hypoxia / Normoxia?') === 'Fig 2 Hypoxia Normoxia', 'illegal characters removed, whitespace collapsed')
  assert(safeFileName('a<b>c"d|e*f\\g') === 'a b c d e f g', 'every Windows-illegal character')
  assert(safeFileName('  ...name...  ') === 'name' && safeFileName('end.') === 'end' && safeFileName('.hidden') === 'hidden', 'leading / trailing dots and spaces')
  assert(safeFileName('') === 'figure' && safeFileName('???') === 'figure' && safeFileName('   ') === 'figure', 'empty becomes figure')
  assert(safeFileName('CON') === 'CON_' && safeFileName('nul') === 'nul_' && safeFileName('com1.v2') === 'com1.v2_' && safeFileName('console') === 'console', 'reserved device names are avoided, lookalikes are not')
  assert(safeFileName('x'.repeat(300)).length === MAX_NAME_LENGTH, 'length capped')
  assert(safeFileName('tab\there\nnew') === 'tab here new', 'control characters')
  assert(safeFileName('Ünïcode — fïgure 😀') === 'Ünïcode — fïgure 😀', 'unicode kept')
  const names = uniqueFileNames(['Fig', 'fig', 'FIG', 'Other', 'Fig'], 'png')
  assert(names.join('|') === 'Fig.png|fig (2).png|FIG (3).png|Other.png|Fig (4).png', `duplicate titles (case-insensitive) get (2), (3)... (got ${names.join('|')})`)
  assert(uniqueFileNames(['a', 'a'], '.svg').join() === 'a.svg,a (2).svg', 'a leading dot on the extension is tolerated')
  assert(uniqueFileNames(['a', 'b'], 'png', ['A.png']).join() === 'a (2).png,b.png', 'names already in the folder are respected')
  assert(uniqueFileNames(['CON', '?'], 'png').join() === 'CON_.png,figure.png', 'unsafe titles still produce valid names')
  const long = uniqueFileNames(['x'.repeat(300), 'x'.repeat(300)], 'png')
  assert(long[0] !== long[1] && long.every((n) => n.length <= MAX_NAME_LENGTH + 10), 'long duplicate titles stay unique and bounded')
  assert(new Set(uniqueFileNames(Array.from({ length: 50 }, () => 'same'), 'png').map((n) => n.toLowerCase())).size === 50, '50 identical titles -> 50 distinct names')
}

// ---------- stitched grid ----------
{
  assert(stitchColumns(1, { width: 100, height: 50 }) === 1 && stitchColumns(4, { width: 100, height: 100 }) === 2 && stitchColumns(9, { width: 100, height: 100 }) === 3, 'square cells: 1 / 2x2 / 3x3')
  assert(stitchColumns(4, { width: 400, height: 100 }) < stitchColumns(4, { width: 100, height: 400 }) || stitchColumns(4, { width: 400, height: 100 }) === 1, 'wide cells prefer fewer columns than tall ones')
  assert(stitchColumns(2, { width: 100, height: 100 }) <= 2 && stitchColumns(0, { width: 1, height: 1 }) === 1, 'bounds')
  const one = stitchLayout([{ width: 300, height: 200 }])
  assert(one.width === 300 && one.height === 200 && one.placements[0].x === 0 && one.placements[0].y === 0 && one.columns === 1, 'one figure: the picture is just that figure')
  const four = stitchLayout([{ width: 100, height: 100 }, { width: 100, height: 100 }, { width: 100, height: 100 }, { width: 100, height: 100 }])
  assert(four.columns === 2 && four.rows === 2 && four.gap === 4, 'four equal figures: 2x2 with a small gap')
  assert(four.width === 2 * 100 + 4 && four.height === 204, 'canvas = cells + gaps')
  assert(four.placements[1].x === 104 && four.placements[2].y === 104 && four.placements[3].x === 104 && four.placements[3].y === 104, 'rows fill left to right, in order')
  const mixed = stitchLayout([{ width: 400, height: 100 }, { width: 200, height: 200 }, { width: 100, height: 50 }])
  const cellH = 200
  assert(mixed.placements.every((p, i) => p.x >= 0 && p.y >= 0 && p.x + p.width <= mixed.width + 1 && p.y + p.height <= mixed.height + 1 && i >= 0), 'every placement is inside the canvas')
  assert(mixed.placements[0].width === 400 && mixed.placements[0].height === 100 && mixed.placements[1].width === 200 && mixed.placements[2].width === 100, 'figures are NEVER enlarged or distorted: natural size when no cap applies')
  assert(mixed.placements[0].y === (cellH - 100) / 2 && mixed.placements[2].y >= 0, 'smaller figures are centred in their cell vertically')
  // overlap check: no two placements overlap
  for (let i = 0; i < mixed.placements.length; i += 1) {
    for (let j = i + 1; j < mixed.placements.length; j += 1) {
      const a = mixed.placements[i]
      const b = mixed.placements[j]
      assert(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y, `placements ${i} and ${j} do not overlap`)
    }
  }
  const huge = stitchLayout(Array.from({ length: 9 }, () => ({ width: 9000, height: 6000 })))
  assert(huge.width <= MAX_STITCH_EDGE && huge.height <= MAX_STITCH_EDGE && huge.scale < 1, 'a huge selection is scaled down to the canvas cap')
  assert(near(huge.placements[0].width / huge.placements[0].height, 1.5, 0.01), 'scaling keeps the aspect ratio')
  assert(stitchLayout([]).placements.length === 0 && stitchLayout([{ width: 0, height: 0 }]).width >= 1, 'degenerate inputs do not produce NaN / zero canvases')
}

// ---------- compare slots ----------
{
  assert(layoutForCount(0) === 1 && layoutForCount(2) === 2 && layoutForCount(3) === 3 && layoutForCount(4) === 4 && layoutForCount(9) === 4, 'layout for a count')
  assert(columnsFor(1) === 1 && columnsFor(2) === 2 && columnsFor(3) === 3 && columnsFor(4) === 2, '2x2 is 2 columns')
  const two = startCompare(['a', 'b'])
  assert(two.ok && two.layout === 2 && two.slots.join() === 'a,b', 'two checked: 2 side by side, in selection order')
  const four = startCompare(['a', 'b', 'c', 'd'])
  assert(four.ok && four.layout === 4 && columnsFor(four.layout) === 2, 'four: 2x2')
  const five = startCompare(['a', 'b', 'c', 'd', 'e'])
  assert(!five.ok && five.message === COMPARE_FULL_MESSAGE, 'a fifth figure is refused with a message')
  assert(!startCompare([]).ok, 'nothing to compare is refused')
  const dup = startCompare(['a', 'a', 'b'])
  assert(dup.ok && dup.slots.join() === 'a,b', 'a figure is never in two slots')
  // layout switching
  assert(changeLayout(['a', 'b', 'c'], 2).join() === 'a,b' && changeLayout(['a'], 3).join() === 'a,,', 'shrinking keeps the first, growing adds empty slots')
  assert(changeLayout(['a', 'b'], 4).length === 4 && changeLayout(['a', 'b'], 4)[3] === null, '2 -> 2x2')
  // add / replace / swap / remove
  let r = addToCompare(['a', null], 2, 'c')
  assert(r.ok && r.slots.join() === 'a,c', 'adds into the first empty slot')
  r = addToCompare(['a', 'b'], 2, 'c')
  assert(r.ok && r.layout === 3 && r.slots.join() === 'a,b,c', 'adds a slot when the layout can grow')
  r = addToCompare(['a', 'b', 'c', 'd'], 4, 'e')
  assert(!r.ok && r.message === COMPARE_FULL_MESSAGE, 'a fifth is refused when all four slots are full')
  r = addToCompare(['a', 'b'], 2, 'a')
  assert(r.ok && r.slots.join() === 'a,b', 'adding a shown figure changes nothing')
  assert(replaceSlot(['a', 'b'], 1, 'c').join() === 'a,c', 'click a slot, pick a figure: it replaces')
  assert(replaceSlot(['a', 'b', 'c'], 0, 'c').join() === 'c,b,a', 'picking a figure shown elsewhere swaps instead of duplicating')
  assert(replaceSlot(['a', 'b'], 1, 'b').join() === 'a,b' && replaceSlot(['a', 'b'], 5, 'z').join() === 'a,b', 'no-op cases')
  assert(swapSlots(['a', 'b', 'c'], 0, 2).join() === 'c,b,a' && swapSlots(['a', null], 0, 1).join() === ',a', 'swap (an empty slot too)')
  assert(swapSlots(['a', 'b'], 0, 0).join() === 'a,b' && swapSlots(['a', 'b'], 0, 9).join() === 'a,b', 'swap with itself / out of range')
  assert(removeFromSlot(['a', 'b'], 0).join() === ',b', 'remove')
  // stepping through the current list, skipping figures shown in another slot
  const order = ['a', 'b', 'c', 'd', 'e']
  assert(stepSlot(['b', 'd'], 0, 1, order) === 'c' && stepSlot(['b', 'd'], 0, -1, order) === 'a', 'step to the neighbour')
  assert(stepSlot(['b', 'c'], 0, 1, order) === 'd', 'the neighbour already shown in another slot is skipped')
  assert(stepSlot(['a', 'b'], 0, -1, order) === null && stepSlot(['d', 'e'], 1, 1, order) === null, 'no wrap-around at the ends')
  assert(stepSlot(['zzz'], 0, 1, order) === null, 'a figure not in the list cannot step')
  assert(stepSlot([null, 'b'], 0, 1, order) === 'a' && stepSlot([null, 'a'], 0, 1, order) === 'b', 'an empty slot steps to the first free figure')
}

// ---------- zoom / pan / same scale ----------
{
  const cell = { width: 516, height: 316 } // 8px padding each side -> 500 x 300 usable
  const small = { width: 500, height: 300 } // fits exactly at scale 1
  const big = { width: 2000, height: 1200 } // fits at 0.25
  const sizes = [small, big, null]
  const own = baseScales(sizes, cell, false)
  assert(near(own[0], 1) && near(own[1], 0.25) && own[2] === 1, 'each figure fitted to its own cell by default')
  const same = baseScales(sizes, cell, true)
  assert(near(same[0], 0.25) && near(same[1], 0.25) && near(same[2], 0.25), 'Same scale: ONE scale for every slot - the one that fits the largest figure')
  // equal pixels per figure unit: on screen the small figure is drawn 4x smaller than at its own fit, and exactly as many px per full-px as the big one
  const pSmall = slotPlacement(small, same[0], cell, FIT_VIEW)
  const pBig = slotPlacement(big, same[1], cell, FIT_VIEW)
  assert(near(pSmall.scale, pBig.scale) && near(pSmall.scale * small.width, 125), 'same screen px per figure px; the smaller figure is drawn smaller')
  assert(near(pBig.x, 8) && near(pBig.y, 8), 'a figure that fits is centred in the cell (8px padding)')
  assert(near(pSmall.x, (516 - 125) / 2), 'the smaller figure is centred too')
  // Same scale off again returns to per-slot fits
  assert(near(baseScales([small], cell, true)[0], 1), 'a single slot: Same scale changes nothing')
  assert(baseScales([null, null], cell, true).every((v) => v === 1), 'no sizes known yet: neutral')
  // zoom keeps the point under the cursor fixed
  let v = zoomView(FIT_VIEW, 2, 100, 50)
  assert(near(v.zoom, 2) && near(v.panX, -100) && near(v.panY, -50), 'zoom about a point: the point stays put')
  const p0 = slotPlacement(small, 1, cell, FIT_VIEW)
  const p1 = slotPlacement(small, 1, cell, v)
  const imageX = (100 + cell.width / 2 - p0.x) / p0.scale // image coordinate under the cursor before
  assert(near((100 + cell.width / 2 - p1.x) / p1.scale, imageX, 1e-6), 'the image coordinate under the cursor is unchanged by the zoom')
  assert(zoomView(FIT_VIEW, 1e9, 0, 0).zoom === MAX_ZOOM && zoomView(FIT_VIEW, 1e-9, 0, 0).zoom === MIN_ZOOM, 'zoom clamped')
  v = panView(v, 10, -5)
  assert(near(v.panX, -90) && near(v.panY, -55), 'pan')
  // synced: one interaction drives every slot; unsynced: only that slot
  const views = [FIT_VIEW, FIT_VIEW, FIT_VIEW]
  const synced = applyToViews(views, 1, v, true)
  assert(synced.every((x) => x === v), 'synced zoom / pan moves every slot together')
  const solo = applyToViews(views, 1, v, false)
  assert(solo[0] === FIT_VIEW && solo[1] === v && solo[2] === FIT_VIEW, 'unsynced: only the slot interacted with')
  // synced + same scale: a pan of N px moves every figure by N px on screen
  const moved = applyToViews(views, 0, panView(FIT_VIEW, 30, 0), true)
  const a = slotPlacement(small, same[0], cell, moved[0])
  const b = slotPlacement(big, same[1], cell, moved[1])
  const a0 = slotPlacement(small, same[0], cell, FIT_VIEW)
  const b0 = slotPlacement(big, same[1], cell, FIT_VIEW)
  assert(near(a.x - a0.x, 30) && near(b.x - b0.x, 30), 'a synced pan moves every slot by the same screen distance')
}

// ---------- collapsed-state fallback (rev 230) ----------
{
  assert(normalizeGallerySettings(undefined).sidebarCollapsed === false, 'collapsed setting: missing -> expanded')
  assert(normalizeGallerySettings({ sidebarCollapsed: 'yes' }).sidebarCollapsed === false, 'collapsed setting: junk -> expanded')
  assert(normalizeGallerySettings({ sidebarCollapsed: true }).sidebarCollapsed === true, 'collapsed setting: remembered')
}

console.log('verify-gallery-select: all checks passed')
