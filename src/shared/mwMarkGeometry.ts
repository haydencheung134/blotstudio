import { rotate, toRectangleShape } from './cropGeometry'
import type { MwUnit } from './mwUnits'
import type { AnnotationGeometry, AnnotationTool, Point, RectangleGeometry, RectilinearCropGeometry } from './annotationTypes'

// MW marks now live OUTSIDE their associated crop, next to its left or right edge, at whatever
// perpendicular height ("band level") corresponds to the ladder band being marked — a deliberate
// UI-instructed redesign (not spec-grounded) superseding the original "mark placed inside the
// crop" model. A mark's paired crop, side, and placement validity are all recomputed fresh from
// current geometry every time this is called — never stored — the same "derived, not persisted"
// convention this codebase already uses for connectivity elsewhere.

export interface MwMarkCropCandidate {
  id: string
  tool: AnnotationTool
  geometry: AnnotationGeometry
}

export type MwMarkSide = 'left' | 'right'

export interface MwMarkInput {
  id: string
  position: Point
}

export interface MwMarkLayoutItem {
  markId: string
  cropId: string | null // which crop (if any) this mark is paired with — used to group siblings for repel/drag-clamping
  side: MwMarkSide
  valid: boolean
  rotationDeg: number // the paired crop's current rotation; 0 if no crop is nearby at all
  dotWorld: Point
  edgeWorld: Point | null // the point on the crop's edge the dot connects to; null if no crop
  attachedEdgeWorlds: Point[] // faint explicit-attachment connectors; empty for nearest-crop fallback
  bubbleWorld: Point // repel-adjusted anchor for the value bubble
}

// Fixed screen-space constants, converted to world/source units via /renderScale wherever used —
// same convention as every other fixed-screen-size element in this codebase (handles, gaps, etc.)
const BUBBLE_GAP_PX = 10
// approx rendered bubble height + a small buffer — exported so MwValueBubble's own manual-drag
// clamping uses the exact same minimum spacing as this module's repel pass.
export const BUBBLE_SPACING_PX = 25

function toRectShape(tool: AnnotationTool, geometry: AnnotationGeometry): RectangleGeometry {
  return tool === 'rectangle' ? (geometry as RectangleGeometry) : toRectangleShape(geometry as RectilinearCropGeometry)
}

// Distance from a point to a rectangle's boundary, 0 if the point is inside — used only to pick
// the NEAREST crop a mark should pair with; the actual side/validity/edge math below re-derives
// the mark's position in that crop's own local frame independently.
function distanceToRect(point: Point, rect: RectangleGeometry): number {
  const cx = rect.x + rect.width / 2
  const cy = rect.y + rect.height / 2
  const rad = (rect.rotationDeg * Math.PI) / 180
  const local = rotate({ x: point.x - cx, y: point.y - cy }, -rad)
  const dx = Math.max(Math.abs(local.x) - rect.width / 2, 0)
  const dy = Math.max(Math.abs(local.y) - rect.height / 2, 0)
  return Math.hypot(dx, dy)
}

// Exported for §8.4.1's `marksForCropSide` (figurePanelRepository.ts's resolveBoundAnnotation,
// via this module) — the figure-cell rendering path reuses this SAME per-mark resolution rather
// than reimplementing nearest-crop/side/validity math a second time, so what a user sees while
// placing marks on the Upload-and-Label canvas always matches what a bound figure cell renders.
export interface ResolvedMark {
  id: string
  position: Point
  cropId: string | null
  side: MwMarkSide
  valid: boolean
  rad: number
  cx: number
  cy: number
  halfLength: number
  halfThickness: number
  localX: number
  localY: number
}

// Local frame convention here matches rectangleCorners()/toRectangleShape() exactly: origin at
// the crop's own centre, local +x along its length axis (width, leftPoint->rightPoint direction),
// local +y along its perpendicular thickness axis (height/halfWidth*2 direction) — the same axes
// markFrac() (§5.3) already uses, just no longer requiring localX to fall within the crop's
// length at all (marks are now placed OUTSIDE that range by design).
export function resolveOne(mark: MwMarkInput, crops: MwMarkCropCandidate[], attachedCropIds: readonly string[] = []): ResolvedMark {
  const explicitCrops = attachedCropIds.length > 0 ? crops.filter((crop) => attachedCropIds.includes(crop.id)) : crops
  if (explicitCrops.length === 0) {
    // FX-4 (Prompt 341): without a crop the label stands left of its dot. Only Prepare draws such marks: a figure takes the marks of a crop (marksForCropSide)
    return { id: mark.id, position: mark.position, cropId: null, side: 'left', valid: false, rad: 0, cx: 0, cy: 0, halfLength: 0, halfThickness: 0, localX: 0, localY: 0 }
  }
  let best: { crop: MwMarkCropCandidate; rect: RectangleGeometry; dist: number } | null = null
  for (const crop of explicitCrops) {
    const rect = toRectShape(crop.tool, crop.geometry)
    const dist = distanceToRect(mark.position, rect)
    if (!best || dist < best.dist) best = { crop, rect, dist }
  }
  const { crop, rect } = best!
  const cx = rect.x + rect.width / 2
  const cy = rect.y + rect.height / 2
  const rad = (rect.rotationDeg * Math.PI) / 180
  const local = rotate({ x: mark.position.x - cx, y: mark.position.y - cy }, -rad)
  const halfLength = rect.width / 2
  const halfThickness = rect.height / 2
  const side: MwMarkSide = local.x <= 0 ? 'left' : 'right'
  const valid = attachedCropIds.length > 0
    ? explicitCrops.every((attachedCrop) => {
        const attachedRect = toRectShape(attachedCrop.tool, attachedCrop.geometry)
        const attachedLocal = rotate({ x: mark.position.x - (attachedRect.x + attachedRect.width / 2), y: mark.position.y - (attachedRect.y + attachedRect.height / 2) }, (-attachedRect.rotationDeg * Math.PI) / 180)
        return Math.abs(attachedLocal.y) <= attachedRect.height / 2
      })
    : Math.abs(local.y) <= halfThickness
  return { id: mark.id, position: mark.position, cropId: crop.id, side, valid, rad, cx, cy, halfLength, halfThickness, localX: local.x, localY: local.y }
}

// Computes the full render/hit-test layout for every mark: which crop (if any) it's paired with,
// which side, whether its "band height" (perpendicular position) actually falls within that
// crop's thickness, the point on the crop's edge its line connects to, and the repel-adjusted
// bubble anchor. Called fresh on every render pass by both the canvas draw effect (with
// live-dragged crop geometry) and the interaction hook's hit-testing (with committed geometry).
//
// `labelOffsets`: each mark's LOCAL (crop-frame) offset from its auto-computed bubble position —
// the persisted manual-drag offset (mw_marks.label_offset_x/y), or a live in-progress drag
// override for whichever one mark is currently being dragged. Applied BEFORE repel, so a
// manually-positioned bubble still participates in collision avoidance with its neighbours.
export function computeMwMarkLayout(
  marks: MwMarkInput[],
  crops: MwMarkCropCandidate[],
  renderScale: number,
  labelOffsets: Map<string, Point> = new Map(),
  attachments: Map<string, string[]> = new Map()
): MwMarkLayoutItem[] {
  const resolved = marks.map((m) => resolveOne(m, crops, attachments.get(m.id)))

  // Group by (crop, side): bubbles stacked along the same edge of the same crop are the ones
  // that can visually collide, so repel is scoped per group.
  const groups = new Map<string, ResolvedMark[]>()
  for (const r of resolved) {
    const key = `${r.cropId ?? 'none'}:${r.side}`
    const arr = groups.get(key)
    if (arr) arr.push(r)
    else groups.set(key, [r])
  }

  // Sequential-relaxation declutter along the crop's own perpendicular (band-height) axis: sort
  // by preferred height (natural + manual offset), then push each subsequent bubble down only as
  // far as needed to clear the previous one — never further than necessary.
  const spacingLocal = BUBBLE_SPACING_PX / renderScale
  const preferredLocalY = (r: ResolvedMark): number => r.localY + (labelOffsets.get(r.id)?.y ?? 0)
  const adjustedLocalY = new Map<string, number>()
  for (const group of groups.values()) {
    const sorted = [...group].sort((a, b) => preferredLocalY(a) - preferredLocalY(b))
    let minNext = -Infinity
    for (const r of sorted) {
      const y = Math.max(preferredLocalY(r), minNext)
      adjustedLocalY.set(r.id, y)
      minNext = y + spacingLocal
    }
  }

  const gapLocal = BUBBLE_GAP_PX / renderScale

  return resolved.map((r) => {
    const rotationDeg = (r.rad * 180) / Math.PI
    const offset = labelOffsets.get(r.id)

    if (r.cropId === null) {
      const dir = r.side === 'left' ? -1 : 1
      const bubbleWorld = { x: r.position.x + dir * gapLocal + (offset?.x ?? 0), y: r.position.y + (offset?.y ?? 0) }
      return { markId: r.id, cropId: null, side: r.side, valid: false, rotationDeg: 0, dotWorld: r.position, edgeWorld: null, attachedEdgeWorlds: [], bubbleWorld }
    }

    const edgeLocalX = r.side === 'left' ? -r.halfLength : r.halfLength
    const edgeWorldDelta = rotate({ x: edgeLocalX, y: r.localY }, r.rad)
    const edgeWorld = { x: r.cx + edgeWorldDelta.x, y: r.cy + edgeWorldDelta.y }

    const bubbleLocalX = (r.side === 'left' ? r.localX - gapLocal : r.localX + gapLocal) + (offset?.x ?? 0)
    const bubbleLocalY = adjustedLocalY.get(r.id) ?? preferredLocalY(r)
    const bubbleWorldDelta = rotate({ x: bubbleLocalX, y: bubbleLocalY }, r.rad)
    const bubbleWorld = { x: r.cx + bubbleWorldDelta.x, y: r.cy + bubbleWorldDelta.y }

    const attachedEdgeWorlds = (attachments.get(r.id) ?? []).flatMap((cropId) => {
      const attached = crops.find((crop) => crop.id === cropId)
      if (!attached) return []
      const attachedRect = toRectShape(attached.tool, attached.geometry)
      const attachedRad = (attachedRect.rotationDeg * Math.PI) / 180
      const attachedLocal = rotate({ x: r.position.x - (attachedRect.x + attachedRect.width / 2), y: r.position.y - (attachedRect.y + attachedRect.height / 2) }, -attachedRad)
      const edgeX = attachedLocal.x <= 0 ? -attachedRect.width / 2 : attachedRect.width / 2
      const delta = rotate({ x: edgeX, y: attachedLocal.y }, attachedRad)
      return [{ x: attachedRect.x + attachedRect.width / 2 + delta.x, y: attachedRect.y + attachedRect.height / 2 + delta.y }]
    })
    return { markId: r.id, cropId: r.cropId, side: r.side, valid: r.valid, rotationDeg, dotWorld: r.position, edgeWorld: attachedEdgeWorlds.length > 0 ? null : edgeWorld, attachedEdgeWorlds, bubbleWorld }
  })
}

// §8.4.1 — a mark, carrying its own value (and its unit) alongside the plain {id, position} `resolveOne`
// needs. `marksForCropSide`'s pure-function shape (no DB access) mirrors this whole module's
// existing design — the caller (figurePanelRepository.ts's resolveBoundAnnotation) is the one
// that actually reads mw_marks.value_kda from SQLite; this module only ever receives already-
// fetched rows, same as computeMwMarkLayout's own MwMarkInput[] parameter.
export interface MwMarkWithValue extends MwMarkInput {
  valueKda: number | null
  unit: MwUnit
}

export interface CropSideMarkMatch {
  markId: string
  valueKda: number | null
  unit: MwUnit
  frac: number // 0..1 across the paired crop's thickness — same convention §5.3's markFrac() used
}

// §8.4.1's `marksForCropSide` — of every mark visible to a bound cell's referenced annotation,
// which ones does the CURRENT nearest-crop-pairing model (§8.4, same `resolveOne` above) actually
// pair with THIS specific crop, on THIS specific side, validly. Deliberately narrower than
// `computeMwMarkLayout`: a figure cell has no draggable bubbles, so no repel/label-offset pass is
// needed here, just the underlying per-mark resolution plus a filter.
export function marksForCropSide(marks: MwMarkWithValue[], crops: MwMarkCropCandidate[], targetCropId: string, targetSide: MwMarkSide): CropSideMarkMatch[] {
  const markById = new Map(marks.map((m) => [m.id, m]))
  const resolved = marks.map((m) => resolveOne(m, crops))
  const matches = resolved
    .filter((r) => r.cropId === targetCropId && r.side === targetSide && r.valid)
    .map((r) => ({
      markId: r.id,
      valueKda: markById.get(r.id)?.valueKda ?? null,
      unit: markById.get(r.id)?.unit ?? 'kDa',
      frac: (r.localY + r.halfThickness) / (2 * r.halfThickness) // [-halfThickness, +halfThickness] -> [0, 1]
    }))
  return matches.sort((a, b) => a.frac - b.frac)
}
