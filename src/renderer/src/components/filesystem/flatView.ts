// §7.1.11 (rev 227) - Spill: the folder hierarchy replaced by ONE list of every leaf item, as PURE functions (no React, no DOM). Both browsers
// call `buildFlatRoots`; the hooks then run the ordinary search / flatten / select pipeline over the result, so rows behave exactly as in the tree.
import type { FilesystemItemRow } from '../../../../shared/filesystemTypes'
import type { TreeNode } from './treeModel'
import { compareByColumn, compareLayerRows, type SortColumnState } from './treeSort'

export const FLAT_PATH_SEPARATOR = ' / '

// Manual order (no sort column) has no meaning across folders: Spill lists by Name, ascending, and SHOWS that (the header indicator uses these
// columns). The stored manual order is never touched; it returns when Flat is switched off.
export const FLAT_FALLBACK_SORT: readonly SortColumnState[] = [{ field: 'name', direction: 'asc' }]

export function effectiveFlatSort(sortColumns: readonly SortColumnState[]): readonly SortColumnState[] {
  return sortColumns.length === 0 ? FLAT_FALLBACK_SORT : sortColumns
}

// An item is shown only if every ancestor folder is still in `rows` (the active, non-archived list): a trashed folder hides everything inside it,
// exactly as buildTree drops children of a missing parent. Cycle-safe.
function isReachable(item: FilesystemItemRow, byId: ReadonlyMap<string, FilesystemItemRow>): boolean {
  const seen = new Set<string>()
  let parentId = item.parent_id
  while (parentId !== null) {
    if (seen.has(parentId)) return false
    seen.add(parentId)
    const parent = byId.get(parentId)
    if (!parent) return false
    parentId = parent.parent_id
  }
  return true
}

function compareFlat(a: FilesystemItemRow, b: FilesystemItemRow, columns: readonly SortColumnState[]): number {
  for (const column of columns) {
    const cmp = compareByColumn(a, b, column)
    if (cmp !== 0) return cmp
  }
  return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id)
}

// `isLeaf` picks the rows the browser lists (Upload and Label: images and image sets; My Figures: one figure type). With `nestSetMembers` an image
// that belongs to a set becomes a layer row under its set (the set stays ONE row); a member whose set is not listed is dropped, as in the tree.
export function buildFlatRoots(
  rows: readonly FilesystemItemRow[],
  isLeaf: (item: FilesystemItemRow) => boolean,
  sortColumns: readonly SortColumnState[],
  nestSetMembers: boolean
): TreeNode[] {
  const byId = new Map(rows.map((row) => [row.id, row]))
  const columns = effectiveFlatSort(sortColumns)
  const nodes = new Map<string, TreeNode>()
  for (const row of rows) {
    if (row.type !== 'folder' && isLeaf(row) && isReachable(row, byId)) nodes.set(row.id, { item: row, children: [] })
  }
  const roots: TreeNode[] = []
  for (const node of nodes.values()) {
    const { item } = node
    if (nestSetMembers && item.type === 'image' && item.image_set_id != null) {
      nodes.get(item.image_set_id)?.children.push(node)
      continue
    }
    roots.push(node)
  }
  roots.sort((a, b) => compareFlat(a.item, b.item, columns))
  for (const node of roots) if (node.item.type === 'imageSet') node.children.sort(compareLayerRows)
  return roots
}

// The folder names from the top down, e.g. `Gels / 2024`; '' for a root item (nothing is shown for it).
export function folderPathOf(item: FilesystemItemRow, byId: ReadonlyMap<string, FilesystemItemRow>): string {
  const names: string[] = []
  const seen = new Set<string>()
  let parentId = item.parent_id
  while (parentId !== null && !seen.has(parentId)) {
    seen.add(parentId)
    const parent = byId.get(parentId)
    if (!parent) break
    names.unshift(parent.name)
    parentId = parent.parent_id
  }
  return names.join(FLAT_PATH_SEPARATOR)
}

export function folderPathsFor(rows: readonly FilesystemItemRow[], ids: Iterable<string>): Map<string, string> {
  const byId = new Map(rows.map((row) => [row.id, row]))
  const out = new Map<string, string>()
  for (const id of ids) {
    const item = byId.get(id)
    if (item) out.set(id, folderPathOf(item, byId))
  }
  return out
}

// A short form for the row: when the path is longer than `maxChars` the OUTER folders are dropped (the nearest folder is the useful part) and an
// ellipsis leads, e.g. `... / B / C`. The full path is always on the hover title. The nearest folder alone is kept even if it is itself too long
// (the cell's CSS ellipsis trims it).
export function truncateFolderPath(path: string, maxChars: number): string {
  if (path.length <= maxChars) return path
  const parts = path.split(FLAT_PATH_SEPARATOR)
  let kept = parts[parts.length - 1]
  let used = 0
  for (let i = parts.length - 2; i >= 0; i -= 1) {
    const next = `${parts[i]}${FLAT_PATH_SEPARATOR}${kept}`
    if (`…${FLAT_PATH_SEPARATOR}${next}`.length > maxChars) break
    kept = next
    used += 1
  }
  return used === parts.length - 1 ? path : `…${FLAT_PATH_SEPARATOR}${kept}`
}

// Every folder above `id`, nearest first (what the tree must expand to reveal it); a set member's set comes first.
export function ancestorIdsOf(rows: readonly FilesystemItemRow[], id: string): string[] {
  const byId = new Map(rows.map((row) => [row.id, row]))
  const item = byId.get(id)
  if (!item) return []
  const out: string[] = []
  let next: string | null = item.type === 'image' && item.image_set_id != null ? item.image_set_id : item.parent_id
  while (next !== null && !out.includes(next)) {
    out.push(next)
    next = byId.get(next)?.parent_id ?? null
  }
  return out
}

// UI-3 (Prompt 147) - the Spill (Flat) row's origin indication is a compact, right-aligned muted CHIP, never a second line and never at the title's expense:
//   * the chip shows only the PARENT folder's name (the last segment of the path; the full path is in its tooltip and in the row's tooltip);
//   * it may take at most ORIGIN_CHIP_MAX_FRACTION of the name cell (so the title always keeps at least 70% of it) and it shrinks first (CSS flex-shrink);
//   * it is not drawn at all when the name cell is narrower than ORIGIN_CHIP_MIN_CELL_PX.
export const ORIGIN_CHIP_MAX_FRACTION = 0.3
export const ORIGIN_CHIP_MIN_CELL_PX = 240
export function originChipLabel(folderPath: string): string {
  const parts = folderPath.split(FLAT_PATH_SEPARATOR)
  return parts[parts.length - 1] ?? ''
}
export function showOriginChip(nameCellWidth: number): boolean {
  return nameCellWidth >= ORIGIN_CHIP_MIN_CELL_PX
}
// The chip's widest possible size in a name cell of this width (its text may need less).
export function originChipMaxWidth(nameCellWidth: number): number {
  return showOriginChip(nameCellWidth) ? Math.floor(nameCellWidth * ORIGIN_CHIP_MAX_FRACTION) : 0
}
