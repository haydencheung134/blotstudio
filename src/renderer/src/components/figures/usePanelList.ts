import { useCallback, useEffect, useMemo, useState } from 'react'
import { buildTree, flattenVisible, indexById, isDescendant, pruneTreeForSearch, type TreeNode } from '../filesystem/treeModel'
import { clickColumn, type SortColumnState, type SortField } from '../filesystem/treeSort'
import { normalizeQuery } from '../filesystem/entrySearch'
import { ancestorIdsOf, buildFlatRoots, folderPathsFor } from '../filesystem/flatView'
import {
  emptyFileBrowserSelection,
  selectFileBrowserContextTarget,
  selectFileBrowserItem,
  type FileBrowserSelectionModifiers
} from '../filesystem/fileBrowserSelection'
import { runMutation } from '../../state/mutationRunner'
import { notifyDataChanged, subscribeDataChanged } from '../../state/dataInvalidation'
import { subscribeLibraryItemCreated } from '../../state/libraryItemCreated'
import type { FilesystemItemRow, FilesystemReorderPlacement, ReorderResult } from '../../../../shared/filesystemTypes'

const TABLE_NAME = 'filesystem_items'

export type PanelListMode = 'figures' | 'templates'

export interface UsePanelListResult {
  mode: PanelListMode
  setMode: (mode: PanelListMode) => void
  flatRows: { node: TreeNode; depth: number }[]
  nodeById: Map<string, TreeNode>
  loading: boolean
  expandedIds: Set<string>
  toggleExpanded: (id: string) => void
  selectedId: string | null
  selectedIds: Set<string>
  newItemIds: Set<string>
  select: (id: string | null, modifiers?: FileBrowserSelectionModifiers) => void
  selectContextTarget: (id: string) => void
  renamingId: string | null
  startRename: (id: string) => void
  commitRename: (id: string, name: string) => Promise<void>
  cancelRename: () => void
  createFolder: (parentId: string | null) => Promise<void>
  archive: (ids: Iterable<string>) => Promise<void>
  move: (id: string, newParentId: string | null) => Promise<{ ok: boolean; error?: string }>
  reorder: (draggedId: string, targetId: string, placement: FilesystemReorderPlacement) => Promise<ReorderResult>
  wouldCreateCycle: (draggedId: string, targetId: string) => boolean
  // The full unfiltered item list, so callers (the source picker, right-click clone actions) can
  // look up a panel's own name/type regardless of which mode the list is currently showing.
  allItems: FilesystemItemRow[]
  sortColumns: SortColumnState[]
  onColumnClick: (field: SortField) => void
  searchMatchIds: Set<string>
  isSearching: boolean
  // §7.1.11 - Spill: each listed item's `Folder / Subfolder` path ('' at the root), and the tree-side half of leaving it.
  folderPaths: Map<string, string>
  revealInTree: (ids: Iterable<string>) => void
}

// §7.1's Filesystem View, reused for the My Figures panel list — but NOT via FilesystemTree.tsx
// itself, which is tightly coupled to Upload-and-Label concerns this pane doesn't have (image-set
// drag/drop, star/resolution/channel actions, upload-target broadcasting, opening an image in the
// canvas on select). This hook reuses the GENERIC pieces instead: treeModel.ts's pure tree-
// building functions, and the already-type-agnostic filesystem:rename/archive/move IPC calls
// (panels are plain filesystem_items rows, so these work unmodified). Folders are always shown
// (as organizational containers); leaf rows are filtered to whichever of figurePanel/
// figurePanelTemplate the current mode selects — same underlying type distinction §7.1 already
// establishes for the navigator's own type-scoping.
export function usePanelList(searchValue = '', flat = false): UsePanelListResult {
  const [mode, setMode] = useState<PanelListMode>('figures')
  const [allItems, setAllItems] = useState<FilesystemItemRow[]>([])
  const [loading, setLoading] = useState(true)
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set())
  const [selection, setSelection] = useState(emptyFileBrowserSelection)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [newItemIds, setNewItemIds] = useState<Set<string>>(new Set())
  const [sortColumns, setSortColumns] = useState<SortColumnState[]>([])
  const onColumnClick = useCallback((field: SortField) => setSortColumns((prev) => clickColumn(prev, field)), [])
  const searchQuery = normalizeQuery(searchValue)
  const isSearching = searchQuery !== ''

  const refresh = useCallback(async () => {
    const next = await window.api.filesystem.list()
    setAllItems(next)
    setLoading(false)
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])
  useEffect(() => subscribeDataChanged(TABLE_NAME, () => void refresh()), [refresh])

  const leafType = mode === 'figures' ? 'figurePanel' : 'figurePanelTemplate'
  const filteredRows = useMemo(() => allItems.filter((item) => item.type === 'folder' || item.type === leafType), [allItems, leafType])

  // §7.1.11 - Spill: every figure (or template, per mode) from every non-trashed folder as ONE list.
  const orderedRoots = useMemo(
    () => flat ? buildFlatRoots(allItems, (item) => item.type === leafType, isSearching ? [] : sortColumns, false) : buildTree(filteredRows, isSearching ? [] : sortColumns),
    [flat, allItems, leafType, filteredRows, isSearching, sortColumns]
  )
  const searchResult = useMemo(
    () => isSearching ? pruneTreeForSearch(orderedRoots, searchQuery) : { roots: orderedRoots, matchIds: new Set<string>(), forceExpandedIds: new Set<string>() },
    [isSearching, orderedRoots, searchQuery]
  )
  const roots = searchResult.roots
  const nodeById = useMemo(() => indexById(roots), [roots])
  const visibleExpandedIds = useMemo(
    () => isSearching ? new Set([...expandedIds, ...searchResult.forceExpandedIds]) : expandedIds,
    [expandedIds, isSearching, searchResult.forceExpandedIds]
  )
  const flatRows = useMemo(() => flattenVisible(roots, visibleExpandedIds), [roots, visibleExpandedIds])
  const visibleIds = useMemo(() => flatRows.map(({ node }) => node.item.id), [flatRows])
  const selectedId = selection.activeId
  const allNodeById = useMemo(() => indexById(buildTree(allItems)), [allItems])

  const toggleExpanded = useCallback((id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const select = useCallback((id: string | null, modifiers: FileBrowserSelectionModifiers = { shiftKey: false, ctrlKey: false }) => {
    if (id === null) {
      setSelection(emptyFileBrowserSelection())
      return
    }
    setSelection((current) => selectFileBrowserItem(current, id, modifiers, visibleIds))
  }, [visibleIds])
  const selectContextTarget = useCallback((id: string) => {
    setSelection((current) => selectFileBrowserContextTarget(current, id))
  }, [])
  useEffect(() => subscribeLibraryItemCreated('figures', (ids) => setNewItemIds(new Set(ids))), [])
  useEffect(() => {
    setNewItemIds((current) => current.size > 0 && !current.has(selectedId ?? '') ? new Set() : current)
  }, [selectedId])
  const revealInTree = useCallback((ids: Iterable<string>) => {
    const toExpand = new Set<string>()
    for (const id of ids) for (const ancestor of ancestorIdsOf(allItems, id)) toExpand.add(ancestor)
    if (toExpand.size > 0) setExpandedIds((prev) => new Set([...prev, ...toExpand]))
  }, [allItems])
  const folderPaths = useMemo(() => (flat ? folderPathsFor(allItems, flatRows.map(({ node }) => node.item.id)) : new Map<string, string>()), [flat, allItems, flatRows])
  const startRename = useCallback((id: string) => setRenamingId(id), [])
  const cancelRename = useCallback(() => setRenamingId(null), [])

  const commitRename = useCallback(async (id: string, name: string) => {
    const trimmed = name.trim()
    if (trimmed.length > 0) {
      await runMutation(() => window.api.filesystem.rename(id, trimmed))
      notifyDataChanged(TABLE_NAME)
    }
    setRenamingId(null)
  }, [])

  // Match Upload-and-Label's flow: create through the shared filesystem mutation, reveal a
  // nested child, then select it and enter its inline rename field.
  const createFolder = useCallback(async (parentId: string | null) => {
    const created = await runMutation(() => window.api.filesystem.createFolder(parentId))
    notifyDataChanged(TABLE_NAME)
    setNewItemIds(new Set([created.id]))
    if (parentId) setExpandedIds((prev) => new Set(prev).add(parentId))
    setSelection(selectFileBrowserContextTarget(emptyFileBrowserSelection(), created.id))
    setRenamingId(created.id)
  }, [])

  const archive = useCallback(
    async (ids: Iterable<string>) => {
      await runMutation(() => window.api.filesystem.archiveMany([...ids]))
      notifyDataChanged(TABLE_NAME)
      setSelection(emptyFileBrowserSelection())
    },
    []
  )

  const move = useCallback(async (id: string, newParentId: string | null) => {
    const result = await runMutation(() => window.api.filesystem.move(id, newParentId))
    if (result.ok) notifyDataChanged(TABLE_NAME)
    return result
  }, [])

  const reorder = useCallback(async (draggedId: string, targetId: string, placement: FilesystemReorderPlacement) => {
    const result = await runMutation(() => window.api.filesystem.reorder(draggedId, targetId, placement))
    if (result.changed) notifyDataChanged(TABLE_NAME)
    return result
  }, [])

  const wouldCreateCycle = useCallback(
    (draggedId: string, targetId: string) => {
      if (draggedId === targetId) return true
      return isDescendant(allNodeById, draggedId, targetId)
    },
    [allNodeById]
  )

  return {
    mode,
    setMode,
    flatRows,
    nodeById,
    loading,
    expandedIds: visibleExpandedIds,
    toggleExpanded,
    selectedId,
    selectedIds: selection.selectedIds,
    newItemIds,
    select,
    selectContextTarget,
    renamingId,
    startRename,
    commitRename,
    cancelRename,
    createFolder,
    archive,
    move,
    reorder,
    wouldCreateCycle,
    allItems,
    sortColumns,
    onColumnClick,
    searchMatchIds: searchResult.matchIds,
    isSearching,
    folderPaths,
    revealInTree
  }
}
