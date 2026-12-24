// §10.0.8 (rev 218) — "Edit MW markers" / "Edit protein name" on a bound label cell: the pure rules. The one-shot cross-tab
// request of §10.0.5 gains an optional `then` intent, applied by the annotations hook once the crop is selected. No React, no DOM.
import { tryParseBoundAnnotationJson } from './boundAnnotationCell'

export type NavigateIntent = 'editMwMarkers' | 'editProteinName'

// Like the crop selection of §10.0.5: a request that never lands (e.g. its row was filtered out of the tree) is dropped after this.
export const NAVIGATE_REQUEST_TTL_MS = 5000

export const EDIT_MW_MARKERS_LABEL = 'Edit MW markers'
export const EDIT_PROTEIN_NAME_LABEL = 'Edit protein name'

export interface BoundLabelEditItem {
  label: string
  annotationId: string
  then: NavigateIntent
}

// The extra right-click item for a figure cell, or null (a crop cell, a plain text cell, an empty cell, malformed JSON). A bound
// cell on the 'right' of its crop is the MW-marker ladder; on the 'left' it is the protein-name label (auto-inserted or manual,
// whichever `nameSource`).
export function boundLabelEditItem(cell: { content_type: string; text_value: string | null }): BoundLabelEditItem | null {
  if (cell.content_type === 'crop') return null
  const ref = tryParseBoundAnnotationJson(cell.text_value)
  if (!ref) return null
  if (ref.sideRelativeToImage === 'right') return { label: EDIT_MW_MARKERS_LABEL, annotationId: ref.annotationId, then: 'editMwMarkers' }
  if (ref.sideRelativeToImage === 'left') return { label: EDIT_PROTEIN_NAME_LABEL, annotationId: ref.annotationId, then: 'editProteinName' }
  return null
}

export function isExpired(requestedAt: number, now: number): boolean {
  return now - requestedAt > NAVIGATE_REQUEST_TTL_MS
}

// A string key for a selection (ids sorted), so "the selection changed" is a plain comparison.
export function selectionKey(ids: Iterable<string>): string {
  return [...ids].sort().join('\n')
}

// The user changed the selection themselves while the request was still pending: any non-empty selection that is neither the one
// the request started from nor the target crop itself. (An EMPTY selection is not a user choice: opening the target image clears
// it.) Dropping applies to the `then` intent only; the crop selection itself behaves exactly as before.
export function userChangedSelection(baselineKey: string, currentKey: string, targetAnnotationId: string): boolean {
  return currentKey !== '' && currentKey !== baselineKey && currentKey !== targetAnnotationId
}

export interface IntentEffect {
  // Tool to activate on the canvas, or null for none.
  tool: 'mwLadder' | 'mwMark' | null
  // The ladder window / options menu is part of Ladder mode.
  openLadderPanel: boolean
  // Focus the crop's Protein name field in the Inspector.
  focusProteinName: boolean
}

const NOTHING: IntentEffect = { tool: null, openLadderPanel: false, focusProteinName: false }

// What applying the intent does, once the crop is selected. Inside Quantify mode nothing happens (the canvas stays where the
// plain navigation leaves it: MW mode is not entered there and the Inspector shows the quantification panel, not the crop card).
// `mwEntry` is the MW picker's current entry (Ladder or Manual) — the same mode its quick click would activate.
export function intentEffect(then: NavigateIntent | undefined, activeTool: string | null, mwEntry: 'mwLadder' | 'mwMark'): IntentEffect {
  if (!then || activeTool === 'quantify') return NOTHING
  if (then === 'editMwMarkers') return { tool: mwEntry, openLadderPanel: mwEntry === 'mwLadder', focusProteinName: false }
  return { tool: null, openLadderPanel: false, focusProteinName: true }
}
