import type { FilesystemItemRow } from '../../../../shared/filesystemTypes'
import { sortTreeRecursive, type SortColumnState } from './treeSort'
import { compareByRelevance, matchTier } from './entrySearch'
import { compareRows } from './treeSort'

export interface TreeNode {
  item: FilesystemItemRow
  children: TreeNode[]
  // A search-pruned node can deliberately retain this truth even when its displayed child list
  // is empty, so a matching folder with ordinary hidden children still renders as collapsed.
  hasHiddenChildren?: boolean
}

// Builds a tree from the flat, already is_archived=0-filtered row list. Children are only
// attached under a parent that itself survived the filter — an archived folder's still-active
// children (never physically touched, §7.3) simply have no reachable root and are correctly
// excluded, satisfying the spec's "filters is_archived=0 recursively" without a second query.
// §7.1.2: `sortColumns` defaults to `[]` — every pre-existing call site (and any future one that
// doesn't care about sorting, e.g. usePanelList's own `allNodeById` cycle-check index) still gets
// a sane, deterministic default order (folders-first, name-ascending, §7.1.2's own default) rather
// than arbitrary DB row order.
export function buildTree(
  rows: FilesystemItemRow[],
  sortColumns: readonly SortColumnState[] = [],
  // Upload-and-Label only: an image-set member row is nested under its set's own row (its layer
  // rows) instead of its folder. A member whose set row is not in `rows` is dropped.
  nestSetMembers = false
): TreeNode[] {
  const nodeById = new Map<string, TreeNode>()
  for (const item of rows) {
    nodeById.set(item.id, { item, children: [] })
  }

  const roots: TreeNode[] = []
  for (const item of rows) {
    const node = nodeById.get(item.id)
    if (!node) continue
    if (nestSetMembers && item.type === 'image' && item.image_set_id != null) {
      nodeById.get(item.image_set_id)?.children.push(node)
      continue
    }
    if (item.parent_id !== null && nodeById.has(item.parent_id)) {
      nodeById.get(item.parent_id)!.children.push(node)
    } else if (item.parent_id === null) {
      roots.push(node)
    }
    // else: parent_id is set but not present in the filtered set (archived/missing parent) —
    // deliberately dropped, not promoted to root.
  }

  sortTreeRecursive(roots, sortColumns)

  return roots
}

export interface FlatRow {
  node: TreeNode
  depth: number
}

// §7.1.1: "totalRows (the flattened, currently-visible row count including nested children of
// expanded folders) ... collapsed folders' children are excluded from totalRows entirely, not
// just hidden."
export function flattenVisible(roots: TreeNode[], expandedIds: ReadonlySet<string>): FlatRow[] {
  const out: FlatRow[] = []
  const walk = (nodes: TreeNode[], depth: number): void => {
    for (const node of nodes) {
      out.push({ node, depth })
      if (node.children.length > 0 && expandedIds.has(node.item.id)) {
        walk(node.children, depth + 1)
      }
    }
  }
  walk(roots, 0)
  return out
}

export interface SearchTreeResult {
  roots: TreeNode[]
  matchIds: Set<string>
  forceExpandedIds: Set<string>
}

// Builds the temporary search view without touching persisted expansion state. Nodes outside the
// matched-path set disappear; matching siblings are relevance-ranked only in their existing slots,
// so context-only folders retain their sibling positions.
export function pruneTreeForSearch(roots: TreeNode[], query: string): SearchTreeResult {
  const matchIds = new Set<string>()
  const forceExpandedIds = new Set<string>()

  const walk = (nodes: TreeNode[]): TreeNode[] => {
    const visible = nodes.flatMap((node) => {
      const children = walk(node.children)
      const isMatch = matchTier(node.item.name, query) !== null
      if (!isMatch && children.length === 0) return []
      if (isMatch) matchIds.add(node.item.id)
      if (children.length > 0) forceExpandedIds.add(node.item.id)
      return [{ item: node.item, children, hasHiddenChildren: node.children.length > children.length }]
    })

    const matchingIndexes = visible
      .map((node, index) => matchIds.has(node.item.id) ? index : -1)
      .filter((index) => index >= 0)
    const rankedMatches = matchingIndexes
      .map((index) => visible[index])
      .sort((a, b) => compareByRelevance(a.item, b.item, (item) => matchTier(item.name, query), (aItem, bItem) => compareRows(aItem, bItem, [])))
    matchingIndexes.forEach((index, rankedIndex) => { visible[index] = rankedMatches[rankedIndex] })
    return visible
  }

  return { roots: walk(roots), matchIds, forceExpandedIds }
}

// §7.3 Move cycle check needs "is target a descendant of the moved item" on the client too, so
// drag-over can be rejected visually before even calling the IPC move (which re-checks
// authoritatively against the DB).
export function isDescendant(nodeById: Map<string, TreeNode>, ancestorId: string, candidateId: string): boolean {
  const ancestor = nodeById.get(ancestorId)
  if (!ancestor) return false
  const stack = [...ancestor.children]
  while (stack.length > 0) {
    const n = stack.pop()!
    if (n.item.id === candidateId) return true
    stack.push(...n.children)
  }
  return false
}

// Upload target resolution: the selected item's containing folder — itself if it's a folder,
// its parent if it's a non-folder item, root if nothing is selected.
export function resolveUploadFolder(nodeById: Map<string, TreeNode>, selectedId: string | null): string | null {
  if (!selectedId) return null
  const node = nodeById.get(selectedId)
  if (!node) return null
  return node.item.type === 'folder' ? node.item.id : node.item.parent_id
}

export function indexById(roots: TreeNode[]): Map<string, TreeNode> {
  const map = new Map<string, TreeNode>()
  const walk = (nodes: TreeNode[]): void => {
    for (const n of nodes) {
      map.set(n.item.id, n)
      walk(n.children)
    }
  }
  walk(roots)
  return map
}
