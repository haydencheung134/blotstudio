import { sourceToLocal } from '../../../../shared/coordinates'
import type { Point } from '../../../../shared/annotationTypes'
import type { MwMarkLayoutItem } from '../../../../shared/mwMarkGeometry'

// Canvas-drawn portion of an MW mark: the line from its dot to the crop's edge. The dot, the label and
// the line between them are DOM elements (MwValueBubble.tsx, Prompt 336) — this module also hit-tests
// the parts that take no pointer input themselves.

const MW_TICK_HIT_RADIUS_PX = 8 // generous hit region, same convention as the resize handles (§8.3.2)
const MW_TICK_HIT_RADIUS_PLACING_PX = 4 // FX-3
const MW_LINE_HIT_WIDTH_PX = 6

const MW_VALID_COLOR = '#16a34a' // --bs-export, §3.3
const MW_INVALID_COLOR = '#dc2626' // this app's existing danger/delete token

export function drawMwMarks(ctx: CanvasRenderingContext2D, renderScale: number, items: MwMarkLayoutItem[]): void {
  ctx.save()
  ctx.lineWidth = 1
  for (const item of items) {
    const dotLocal = sourceToLocal(item.dotWorld, renderScale)
    ctx.strokeStyle = item.valid ? MW_VALID_COLOR : MW_INVALID_COLOR
    for (const [edgeWorld, alpha] of [...(item.edgeWorld ? [[item.edgeWorld, 1] as const] : []), ...item.attachedEdgeWorlds.map((edge) => [edge, 0.4] as const)]) {
      const edgeLocal = sourceToLocal(edgeWorld, renderScale)
      ctx.globalAlpha = alpha
      ctx.beginPath()
      ctx.moveTo(dotLocal.x, dotLocal.y)
      ctx.lineTo(edgeLocal.x, edgeLocal.y)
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
// FX-3 (Prompt 341): `placing` = a ladder size is next. The click is for that size then, so a line never takes it and a dot only within 4 px of its centre.
export function hitTestMwMark(items: MwMarkLayoutItem[], world: Point, renderScale: number, placing = false): { id: string; part: MwMarkHitPart } | null {
  const tickHit = (placing ? MW_TICK_HIT_RADIUS_PLACING_PX : MW_TICK_HIT_RADIUS_PX) / renderScale
  const lineHit = MW_LINE_HIT_WIDTH_PX / renderScale
  for (const item of items) {
    if (Math.hypot(world.x - item.dotWorld.x, world.y - item.dotWorld.y) <= tickHit) {
      return { id: item.markId, part: 'dot' }
    }
  }
  if (placing) return null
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
