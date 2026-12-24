// §8.3.4.1 — checks for the pure edit-transfer module. Plain node, no DB/Electron.
import type { RectangleGeometry, RectilinearCropGeometry } from '../src/shared/annotationTypes'
import {
  aspectDifference,
  canScalePositions,
  effectiveScale,
  geometryAdapter,
  mapChannelsByOrder,
  mwMarkAdapter,
  placeItems,
  previewClampMoves,
  sortChannels,
  stripCopySuffix,
  uniformScaleFactor,
  uniqueEntryName,
  type Placement
} from '../src/shared/editTransfer'
import { applyOrientationOp, opsBetween, orientedSize, sizeAfterOp } from '../src/shared/imageOrientation'
import { defaultLayerMap, planCropPlacements, planTransfer, sanitiseLayerMap } from '../src/shared/editTransferPlan'
import { cropFrameAdapter, scaleResolution } from '../src/shared/editTransfer'
import type { EditSnapshot, SnapshotCrop, SnapshotImage, TransferTargetImage, TransferTargetInfo } from '../src/shared/editTransferTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const close = (a: number, b: number): boolean => Math.abs(a - b) < 1e-9

const source = { width: 2400, height: 1600 }
const target = { width: 1800, height: 1200 }

// --- uniform scale factor + aspect rule ------------------------------------------------------------
assert(close(uniformScaleFactor(source, target), 0.75), 's = target long edge / source long edge')
assert(close(uniformScaleFactor({ width: 1000, height: 2000 }, { width: 500, height: 1000 }), 0.5), 'long edge is the larger side, whichever it is')
assert(canScalePositions(source, target), 'same aspect ratio can be scaled')
assert(!canScalePositions(source, source), 'equal sizes need no scaling')
assert(canScalePositions(source, { width: 1800, height: 1190 }), `<= 2% aspect difference allowed (${aspectDifference(source, { width: 1800, height: 1190 }).toFixed(4)})`)
assert(!canScalePositions(source, { width: 1800, height: 1000 }), 'a different shape cannot be scaled')
assert(!canScalePositions({ width: 2400, height: 1600 }, { width: 1600, height: 2400 }), 'landscape vs portrait cannot be scaled')

// --- keep vs scale on all three tools ----------------------------------------------------------------
const rect: RectangleGeometry = { x: 400, y: 200, width: 800, height: 400, rotationDeg: 30 }
const line: RectilinearCropGeometry = { leftPoint: { x: 400, y: 300 }, rightPoint: { x: 1200, y: 300 }, halfWidth: 100 }
const keep: Placement = { mode: 'keep', source, target }
const scale: Placement = { mode: 'scale', source, target }
assert(effectiveScale(keep) === 1 && close(effectiveScale(scale), 0.75), 'effective scale')
const keptRect = placeItems([rect], geometryAdapter('rectangle'), keep).items[0] as RectangleGeometry
assert(keptRect.x === 400 && keptRect.width === 800 && keptRect.rotationDeg === 30, 'keep: coordinates and sizes unchanged when inside')
const scaledRect = placeItems([rect], geometryAdapter('rectangle'), scale).items[0] as RectangleGeometry
assert(close(scaledRect.x, 300) && close(scaledRect.y, 150) && close(scaledRect.width, 600) && close(scaledRect.height, 300) && scaledRect.rotationDeg === 30, 'scale: every coordinate AND size scaled, rotation unchanged')
for (const tool of ['lineCrop', 'twoLineRect'] as const) {
  const scaledLine = placeItems([line], geometryAdapter(tool), scale).items[0] as RectilinearCropGeometry
  assert(close(scaledLine.leftPoint.x, 300) && close(scaledLine.rightPoint.x, 900) && close(scaledLine.leftPoint.y, 225) && close(scaledLine.halfWidth, 75), `${tool}: points and half-width scaled: ${JSON.stringify(scaledLine)}`)
}
const mark = { x: 1000, y: 800, labelOffsetX: 40, labelOffsetY: -20 }
const scaledMark = placeItems([mark], mwMarkAdapter, scale).items[0]
assert(close(scaledMark.x, 750) && close(scaledMark.y, 600) && close(scaledMark.labelOffsetX, 30) && close(scaledMark.labelOffsetY, -15), 'mark position and label offsets scaled')
assert(effectiveScale({ mode: 'scale', source, target: { width: 1800, height: 1000 } }) === 1, 'a disallowed scale never applies (never non-uniform)')

// --- clamp counts under keep --------------------------------------------------------------------------------
const small = { width: 1800, height: 1200 }
const outside: RectangleGeometry = { x: 1500, y: 100, width: 800, height: 400, rotationDeg: 0 } // right edge 2300 > 1800
const inside: RectangleGeometry = { x: 100, y: 100, width: 200, height: 100, rotationDeg: 0 }
const clamped = placeItems([outside, inside], geometryAdapter('rectangle'), { mode: 'keep', source, target: small })
assert(clamped.moved === 1, `one crop would be moved: ${clamped.moved}`)
assert((clamped.items[0] as RectangleGeometry).x === 1000 && (clamped.items[0] as RectangleGeometry).width === 800, 'clamp translates only, never resizes')
const markMoves = placeItems([{ x: 2000, y: 100, labelOffsetX: 5, labelOffsetY: 5 }, { x: 10, y: 10, labelOffsetX: 0, labelOffsetY: 0 }], mwMarkAdapter, { mode: 'keep', source, target: small })
assert(markMoves.moved === 1 && markMoves.items[0].x === 1800 && markMoves.items[0].labelOffsetX === 5, 'mark clamped to the edge, offset untouched')
const preview = previewClampMoves(
  { crops: [{ tool: 'rectangle', geometry: outside }, { tool: 'rectangle', geometry: inside }], marks: [{ x: 2000, y: 0, labelOffsetX: 0, labelOffsetY: 0 }], regions: [{ tool: 'rectangle', geometry: outside }] },
  { mode: 'keep', source, target: small }
)
assert(preview.crops === 1 && preview.marks === 1 && preview.regions === 1, `preview counts: ${JSON.stringify(preview)}`)
assert(previewClampMoves({ crops: [{ tool: 'rectangle', geometry: rect }], marks: [], regions: [] }, scale).crops === 0, 'scaled crops that fit move nothing')

// --- entry-name uniqueness -----------------------------------------------------------------------------------
assert(stripCopySuffix('p53 (1)') === 'p53' && stripCopySuffix('p53') === 'p53' && stripCopySuffix('a (b) (3)') === 'a (b)', 'strip only a trailing (k)')
{
  const taken = new Set(['p53'])
  assert(uniqueEntryName('p53', taken) === 'p53 (1)', 'first copy is (1)')
  assert(uniqueEntryName('p53', taken) === 'p53 (2)', 'same-paste collision takes the next number')
  assert(uniqueEntryName('P53', taken) === 'P53 (3)', 'case-insensitive collision')
}
{
  const taken = new Set(['p53', 'p53 (1)'])
  assert(uniqueEntryName('p53 (1)', taken) === 'p53 (2)', '`p53 (1)` copied again becomes `p53 (2)`, never `p53 (1) (1)`')
}
{
  const taken = new Set(['gapdh', 'gapdh (2)'])
  assert(uniqueEntryName('GAPDH', taken) === 'GAPDH (1)' && uniqueEntryName('GAPDH', taken) === 'GAPDH (3)', 'lowest free number, skipping taken ones')
}
{
  const taken = new Set<string>()
  assert(uniqueEntryName('', taken) === '' && uniqueEntryName('   ', taken) === '   ', 'empty names unchanged')
  assert(uniqueEntryName('Untitled crop 3', taken) === 'Untitled crop 3' && uniqueEntryName('untitled', taken) === 'untitled', '`Untitled …` placeholders unchanged')
  assert(taken.size === 0, 'unchanged names are not recorded')
}

// --- set channel mapping -------------------------------------------------------------------------------------
const ch = (id: string, slot: string | null): { id: string; slot: string | null; label: string } => ({ id, slot, label: slot ?? id })
assert(sortChannels([ch('c', 'C3'), ch('a', 'C1'), ch('n', null), ch('b', 'C2')]).map((c) => c.id).join('') === 'abcn', 'channel order C1..C4, slotless last')
const same = mapChannelsByOrder([ch('s1', 'C1'), ch('s2', 'C2')], [ch('t1', 'C1'), ch('t2', 'C2')])
assert(same.pairs.map((p) => `${p.source.id}>${p.target.id}`).join() === 's1>t1,s2>t2' && same.skippedSource.length === 0, 'first to first, second to second')
const fewer = mapChannelsByOrder([ch('s1', 'C1'), ch('s2', 'C2'), ch('s3', 'C3')], [ch('t1', 'C1'), ch('t2', 'C2')])
assert(fewer.pairs.length === 2 && fewer.skippedSource.map((c) => c.id).join() === 's3', 'source layers with no counterpart are listed and skipped')
const more = mapChannelsByOrder([ch('s1', 'C1')], [ch('t1', 'C1'), ch('t2', 'C2'), ch('t3', 'C3')])
assert(more.pairs.length === 1 && more.untouchedTarget.map((c) => c.id).join() === 't2,t3', 'extra target layers are left untouched')
const gaps = mapChannelsByOrder([ch('s1', 'C1'), ch('s2', 'C3')], [ch('t1', 'C2'), ch('t2', 'C4')])
assert(gaps.pairs.map((p) => `${p.source.id}>${p.target.id}`).join() === 's1>t1,s2>t2', 'mapping is by order, not by slot number')

// --- orientation path ------------------------------------------------------------------------------------------
for (let from = 0; from < 8; from++) {
  for (let to = 0; to < 8; to++) {
    const ops = opsBetween(from, to)
    assert(ops.reduce((state, op) => applyOrientationOp(state, op), from) === to, `opsBetween(${from}, ${to}) reaches the goal`)
    assert(ops.length <= 3, `shortest path stays short (${from}->${to}: ${ops.length})`)
  }
}
assert(opsBetween(3, 3).length === 0, 'no ops when equal')
assert(opsBetween(0, 1).join() === 'rotateCW' && opsBetween(0, 4).join() === 'flipH', 'single-step cases')
const swapped = opsBetween(0, 1).reduce((size, op) => sizeAfterOp(size.width, size.height, op), { width: 300, height: 200 })
assert(swapped.width === 200 && swapped.height === 300 && orientedSize(300, 200, 1).width === 200, 'a quarter turn swaps the oriented size')

// --- rev 189: resolution follows the scale (physical size preserved) ------------------------------------
{
  const pxPerUnit = { x: 4, y: 4, units: 'px_per_unit' as const, unitName: 'µm' }
  const unitPerPx = { x: 4, y: 4, units: 'unit_per_px' as const, unitName: 'µm' }
  assert(scaleResolution(pxPerUnit, 0.5).x === 2, 'a half-size grid has half the pixels per unit')
  assert(scaleResolution(unitPerPx, 0.5).x === 8, 'a half-size grid has twice the units per pixel')
  assert(scaleResolution(pxPerUnit, 1) === pxPerUnit && scaleResolution({ ...pxPerUnit, x: null, y: null }, 2).x === null, 'factor 1 and empty values pass through')
}

// --- rev 189: layer mapping, orphaned carriers -------------------------------------------------------------
{
  const crop = (id: string, group: string | null, orphaned: 0 | 1 = 0): SnapshotCrop => ({
    id, tool: 'rectangle', geometry: { x: 1, y: 1, width: 5, height: 5, rotationDeg: 0 }, name: '', entryName: id, proteinName: '', notes: '', replicateGroupId: null,
    isLoadingControl: 0, linkedLoadingControlId: null, expectedMwKda: null, linkedGroupId: group, tagIds: [], isLocked: 0, isOrphaned: orphaned
  })
  const layer = (id: string, slot: string, crops: SnapshotCrop[]): SnapshotImage => ({
    imageId: id, name: id, channelSlot: slot, channelLabel: slot, contentHash: 'h', pixelWidth: 100, pixelHeight: 100, orientation: 0,
    adjustments: { gamma: 1, contrast: 1, brightness: 1, inverted: false }, quantInverted: false, channelTitle: null, channelColor: null, channelTintOff: 1,
    resolution: null, tagNames: [], crops, hiddenOn: [], marks: [], regions: []
  })
  const targetLayer = (id: string, slot: string): TransferTargetImage => ({ id, channelSlot: slot, channelLabel: slot, pixelWidth: 100, pixelHeight: 100, orientation: 0, cropCount: 0, hasBackground: false, quantInverted: false, figureCellCount: 0 })
  const snap: EditSnapshot = {
    kind: 'set', sourceId: 'S', sourceName: 'S',
    images: [layer('s1', 'C1', [crop('a1', 'R1'), crop('o1', 'R3', 1)]), layer('s2', 'C2', [crop('a2', 'R1')]), layer('s3', 'C3', [crop('a3', 'R2')])]
  }
  const target: TransferTargetInfo = { kind: 'set', id: 'T', name: 'T', images: [targetLayer('t1', 'C1'), targetLayer('t2', 'C2')] }
  const defaults = defaultLayerMap(snap, target)
  assert(defaults.s1 === 't1' && defaults.s2 === 't2' && defaults.s3 === null, 'default mapping is channel order, extras Skip')
  assert(sanitiseLayerMap({ s1: 't1', s2: 't1', s3: 'nope' }, target).s2 === null && sanitiseLayerMap({ s1: 't1', s2: 't1', s3: 'nope' }, target).s3 === null, 'a duplicate target or unknown target becomes Skip')
  const plan = planTransfer(snap, target, { orientation: true })
  assert(plan.pairs.length === 2 && plan.skippedSource.map((i) => i.imageId).join() === 's3' && plan.untouchedTarget.length === 0, 'pairs follow the map; s3 skipped')
  const placed = planCropPlacements(snap, plan)
  const byId = new Map(placed.map((p) => [p.crop.id, p]))
  assert(byId.get('a1')!.target.id === 't1' && byId.get('a2')!.target.id === 't2' && !byId.get('a1')!.asOrphan, 'a region with mapped channels is pasted on them')
  assert(byId.get('o1')!.asOrphan && !byId.get('o1')!.becameOrphan && byId.get('o1')!.target.id === 't1', 'an orphaned carrier stays orphaned on its mapped layer')
  assert(byId.get('a3')!.asOrphan && byId.get('a3')!.becameOrphan && byId.get('a3')!.target.id === 't1', 'a region whose every channel is unmapped becomes ONE orphaned carrier on the host layer')
  assert(placed.length === 4, 'nothing is dropped silently')
  const partial = planCropPlacements(snap, planTransfer(snap, target, { orientation: true }, { s1: null, s2: 't2', s3: null }))
  assert(partial.filter((p) => p.regionKey === 'R1').length === 1 && partial.find((p) => p.regionKey === 'R1')!.target.id === 't2' && !partial.find((p) => p.regionKey === 'R1')!.asOrphan, 'a region with one mapped channel is pasted on that channel only')
  const swapped = planTransfer(snap, target, { orientation: true }, { s1: 't2', s2: 't1', s3: null })
  assert(swapped.pairs.map((p) => p.source.imageId + '>' + p.target.id).join() === 's1>t2,s2>t1', 'a dropdown override decides the layer')
  const imageSnap: EditSnapshot = { kind: 'image', sourceId: 'x', sourceName: 'x', images: [layer('x', 'C1', [crop('c1', 'G'), crop('c2', null, 1)])] }
  const imageTarget: TransferTargetInfo = { kind: 'image', id: 't1', name: 't1', images: [targetLayer('t1', 'C1')] }
  const imagePlaced = planCropPlacements(imageSnap, planTransfer(imageSnap, imageTarget, { orientation: true }))
  assert(imagePlaced.length === 2 && imagePlaced.find((p) => p.crop.id === 'c2')!.asOrphan && !imagePlaced.find((p) => p.crop.id === 'c1')!.asOrphan, 'an image bundle keeps each crop as it was, orphans staying orphans')
}

// --- §8.3.4.2: a figure cell's crop frame is placed like every other coordinate --------------------------------
{
  const frame = { leftEdgeCenter: { x: 300, y: 130 }, rightEdgeCenter: { x: 390, y: 130 } }
  const scaled = placeItems([frame], cropFrameAdapter, { mode: 'scale', source: { width: 400, height: 300 }, target: { width: 200, height: 150 } })
  assert(scaled.moved === 0 && scaled.items[0].leftEdgeCenter.x === 150 && scaled.items[0].rightEdgeCenter.x === 195 && scaled.items[0].leftEdgeCenter.y === 65, 'scale halves both frame points')
  const kept = placeItems([frame], cropFrameAdapter, { mode: 'keep', source: { width: 400, height: 300 }, target: { width: 200, height: 150 } })
  assert(kept.moved === 1 && kept.items[0].rightEdgeCenter.x === 200 && kept.items[0].rightEdgeCenter.x - kept.items[0].leftEdgeCenter.x === 90, 'keep: the frame is moved rigidly inside the image, its length unchanged')
  const inside = placeItems([{ leftEdgeCenter: { x: 10, y: 10 }, rightEdgeCenter: { x: 60, y: 10 } }], cropFrameAdapter, { mode: 'keep', source: { width: 400, height: 300 }, target: { width: 200, height: 150 } })
  assert(inside.moved === 0, 'an in-bounds frame is not moved')
}

console.log('verify-edit-transfer: all checks passed')
