// §8.3.4.1 — the pure placement / naming / channel-mapping logic of "Paste all edits", kept general
// (a transform over image-space coordinates, not tied to annotations) because §8.3.4.2's Replace
// image reuses it for every coordinate tied to an image. No DB, no DOM.
import type { AnnotationGeometry, AnnotationTool } from './annotationTypes'
import { clampToImageBounds, scaleAnnotationGeometry } from './cropGeometry'
import type { CropFrame } from './figureCellFrame'

export interface ImageSize {
  width: number
  height: number
}

export type PlacementMode = 'keep' | 'scale'

// `source` / `target` are the sizes of the two images in the space the coordinates live in (oriented
// space, §8.7.1) — for the target, after any orientation change the paste itself makes.
export interface Placement {
  mode: PlacementMode
  source: ImageSize
  target: ImageSize
}

// Scaling is offered only when the aspect ratios differ by at most 2% (a resample of one scene).
export const ASPECT_TOLERANCE = 0.02

export function sameSize(a: ImageSize, b: ImageSize): boolean {
  return a.width === b.width && a.height === b.height
}

// Relative difference of width/height between the two images.
export function aspectDifference(a: ImageSize, b: ImageSize): number {
  if (a.width <= 0 || a.height <= 0 || b.width <= 0 || b.height <= 0) return Infinity
  const ra = a.width / a.height
  const rb = b.width / b.height
  return Math.abs(ra - rb) / Math.max(ra, rb)
}

export function canScalePositions(source: ImageSize, target: ImageSize): boolean {
  return !sameSize(source, target) && aspectDifference(source, target) <= ASPECT_TOLERANCE
}

// s = target long edge / source long edge: one uniform factor, never per axis.
export function uniformScaleFactor(source: ImageSize, target: ImageSize): number {
  return Math.max(target.width, target.height) / Math.max(source.width, source.height)
}

export function effectiveScale(placement: Placement): number {
  return placement.mode === 'scale' && canScalePositions(placement.source, placement.target) ? uniformScaleFactor(placement.source, placement.target) : 1
}

// --- generic placement over any kind of image-space item ------------------------------------------
export interface PlaceableAdapter<T> {
  // Multiplies every coordinate AND every size by the uniform factor.
  scale(item: T, factor: number): T
  // Translation-only clamp so the item stays inside the image (never resizes).
  clamp(item: T, size: ImageSize): T
}

function nearlyEqual(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 1e-6
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)])
    for (const key of keys) {
      if (!nearlyEqual((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key])) return false
    }
    return true
  }
  return a === b
}

// Scale (if the placement asks and is allowed), then clamp. `moved` counts the items the clamp had
// to move — the number the dialog reports (`3 crops would be moved to stay inside the image`).
export function placeItems<T>(items: readonly T[], adapter: PlaceableAdapter<T>, placement: Placement): { items: T[]; moved: number } {
  const factor = effectiveScale(placement)
  let moved = 0
  const placed = items.map((item) => {
    const scaled = factor === 1 ? item : adapter.scale(item, factor)
    const clamped = adapter.clamp(scaled, placement.target)
    if (!nearlyEqual(scaled, clamped)) moved += 1
    return clamped
  })
  return { items: placed, moved }
}

// Crop / region geometry (all three tools).
export function geometryAdapter(tool: AnnotationTool): PlaceableAdapter<AnnotationGeometry> {
  return {
    scale: (geometry, factor) => scaleAnnotationGeometry(tool, geometry, factor, factor),
    clamp: (geometry, size) => clampToImageBounds(tool, geometry, size.width, size.height)
  }
}

// An MW mark: its position, and its label offset (a vector from the mark, scaled but never clamped).
export interface MwMarkCoords {
  x: number
  y: number
  labelOffsetX: number
  labelOffsetY: number
}

export const mwMarkAdapter: PlaceableAdapter<MwMarkCoords> = {
  scale: (mark, factor) => ({ x: mark.x * factor, y: mark.y * factor, labelOffsetX: mark.labelOffsetX * factor, labelOffsetY: mark.labelOffsetY * factor }),
  clamp: (mark, size) => ({ ...mark, x: Math.min(size.width, Math.max(0, mark.x)), y: Math.min(size.height, Math.max(0, mark.y)) })
}

// §8.3.4.2 — a figure cell's crop frame (two points in source pixels). Scaled like everything else;
// the clamp moves the whole frame rigidly (never reshapes it) so both points end up inside the image
// when they fit.
export const cropFrameAdapter: PlaceableAdapter<CropFrame> = {
  scale: (frame, factor) => ({
    leftEdgeCenter: { x: frame.leftEdgeCenter.x * factor, y: frame.leftEdgeCenter.y * factor },
    rightEdgeCenter: { x: frame.rightEdgeCenter.x * factor, y: frame.rightEdgeCenter.y * factor }
  }),
  clamp: (frame, size) => {
    const xs = [frame.leftEdgeCenter.x, frame.rightEdgeCenter.x]
    const ys = [frame.leftEdgeCenter.y, frame.rightEdgeCenter.y]
    let dx = 0
    let dy = 0
    if (Math.min(...xs) < 0) dx = -Math.min(...xs)
    if (Math.max(...xs) > size.width) dx = Math.min(dx, size.width - Math.max(...xs))
    if (Math.min(...ys) < 0) dy = -Math.min(...ys)
    if (Math.max(...ys) > size.height) dy = Math.min(dy, size.height - Math.max(...ys))
    if (dx === 0 && dy === 0) return frame
    return {
      leftEdgeCenter: { x: frame.leftEdgeCenter.x + dx, y: frame.leftEdgeCenter.y + dy },
      rightEdgeCenter: { x: frame.rightEdgeCenter.x + dx, y: frame.rightEdgeCenter.y + dy }
    }
  }
}

// --- entry names ----------------------------------------------------------------------------------
// An auto `Untitled …` placeholder (or an empty name) is copied unchanged.
export function isUnchangedEntryName(name: string): boolean {
  return name.trim() === '' || /^untitled\b/i.test(name.trim())
}

export function stripCopySuffix(name: string): string {
  return name.replace(/\s*\(\d+\)\s*$/, '')
}

// `base (n)`: strip an existing trailing ` (k)` first (`p53 (1)` copied again is `p53 (2)`, never
// `p53 (1) (1)`), then take the lowest n whose name is free, case-insensitively. `taken` holds the
// lower-cased names already used anywhere in the library; the chosen name is added to it so later
// names in the same paste see it.
export function uniqueEntryName(name: string, taken: Set<string>): string {
  if (isUnchangedEntryName(name)) return name
  const base = stripCopySuffix(name.trim())
  let n = 1
  while (taken.has(`${base} (${n})`.toLowerCase())) n += 1
  const chosen = `${base} (${n})`
  taken.add(chosen.toLowerCase())
  return chosen
}

// --- image sets: channel order mapping ------------------------------------------------------------
export interface ChannelRef {
  id: string
  // 'C1'..'Cn' (up to C8), or null for a member without a channel slot (ordered last).
  slot: string | null
  label: string
}

export function sortChannels<T extends ChannelRef>(channels: readonly T[]): T[] {
  const order = (channel: ChannelRef): number => (channel.slot === null ? Number.MAX_SAFE_INTEGER : Number(channel.slot.slice(1)))
  return [...channels].sort((a, b) => order(a) - order(b) || a.id.localeCompare(b.id))
}

export interface ChannelMapping<T extends ChannelRef, U extends ChannelRef> {
  pairs: Array<{ source: T; target: U }>
  // Source layers with no target counterpart: listed in the dialog and skipped.
  skippedSource: T[]
  // Extra target layers: left untouched.
  untouchedTarget: U[]
}

// First layer to first layer, second to second, ...
export function mapChannelsByOrder<T extends ChannelRef, U extends ChannelRef>(source: readonly T[], target: readonly U[]): ChannelMapping<T, U> {
  const sortedSource = sortChannels(source)
  const sortedTarget = sortChannels(target)
  const count = Math.min(sortedSource.length, sortedTarget.length)
  return {
    pairs: Array.from({ length: count }, (_, index) => ({ source: sortedSource[index], target: sortedTarget[index] })),
    skippedSource: sortedSource.slice(count),
    untouchedTarget: sortedTarget.slice(count)
  }
}

// --- dialog preview ------------------------------------------------------------------------------
export interface PlacementPreviewInput {
  crops: ReadonlyArray<{ tool: AnnotationTool; geometry: AnnotationGeometry }>
  marks: readonly MwMarkCoords[]
  regions: ReadonlyArray<{ tool: AnnotationTool; geometry: AnnotationGeometry }>
}

// How many crops / marks / regions the clamp would move under `placement` (the same placeItems the
// paste itself uses, so the dialog's count is exactly what the paste does).
export function previewClampMoves(input: PlacementPreviewInput, placement: Placement): { crops: number; marks: number; regions: number } {
  const count = (list: ReadonlyArray<{ tool: AnnotationTool; geometry: AnnotationGeometry }>): number =>
    list.reduce((total, item) => total + placeItems([item.geometry], geometryAdapter(item.tool), placement).moved, 0)
  return { crops: count(input.crops), marks: placeItems(input.marks, mwMarkAdapter, placement).moved, regions: count(input.regions) }
}

// --- resolution (rev 189) ---------------------------------------------------------------------------
export interface ResolutionValues {
  x: number | null
  y: number | null
  units: 'px_per_unit' | 'unit_per_px' | null
  unitName: string | null
}

// The same scene on a pixel grid scaled by s keeps its physical size only if the resolution follows:
// pixels per unit shrink by s (x s), units per pixel grow by s (÷ s). (The spec text says "divide the
// px-per-unit values by s"; that would change the physical size for px/unit, so this is the physical rule.)
export function scaleResolution(resolution: ResolutionValues, factor: number): ResolutionValues {
  if (factor === 1 || factor <= 0) return resolution
  const apply = (value: number | null): number | null => {
    if (value === null) return null
    return resolution.units === 'unit_per_px' ? value / factor : value * factor
  }
  return { ...resolution, x: apply(resolution.x), y: apply(resolution.y) }
}
