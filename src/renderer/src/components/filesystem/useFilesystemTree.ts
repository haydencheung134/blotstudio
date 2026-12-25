import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ArchiveCropWarning, ArchiveManyOptions, FilesystemItemRow, FilesystemReorderPlacement, MoveManyResult, ReorderResult } from '../../../../shared/filesystemTypes'
import { buildTree, flattenVisible, indexById, isDescendant, pruneTreeForSearch, resolveUploadFolder, type TreeNode } from './treeModel'
import { clickColumn, type SortColumnState, type SortField } from './treeSort'
import { normalizeQuery } from './entrySearch'
import { ancestorIdsOf, buildFlatRoots, folderPathsFor } from './flatView'
import { runMutation } from '../../state/mutationRunner'
import { notifyDataChanged, subscribeDataChanged } from '../../state/dataInvalidation'
import { setUploadTargetFolderId } from '../../state/uploadTarget'
import { setOpenImageId, setOpenSetHeadline, subscribeClearImageSelection } from '../../state/openImage'
import { subscribeReveal } from '../../state/revealTarget'
import { subscribeNavigateToImage } from '../../state/navigateToImage'
import { subscribeLibraryItemCreated } from '../../state/libraryItemCreated'
import {
  emptyFileBrowserSelection,
  selectFileBrowserContextTarget,
  selectFileBrowserItem,
  type FileBrowserSelectionModifiers
} from './fileBrowserSelection'

const TABLE_NAME = 'filesystem_items'

// §7.1.5 — Upload-and-Label is about photos, not figures: figurePanel/figurePanelTemplate rows
// (mixed in today since listActiveItems/window.api.filesystem.list() applies no type filtering —
// that IPC call is shared with My Figures' own usePanelList.ts, which does ITS OWN client-side
// type-scoping the mirror-image way, folders + one figure type — so the fix belongs here, in this
// hook's own row filtering, not in the shared repository query) never belong in this tree, and a
// folder only earns a spot if it (recursively) contains a photo. Walks every image/imageSet row's
// own parent_id chain upward, marking every folder id encountered — naturally recursive, since a
// photo three folders deep marks all three ancestors in one pass. Deliberately includes IMAGE ROWS
// THAT ARE SET MEMBERS too (not just the ones that render as their own tree row) — the underlying
// file is still physically in that folder even though only the set's own row renders for it.
function photoBearingFolderIds(rows: FilesystemItemRow[]): Set<string> {
  const byId = new Map(rows.map((r) => [r.id, r]))
  const marked = new Set<string>()
  for (const row of rows) {
    if (row.type !== 'image' && row.type !== 'imageSet') continue
    let parentId = row.parent_id
    while (parentId !== null && !marked.has(parentId)) {
      marked.add(parentId)
      parentId = byId.get(parentId)?.parent_id ?? null
    }
  }
  return marked
}

// The currently selected folder (and its own ancestors) stays visible even if empty — a per-
// SESSION reachability exception based on current selection only, not a persisted flag, so a
// freshly-created folder (auto-selected + put into rename mode, §7.3) doesn't vanish out from
// under its own rename input, but disappears next time this recomputes if deselected without ever
// receiving a photo.
// A folder with nothing in it at all - no photo, no figure, no sub-item of any kind, recursively - is a freshly made (or emptied) folder, and stays
// listed so it can be filled and never "disappears" when you click elsewhere. Folders holding only figures stay out of the photo tree.
function emptyFolderIds(rows: FilesystemItemRow[]): Set<string> {
  const byId = new Map(rows.map((r) => [r.id, r]))
  const hasLeaf = new Set<string>()
  for (const row of rows) {
    if (row.type === 'folder') continue
    let parentId = row.parent_id
    while (parentId !== null && !hasLeaf.has(parentId)) {
      hasLeaf.add(parentId)
      parentId = byId.get(parentId)?.parent_id ?? null
    }
  }
  return new Set(rows.filter((r) => r.type === 'folder' && !hasLeaf.has(r.id)).map((r) => r.id))
}

function selectedFolderAncestorIds(rows: FilesystemItemRow[], selectedId: string | null): Set<string> {
  const marked = new Set<string>()
  if (!selectedId) return marked
  const byId = new Map(rows.map((r) => [r.id, r]))
  let current = byId.get(selectedId)
  if (!current || current.type !== 'folder') return marked
  while (current && !marked.has(current.id)) {
    marked.add(current.id)
    current = current.parent_id !== null ? byId.get(current.parent_id) : undefined
  }
  return marked
}

export function useFilesystemTree(searchValue = '', flat = false): {
  roots: TreeNode[]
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
  getArchiveCropWarnings: (ids: Iterable<string>) => Promise<ArchiveCropWarning[]>
  archive: (ids: Iterable<string>, options?: ArchiveManyOptions) => Promise<void>
  move: (id: string, newParentId: string | null) => Promise<{ ok: boolean; error?: string }>
  moveMany: (ids: string[], newParentId: string | null) => Promise<MoveManyResult>
  reorder: (draggedId: string, targetId: string, placement: FilesystemReorderPlacement) => Promise<ReorderResult>
  wouldCreateCycle: (draggedId: string, targetId: string) => boolean
  refresh: () => Promise<void>
  sortColumns: SortColumnState[]
  onColumnClick: (field: SortField) => void
  searchMatchIds: Set<string>
  isSearching: boolean
  // §7.1.11 - Spill: each listed item's `Folder / Subfolder` path ('' at the root), and the tree-side half of leaving it.
  folderPaths: Map<string, string>
  revealInTree: (ids: Iterable<string>) => void
} {
  const [rows, setRows] = useState<FilesystemItemRow[]>([])
  const [loading, setLoading] = useState(true)
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set())
  const [selection, setSelection] = useState(emptyFileBrowserSelection)
  const selectedId = selection.activeId
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [newItemIds, setNewItemIds] = useState<Set<string>>(new Set())
  const [sortColumns, setSortColumns] = useState<SortColumnState[]>([])
  const onColumnClick = useCallback((field: SortField) => setSortColumns((prev) => clickColumn(prev, field)), [])
  const searchQuery = normalizeQuery(searchValue)
  const isSearching = searchQuery !== ''

  const refresh = useCallback(async () => {
    const next = await window.api.filesystem.list()
    setRows(next)
    setLoading(false)
  }, [])

  // Initial load, plus refetch whenever filesystem_items changes for ANY reason — a local
  // mutation below, or an undo/redo that happened to touch this table. One refetch path, so
  // undo/redo doesn't need its own separate re-sync logic per data hook.
  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => subscribeDataChanged(TABLE_NAME, () => void refresh()), [refresh])
  // listActiveItems() LEFT JOINs images.image_set_id (§7.3.1) into every row, so
  // an images-only change (set membership) also needs a refetch even though no
  // filesystem_items row actually changed.
  useEffect(() => subscribeDataChanged('images', () => void refresh()), [refresh])

  // §7.3.1 (display-only, unchanged): once an image is grouped into a set, it no longer renders
  // as its own separate navigator row, only the set's own row does — the underlying row is
  // completely untouched (still reachable via §8.7's own right panel), this only changes what
  // gets HANDED to buildTree for the tree, not `rows` itself (still used below by the
  // photo-bearing-folder walk).
  //
  // §7.1.5 (new): figurePanel/figurePanelTemplate rows are excluded entirely — they never match
  // any of the three kept conditions below, so no explicit type check is needed for them. A
  // folder only survives if it's in the photo-bearing ∪ selected-folder-ancestor union.
  const treeRows = useMemo(() => {
    const visibleFolderIds = new Set([...photoBearingFolderIds(rows), ...selectedFolderAncestorIds(rows, selectedId), ...emptyFolderIds(rows)])
    return rows.filter((r) => {
      // Set members now render as expandable layer rows under their set's own row.
      if (r.type === 'image') return true
      if (r.type === 'imageSet') return true
      if (r.type === 'folder') return visibleFolderIds.has(r.id)
      return false
    })
  }, [rows, selectedId])
  // Search relevance deliberately wins over the stored column sort, but clearing the local query
  // restores that untouched sortColumns state immediately.
  // §7.1.11 - Spill lists every image and image set from every (non-trashed) folder as ONE list; the tree is built exactly as before otherwise.
  const orderedRoots = useMemo(
    () => flat ? buildFlatRoots(rows, (r) => r.type === 'image' || r.type === 'imageSet', isSearching ? [] : sortColumns, true) : buildTree(treeRows, isSearching ? [] : sortColumns, true),
    [flat, rows, treeRows, isSearching, sortColumns]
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

  // Broadcasts "current folder" for upload targeting (§8.2) — anything outside the tree (the
  // canvas drop zone) reads this rather than needing its own selection state.
  useEffect(() => {
    setUploadTargetFolderId(resolveUploadFolder(nodeById, selectedId))
  }, [nodeById, selectedId])

  // Broadcasts "currently open image" (§8.1's canvas) — the ONE selection concept (selectedId)
  // filtered to only image-type rows; selecting a folder/etc. closes the canvas rather than
  // showing something stale.
  //
  // **Bug fix, found via a real user report ("image sets can be created/modified but never
  // actually show in the Upload-and-Label workspace"):** an `imageSet` row is a cross-cutting
  // GROUPING concept, not a folder — createImageSet (imageSetRepository.ts) never reparents
  // member images under it, so they stay exactly where they always were, individually selectable
  // and already opening correctly on their own. But selecting the SET row itself used to fall
  // into the same "not an image, close the canvas" bucket as a folder — showing nothing at all,
  // with no way to tell from the workspace that a set was even selected. Every other place in
  // this app that needs a representative image for an image set uses the same deterministic
  // set-lead resolver. Selecting the set opens that lead too, without granting it source status.
  useEffect(() => {
    const node = selectedId ? nodeById.get(selectedId) : undefined
    if (node?.item.type === 'image') {
      // A set member opens as a single layer (edited like a lone image); only the set's own row
      // opens the combined composite.
      setOpenSetHeadline(false)
      setOpenImageId(node.item.id)
      return
    }
    if (node?.item.type === 'imageSet') {
      setOpenSetHeadline(true)
      let cancelled = false
      void window.api.imageSet.resolveLeadImage(node.item.id).then((lead) => {
        if (!cancelled) setOpenImageId(lead?.id ?? null)
      })
      return () => { cancelled = true }
    }
    setOpenSetHeadline(false)
    setOpenImageId(null)
  }, [nodeById, selectedId])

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

  useEffect(() => subscribeLibraryItemCreated('images', (ids) => setNewItemIds(new Set(ids))), [])
  useEffect(() => {
    setNewItemIds((current) => current.size > 0 && !current.has(selectedId ?? '') ? new Set() : current)
  }, [selectedId])

  // Prompt 322 (WN-3): Home clears the selection (view state only), so nothing is open and Prepare shows the welcome page
  useEffect(() => subscribeClearImageSelection(() => setSelection(emptyFileBrowserSelection())), [])

  // §8.3.6: a Save as New Image trigger (outside the tree) requests this new image be revealed.
  useEffect(() => subscribeReveal((id) => setSelection(selectFileBrowserContextTarget(emptyFileBrowserSelection(), id))), [])

  // §10.0.5 — "Go to source image": expand every collapsed ancestor (the image-set row for a set member,
  // then its folders), select the image, and let the existing selection-scroll effect bring it into
  // view; the selection then opens it through the usual broadcast above. Unlike requestReveal this
  // expands, but only for this request — Save as New Image keeps its select-only behaviour.
  const rowsRef = useRef(rows)
  useEffect(() => {
    rowsRef.current = rows
  }, [rows])
  useEffect(
    () =>
      subscribeNavigateToImage(({ imageId }) => {
        const byId = new Map(rowsRef.current.map((row) => [row.id, row]))
        const image = byId.get(imageId)
        if (!image) return
        const ancestors: string[] = []
        let next: string | null = image.type === 'image' && image.image_set_id != null ? image.image_set_id : image.parent_id
        while (next !== null && !ancestors.includes(next)) {
          ancestors.push(next)
          const row = byId.get(next)
          next = row ? row.parent_id : null
        }
        if (ancestors.length > 0) setExpandedIds((prev) => new Set([...prev, ...ancestors]))
        setSelection(selectFileBrowserContextTarget(emptyFileBrowserSelection(), imageId))
      }),
    []
  )

  // §7.1.11 - leaving Spill (or clicking a row's folder path): expand every ancestor of these items so the normal tree shows them.
  const revealInTree = useCallback((ids: Iterable<string>) => {
    const toExpand = new Set<string>()
    for (const id of ids) for (const ancestor of ancestorIdsOf(rowsRef.current, id)) toExpand.add(ancestor)
    if (toExpand.size > 0) setExpandedIds((prev) => new Set([...prev, ...toExpand]))
  }, [])
  const folderPaths = useMemo(() => (flat ? folderPathsFor(rows, flatRows.map(({ node }) => node.item.id)) : new Map<string, string>()), [flat, rows, flatRows])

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

  // §7.3: create, then enter rename mode immediately.
  const createFolder = useCallback(async (parentId: string | null) => {
    const created = await runMutation(() => window.api.filesystem.createFolder(parentId))
    notifyDataChanged(TABLE_NAME)
    setNewItemIds(new Set([created.id]))
    if (parentId) setExpandedIds((prev) => new Set(prev).add(parentId))
    setSelection(selectFileBrowserContextTarget(emptyFileBrowserSelection(), created.id))
    setRenamingId(created.id)
  }, [])

  const getArchiveCropWarnings = useCallback(async (ids: Iterable<string>) => {
    return window.api.filesystem.getArchiveCropWarnings([...new Set(ids)])
  }, [])

  const archive = useCallback(
    async (ids: Iterable<string>, options?: ArchiveManyOptions) => {
      await runMutation(() => window.api.filesystem.archiveMany([...new Set(ids)], options))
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

  const moveMany = useCallback(async (ids: string[], newParentId: string | null) => {
    const result = await runMutation(() => window.api.filesystem.moveMany(ids, newParentId))
    if (result.moved > 0) notifyDataChanged(TABLE_NAME)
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
      return isDescendant(nodeById, draggedId, targetId)
    },
    [nodeById]
  )

  return {
    roots,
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
    getArchiveCropWarnings,
    archive,
    move,
    moveMany,
    reorder,
    wouldCreateCycle,
    refresh,
    sortColumns,
    onColumnClick,
    searchMatchIds: searchResult.matchIds,
    isSearching,
    folderPaths,
    revealInTree
  }
}
