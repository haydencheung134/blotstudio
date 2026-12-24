// §7.1.10 — types shared by the read-only `librarySearch:query` IPC and the overlay.

// The kind chips. `all` is the default; every other chip is one result group.
export type LibrarySearchKind = 'imagesAndSets' | 'folders' | 'figures' | 'crops' | 'figureText'
export type LibrarySearchChip = 'all' | LibrarySearchKind

// Group order in the overlay (§7.1.10): Images & sets, Figures, Crops, Folders, Figure text.
export const LIBRARY_SEARCH_GROUP_ORDER: readonly LibrarySearchKind[] = ['imagesAndSets', 'figures', 'crops', 'folders', 'figureText']

export type LibrarySearchResultKind = 'image' | 'imageSet' | 'folder' | 'figure' | 'template' | 'crop' | 'figureText'

export interface LibrarySearchRow {
  kind: LibrarySearchResultKind
  group: LibrarySearchKind
  // image / imageSet / folder / figure / template: the item id. crop: the annotation id.
  // figureText: the figure panel id (see cellId / shapeId for the match inside it).
  id: string
  title: string
  // Muted folder path (a crop shows its source image first).
  path: string
  matchedField: string
  snippet: string
  highlight: [start: number, end: number]
  // figureText only: the matching grid cell or Text Box shape.
  cellId?: string
  shapeId?: string
  // figure / template / figureText: whether the figure is a template (selects the panel-list mode).
  isTemplate?: boolean
}

export interface LibrarySearchRequest {
  q: string
  kinds: readonly LibrarySearchKind[]
  // Maximum rows returned per group (the overlay shows 25 and offers "Show N more").
  limit: number
}

export interface LibrarySearchResponse {
  rows: LibrarySearchRow[]
  // Total matches per group before `limit` was applied.
  totals: Record<LibrarySearchKind, number>
}

export interface LibrarySearchApi {
  query(request: LibrarySearchRequest): Promise<LibrarySearchResponse>
}
