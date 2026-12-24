import type { AnnotationGeometry, AnnotationTool } from '../../../shared/annotationTypes'
import { recordCropCopy } from './clipboardHistoryStore'

// §8.3.4: in-memory, session-scoped only — never touches project.sqlite, never the OS clipboard
// (that's Copy as Image, §8.3.6, a completely separate mechanism). Not a React store: nothing
// needs to re-render when this changes — the right-click menu reads it synchronously at the
// moment the menu opens (showContextMenu), and Ctrl/Cmd+V reads it synchronously on keydown.
export interface CropClipboardEntry {
  sourceAnnotationId: string
  sourceTool: AnnotationTool
  sourceName: string
  geometry: AnnotationGeometry
  entryName: string
  proteinName: string
  notes: string
  pasteCount: number
}

let clipboard: CropClipboardEntry | null = null

export function setCropClipboard(entry: Omit<CropClipboardEntry, 'pasteCount'>): void {
  clipboard = { ...entry, pasteCount: 0 }
  // §3.7 — the Clipboard window remembers this copy (the single slot above stays the ACTIVE clipboard, unchanged).
  recordCropCopy(entry, entry)
}

// §3.7 — a Clipboard-window card made the active clipboard: same slot, same shape, but NOT a new copy (nothing is recorded).
export function activateCropClipboard(entry: Omit<CropClipboardEntry, 'pasteCount'>): void {
  clipboard = { ...entry, pasteCount: 0 }
}

export function getCropClipboard(): CropClipboardEntry | null {
  return clipboard
}

// §8.3.4 Path 1: "each successive Ctrl/Cmd+V without a new Copy cascades diagonally by another
// 20px" — mutates pasteCount in place and returns the new value for the caller's offset math.
export function bumpPasteCount(): number {
  if (!clipboard) return 0
  clipboard.pasteCount += 1
  return clipboard.pasteCount
}
