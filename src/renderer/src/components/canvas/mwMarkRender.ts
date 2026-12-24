import { sourceToLocal } from '../../../../shared/coordinates'
import type { Point } from '../../../../shared/annotationTypes'
import type { MwMarkLayoutItem } from '../../../../shared/mwMarkGeometry'

// Canvas-drawn portion of an MW mark: the dot and the two connector lines (dot->crop-edge,
// dot->bubble). The bubble itself is a real DOM element (MwValueBubble.tsx) — this module only
// draws what Canvas 2D can render and hit-tests the parts that aren't already a DOM element.

export const MW_TICK_RADIUS_PX = 4 // screen-space fixed
const MW_TICK_HIT_RADIUS_PX = 8 // generous hit region, same convention as the resize handles (§8.3.2)
const MW_LINE_HIT_WIDTH_PX = 6

const MW_VALID_COLOR = '#16a34a' // --bs-export, §3.3
const MW_INVALID_COLOR = '#dc2626' // this app's existing danger/delete token

// §3.3's primary blue — same token this app's other selection/handle affordances already use
// (resize handles, §8.3.2). Distinct from MwValueBubble's own amber "engaged" (selected-for-
// delete/focused-for-typing) treatment: this ring is the marquee's own "you're in the current
// selection" signal, shown for every mark in selectedIds regardless of set size, so a 2+-member
// marquee selection has a visible indication even though none of them individually count as
// "engaged" (that concept stays single-mark-only, per §8.4's own note).
const MW_SELECTION_RING_COLOR = '#2563eb'
const MW_SELECTION_RING_RADIUS_PX = MW_TICK_RADIUS_PX + 3

export function drawMwMarks(ctx: CanvasRenderingContext2D, renderScale: number, items: MwMarkLayoutItem[], selectedIds: ReadonlySet<string>): void {
  ctx.save()
  for (const item of items) {
    const color = item.valid ? MW_VALID_COLOR : MW_INVALID_COLOR
    const dotLocal = sourceToLocal(item.dotWorld, renderScale)
    const bubbleLocal = sourceToLocal(item.bubbleWorld, renderScale)

    ctx.strokeStyle = color
    ctx.lineWidth = 1
    if (item.edgeWorld) {
      const edgeLocal = sourceToLocal(item.edgeWorld, renderScale)
      ctx.beginPath()
      ctx.moveTo(dotLocal.x, dotLocal.y)
      ctx.lineTo(edgeLocal.x, edgeLocal.y)
      ctx.stroke()
    }
    if (item.attachedEdgeWorlds.length > 0) {
      ctx.save()
      ctx.globalAlpha = 0.4
      for (const attachedEdgeWorld of item.attachedEdgeWorlds) {
        const edgeLocal = sourceToLocal(attachedEdgeWorld, renderScale)
        ctx.beginPath()
        ctx.moveTo(dotLocal.x, dotLocal.y)
        ctx.lineTo(edgeLocal.x, edgeLocal.y)
        ctx.stroke()
      }
      ctx.restore()
    }
    ctx.beginPath()
    ctx.moveTo(dotLocal.x, dotLocal.y)
    ctx.lineTo(bubbleLocal.x, bubbleLocal.y)
    ctx.stroke()

    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(dotLocal.x, dotLocal.y, MW_TICK_RADIUS_PX, 0, Math.PI * 2)
    ctx.fill()

    if (selectedIds.has(item.markId)) {
      ctx.strokeStyle = MW_SELECTION_RING_COLOR
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.arc(dotLocal.x, dotLocal.y, MW_SELECTION_RING_RADIUS_PX, 0, Math.PI * 2)
      ctx.stroke()
    }
  }
  ctx.restore()
}

function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lenSq = dx * dx + dy * dy
  if (lenSq === 0) return Math.hypot(p.x - a.x, p.y - a.y)
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq
  t = Math.max(0, Math.min(1, t))
  const proj = { x: a.x + t * dx, y: a.y + t * dy }
  return Math.hypot(p.x - proj.x, p.y - proj.y)
}

export type MwMarkHitPart = 'dot' | 'edgeLine' | 'bubbleLine'

// World-space hit-test against a mark's dot or either connector line — the fixed screen-space hit
// sizes are converted to world units via /renderScale, same convention as every other hit-test in
// this codebase (hitTestHandle, the lock icon, etc.).
export function hitTestMwMark(items: MwMarkLayoutItem[], world: Point, renderScale: number): { id: string; part: MwMarkHitPart } | null {
  const tickHit = MW_TICK_HIT_RADIUS_PX / renderScale
  const lineHit = MW_LINE_HIT_WIDTH_PX / renderScale
  for (const item of items) {
    if (Math.hypot(world.x - item.dotWorld.x, world.y - item.dotWorld.y) <= tickHit) {
      return { id: item.markId, part: 'dot' }
    }
  }
  for (const item of items) {
    if (item.edgeWorld && distanceToSegment(world, item.dotWorld, item.edgeWorld) <= lineHit) {
      return { id: item.markId, part: 'edgeLine' }
    }
    if (distanceToSegment(world, item.dotWorld, item.bubbleWorld) <= lineHit) {
      return { id: item.markId, part: 'bubbleLine' }
    }
  }
  return null
}
