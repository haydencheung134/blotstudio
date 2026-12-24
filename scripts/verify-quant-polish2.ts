// Prompt 104 (§8.9.14 rev 219) — pure checks: the 0-1 min-max function and its table columns, multi-region copy/paste ordering,
// numbering and layout, the Region picker's remembered entry, the Esc rules, the Signal | Background switch state, and the wiring.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-quant-polish2.js
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SCALE_REASONS, minMaxScale } from '../src/shared/quantNormalisation'
import { nextEntryNumbers, orderForClipboard, planGroupPaste, type ClipRegion } from '../src/shared/quantPaste'
import { buildQuantColumns, tableToTsv } from '../src/shared/quantTable'
import { INITIAL_PICKER_MEMORY, quantEscapeAction, quantSwitchState, regionBarEntry, shouldPlaceEmptyLadderMark } from '../src/shared/toolbarPicker'
import { clampToImageBounds, computeBoundingBox, translateGeometry } from '../src/shared/cropGeometry'
import type { QuantResultRow } from '../src/shared/quantificationTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const near = (a: number | null | undefined, b: number): boolean => a !== null && a !== undefined && Math.abs(a - b) < 1e-9

// ---------- min-max ----------
{
  const normal = minMaxScale([10, 20, 30])
  assert(normal.reason === null && near(normal.scaled[0], 0) && near(normal.scaled[1], 0.5) && near(normal.scaled[2], 1), 'normal: min -> 0, max -> 1, the middle in proportion')
  const skewed = minMaxScale([100, 150, 400])
  assert(near(skewed.scaled[1], 50 / 300), '(x - min) / (max - min)')
  const missing = minMaxScale([10, null, 30, null])
  assert(near(missing.scaled[0], 0) && missing.scaled[1] === null && near(missing.scaled[2], 1) && missing.scaled[3] === null && missing.reason === null, 'rows with no value stay null; the others scale over the rows that have one')
  const neg = minMaxScale([-30, -10, 10])
  assert(near(neg.scaled[0], 0) && near(neg.scaled[1], 0.5) && near(neg.scaled[2], 1), 'negatives scale like any other value (never abs())')
  const allNeg = minMaxScale([-5, -9])
  assert(near(allNeg.scaled[0], 1) && near(allNeg.scaled[1], 0), 'all-negative values: the larger (less negative) is 1')
  const equal = minMaxScale([7, 7, 7])
  assert(equal.scaled.every((v) => v === null) && equal.reason === 'All values are equal' && SCALE_REASONS.allEqual === 'All values are equal', 'max = min: every row is null with the hover reason All values are equal')
  const one = minMaxScale([42, null])
  assert(one.scaled.every((v) => v === null) && one.reason === 'Need at least two values' && SCALE_REASONS.needTwo === 'Need at least two values', 'one value: null with Need at least two values')
  const none = minMaxScale([null, null])
  assert(none.scaled.every((v) => v === null) && none.reason === 'Need at least two values', 'no values: Need at least two values')
  assert(minMaxScale([]).scaled.length === 0, 'an empty column is fine')
  const nan = minMaxScale([1, Number.NaN, 3])
  assert(near(nan.scaled[0], 0) && nan.scaled[1] === null && near(nan.scaled[2], 1), 'a non-finite value is treated as no value')
}

// ---------- the table columns ----------
{
  const row = (id: string, bs: number | null, norm: number | null | undefined, scaledBs: number | null, scaledNorm: number | null, hover: string | null): QuantResultRow => ({
    regionId: id,
    entryLabel: id,
    role: 'signal',
    channelLabel: 'C2',
    pixelCount: 100,
    rawIntegratedDensity: 5000,
    meanPerPixel: 50,
    backgroundSubtractedValue: bs,
    ...(norm === undefined ? {} : { normalisation: { controlValue: 100, normalised: norm, reason: null } }),
    scaled: { backgroundSubtracted: scaledBs, backgroundSubtractedReason: hover, normalised: scaledNorm, normalisedReason: hover }
  })
  const plain = [row('1', 10, undefined, 0, null, null), row('2', 20, undefined, 1, null, null)]
  const plainHeaders = buildQuantColumns(plain).map((c) => c.header)
  assert(plainHeaders.includes('Scaled BS (0-1)') && !plainHeaders.includes('Scaled Normalised (0-1)'), 'no loading control: Scaled BS only')
  assert(plainHeaders.indexOf('Scaled BS (0-1)') === plainHeaders.indexOf('Background Subtracted Value') + 1, 'Scaled BS sits right after Background Subtracted Value')
  const withControl = [row('1', 10, 0.1, 0, 0, null), row('2', 20, 0.3, 1, 1, null)]
  const controlHeaders = buildQuantColumns(withControl).map((c) => c.header)
  assert(controlHeaders.includes('Scaled BS (0-1)') && controlHeaders.includes('Scaled Normalised (0-1)') && controlHeaders.indexOf('Scaled Normalised (0-1)') === controlHeaders.indexOf('Normalised') + 1, 'with a control: Scaled Normalised after Normalised')
  const tsv = tableToTsv(withControl).split('\n')
  assert(tsv[0].split('\t').includes('Scaled BS (0-1)') && tsv[0].split('\t').includes('Scaled Normalised (0-1)'), 'Copy table: both new headers are in the header row')
  assert(tsv[1].split('\t').length === tsv[0].split('\t').length, 'and every data row has the same number of columns')
  assert(tsv[2].split('\t').slice(-1)[0] === '1' && tsv[1].split('\t').slice(-1)[0] === '0', 'copied unformatted: 0 and 1, not 0.000 / 1.000')
  const half = [row('1', 10, undefined, 1 / 3, null, null), row('2', 20, undefined, 1, null, null)]
  const copied = tableToTsv(half).split('\n')[1].split('\t')
  const scaledCol = buildQuantColumns(half).findIndex((c) => c.key === 'scaledBackgroundSubtracted')
  assert(copied[scaledCol] === String(1 / 3), 'full precision on copy')
  const shown = buildQuantColumns(half)[scaledCol].render(half[0])
  assert(shown === '0.333', `display rounding like the Normalised column (3 decimals): ${shown}`)
  const dash = [row('1', null, undefined, null, null, null), row('2', 20, undefined, null, null, SCALE_REASONS.allEqual)]
  const column = buildQuantColumns(dash)[scaledCol]
  assert(column.render(dash[0]) === '—' && column.title?.(dash[0]) === undefined, 'a row with no value shows an em dash with no hover')
  assert(column.render(dash[1]) === '—' && column.title?.(dash[1]) === 'All values are equal', 'an unscalable column shows an em dash with the hover reason')
  assert(tableToTsv(dash).split('\n')[2].split('\t')[scaledCol] === '', 'an em dash copies as an empty cell')
}

// ---------- multi-region copy / paste ----------
{
  const rect = (x: number, y: number, w: number, h: number) => ({ x, y, width: w, height: h, rotationDeg: 0 })
  const clip = (entryNumber: number | null, x: number, y: number): ClipRegion => ({ sourceTool: 'rectangle', geometry: rect(x, y, 20, 10), entryNumber })

  // order: the source's Entry-number order (selection order does not matter); a Background (no number) goes last
  const ordered = orderForClipboard([clip(5, 50, 0), clip(2, 0, 0), clip(null, 90, 0), clip(3, 25, 0)])
  assert(ordered.map((r) => r.entryNumber).join() === '2,3,5,', `Entry-number order, gaps allowed, Background last: ${ordered.map((r) => r.entryNumber)}`)
  // numbering: copies of 2,3,5 pasted on a channel that already has 4 Signal regions become 5,6,7
  assert(nextEntryNumbers(4, 3).join() === '5,6,7', 'the next consecutive Entry numbers')
  assert(nextEntryNumbers(0, 2).join() === '1,2' && nextEntryNumbers(7, 1).join() === '8', 'an empty channel starts at 1; one region takes the next number')
  assert(nextEntryNumbers(3, 0).length === 0, 'nothing copied, nothing numbered')
  // a Background in the copy set is just the last of the pasted Signal regions
  assert(ordered.length === 4 && nextEntryNumbers(2, ordered.length).join() === '3,4,5,6', 'a copied Background is pasted as Signal: it takes the last of the consecutive numbers')

  // layout: the same offset for every region, so relative positions are preserved
  const group = ordered.slice(0, 3)
  const planned = planGroupPaste(group, { kind: 'offset', offset: 20 }, 1000, 500)
  assert(planned.length === 3, 'one pasted region per copied region')
  const boxes = planned.map((p) => computeBoundingBox(p.tool, p.geometry))
  const srcBoxes = group.map((r) => computeBoundingBox(r.sourceTool, r.geometry))
  for (let i = 0; i < 3; i += 1) assert(near(boxes[i].minX - srcBoxes[i].minX, 20) && near(boxes[i].minY - srcBoxes[i].minY, 20), `region ${i}: moved by the cascade offset`)
  assert(near(boxes[1].minX - boxes[0].minX, srcBoxes[1].minX - srcBoxes[0].minX), 'the relative layout is preserved')
  // a group that would stick out is shifted back AS A WHOLE (never resized, never squashed)
  const edge = planGroupPaste([clip(1, 960, 0), clip(2, 900, 0)], { kind: 'offset', offset: 40 }, 1000, 500)
  const edgeBoxes = edge.map((p) => computeBoundingBox(p.tool, p.geometry))
  assert(Math.max(...edgeBoxes.map((b) => b.maxX)) <= 1000 + 1e-9, 'inside the image')
  assert(near(edgeBoxes[0].minX - edgeBoxes[1].minX, 60) && near(edgeBoxes[0].maxX - edgeBoxes[0].minX, 20), 'the group moved together, sizes unchanged')
  // one region = exactly what the single-region paste always did
  const single = clip(1, 990, 495)
  const oneNew = planGroupPaste([single], { kind: 'offset', offset: 20 }, 1000, 500)[0].geometry
  const oneOld = clampToImageBounds('rectangle', translateGeometry('rectangle', single.geometry, { x: 20, y: 20 }), 1000, 500)
  assert(JSON.stringify(oneNew) === JSON.stringify(oneOld), 'a single region pastes exactly as before (offset then translation-only clamp)')
  // centring on a point
  const centred = planGroupPaste([clip(1, 0, 0), clip(2, 40, 0)], { kind: 'center', point: { x: 200, y: 100 } }, 1000, 500)
  const cb = centred.map((p) => computeBoundingBox(p.tool, p.geometry))
  assert(near((Math.min(...cb.map((b) => b.minX)) + Math.max(...cb.map((b) => b.maxX))) / 2, 200), 'the group is centred on the point')
  assert(planGroupPaste([], { kind: 'offset', offset: 20 }, 100, 100).length === 0, 'an empty clipboard pastes nothing')
}

// ---------- the Region picker's entry ----------
assert(regionBarEntry('lineCrop', 'rectangle') === 'lineCrop', 'armed: the armed shape')
assert(regionBarEntry(null, 'lineCrop') === 'lineCrop', 'nothing armed: the last used option, never None')
assert(regionBarEntry(null, INITIAL_PICKER_MEMORY.quantShape) !== null, 'at the very start there is still an option to show')

// ---------- Esc ----------
assert(quantEscapeAction(true, false) === 'disarm' && quantEscapeAction(true, true) === 'disarm', 'a region tool armed: Esc disarms it (selection kept)')
assert(quantEscapeAction(false, true) === 'clearSelection', 'no tool armed, a selection: Esc clears the selection')
assert(quantEscapeAction(false, false) === 'none', 'no tool, no selection: Esc does nothing at all')
for (const armed of [true, false]) for (const sel of [true, false]) assert(['disarm', 'clearSelection', 'none'].includes(quantEscapeAction(armed, sel)), 'no action ever leaves Quantify mode')

// ---------- the Signal | Background switch ----------
assert(quantSwitchState(['background'], 'signal').shown === 'background' && quantSwitchState(['background'], 'signal').convertsSelection, 'one region selected: shows its kind and converts it')
assert(quantSwitchState(['signal'], 'background').shown === 'signal' && quantSwitchState(['signal'], 'background').convertsSelection, 'one Signal region: shows Signal even if the next-draw default is Background')
assert(quantSwitchState([], 'background').shown === 'background' && !quantSwitchState([], 'background').convertsSelection, 'none selected: the next-draw default, nothing converted')
assert(quantSwitchState(['signal', 'background'], 'signal').shown === 'signal' && !quantSwitchState(['signal', 'background'], 'signal').convertsSelection, 'several selected: the next-draw default, not applied')

// ---------- Ladder: after the whole series, the next click is an empty marker ----------
assert(!shouldPlaceEmptyLadderMark([10, 20, 30], new Set([10, 20])), 'values still unplaced: the next click places the next ladder value')
assert(shouldPlaceEmptyLadderMark([10, 20, 30], new Set([10, 20, 30])), 'every value placed: the next click is an empty marker')
assert(shouldPlaceEmptyLadderMark([10, 20], new Set([10, 20, 55])), 'extra custom values do not matter')
assert(!shouldPlaceEmptyLadderMark([10, 20, 30], new Set([10, 20, 30]).add(99) && new Set([10, 30, 99])), 'removing one ladder mark re-opens its value, so the next click places it again')
assert(!shouldPlaceEmptyLadderMark([], new Set()), 'no ladder: nothing to complete')

// ---------- wiring ----------
{
  const root = join(__dirname, '..', '..')
  const read = (p: string): string => readFileSync(join(root, p), 'utf8')
  const keys = read('src/renderer/src/components/canvas/useCropCanvasInteraction.ts')
  const start = keys.indexOf('quantEscapeAction(')
  const quantBranch = keys.slice(start, keys.indexOf('return', start) + 6)
  assert(quantBranch.includes('quantEscapeAction(') && quantBranch.includes('return') && !quantBranch.includes('setActiveTool'), 'the Quantify Esc branch never changes the active tool (it returns before the generic exit)')
  assert(keys.includes("anno.activeTool === 'quantify' && quant.selectedIds.size >= 1"), 'Ctrl/Cmd+C accepts the whole region selection')
  const hook = read('src/renderer/src/components/canvas/useQuantificationRegions.ts')
  assert(hook.includes('window.api.quantification.createMany(imageId, planned)') && !hook.includes('await createRegion(tool, pasted'), 'paste goes through ONE createMany call')
  const toolbar = read('src/renderer/src/components/canvas/CropToolbar.tsx')
  assert(toolbar.includes('regionBarEntry(quantDrawTool, memory.quantShape)'), 'the Region button shows the remembered entry when nothing is armed')
  const canvas = read('src/renderer/src/components/canvas/ImageCanvas.tsx')
  assert(canvas.includes('shouldPlaceEmptyLadderMark(') && canvas.includes('await mw.createMark(position, [...anno.selectedIds])'), 'Ladder mode places an empty marker (no value: its editor opens) once the series is complete')
  assert(canvas.includes('quantSwitchState(') && canvas.includes('quant.setRole(id, role)'), 'the switch converts the one selected region through setRole')
}
console.log('verify-quant-polish2: all checks passed')
