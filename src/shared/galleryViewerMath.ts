// §10A.3 - viewer zoom / pan maths and filmstrip windowing. Pure.

export interface ViewTransform {
  scale: number // screen px per natural image px
  x: number // top-left of the image in the viewport
  y: number
}

export const MIN_SCALE = 0.05
export const MAX_SCALE = 8

export function clampScale(scale: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale))
}

// The scale at which the whole image fits the viewport (never enlarged past 100 % unless `allowUpscale`).
export function fitScale(imageW: number, imageH: number, viewW: number, viewH: number, allowUpscale = true): number {
  if (imageW <= 0 || imageH <= 0 || viewW <= 0 || viewH <= 0) return 1
  const s = Math.min(viewW / imageW, viewH / imageH)
  return clampScale(allowUpscale ? s : Math.min(1, s))
}

export function centered(scale: number, imageW: number, viewW: number, imageH: number, viewH: number): ViewTransform {
  return { scale, x: (viewW - imageW * scale) / 2, y: (viewH - imageH * scale) / 2 }
}

// Zoom about a viewport point (the point under the cursor stays put).
export function zoomAt(t: ViewTransform, nextScale: number, px: number, py: number): ViewTransform {
  const scale = clampScale(nextScale)
  const k = scale / t.scale
  return { scale, x: px - (px - t.x) * k, y: py - (py - t.y) * k }
}

// Keeps the image from being dragged entirely out of view: when it is smaller than the viewport it stays centred, otherwise its edges may not leave a gap.
export function clampPan(t: ViewTransform, imageW: number, imageH: number, viewW: number, viewH: number): ViewTransform {
  const w = imageW * t.scale
  const h = imageH * t.scale
  const x = w <= viewW ? (viewW - w) / 2 : Math.min(0, Math.max(viewW - w, t.x))
  const y = h <= viewH ? (viewH - h) / 2 : Math.min(0, Math.max(viewH - h, t.y))
  return { scale: t.scale, x, y }
}

// Wheel zoom step: multiplicative, smooth for trackpads and mice.
export function wheelScale(scale: number, deltaY: number): number {
  return clampScale(scale * Math.exp(-deltaY * 0.0015))
}

// Which neighbours the filmstrip shows around `index` (a window of `radius` each side, clamped to the list).
export function filmstripWindow(index: number, count: number, radius = 6): { start: number; end: number } {
  if (count <= 0) return { start: 0, end: 0 }
  const i = Math.min(Math.max(0, index), count - 1)
  return { start: Math.max(0, i - radius), end: Math.min(count, i + radius + 1) }
}

// Step to the previous / next figure in the current list (clamped: no wrap-around).
export function stepIndex(index: number, delta: -1 | 1, count: number): number {
  return Math.min(count - 1, Math.max(0, index + delta))
}
