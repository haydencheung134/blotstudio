import type { FilesystemItemRow } from '../../../../shared/filesystemTypes'
import { compareDefaultFilesystemItems, filesystemTypeRank } from '../../../../shared/filesystemOrder'
import type { TreeNode } from './treeModel'

// §7.1.2 — shared by both Filesystem View tree UIs (Upload-and-Label's FilesystemTree.tsx and My
// Figures' PanelList.tsx): the click-to-sort state machine, the per-row comparator (folders-first,
// a SINGLE active column, untagged-tags-always-last), and the derived Tags cell accessor. Pure,
// no React — each tree UI owns its OWN `sortColumns` state (My Figures and Upload-and-Label sort
// independently of each other; nothing in §7.1.2 says they share sort STATE, only sort BEHAVIOUR),
// but both call these exact same functions so the behaviour itself can never drift between them.

export type SortField = 'name' | 'created' | 'edited' | 'tags'
export type SortDirection = 'desc' | 'asc'

export interface SortColumnState {
  field: SortField
  direction: SortDirection
}

// §7.1.2's own pseudocode, implemented 1:1 — SINGLE active sort field only, rev 55. Return type
// stays `SortColumnState[]` (array of length 0 or 1 only, never 2) rather than a bare nullable
// object, so every call site (both trees, the crop browser) keeps working unchanged.
export function clickColumn(sortColumns: readonly SortColumnState[], field: SortField): SortColumnState[] {
  const current = sortColumns[0]

  if (!current || current.field !== field) {
    // 1st click on a column: becomes the (only) active sort, big-to-small — replaces whatever
    // field was previously active, if any.
    return [{ field, direction: 'desc' }]
  }
  if (current.direction === 'desc') {
    // 2nd click on the SAME column.
    return [{ field, direction: 'asc' }]
  }
  // 3rd click on the SAME column: reverts the whole tree to its default.
  return []
}

// §7.1.2: "an image row's Tags cell is the alphabetically-joined DISTINCT set of tag names across
// crop and image-owned tags; a folder's own tags; or a figurePanel row's own tags directly.
// imageSet rows always show empty — computed server-side in one bulk query
// (filesystemRepository.ts's listActiveItems, alongside image_set_id) rather than
// per-row here, for the same reason those two are also joined in bulk rather than queried per row.
// This accessor just names that pre-joined field so call sites don't reach into `.tags ?? ''`
// directly.
export function tagsForRow(item: FilesystemItemRow): string {
  return item.tags ?? ''
}

function fieldValue(item: FilesystemItemRow, field: SortField): string {
  switch (field) {
    case 'name':
      return item.name
    case 'created':
      return item.created_at
    case 'edited':
      return item.last_edited_at
    case 'tags':
      return tagsForRow(item)
  }
}

// `desc` ("big to small") is Z→a for name/tags, newest→oldest for created/edited — in every case
// that's exactly the negation of plain ascending value order, so direction only ever flips sign
// once ascendingCmp is computed; the untagged-always-last rule for `tags` is direction-independent
// and handled before that (checked first, returned early).
export function compareByColumn(a: FilesystemItemRow, b: FilesystemItemRow, column: SortColumnState): number {
  const { field, direction } = column

  if (field === 'tags') {
    const aEmpty = tagsForRow(a) === ''
    const bEmpty = tagsForRow(b) === ''
    if (aEmpty !== bEmpty) return aEmpty ? 1 : -1 // untagged rows always sort to the end
    if (aEmpty && bEmpty) return 0
  }

  const av = fieldValue(a, field)
  const bv = fieldValue(b, field)
  const ascendingCmp = field === 'name' || field === 'tags' ? av.localeCompare(bv, undefined, { sensitivity: 'base' }) : av < bv ? -1 : av > bv ? 1 : 0
  return direction === 'desc' ? -ascendingCmp : ascendingCmp
}

export function compareRows(a: FilesystemItemRow, b: FilesystemItemRow, sortColumns: readonly SortColumnState[]): number {
  const typeCmp = filesystemTypeRank(a) - filesystemTypeRank(b)
  if (typeCmp !== 0) return typeCmp

  if (sortColumns.length === 0) {
    return compareDefaultFilesystemItems(a, b)
  }
  for (const column of sortColumns) {
    const cmp = compareByColumn(a, b, column)
    if (cmp !== 0) return cmp
  }
  return 0
}

// "A tree is inherently hierarchical, so 'sorting' only ever means re-ordering SIBLINGS within one
// folder level... applied recursively at every level of the tree, not a flattened global sort."
// Mutates `nodes` (and every descendant's own children array) in place — same convention
// treeModel.ts's own tree-building already used before this module existed, safe here because
// callers always sort a freshly-built tree that nothing else yet holds a reference to.
export function sortTreeRecursive(nodes: TreeNode[], sortColumns: readonly SortColumnState[]): void {
  nodes.sort((a, b) => compareRows(a.item, b.item, sortColumns))
  for (const node of nodes) {
    sortTreeRecursive(node.children, sortColumns)
    // An image set's layer rows always read in channel order (C1, C2, ...), whatever the column sort.
    if (node.item.type === 'imageSet') node.children.sort(compareLayerRows)
  }
}

function channelNumber(item: FilesystemItemRow): number {
  const n = Number(item.channel_slot?.slice(1))
  return Number.isFinite(n) && n > 0 ? n : Number.MAX_SAFE_INTEGER
}

export function compareLayerRows(a: TreeNode, b: TreeNode): number {
  return channelNumber(a.item) - channelNumber(b.item) || a.item.name.localeCompare(b.item.name, undefined, { sensitivity: 'base' })
}
