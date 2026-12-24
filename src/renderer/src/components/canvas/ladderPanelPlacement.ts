// Prompt 204 (spec Rev 298 TU-17, decision 8) - where the molecular weight ladder panel opens by default; the old default when there is no image on screen.
// Prompt 212 (spec Rev 300 TU-17 AMENDED, A-2 / C-17 / C-20 / D): the panel opens on the LEFT of the image and never over the image's drawn box. It may reach further
// left, over the canvas margin and the left pane. The widest thing placed here is the ladder list (the chooser, or the panel's own title list, which opens from the
// panel's left edge): when the window has no room for its full width left of the image, the list narrows, down to LADDER_PANEL_MIN_WIDTH; with less room than that the
// panel opens BELOW the image (DEFAULT), its height limited to the room there.
// Pure (the node test checks it); the canvas reads the image's box and passes it in. The panel can still be moved (its position is then stored).

export interface PlacementBox {
  left: number
  top: number
  width: number
  height: number
}

export const LADDER_PANEL_GAP = 12 // px between the image and the panel (DEFAULT, spec TU-17)
export const LADDER_PANEL_EDGE = 8 // px kept from the window's edge (the old default's margin)
export const LADDER_CHOOSER_WIDTH = 360 // px: the ladder list's full width (MwLadderPanel.css `.bs-ladder-picker`), the widest thing placed here
export const LADDER_PANEL_MIN_WIDTH = 280 // px: the narrowest the list may become before the panel opens below the image (spec TU-17 amended)
export const LADDER_PANEL_FRAME = 12 // px the panel adds to its content width (its border and padding; DEFAULT, measured in the real app)

export interface LadderPanelSpot {
  x: number
  y: number
  side: 'left' | 'below'
  width: number // the ladder list's width here (LADDER_PANEL_MIN_WIDTH to the panel's full width)
  maxHeight: number | null // below the image: the height there is room for (the panel's whole box); null = no limit from the placement
}

// `panel.width` is the widest box placed (the ladder list's full width); `panel.height` the panel's whole height
export function ladderPanelSpot(input: { image: PlacementBox; window: { width: number; height: number }; panel: { width: number; height: number } }): LadderPanelSpot {
  const { image, panel } = input
  const win = input.window
  const top = Math.max(LADDER_PANEL_EDGE, Math.min(image.top, win.height - panel.height - LADDER_PANEL_EDGE))
  const room = image.left - LADDER_PANEL_GAP - LADDER_PANEL_EDGE // the width left of the image, the left pane included
  if (room >= panel.width) return { x: image.left - LADDER_PANEL_GAP - panel.width, y: top, side: 'left', width: panel.width, maxHeight: null }
  const min = Math.min(LADDER_PANEL_MIN_WIDTH, panel.width)
  if (room >= min) return { x: LADDER_PANEL_EDGE, y: top, side: 'left', width: Math.floor(room), maxHeight: null }
  // no room left of the image even at the narrowest: below it, as wide as the window allows, its height limited to the room under the image
  const width = Math.max(min, Math.min(panel.width, win.width - 2 * LADDER_PANEL_EDGE))
  const x = Math.max(LADDER_PANEL_EDGE, Math.min(image.left, win.width - LADDER_PANEL_EDGE - width))
  const y = image.top + image.height + LADDER_PANEL_GAP
  return { x, y, side: 'below', width, maxHeight: Math.max(0, win.height - LADDER_PANEL_EDGE - y) }
}

// whether two boxes overlap (the node test and the real-app check use it: the panel never covers the image)
export function boxesOverlap(a: PlacementBox, b: PlacementBox): boolean {
  return a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height
}
