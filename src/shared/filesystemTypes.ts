// Shared between main (repository/IPC), preload (bridge surface), and renderer (hook/tree UI) —
// no Electron or Node imports here so it can be included by both the node and web tsconfigs.

export type FilesystemItemType = 'folder' | 'image' | 'imageSet' | 'figurePanel' | 'figurePanelTemplate'

export interface FilesystemItemRow {
  id: string
  parent_id: string | null
  type: FilesystemItemType
  name: string
  is_archived: 0 | 1
  sort_order: number
  created_at: string
  last_edited_at: string
  // §7.3.1: present (non-null) only for type === 'image' rows — LEFT JOINed in from `images` by
  // listActiveItems() so the tree can show star state / set membership without a second query.
  // Optional (not just nullable) because functions that return a plain filesystem_items row
  // (createFolder, etc.) never populate these — they're absent there, not explicitly null.
  image_set_id?: string | null
  // Set members only (LEFT JOINed with image_set_id): 'C1'..'Cn', used to order a set's layer rows.
  channel_slot?: string | null
  // §7.1.2 — derived (never stored on this row directly), computed by listActiveItems(): an
  // image's DISTINCT crop-tag plus image-owned-tag union, alphabetically joined ("control, GAPDH"); a
  // folder and figurePanel/figurePanelTemplate rows use their own tags; '' for imageSet rows and functions
  // that return a plain filesystem_items row without this join (createFolder, etc. — absent, not
  // explicitly '', same optionality reasoning as image_set_id above).
  tags?: string
}

export interface MoveResult {
  ok: boolean
  error?: string
}

// FT-5: `moved` items changed folder; `skipped` is one line saying what was left alone (a folder never moves into itself or its own subfolder), else null
export interface MoveManyResult {
  ok: boolean
  moved: number
  skipped: string | null
  error?: string
}

export type FilesystemReorderPlacement = 'before' | 'after'

export interface ReorderResult {
  ok: boolean
  changed: boolean
  error?: string
}

// §12.3 — a Trash row: the plain filesystem_items row plus its ORIGINAL parent's display path
// (computed server-side, filesystemRepository.ts's breadcrumbForParent — walks parent_id
// regardless of the parent's own archived state, so a doubly-archived case still shows where the
// item used to live).
export interface TrashItemRow extends FilesystemItemRow {
  originalParentPath: string
}

// §12.3 — shown before archiving image rows whose crops would otherwise lose their final live
// channel. `id` identifies the displayed crop row; region-wide discard is resolved server-side.
export interface ArchiveCropWarning {
  id: string
  name: string
}

export interface ArchiveManyOptions {
  discardAffectedCrops?: boolean
}

export interface FilesystemApi {
  list(): Promise<FilesystemItemRow[]>
  createFolder(parentId: string | null): Promise<FilesystemItemRow>
  rename(id: string, name: string): Promise<void>
  getTagNames(id: string): Promise<string[] | undefined>
  replaceTagNames(id: string, tagNames: string[]): Promise<boolean>
  archive(id: string): Promise<void>
  getArchiveCropWarnings(ids: string[]): Promise<ArchiveCropWarning[]>
  archiveMany(ids: string[], options?: ArchiveManyOptions): Promise<void>
  move(id: string, newParentId: string | null): Promise<MoveResult>
  // FT-5: several items into one folder in ONE undo step
  moveMany(ids: string[], newParentId: string | null): Promise<MoveManyResult>
  reorder(draggedId: string, targetId: string, placement: FilesystemReorderPlacement): Promise<ReorderResult>
  // §12.3's Trash view.
  listTrash(): Promise<TrashItemRow[]>
  restore(id: string): Promise<void>
}
