// §3.7 (rev 209) — the Clipboard window's history: the latest in-app copies, newest first, capped at 6, session-only. Pure (no React,
// no DOM, no storage): the renderer holds one instance in memory and feeds it from each existing clipboard's SET path. The
// existing single-slot clipboards stay the active ones and keep working exactly as before; this only remembers what was copied.
// Nothing here is ever persisted, and OS-clipboard text / `Copy as PNG/SVG` exports are never recorded (they never reach a SET path).
import { parseCellStyle } from './figureCellStyle'
import { validFillColor } from './figureFill'
import type { CellClipboard } from './figurePanelTypes'

export type ClipboardKind = 'crop' | 'cellRange' | 'shape' | 'edits'
export const CLIPBOARD_HISTORY_CAPACITY = 6

// Small structured previews (no full images are ever retained; a crop card fetches its ≤ 96 px thumbnail on demand).
export interface CropPreview { annotationId: string }
export interface CellPreviewCell { row: number; column: number; rowSpan: number; columnSpan: number; text: string; fill: string | null }
export interface CellRangePreview { rows: number; columns: number; cells: CellPreviewCell[] }
export interface ShapePreview { shapeType: 'rectangle' | 'oval' | 'line' | 'arrow' | 'textBox' | 'chart' }
export interface EditsPreview { crops: number; marks: number; regions: number }
export type ClipboardPreview = CropPreview | CellRangePreview | ShapePreview | EditsPreview

export interface ClipboardEntry {
  id: string
  kind: ClipboardKind
  // Muted source text: the image / figure name the copy came from.
  source: string
  createdAt: number
  // Identical consecutive content collapses into one card (decided by kind + contentKey).
  contentKey: string
  preview: ClipboardPreview
  // What the existing paste path needs: the single-slot clipboard's own payload (opaque here).
  data: unknown
}

export interface ClipboardRecordInput {
  kind: ClipboardKind
  source: string
  contentKey: string
  preview: ClipboardPreview
  data: unknown
}

export interface ClipboardHistory {
  entries(): readonly ClipboardEntry[]
  record(input: ClipboardRecordInput): ClipboardEntry
  remove(id: string): void
  clear(): void
  subscribe(listener: () => void): () => void
}

export function createClipboardHistory(options: { capacity?: number; now?: () => number; makeId?: () => string } = {}): ClipboardHistory {
  const capacity = options.capacity ?? CLIPBOARD_HISTORY_CAPACITY
  const now = options.now ?? Date.now
  let counter = 0
  const makeId = options.makeId ?? ((): string => `clip-${++counter}-${now()}`)
  // Replaced (never mutated) on every change, so it is a valid useSyncExternalStore snapshot.
  let list: readonly ClipboardEntry[] = []
  const listeners = new Set<() => void>()
  const emit = (): void => {
    for (const listener of listeners) listener()
  }
  return {
    entries: () => list,
    record(input) {
      const newest = list[0]
      if (newest && newest.kind === input.kind && newest.contentKey === input.contentKey) {
        // An immediate repeat of identical content: still ONE card (refreshed, so it reads as just copied).
        const refreshed = { ...newest, source: input.source, createdAt: now(), preview: input.preview, data: input.data }
        list = [refreshed, ...list.slice(1)]
        emit()
        return refreshed
      }
      const entry: ClipboardEntry = { id: makeId(), kind: input.kind, source: input.source, createdAt: now(), contentKey: input.contentKey, preview: input.preview, data: input.data }
      list = [entry, ...list].slice(0, capacity) // the oldest drops
      emit()
      return entry
    },
    remove(id) {
      if (!list.some((entry) => entry.id === id)) return
      list = list.filter((entry) => entry.id !== id)
      emit()
    },
    clear() {
      if (list.length === 0) return
      list = []
      emit()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  }
}

// --- previews ----------------------------------------------------------------------------------------------------------------
// A mini grid of the copied range: each cell's first line of text (a short snippet) and its fill colour.
export function cellRangePreview(clip: CellClipboard): CellRangePreview {
  return {
    rows: clip.height,
    columns: clip.width,
    cells: clip.cells.map((cell) => ({
      row: cell.relativeRow,
      column: cell.relativeColumn,
      rowSpan: cell.rowSpan,
      columnSpan: cell.columnSpan,
      text: cell.contentType === 'text' && cell.textValue !== null ? snippet(cell.textValue) : '',
      fill: validFillColor(parseCellStyle(cell.styleJson).fillColor)
    }))
  }
}

export function snippet(text: string, max = 14): string {
  const first = text.split('\n')[0].trim()
  return first.length > max ? `${first.slice(0, max - 1)}…` : first
}

// A stable content fingerprint (djb2) for collapsing repeats without comparing large payloads field by field.
export function contentFingerprint(value: unknown): string {
  const text = JSON.stringify(value) ?? ''
  let hash = 5381
  for (let i = 0; i < text.length; i++) hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0
  return `${text.length}:${(hash >>> 0).toString(36)}`
}

export function describeEditsCounts(counts: EditsPreview): string {
  const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`
  const parts = [plural(counts.crops, 'crop', 'crops'), plural(counts.marks, 'MW mark', 'MW marks')]
  if (counts.regions > 0) parts.push(plural(counts.regions, 'region', 'regions'))
  return parts.join(' · ')
}

export const KIND_LABELS: Record<ClipboardKind, string> = { crop: 'Crop', cellRange: 'Cell range', shape: 'Shape', edits: 'Edits' }

// "just now", "3 min ago", "2 h ago".
export function timeAgo(createdAt: number, now: number): string {
  const seconds = Math.max(0, Math.round((now - createdAt) / 1000))
  if (seconds < 10) return 'just now'
  if (seconds < 60) return `${seconds} s ago`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes} min ago`
  return `${Math.floor(minutes / 60)} h ago`
}

// --- can a card paste right now? ---------------------------------------------------------------------------------------------
export interface ClipboardContext {
  tab: 'uploadAndLabel' | 'myFigures' | 'gallery'
  // What is open in Upload and Label: a lone image / one layer of a set ('image'), the set headline ('set'), or nothing.
  imageTarget: 'image' | 'set' | null
  figureOpen: boolean
  // A cell is selected in the open figure (the paste anchor).
  hasSelectedCell: boolean
  // A cell or Text Box is being text-edited: pasting a range / shape then would collide with the edit.
  editing: boolean
  // Quantify mode is active: a crop pasted then would leave the mode (the keyboard paste there creates a region instead).
  quantifyActive: boolean
}

export interface CardAvailability {
  enabled: boolean
  hint: string | null
}

const OK: CardAvailability = { enabled: true, hint: null }
const no = (hint: string): CardAvailability => ({ enabled: false, hint })

// The same preconditions the normal paste paths already enforce, stated once so the dimmed state and the real paste agree.
export function cardAvailability(entry: Pick<ClipboardEntry, 'kind' | 'data'>, ctx: ClipboardContext): CardAvailability {
  switch (entry.kind) {
    case 'crop':
      if (ctx.tab !== 'uploadAndLabel' || ctx.imageTarget === null) return no('Open an image to paste')
      return ctx.quantifyActive ? no('Leave Quantify mode to paste a crop') : OK
    case 'edits': {
      if (ctx.tab !== 'uploadAndLabel' || ctx.imageTarget === null) return no('Open an image to paste')
      const kind = (entry.data as { kind?: 'image' | 'set' } | null)?.kind
      if (kind === 'image' && ctx.imageTarget !== 'image') return no('Open an image (not the set) to paste')
      if (kind === 'set' && ctx.imageTarget !== 'set') return no('Open an image set to paste')
      return OK
    }
    case 'cellRange':
      if (ctx.tab !== 'myFigures' || !ctx.figureOpen) return no('Open a figure to paste')
      if (ctx.editing) return no('Finish editing to paste')
      return ctx.hasSelectedCell ? OK : no('Select a cell to paste')
    case 'shape':
      if (ctx.tab !== 'myFigures' || !ctx.figureOpen) return no('Open a figure to paste')
      return ctx.editing ? no('Finish editing to paste') : OK
  }
}
