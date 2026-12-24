// §7.1.10 — opening a figure / template (or a Figure-text hit inside one) from the global search
// overlay. The sibling of navigateToImage.ts: a one-shot request each owner applies its own part of —
//   App            → switches to the My Figures tab,
//   PanelList      → switches to the Figures / Templates mode and clears its live name filter,
//   MyFiguresView  → opens the panel,
//   FigureGridCanvas → once that panel is loaded, selects and scrolls to the matching cell / Text Box
//                    (via the pending target below).
// Nothing here lifts state into App.
export interface NavigateToFigureRequest {
  panelId: string
  name: string
  isTemplate: boolean
  cellId?: string
  shapeId?: string
}

const listeners = new Set<(request: NavigateToFigureRequest) => void>()
let pendingTarget: { panelId: string; cellId?: string; shapeId?: string } | null = null

export function requestNavigateToFigure(request: NavigateToFigureRequest): void {
  pendingTarget = request.cellId || request.shapeId ? { panelId: request.panelId, cellId: request.cellId, shapeId: request.shapeId } : null
  for (const listener of listeners) listener(request)
}

export function subscribeNavigateToFigure(listener: (request: NavigateToFigureRequest) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

// The canvas takes (and clears) the in-figure target once it has that panel's contents.
export function takePendingFigureTarget(panelId: string): { cellId?: string; shapeId?: string } | null {
  if (!pendingTarget || pendingTarget.panelId !== panelId) return null
  const target = { cellId: pendingTarget.cellId, shapeId: pendingTarget.shapeId }
  pendingTarget = null
  return target
}

// §10.0.6 — "Go to figure" from an Upload-and-Label crop (the mirror of §10.0.5). Several figures use the crop: a
// small chooser lists them; one: navigate straight there; none: the menu item is disabled ("Not used in any figure").
import type { FigureUseOfCrop } from '../../../shared/figurePanelTypes'

type ChooserListener = (uses: FigureUseOfCrop[] | null) => void
const chooserListeners = new Set<ChooserListener>()

export function subscribeFigureChooser(listener: ChooserListener): () => void {
  chooserListeners.add(listener)
  return () => chooserListeners.delete(listener)
}

export function openFigureChooser(uses: FigureUseOfCrop[]): void {
  for (const listener of chooserListeners) listener(uses)
}

// Opens one of the crop's figures at its first cell using the crop (Prompt 77's request, with its optional cell target).
export function navigateToFigureUse(use: FigureUseOfCrop): void {
  requestNavigateToFigure({ panelId: use.panelId, name: use.name, isTemplate: use.isTemplate, cellId: use.firstCellId })
}

export function goToFigure(uses: FigureUseOfCrop[]): void {
  if (uses.length === 1) navigateToFigureUse(uses[0])
  else if (uses.length > 1) openFigureChooser(uses)
}

export const NOT_USED_IN_ANY_FIGURE = 'Not used in any figure'
