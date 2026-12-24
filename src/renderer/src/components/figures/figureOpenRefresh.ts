// Prompt 173 - two small rules of the My Figures canvas, pure so the verify scripts can run them.

// UI-30: fit ONCE per newly opened figure, before the first paint (FigureGridCanvas runs this in a layout effect). The figure's own contents must be loaded: while the
// previous figure's contents are still on screen (the fetch of the new one has not resolved), fitting would measure the OLD figure and mark the new one as fitted.
export interface FitOnOpenState {
  panelId: string | null
  contentsPanelId: string | null // the figure whose contents are loaded (null = none yet)
  hasLayout: boolean
  viewport: { width: number; height: number }
  footprint: { width: number; height: number }
  lastFittedPanelId: string | null
}
export function shouldFitOnOpen(s: FitOnOpenState): boolean {
  if (!s.panelId || s.contentsPanelId !== s.panelId || !s.hasLayout) return false
  if (s.viewport.width === 0 || s.viewport.height === 0) return false
  if (s.footprint.width <= 0 || s.footprint.height <= 0) return false
  return s.lastFittedPanelId !== s.panelId
}

// UI-37: an unlocked figure always shows its images' CURRENT Min / Max / Gamma / Invert. My Figures stays mounted while another tab edits an image, and its crop cells hold
// the image rows they resolved when the figure loaded; a change to one of these tables re-resolves them (the cell cache keys already hold the display numbers, so a re-resolved
// row renders the new look and an unchanged one reuses its bitmap). A locked figure still renders its lock snapshot (section 10.11), by design.
export const FIGURE_SOURCE_TABLES: readonly string[] = ['images']

export function subscribeFigureSources(subscribe: (table: string, listener: () => void) => () => void, onChange: () => void): () => void {
  const offs = FIGURE_SOURCE_TABLES.map((table) => subscribe(table, onChange))
  return () => offs.forEach((off) => off())
}

// UI-35: the cells `Clear content` (and the Delete key) act on - any with content or a shape (a corner triangle on an empty cell counts, section 10.7.8).
export function clearableCellIds(cells: ReadonlyArray<{ id: string; content_type: string; cell_shape_type: string | null }>): string[] {
  return cells.filter((c) => c.content_type !== 'empty' || c.cell_shape_type !== null).map((c) => c.id)
}
