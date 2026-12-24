// §8.9.14 — copying and pasting SEVERAL quantification regions: the pure rules (no React, no DB).
//   - the copy keeps the regions in the SOURCE's Entry-number order (a Background has no Entry number, so it goes last);
//   - the paste moves the whole group by ONE offset, so the regions keep their relative layout, then (translation only) shifts the
//     whole group back inside the image if it would stick out — for one region exactly what §8.9.9 always did;
//   - the pasted regions take the next consecutive Entry numbers in that order (the database assigns them; nextEntryNumbers shows the rule).
import type { AnnotationGeometry, AnnotationTool, Point } from './annotationTypes'
import { computeBoundingBox, translateGeometry } from './cropGeometry'

export interface ClipRegion {
  sourceTool: AnnotationTool
  geometry: AnnotationGeometry
  // The source's Entry number; null for a Background (it is pasted as a Signal region, after the numbered ones).
  entryNumber: number | null
}

export function orderForClipboard<T extends { entryNumber: number | null }>(regions: readonly T[]): T[] {
  return [...regions].sort((a, b) => (a.entryNumber ?? Number.MAX_SAFE_INTEGER) - (b.entryNumber ?? Number.MAX_SAFE_INTEGER))
}

// The Entry numbers `count` pasted Signal regions receive on a channel that already has `existingSignalCount` Signal regions (dense, 1..N).
export function nextEntryNumbers(existingSignalCount: number, count: number): number[] {
  return Array.from({ length: count }, (_, i) => existingSignalCount + 1 + i)
}

export type PastePlacement = { kind: 'offset'; offset: number } | { kind: 'center'; point: Point }

function unionBox(regions: readonly ClipRegion[]): { minX: number; maxX: number; minY: number; maxY: number } {
  const boxes = regions.map((r) => computeBoundingBox(r.sourceTool, r.geometry))
  return {
    minX: Math.min(...boxes.map((b) => b.minX)),
    maxX: Math.max(...boxes.map((b) => b.maxX)),
    minY: Math.min(...boxes.map((b) => b.minY)),
    maxY: Math.max(...boxes.map((b) => b.maxY))
  }
}

// The pasted shapes, in the clipboard's order. Placement 'offset' (Ctrl/Cmd+V cascade) moves the group by (offset, offset); 'center'
// centres the group's bounding box on a point.
export function planGroupPaste(regions: readonly ClipRegion[], placement: PastePlacement, imageWidth: number, imageHeight: number): Array<{ tool: AnnotationTool; geometry: AnnotationGeometry }> {
  if (regions.length === 0) return []
  const box = unionBox(regions)
  let dx = placement.kind === 'offset' ? placement.offset : placement.point.x - (box.minX + box.maxX) / 2
  let dy = placement.kind === 'offset' ? placement.offset : placement.point.y - (box.minY + box.maxY) / 2
  // Translation-only clamp of the WHOLE group (the same rule clampToImageBounds applies to one shape), never a resize.
  const minX = box.minX + dx
  const maxX = box.maxX + dx
  const minY = box.minY + dy
  const maxY = box.maxY + dy
  let cx = 0
  let cy = 0
  if (minX < 0) cx = -minX
  if (maxX > imageWidth) cx = Math.min(cx, imageWidth - maxX)
  if (minY < 0) cy = -minY
  if (maxY > imageHeight) cy = Math.min(cy, imageHeight - maxY)
  dx += cx
  dy += cy
  return regions.map((r) => ({ tool: r.sourceTool, geometry: translateGeometry(r.sourceTool, r.geometry, { x: dx, y: dy }) }))
}
