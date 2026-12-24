// §8.3.4.1 — which source layer goes onto which target layer, what orientation / size the
// coordinates land in, and where every crop (including orphaned carriers) ends up. Shared by the
// paste dialog (renderer) and the paste itself (main), so the numbers the dialog shows are the
// numbers the paste uses.
import { mapChannelsByOrder, type ImageSize } from './editTransfer'
import type { EditSnapshot, PasteEditsItems, SnapshotCrop, SnapshotImage, TransferTargetImage, TransferTargetInfo } from './editTransferTypes'
import { opsBetween, sizeAfterOp, type OrientationOp } from './imageOrientation'

export interface TransferPair {
  source: SnapshotImage
  target: TransferTargetImage
  // Ticked Orientation and the two differ: the ops that bring the target to the source orientation.
  orientationChange: boolean
  ops: OrientationOp[]
  // The target's size in the space the pasted coordinates live in (after `ops`).
  targetSize: ImageSize
  sourceSize: ImageSize
}

export interface TransferPlan {
  pairs: TransferPair[]
  // Source layers with no target (mapped to Skip, or the target has fewer layers).
  skippedSource: SnapshotImage[]
  untouchedTarget: TransferTargetImage[]
  // Whether the snapshot kind fits the target kind (image -> image, set -> set).
  kindMatches: boolean
  // Where a region with no mapped channel is parked as an orphaned carrier: the first mapped layer,
  // else the target's first layer. Null only if the target has no layer at all.
  host: { target: TransferTargetImage; size: ImageSize } | null
}

export type LayerMap = Record<string, string | null>

// Channel order: first source layer -> first target layer, and so on; extras get null (Skip).
export function defaultLayerMap(snapshot: EditSnapshot, target: TransferTargetInfo): LayerMap {
  const map: LayerMap = {}
  for (const image of snapshot.images) map[image.imageId] = null
  if (snapshot.kind !== 'set' || target.kind !== 'set') return map
  const mapping = mapChannelsByOrder(
    snapshot.images.map((image) => ({ id: image.imageId, slot: image.channelSlot, label: image.channelLabel })),
    target.images.map((image) => ({ id: image.id, slot: image.channelSlot, label: image.channelLabel }))
  )
  for (const pair of mapping.pairs) map[pair.source.id] = pair.target.id
  return map
}

// Two source layers may not map to the same target layer: a later duplicate is treated as Skip (the
// dialog prevents the choice; this keeps a hand-built request safe too).
export function sanitiseLayerMap(map: LayerMap, target: TransferTargetInfo): LayerMap {
  const valid = new Set(target.images.map((image) => image.id))
  const used = new Set<string>()
  const result: LayerMap = {}
  for (const [source, targetId] of Object.entries(map)) {
    if (targetId !== null && valid.has(targetId) && !used.has(targetId)) {
      used.add(targetId)
      result[source] = targetId
    } else result[source] = null
  }
  return result
}

export function planTransfer(snapshot: EditSnapshot, target: TransferTargetInfo, items: Pick<PasteEditsItems, 'orientation'>, layerMap?: LayerMap): TransferPlan {
  const kindMatches = (snapshot.kind === 'image') === (target.kind === 'image')
  if (!kindMatches) return { pairs: [], skippedSource: [], untouchedTarget: [], kindMatches, host: null }
  const rawPairs: Array<{ source: SnapshotImage; target: TransferTargetImage }> = []
  const skippedSource: SnapshotImage[] = []
  let untouchedTarget: TransferTargetImage[] = []
  if (snapshot.kind === 'image') {
    rawPairs.push({ source: snapshot.images[0], target: target.images[0] })
  } else {
    const map = sanitiseLayerMap(layerMap ?? defaultLayerMap(snapshot, target), target)
    const targetById = new Map(target.images.map((image) => [image.id, image]))
    for (const image of snapshot.images) {
      const targetId = map[image.imageId] ?? null
      const mapped = targetId !== null ? targetById.get(targetId) : undefined
      if (mapped) rawPairs.push({ source: image, target: mapped })
      else skippedSource.push(image)
    }
    const usedTargets = new Set(rawPairs.map((pair) => pair.target.id))
    untouchedTarget = target.images.filter((image) => !usedTargets.has(image.id))
  }
  const pairs = rawPairs.map((pair): TransferPair => {
    const orientationChange = items.orientation && pair.target.orientation !== pair.source.orientation
    const ops = orientationChange ? opsBetween(pair.target.orientation, pair.source.orientation) : []
    let targetSize: ImageSize = { width: pair.target.pixelWidth, height: pair.target.pixelHeight }
    for (const op of ops) targetSize = sizeAfterOp(targetSize.width, targetSize.height, op)
    return { ...pair, orientationChange, ops, targetSize, sourceSize: { width: pair.source.pixelWidth, height: pair.source.pixelHeight } }
  })
  const hostPair = pairs[0]
  const hostTarget = hostPair?.target ?? target.images[0]
  const host = hostTarget ? { target: hostTarget, size: hostPair ? hostPair.targetSize : { width: hostTarget.pixelWidth, height: hostTarget.pixelHeight } } : null
  return { pairs, skippedSource, untouchedTarget, kindMatches, host }
}

// --- crops (rev 189) -------------------------------------------------------------------------------
export interface CropPlacement {
  crop: SnapshotCrop
  source: SnapshotImage
  target: TransferTargetImage
  // The sizes the coordinates are placed between (source layer -> target layer, post-orientation).
  sourceSize: ImageSize
  targetSize: ImageSize
  // Pasted as an orphaned carrier (§8.5): it was one already, or it lost every channel (`becameOrphan`).
  asOrphan: boolean
  becameOrphan: boolean
  // Spec §8.3.4.1 rev 192: a copied orphaned carrier pasted onto a NON-set image is applied as an ordinary
  // visible crop (asOrphan false) because a lone image has no channels to re-apply it to.
  orphanApplied: boolean
  // One name / linked-group id per source region.
  regionKey: string
}

// Nothing is dropped silently. In a set, a region (all crops sharing a linked_group_id) with at least
// one mapped channel is pasted on its mapped channels only; a region whose every channel is Skip / has
// no target becomes ONE orphaned carrier on `plan.host`. Orphaned carriers already in the source go to
// their layer's target (or the host when that layer is unmapped). In an image bundle each crop is its
// own region and lands on the one target image, orphans staying orphans.
export function planCropPlacements(snapshot: EditSnapshot, plan: TransferPlan): CropPlacement[] {
  const placements: CropPlacement[] = []
  const pairBySource = new Map(plan.pairs.map((pair) => [pair.source.imageId, pair]))
  const place = (crop: SnapshotCrop, source: SnapshotImage, pair: TransferPair | undefined, regionKey: string, becameOrphan: boolean): void => {
    const sizeOnly = { width: source.pixelWidth, height: source.pixelHeight }
    if (pair) {
      placements.push({ crop, source, target: pair.target, sourceSize: pair.sourceSize, targetSize: pair.targetSize, asOrphan: crop.isOrphaned === 1 || becameOrphan, becameOrphan, orphanApplied: false, regionKey })
    } else if (plan.host) {
      placements.push({ crop, source, target: plan.host.target, sourceSize: sizeOnly, targetSize: plan.host.size, asOrphan: true, becameOrphan, orphanApplied: false, regionKey })
    }
  }

  if (snapshot.kind === 'image') {
    const pair = plan.pairs[0]
    for (const crop of snapshot.images[0]?.crops ?? []) place(crop, snapshot.images[0], pair, crop.id, false)
    // Lone target image (no channel slot): orphaned carriers become ordinary visible crops (rev 192).
    for (const placement of placements) {
      if (placement.asOrphan && placement.target.channelSlot === null) {
        placement.asOrphan = false
        placement.orphanApplied = true
      }
    }
    return placements
  }

  const regions = new Map<string, Array<{ crop: SnapshotCrop; source: SnapshotImage }>>()
  for (const image of snapshot.images) {
    for (const crop of image.crops) {
      const key = crop.linkedGroupId ?? `solo:${crop.id}`
      const list = regions.get(key) ?? []
      list.push({ crop, source: image })
      regions.set(key, list)
    }
  }
  for (const [key, rows] of regions) {
    const mappedApplied = rows.filter((row) => row.crop.isOrphaned === 0 && pairBySource.has(row.source.imageId))
    if (mappedApplied.length > 0) {
      for (const row of mappedApplied) place(row.crop, row.source, pairBySource.get(row.source.imageId), key, false)
      continue
    }
    const mappedCarriers = rows.filter((row) => row.crop.isOrphaned === 1 && pairBySource.has(row.source.imageId))
    if (mappedCarriers.length > 0) {
      for (const row of mappedCarriers) place(row.crop, row.source, pairBySource.get(row.source.imageId), key, false)
      continue
    }
    // Every channel of this region lacks a target: park one orphaned carrier (prefer a real carrier).
    const keeper = rows.find((row) => row.crop.isOrphaned === 1) ?? rows[0]
    place(keeper.crop, keeper.source, undefined, key, keeper.crop.isOrphaned === 0)
  }
  return placements
}
