// §8.3.10 — the suggestion corpora, fetched once per kind and cached for the session; shared by SuggestInput (the plain text
// fields) and the figure-cell editing surfaces (kind `cellText`). Matching and ranking run locally on every keystroke against
// these arrays; nothing here is ever fetched per keystroke.
import type { SuggestionKind } from '../../../shared/suggestionTypes'
import type { CorpusEntry } from '../../../shared/textSuggest'
import { subscribeDataChanged } from './dataInvalidation'
import { isPredictionEnabled } from './predictionSettings'

const corpusCache = new Map<SuggestionKind, CorpusEntry[]>()
const corpusListeners = new Set<() => void>()
export const DATA_TABLES: Record<SuggestionKind, string[]> = {
  proteinName: ['annotations'],
  entryName: ['annotations'],
  figureTitle: ['filesystem_items'],
  imageSetTitle: ['filesystem_items'],
  channelTitle: ['images', 'annotations'],
  // §8.3.10 rev 209 — the text already used in figure cells: any cell / row / panel change, or a figure being trashed.
  cellText: ['figure_cells', 'figure_rows', 'figure_panels', 'filesystem_items']
}
// Tables that only ever matter to the cell-text corpus and change on every committed cell edit: their live refetch is throttled.
const CELL_ONLY_TABLES = new Set(['figure_cells', 'figure_rows', 'figure_panels'])
export const CELL_TEXT_REFRESH_THROTTLE_MS = 2000
// §8.3.10 rev 205 — the used tag names, shared by every kind; refetched when any tag link or any item (trashing) changes.
let tagCache: CorpusEntry[] | null = null
const TAG_TABLES = ['tags', 'annotation_tags', 'filesystem_folder_tags', 'filesystem_image_tags', 'figure_panel_tags', 'filesystem_items', 'annotations']
let invalidationWired = false
let cellNotifyTimer: ReturnType<typeof setTimeout> | null = null

function notifyListeners(): void {
  for (const listener of corpusListeners) listener()
}

export function wireSuggestionInvalidation(): void {
  if (invalidationWired) return
  invalidationWired = true
  for (const table of new Set(Object.values(DATA_TABLES).flat())) {
    subscribeDataChanged(table, () => {
      for (const kind of Object.keys(DATA_TABLES) as SuggestionKind[]) {
        if (!DATA_TABLES[kind].includes(table)) continue
        corpusCache.delete(kind) // refetched on the next focus (or right now, for a focused field)
      }
      if (CELL_ONLY_TABLES.has(table)) {
        // A figure edit can fire many times a minute; a focused cell editor refetches at most once per throttle window.
        if (cellNotifyTimer === null) {
          cellNotifyTimer = setTimeout(() => {
            cellNotifyTimer = null
            notifyListeners()
          }, CELL_TEXT_REFRESH_THROTTLE_MS)
        }
        return
      }
      notifyListeners()
    })
  }
  for (const table of TAG_TABLES) {
    subscribeDataChanged(table, () => {
      tagCache = null
      notifyListeners()
    })
  }
}

export function subscribeCorpusInvalidation(listener: () => void): () => void {
  corpusListeners.add(listener)
  return () => {
    corpusListeners.delete(listener)
  }
}

export function cachedCorpus(kind: SuggestionKind): CorpusEntry[] | undefined {
  return corpusCache.get(kind)
}

export function cachedTags(): CorpusEntry[] | null {
  return tagCache
}

export async function loadTags(): Promise<CorpusEntry[]> {
  if (tagCache) return tagCache
  const fetched = await window.api.suggestions.tags()
  tagCache = fetched
  return fetched
}

// A kind switched off in Settings (§3.7) does no fetch at all.
export async function loadCorpus(kind: SuggestionKind): Promise<CorpusEntry[]> {
  if (!isPredictionEnabled(kind)) return []
  const cached = corpusCache.get(kind)
  if (cached) return cached
  const fetched = await window.api.suggestions.corpus(kind)
  corpusCache.set(kind, fetched)
  return fetched
}
