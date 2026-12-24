// §10A - the Gallery's shared types: one list entry per figure, the remembered view settings, and the rendition kinds.
// Pure (no DB, no Electron) so the main process, the renderer and the verify scripts share the exact same definitions.
import { isViewMode, type ViewMode } from './galleryView'
import { clampStripHeight, DEFAULT_STRIP_HEIGHT } from './galleryStrip'

export type GallerySortKey = 'edited' | 'created' | 'title' | 'folder' | 'crops' | 'viewed' | 'relevance'
export type GalleryGroupBy = 'none' | 'month' | 'folder' | 'tag'
export type GalleryDateField = 'edited' | 'created'

// 4 stops (small / medium / large / extra large): the card's render width in CSS px.
export const GALLERY_SIZE_PX: readonly number[] = [140, 200, 280, 380]
export const GALLERY_SIZE_LABELS: readonly string[] = ['Small', 'Medium', 'Large', 'Extra large']

export interface GallerySettings {
  sort: Exclude<GallerySortKey, 'relevance'>
  ascending: boolean
  groupBy: GalleryGroupBy
  sizeStop: number
  sidebarCollapsed: boolean
  collapsedFacets: string[] // the collapsed left-strip sections (`filters`, `info`, `quick`, ...)
  dateField: GalleryDateField
  view: ViewMode // rev 232: `All` or 1-4 slots, remembered
  stripHeight: number // rev 232: the film strip's height, remembered
}

export const DEFAULT_GALLERY_SETTINGS: GallerySettings = {
  sort: 'edited',
  ascending: false,
  groupBy: 'none',
  sizeStop: 1,
  sidebarCollapsed: false,
  collapsedFacets: [],
  dateField: 'edited',
  view: 'all',
  stripHeight: DEFAULT_STRIP_HEIGHT
}

const SORTS = ['edited', 'created', 'title', 'folder', 'crops', 'viewed'] as const
const GROUPS: readonly GalleryGroupBy[] = ['none', 'month', 'folder', 'tag']

// Tolerant: a hand-edited / older settings file never breaks the tab; each bad field falls back on its own.
export function normalizeGallerySettings(value: unknown): GallerySettings {
  const d = DEFAULT_GALLERY_SETTINGS
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return { ...d, collapsedFacets: [] }
  const v = value as Record<string, unknown>
  const stop = typeof v.sizeStop === 'number' && Number.isInteger(v.sizeStop) && v.sizeStop >= 0 && v.sizeStop < GALLERY_SIZE_PX.length ? v.sizeStop : d.sizeStop
  return {
    sort: (SORTS as readonly unknown[]).includes(v.sort) ? (v.sort as GallerySettings['sort']) : d.sort,
    ascending: typeof v.ascending === 'boolean' ? v.ascending : d.ascending,
    groupBy: GROUPS.includes(v.groupBy as GalleryGroupBy) ? (v.groupBy as GalleryGroupBy) : d.groupBy,
    sizeStop: stop,
    sidebarCollapsed: typeof v.sidebarCollapsed === 'boolean' ? v.sidebarCollapsed : d.sidebarCollapsed,
    collapsedFacets: Array.isArray(v.collapsedFacets) ? v.collapsedFacets.filter((x): x is string => typeof x === 'string') : [],
    dateField: v.dateField === 'created' ? 'created' : 'edited',
    view: isViewMode(v.view) ? v.view : d.view,
    stripHeight: clampStripHeight(v.stripHeight)
  }
}

// One figure as the Gallery sees it: everything sort / group / facets / search need, no render data.
export interface GalleryFigure {
  id: string
  title: string
  folderId: string | null
  folderPath: string // '' = the library root; otherwise 'Parent/Child'
  createdAt: string
  editedAt: string
  notes: string
  tags: string[]
  proteins: string[] // distinct protein_name of the crops used
  entryNames: string[] // distinct entry_name of the crops used
  cellText: string // the figure's text cells, joined
  cropCount: number
  // §10A.4 (schema v23)
  starred: boolean
  lastViewedAt: string | null
  viewCount: number
  locked?: boolean // K-11 (Prompt 284): the figure is locked (figure_panels.locked_at), so Move to Trash is refused
}

export type GalleryRenditionKind = 'thumb' | 'view' | 'full'
export const GALLERY_RENDITION_WIDTH: Record<'thumb' | 'view', number> = { thumb: 320, view: 960 }

// What the main process knows about a figure's renditions: its current content hash, which sizes exist for it, and the hash of the most
// recent OLDER render (shown with an `Updating` mark until the new one lands).
// The size of the figure's FULL render in pixels (3x the figure's own units): what Compare's `Same scale` and the viewer need to compare figure sizes.
export interface GalleryFigureMeta {
  fullWidth: number
  fullHeight: number
}

export interface GalleryRenditionInfo {
  figureId: string
  hash: string
  have: GalleryRenditionKind[]
  previousHash: string | null
  meta: GalleryFigureMeta | null
}

// §10A.5 - copy / save. Files are staged in a temp batch, then placed on the OS clipboard as a FILE LIST (so they paste as several pictures).
export interface GalleryFilesApi {
  stageCopyFile: (batchId: string, fileName: string, data: ArrayBuffer) => Promise<void>
  // Puts the staged files, in this order, on the clipboard as a file list. Windows: PowerShell Set-Clipboard; macOS: NSFilenamesPboardType.
  copyStagedFiles: (batchId: string, fileNames: string[]) => Promise<void>
  discardCopyBatch: (batchId: string) => Promise<void>
  // Native folder picker; null when cancelled. Only a folder returned here may later be written to.
  pickFolder: () => Promise<string | null>
  // Writes a PNG (bytes) or SVG (text) into a folder chosen with pickFolder, never overwriting: returns the final file name.
  writeFileInFolder: (folder: string, fileName: string, data: ArrayBuffer | string) => Promise<string>
}

export interface GalleryApi extends GalleryLibraryApi, GalleryFilesApi {
  list: () => Promise<GalleryFigure[]>
  // The current content hash + which renditions exist, for these figures (the visible ones). A figure that is not live is omitted.
  renditionInfo: (figureIds: string[]) => Promise<GalleryRenditionInfo[]>
  // A stored rendition as a data URL, or null when it does not exist.
  getRendition: (figureId: string, hash: string, kind: GalleryRenditionKind) => Promise<string | null>
  // Stores a rendered PNG under the hash it was rendered for. Refused (false) when the figure has changed since (the hash is stale).
  saveRendition: (figureId: string, hash: string, kind: GalleryRenditionKind, data: ArrayBuffer) => Promise<boolean>
  // Records the full render's pixel size for this hash (written when a figure is rendered).
  saveMeta: (figureId: string, hash: string, meta: GalleryFigureMeta) => Promise<void>
  // Retention: removes renditions of figures that no longer exist / are templates / are trashed, and superseded hashes.
  sweep: () => Promise<{ removedFigures: number; removedHashes: number }>
}

// The filter half of the query model (Prompt 111 adds operator chips that feed the SAME structure).
export interface GalleryFilters {
  tags: string[]
  tagMode: 'all' | 'any'
  proteins: string[]
  proteinMode: 'all' | 'any'
  date: { field: GalleryDateField; year: number; month: number | null } | null
  folder: string | null
  // §10A.4 operator chips. before: / after: keep the EXPRESSION typed (`2026-03`, `last 7 days`) so a saved album stays live.
  after: string | null
  before: string | null
  starred: boolean
  hasNotes: boolean
  recent: boolean
}

export interface GalleryQuery {
  text: string
  filters: GalleryFilters
}

export const EMPTY_GALLERY_FILTERS: GalleryFilters = { tags: [], tagMode: 'all', proteins: [], proteinMode: 'all', date: null, folder: null, after: null, before: null, starred: false, hasNotes: false, recent: false }

export interface GalleryAlbum {
  id: string
  name: string
  queryJson: string
  sortOrder: number
  createdAt: string
}

// The gallery-state half of the API added by schema v23. Plain writes: NOT undo history.
export interface GalleryLibraryApi {
  setStarred: (figureId: string, starred: boolean) => Promise<boolean>
  recordViewed: (figureId: string) => Promise<void>
  listAlbums: () => Promise<GalleryAlbum[]>
  createAlbum: (name: string, queryJson: string) => Promise<GalleryAlbum | null>
  renameAlbum: (id: string, name: string) => Promise<boolean>
  deleteAlbum: (id: string) => Promise<boolean>
  reorderAlbums: (orderedIds: string[]) => Promise<void>
}
