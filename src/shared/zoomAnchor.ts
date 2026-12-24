// §3.5 (rev 204) — zoom is anchored at the CENTRE of the visible frame: on every zoom change the point of the content that
// sits at the centre of the viewport stays at the centre. Pure math, one axis at a time, shared by both canvases through
// useMagnification.
//
// Content that fits inside the viewport is centred by the canvas's own flex centring (no scroll), so its visible centre is the
// content's own centre (fraction 0.5). Content larger than the viewport scrolls from its start edge.

// Which fraction (0..1) of the content is at the viewport centre.
export function centreFraction(scroll: number, viewport: number, content: number): number {
  if (content <= 0) return 0.5
  if (content <= viewport) return 0.5
  return (scroll + viewport / 2) / content
}

// The scroll offset that puts content fraction `fraction` at the viewport centre once the content has size `content`.
// Content that fits needs no scroll; otherwise the offset is clamped to the scrollable range.
export function scrollForCentreFraction(fraction: number, viewport: number, content: number): number {
  if (content <= viewport) return 0
  return Math.max(0, Math.min(content - viewport, fraction * content - viewport / 2))
}

// Convenience for a full before -> after zoom step on one axis.
export function anchoredScroll(opts: { scroll: number; viewport: number; contentBefore: number; contentAfter: number }): number {
  return scrollForCentreFraction(centreFraction(opts.scroll, opts.viewport, opts.contentBefore), opts.viewport, opts.contentAfter)
}
