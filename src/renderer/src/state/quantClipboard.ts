import type { ClipRegion } from '../../../shared/quantPaste'

// §8.9.9 / §8.9.14: copy/paste for quantification regions reuses the exact same in-memory, session-scoped clipboard convention as
// crops (cropClipboard.ts) — never the OS clipboard, never persisted. As of rev 219 it holds a LIST of regions (a copy of one region
// is a list of one), kept in the source's Entry-number order. Every paste (like every Alt/Option-drag duplicate) is created as a
// Signal region regardless of the source's role (§8.9.9) — enforced by the caller, not stored here (a copied Background is just a
// region with no Entry number). The clipboard keeps geometry SNAPSHOTS, not ids: deleting or editing the source regions after the
// copy does not affect a later paste, and pasting on a different image / channel just uses the same shapes.
export interface QuantClipboardEntry {
  regions: ClipRegion[]
  pasteCount: number
}

let clipboard: QuantClipboardEntry | null = null

export function setQuantClipboard(entry: { regions: ClipRegion[] }): void {
  clipboard = entry.regions.length > 0 ? { regions: entry.regions, pasteCount: 0 } : null
}

export function getQuantClipboard(): QuantClipboardEntry | null {
  return clipboard
}

// §8.3.4-style cascading offset: each successive Ctrl/Cmd+V without a new Copy cascades another
// 20px diagonally — mutates pasteCount in place and returns the new value for the caller's offset.
export function bumpQuantPasteCount(): number {
  if (!clipboard) return 0
  clipboard.pasteCount += 1
  return clipboard.pasteCount
}
