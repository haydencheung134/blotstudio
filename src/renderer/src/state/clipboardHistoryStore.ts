// §3.7 (rev 209) — the renderer's single in-memory clipboard history, the paste bridge, and the "what is open right now" context
// that decides which cards can paste. Nothing here is persisted.
//
// Recording: each existing clipboard's SET path calls record*(…) once (cropClipboard.ts, editClipboard.ts, and the cell-range /
// shape copies in FigureGridCanvas). A card click does NOT go through those set paths again: it asks the module that OWNS that
// kind's paste code to make the item the active clipboard and paste — through a paster registered here — so a click runs the
// exact same paste code as the keyboard (same rules, same single undo step, same lock / blocked messages).
import { useSyncExternalStore } from 'react'
import {
  cardAvailability,
  cellRangePreview,
  contentFingerprint,
  createClipboardHistory,
  type CardAvailability,
  type ClipboardContext,
  type ClipboardEntry,
  type ClipboardKind
} from '../../../shared/clipboardHistory'
import type { CellClipboard } from '../../../shared/figurePanelTypes'

export const clipboardHistory = createClipboardHistory()

export function useClipboardHistory(): readonly ClipboardEntry[] {
  return useSyncExternalStore(clipboardHistory.subscribe, clipboardHistory.entries)
}

// --- recording (called from the existing SET paths) ---------------------------------------------------------------------------
export function recordCropCopy(entry: { sourceAnnotationId: string; sourceName: string; geometry: unknown; sourceTool: string }, data: unknown): void {
  clipboardHistory.record({
    kind: 'crop',
    source: entry.sourceName || 'Crop',
    contentKey: `${entry.sourceAnnotationId}|${entry.sourceTool}|${contentFingerprint(entry.geometry)}`,
    preview: { annotationId: entry.sourceAnnotationId },
    data
  })
}

export function recordCellRangeCopy(clip: CellClipboard, source: string): void {
  clipboardHistory.record({ kind: 'cellRange', source, contentKey: contentFingerprint(clip), preview: cellRangePreview(clip), data: clip })
}

export function recordShapeCopy(shape: { shapeType: 'rectangle' | 'oval' | 'line' | 'arrow' | 'textBox' | 'chart' }, source: string, data: unknown): void {
  clipboardHistory.record({ kind: 'shape', source, contentKey: contentFingerprint(data), preview: { shapeType: shape.shapeType }, data })
}

export function recordEditsCopy(counts: { crops: number; marks: number; regions: number }, source: string, snapshot: unknown): void {
  clipboardHistory.record({ kind: 'edits', source, contentKey: contentFingerprint(snapshot), preview: counts, data: snapshot })
}

// --- the paste bridge ----------------------------------------------------------------------------------------------------------
// Each owner registers ONE paster for its kind: "make this entry the active clipboard, then run the normal paste". Registered while
// the owner is mounted (App for crops, the Transfer edits section for bundles, the figure canvas for ranges and shapes).
type Paster = (entry: ClipboardEntry) => void
const pasters = new Map<ClipboardKind, Paster>()

export function registerClipboardPaster(kind: ClipboardKind, paster: Paster | null): void {
  if (paster) pasters.set(kind, paster)
  else pasters.delete(kind)
}

// Returns false when nothing could handle it (the card then simply does nothing).
export function pasteClipboardEntry(entry: ClipboardEntry): boolean {
  const paster = pasters.get(entry.kind)
  if (!paster) return false
  paster(entry)
  return true
}

// --- the context that decides whether a card can paste -----------------------------------------------------------------------
let context: ClipboardContext = { tab: 'uploadAndLabel', imageTarget: null, figureOpen: false, hasSelectedCell: false, editing: false, quantifyActive: false }
const contextListeners = new Set<() => void>()

export function publishClipboardContext(partial: Partial<ClipboardContext>): void {
  const next = { ...context, ...partial }
  if ((Object.keys(next) as Array<keyof ClipboardContext>).every((key) => next[key] === context[key])) return
  context = next
  for (const listener of contextListeners) listener()
}

export function getClipboardContext(): ClipboardContext {
  return context
}

export function useClipboardContext(): ClipboardContext {
  return useSyncExternalStore(
    (listener) => {
      contextListeners.add(listener)
      return () => contextListeners.delete(listener)
    },
    () => context
  )
}

export function availabilityFor(entry: ClipboardEntry, ctx: ClipboardContext): CardAvailability {
  return cardAvailability(entry, ctx)
}
