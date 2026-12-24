import type { CorpusEntry } from './textSuggest'

// §8.3.10 — the field kinds that get text suggestions; each has its OWN corpus (they never mix).
export type SuggestionKind = 'proteinName' | 'entryName' | 'figureTitle' | 'imageSetTitle' | 'channelTitle' | 'cellText'

export interface SuggestionsApi {
  // Library corpus only (distinct, non-empty, archived items excluded, auto-generated placeholder
  // names excluded); the built-in starter list is merged in the renderer. Read-only.
  corpus(kind: SuggestionKind): Promise<CorpusEntry[]>
  // §8.3.10 rev 205 — the tag names currently in use (image, folder, panel and crop tags; tags attached only to trashed items
  // excluded). `count` = items using the tag. Offered by EVERY kind, ranked after the library's own names. Read-only.
  tags(): Promise<CorpusEntry[]>
}

// Auto-generated default names: noise, not vocabulary.
export const PLACEHOLDER_TITLE_PATTERN = /^Untitled (figure panel|figure|image set) \d+$/
