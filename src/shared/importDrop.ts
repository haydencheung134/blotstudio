// §8.2.4 (rev 203) — dragging files from the Import strip onto the library tree. The PURE parts live here and are used
// by both the renderer (what the pointer is over, which visual to show) and the main process (the wedge's persisted
// manual order, planned inside the import's own mutateMany so one undo reverts both).
import { compareDefaultFilesystemItems, filesystemTypeRank } from './filesystemOrder'
import type { FilesystemItemRow } from './filesystemTypes'

// The custom drag payload type (JSON array of absolute file paths). Told apart from the tree's own move drag
// ('application/x-blotstudio-filesystem-reorder') and from OS file drags ('Files').
export const IMPORT_DRAG_TYPE = 'application/x-blotstudio-import-paths'

// What the import commit should do beyond inserting the images (all inside the SAME mutateMany).
export type ImportJoin = { kind: 'combine'; targetImageId: string } | { kind: 'addLayers'; setId: string }
export interface ImportDropOptions {
  // Place the new entries at this index of the parent's persisted manual order (leaf siblings; folders sort first).
  wedgeIndex?: number
  join?: ImportJoin
}

// --- what is the pointer over? ----------------------------------------------------------------------------------------
export type DropRowKind = 'folder' | 'image' | 'set' | 'setMember' | 'other'

export type ImportDropTarget =
  | { kind: 'wedge'; rowId: string; placement: 'before' | 'after' }
  | { kind: 'folder'; id: string }
  | { kind: 'image'; id: string; replace: boolean }
  | { kind: 'set'; id: string }
  | { kind: 'none' } // a row that is not a target: the cursor shows no-drop

// Rows are 28px; the top and bottom EDGE_PX of a row mean "between rows" (the wedge), the middle means "this row".
export const WEDGE_EDGE_PX = 6

export function resolveImportDropTarget(opts: {
  rowKind: DropRowKind
  rowId: string
  yInRow: number
  rowHeight: number
  manualOrder: boolean // no sort column, no search filter (§7.1.8): the only mode with an insertion line
  alt: boolean
}): ImportDropTarget {
  const { rowKind, rowId, yInRow, rowHeight, manualOrder, alt } = opts
  if (rowKind === 'setMember' || rowKind === 'other') return { kind: 'none' }
  if (manualOrder) {
    if (yInRow < WEDGE_EDGE_PX) return { kind: 'wedge', rowId, placement: 'before' }
    if (yInRow > rowHeight - WEDGE_EDGE_PX) return { kind: 'wedge', rowId, placement: 'after' }
  }
  if (rowKind === 'folder') return { kind: 'folder', id: rowId }
  if (rowKind === 'set') return { kind: 'set', id: rowId } // Alt has no extra meaning on a set
  return { kind: 'image', id: rowId, replace: alt }
}

// Alt-Replace needs exactly one file (§8.2.4); the caller shows "Replace needs a single file" and does nothing.
export function replaceNeedsSingleFile(fileCount: number): boolean {
  return fileCount !== 1
}

// What a row highlight looks like while dragging.
export type DropVisual = { highlight: 'none' | 'soft' | 'replace'; label: string | null; line: { rowId: string; placement: 'before' | 'after' } | null }
export function dropVisual(target: ImportDropTarget): DropVisual {
  switch (target.kind) {
    case 'wedge':
      return { highlight: 'none', label: null, line: { rowId: target.rowId, placement: target.placement } }
    case 'folder':
    case 'set':
      return { highlight: 'soft', label: null, line: null }
    case 'image':
      return target.replace ? { highlight: 'replace', label: 'Replace', line: null } : { highlight: 'soft', label: null, line: null }
    default:
      return { highlight: 'none', label: null, line: null }
  }
}

// --- the wedge's place in the persisted manual order (§7.1.1.1) ---------------------------------------------------------
type Sibling = Pick<FilesystemItemRow, 'id' | 'parent_id' | 'type' | 'sort_order' | 'name'>

// The index, among the parent's LEAF siblings (images, sets, ...; folders are ordered separately and sort first), at
// which a wedge before/after `rowId` inserts. A wedge next to a FOLDER means "above all leaves" (index 0), because
// the new entries are leaves and folders always come first.
export function wedgeInsertIndex(siblings: readonly Sibling[], rowId: string, placement: 'before' | 'after'): number {
  const ordered = [...siblings].sort((a, b) => filesystemTypeRank(a) - filesystemTypeRank(b) || compareDefaultFilesystemItems(a as FilesystemItemRow, b as FilesystemItemRow))
  const leaves = ordered.filter((item) => filesystemTypeRank(item) === 1)
  const row = ordered.find((item) => item.id === rowId)
  if (!row || filesystemTypeRank(row) === 0) return 0
  const at = leaves.findIndex((item) => item.id === rowId)
  return placement === 'before' ? at : at + 1
}

// The sort_order every affected sibling takes once `newIds` are inserted at `index` of the leaf group. Existing
// siblings whose value already matches are omitted. (Folders' own order is untouched.)
export function planWedgeSortOrders(siblings: readonly Sibling[], newIds: readonly string[], index: number): Map<string, number> {
  const leaves = siblings.filter((item) => filesystemTypeRank(item) === 1).sort((a, b) => compareDefaultFilesystemItems(a as FilesystemItemRow, b as FilesystemItemRow))
  const at = Math.max(0, Math.min(index, leaves.length))
  const sequence: Array<{ id: string; sort_order: number | null }> = [
    ...leaves.slice(0, at).map((item) => ({ id: item.id, sort_order: item.sort_order })),
    ...newIds.map((id) => ({ id, sort_order: null })),
    ...leaves.slice(at).map((item) => ({ id: item.id, sort_order: item.sort_order }))
  ]
  const result = new Map<string, number>()
  sequence.forEach((entry, position) => {
    if (entry.sort_order !== position) result.set(entry.id, position)
  })
  return result
}
