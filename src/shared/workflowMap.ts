// Prompt 189 (WM-1), rebuilt by Prompt 197 (WM-3, WM-4): the workflow map on the empty Upload-and-Label canvas. Pure data and rules (no Electron / DOM) so a plain test can run them;
// the drawing is renderer/src/components/canvas/WorkflowMap.tsx. There is no way to hide it: WM-4 retired the hide link and the Settings switch.

// where a box goes. `importAndLabel` focuses the Import strip (step 1 of the old map); `review` opens My Figures and focuses `Finish ▾` (its menu holds `Create review package`).
export type WorkflowDestination = 'importAndLabel' | 'myFigures' | 'gallery' | 'review'

export interface WorkflowBox {
  id: string
  name: string
  line: string
  destination: WorkflowDestination
}

// the three boxes, one per tab, joined by arrows
export const WORKFLOW_BOXES: readonly WorkflowBox[] = [
  { id: 'import', name: 'Import and Label', line: 'Bring images in, crop and label bands', destination: 'importAndLabel' },
  { id: 'figures', name: 'My Figures', line: 'Build the figure, then Finish', destination: 'myFigures' },
  { id: 'gallery', name: 'Gallery', line: 'Finished figures, saved and checked', destination: 'gallery' }
]

// the next step, outside the three tabs: an arrow points out of the row to this lighter box
export const WORKFLOW_REVIEW: WorkflowBox = { id: 'review', name: 'Review', line: 'Create a review package for someone to check', destination: 'review' }

export const WORKFLOW_PRIMARY_LABEL = 'Start the tutorial'
export const WORKFLOW_SECONDARY_LABEL = 'Import images'

// The container width (px) of the empty centre below which the boxes stack vertically (arrows pointing down, Review last). Kept in step with the @container rule in
// WorkflowMap.css (a test reads both).
export const WORKFLOW_WRAP_BELOW_PX = 640

// WM-4: the stored `showWorkflowMap` field stays in settings.json (main keeps its shape). Nothing in the app reads it any more; this only keeps the stored shape the same.
export function normalizeShowWorkflowMap(value: unknown): boolean {
  return value !== false
}

export type EmptyCanvasView = 'canvas' | 'map' | 'plain'

// What the empty centre shows. With an image open the whole centre is the canvas. With no image: the map (always, in a library), or the plain message in a review package
// (view only: no Import and no tutorial there). The setting `showWorkflowMap` is no longer read (WM-4), so a stored `false` is ignored.
export function emptyCanvasView(input: { hasImage: boolean; viewOnly: boolean }): EmptyCanvasView {
  if (input.hasImage) return 'canvas'
  if (input.viewOnly) return 'plain'
  return 'map'
}
