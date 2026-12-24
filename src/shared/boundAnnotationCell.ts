// §4.2/§10.9 — the JSON shape figure_cells.text_value holds when it represents a bound
// protein-target/MW-label cell, and the parse guard used to detect it. `sideRelativeToImage`
// governs RENDER MODE only ('left' -> protein-target text, 'right' -> MW-label pointer/value set,
// §4.2's own table) — it does not, by itself, say which of the referenced crop's two physical
// edges (per §8.4's nearest-crop-pairing model, `resolveOne`'s local.x<=0/>0 'left'/'right') the
// marks should be pulled from.
//
// **Post-launch fix, found via a real user report:** the original shape had no way to represent
// that at all — §4.2's/§8.4.1's own literal pseudocode for `Insert MW-label` hardcoded querying
// only the crop's 'right' physical side, with no alternative. A user whose MW ladder sits at a
// crop's LEFT edge (very plausible — confirmed against their actual project data: 7 marks, all
// resolving to that crop's left side) got a permanently empty, uneditable MW-label cell with no
// way to fix it from the UI. Resolved by decoupling the two concerns: `markSide` is a new,
// independent, OPTIONAL field — meaningful only when `sideRelativeToImage === 'right'` — naming
// which of the crop's physical edges to query via `marksForCropSide`. Absent (every cell created
// before this fix) defaults to 'right', preserving old cells' exact prior behavior with no
// migration needed. Kept as `version: 2` rather than bumping — it's a genuinely optional additive
// field, not a breaking shape change; every existing consumer of this JSON that doesn't know about
// `markSide` still parses/round-trips it (or its absence) correctly.
//
// **Second post-launch fix, found via a real "Swap side" bug report:** `markSide` was ALSO being
// reused, unchanged, as the signal for which way the MW-label cell's own tick/number layout should
// mirror (FigureGridCanvas.tsx's `drawMwLabels`, figureExport.ts's Svg/Canvas equivalents) — on the
// assumption that a label cell's grid position (left/right of its crop) always matches the
// physical edge its marks come from. `Switch MW-label/protein-name side` (`swapMwProteinSides`,
// figurePanelRepository.ts) breaks that assumption: it moves the label cell to the OTHER grid side
// but the marks' physical world-space position never moves, so re-deriving `markSide` from the
// new grid position made the query miss every mark (silently rendering zero marks — "MW marks are
// gone" — rather than just mis-mirroring). Resolved the same way as the fix above: a new,
// independent, OPTIONAL field, `labelSide`, meaningful only when `sideRelativeToImage === 'right'`,
// naming which side of the crop THIS CELL sits on in the grid (purely a rendering/mirroring
// concern). Absent (every cell created before this fix) defaults to `markSide ?? 'right'` —
// preserving every pre-fix cell's exact prior behavior (grid side assumed to match physical edge)
// with no migration needed. `markSide` itself is left untouched by a swap; only `labelSide` moves.

export type SideRelativeToImage = 'left' | 'right'

export interface BoundAnnotationRef {
  annotationId: string
  sideRelativeToImage: SideRelativeToImage
  valueType: 'bandAnnotation'
  version: 2
  markSide?: SideRelativeToImage
  labelSide?: SideRelativeToImage
  // P53 — present only on crop-browser drag/drop's auto-created protein-name neighbour. Its
  // absence preserves the established entry_name -> protein_name display fallback for every
  // pre-existing and manually inserted bound cell.
  nameSource?: 'protein'
}

export function tryParseBoundAnnotationJson(text: string | null): BoundAnnotationRef | null {
  if (text === null) return null
  try {
    const obj = JSON.parse(text) as Partial<BoundAnnotationRef>
    if (obj && obj.valueType === 'bandAnnotation' && obj.version === 2 && obj.annotationId && obj.sideRelativeToImage) {
      if (obj.markSide !== undefined && obj.markSide !== 'left' && obj.markSide !== 'right') return null
      if (obj.labelSide !== undefined && obj.labelSide !== 'left' && obj.labelSide !== 'right') return null
      if (obj.nameSource !== undefined && obj.nameSource !== 'protein') return null
      return obj as BoundAnnotationRef
    }
    return null
  } catch {
    return null
  }
}
