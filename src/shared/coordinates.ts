// §5 — pure geometry/math, no DOM/Node APIs, shared so both the renderer (canvas interaction)
// and any future main-process export code use the exact same formulas. Only the two pieces
// actually needed before crop tools exist: screen<->source conversion and fit-to-pane zoom.
// The rest of §5 (annotation corner/polygon math, MW-mark inclusion) belongs to the crop-tool
// prompt that actually consumes it — building it now with no caller would be speculative.

export interface Point {
  x: number
  y: number
}

// §5 screen-to-source conversion — needed anywhere the user interacts with a rendered image.
// imageOriginXOnScreen/Y: the top-left corner of the rendered image element within the
// (possibly scrolled) canvas pane, tracked by the canvas component.
export function screenToSource(
  mouseX: number,
  mouseY: number,
  imageOriginXOnScreen: number,
  imageOriginYOnScreen: number,
  renderScale: number
): Point {
  return {
    x: (mouseX - imageOriginXOnScreen) / renderScale,
    y: (mouseY - imageOriginYOnScreen) / renderScale
  }
}

// §8.3.9: the inverse of screenToSource, needed for positioning the on-canvas name bubble. Only
// the LOCAL form is implemented — not the general sourceToScreen(pt) = {x: pt.x*renderScale +
// imageOriginXOnScreen, ...} §8.3.9 itself describes — because the bubble mounts as a plain child
// of `.bs-image-canvas-stack`, the same element the crop overlay canvas already renders into at
// 1:1 scale (its own top-left IS source-space origin (0,0) on screen), so no separate
// imageOriginXOnScreen/Y offset is needed here. Add the general form later if a caller outside
// that one coordinate frame ever needs it.
export function sourceToLocal(pt: Point, renderScale: number): Point {
  return { x: pt.x * renderScale, y: pt.y * renderScale }
}

// §5 fit-to-pane calculation — used as the initial zoomLevel when content is first opened, and
// by the magnification control's reset-to-fit action (§3.5).
export function computeFitToPaneZoomPercent(
  paneWidthPx: number,
  paneHeightPx: number,
  contentWidthPx: number,
  contentHeightPx: number
): number {
  if (contentWidthPx <= 0 || contentHeightPx <= 0) return 100
  const scale = Math.min(paneWidthPx / contentWidthPx, paneHeightPx / contentHeightPx)
  return Math.round(scale * 100)
}
