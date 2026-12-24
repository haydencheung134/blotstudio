import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useFilesystemTree } from './useFilesystemTree'
import FlatToggle from './FlatToggle'
import { useFlatViewSetting } from './useFlatViewSetting'
import { effectiveFlatSort } from './flatView'
import { useImageSetActions } from './useImageSetActions'
import { useRowHoverPreview } from './useRowHoverPreview'
import TrashCropsWarningModal from './TrashCropsWarningModal'
import TreeRow from './TreeRow'
import TreeColumnHeader from './TreeColumnHeader'
import RowHoverPreview from './RowHoverPreview'
import CellTextReveal, { useCellTextReveal } from './CellTextReveal'
import { ROW_HEIGHT, visibleRowRange } from './virtualization'
import { importPathsFromDrop, isImportDrag, isOsFileDrag, pathsFromDrop } from '../../state/dragUtils'
import { dropVisual, replaceNeedsSingleFile, resolveImportDropTarget, wedgeInsertIndex, type ImportDropOptions, type ImportDropTarget } from '../../../../shared/importDrop'
import { showToast } from '../../state/toast'
import { requestDuplicateImages } from '../../state/duplicateImages'
import { subscribeNavigateToImage } from '../../state/navigateToImage'
import { noteTutorialFolderOpened, noteTutorialReveal, noteTutorialSetOpened, noteTutorialSort, noteTutorialSpillBefore, noteTutorialSpillOn, noteTutorialTreeImageOpened, subscribeTutorialSpill, takeTutorialSpillRequest } from '../../state/tutorial'
import { rowKeyAction, rowKeyIgnored, rowTabStopId, type RowKeyRow } from './rowKeyboard'
import { NAME_COLUMN_DEFAULT_WIDTH, NAME_COLUMN_MIN_WIDTH } from './nameColumnResize'
import { sameFilesystemSiblingRank } from '../../../../shared/filesystemOrder'
import EntrySearchBar from './EntrySearchBar'
import { normalizeQuery } from './entrySearch'
import { treeScrollContentMinWidth, treeColumnStyle, treeHeaderStyle } from './treeColumnLayout'
import { TREE_ROW_PADDING_PX, treeNameCellStyle } from './treeRowLayout'
import type { TreeNode } from './treeModel'
import type { ArchiveCropWarning } from '../../../../shared/filesystemTypes'
import PanelTagEditor from '../figures/PanelTagEditor'
import ReplaceImageDialog from '../transfer/ReplaceImageDialog'
import './FilesystemTree.css'
import DelayedLoading from '../common/DelayedLoading' // MOT-8 (Prompt 280): `Loading…` only after 300 ms

// GS-2: how long the temporary highlight of a `Go to source` target stays (fades with its pulse, then goes).
const REVEAL_HIGHLIGHT_MS = 2000

interface FilesystemTreeProps {
  onImportFiles: (paths: string[], parentId: string | null, options?: ImportDropOptions) => void
  onOpenResolutionModal: (imageId: string, imageName: string) => void
  // When this is the set currently open on the canvas, its already-computed composite keeps the
  // hover preview aligned with that canvas's session-local channel toggles.
  activeImageSetComposite: { setId: string; dataUrl: string | null } | null
}

type FilesystemVisualRow =
  | { kind: 'item'; node: TreeNode; depth: number }
  | { kind: 'empty-folder'; folderId: string; depth: number }

interface PendingArchiveCropWarning {
  ids: string[]
  crops: ArchiveCropWarning[]
}

function EmptyFolderRow({ depth, nameColumnWidth }: { depth: number; nameColumnWidth: number }): JSX.Element {
  return (
    <div
      className="bs-tree-row bs-tree-row--empty-folder"
      style={{ height: ROW_HEIGHT, paddingLeft: TREE_ROW_PADDING_PX }}
      aria-hidden="true"
    >
      <div className="bs-tree-cell bs-tree-cell--name" style={treeNameCellStyle(nameColumnWidth, depth + 1)}>empty</div>
      <div className="bs-tree-cell bs-tree-cell--edited" />
      <div className="bs-tree-cell bs-tree-cell--created" />
      <div className="bs-tree-cell bs-tree-cell--tags" />
    </div>
  )
}

// §7.1 Filesystem View + §7.1.1 virtualization + §7.3 create/rename/delete/move + §7.3.1
// image-set drag-drop (create/add/reject) and remove-from-set. One drop handler
// (handleDrop below) distinguishes all three drop outcomes — OS files, folder-move,
// image-onto-image — by drag-source-type + drop-target-type; there is no second/parallel
// drop-handling path.
function FilesystemTree({
  onImportFiles,
  onOpenResolutionModal,
  activeImageSetComposite
}: FilesystemTreeProps): JSX.Element {
  const [searchValue, setSearchValue] = useState('')
  // §8.3.4.2 — the image row's "Replace image" context-menu entry.
  const [replaceImageId, setReplaceImageId] = useState<string | null>(null)
  const [restoreImageId, setRestoreImageId] = useState<string | null>(null) // Prompt 256 (RS-2)
  // §8.2.4 — an Alt-drop from the Import strip: Replace image for this entry with the DROPPED file (picker skipped).
  const [replaceDrop, setReplaceDrop] = useState<{ imageId: string; filePath: string } | null>(null)
  // §8.2.4 — what a drag from the Import strip is currently over (drives the highlight / insertion line).
  const [importTarget, setImportTarget] = useState<ImportDropTarget | null>(null)
  const importExpandTimer = useRef<number | null>(null)
  const importExpandFor = useRef<string | null>(null)
  const searchQuery = normalizeQuery(searchValue)
  // §7.1.11 - the remembered Spill switch of this browser.
  const [flat, setFlat] = useFlatViewSetting('upload')
  const {
    flatRows,
    nodeById,
    loading,
    expandedIds,
    toggleExpanded,
    selectedId,
    selectedIds,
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
    sortColumns,
    onColumnClick,
    searchMatchIds,
    isSearching,
    folderPaths,
    revealInTree
  } = useFilesystemTree(searchValue, flat)
  const { handleImageDrop, removeFromSet, ungroupSet } = useImageSetActions()
  const { preview, onRowMouseEnter, onRowMouseLeave } = useRowHoverPreview()
  const { reveal, revealRef, onCellRevealEnter, onCellRevealLeave } = useCellTextReveal()

  const scrollRef = useRef<HTMLDivElement>(null)
  const expansionAnchorRef = useRef<{ rowCount: number; insertionTop: number; scrollTop: number } | null>(null)
  const lastAutoScrolledSelectionIdRef = useRef<string | null>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [scrollLeft, setScrollLeft] = useState(0)
  const [viewportHeight, setViewportHeight] = useState(0)
  const [draggedId, setDraggedId] = useState<string | null>(null)
  const [reorderDrag, setReorderDrag] = useState<{ draggedId: string; targetId: string | null; placement: 'before' | 'after' } | null>(null)
  const [dragOverId, setDragOverId] = useState<string | null>(null)
  const [moveError, setMoveError] = useState<string | null>(null)
  const [isFileDragOver, setIsFileDragOver] = useState(false)
  const [tagEditorItem, setTagEditorItem] = useState<{ id: string; name: string } | null>(null)
  const [pendingArchiveCropWarning, setPendingArchiveCropWarning] = useState<PendingArchiveCropWarning | null>(null)
  // §7.1.4 — session-only, resets to the default on every app restart; independent of My
  // Figures' own PanelList.tsx state, same "independent per tree" precedent §7.1.2's own
  // sortColumns state already established.
  const [nameColumnWidth, setNameColumnWidth] = useState(NAME_COLUMN_DEFAULT_WIDTH)
  const scrollContentMinWidth = treeScrollContentMinWidth(nameColumnWidth)
  // Spill with Manual order lists by Name and SHOWS that (the stored manual order is untouched).
  const headerSort = flat ? effectiveFlatSort(sortColumns) : sortColumns

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const observer = new ResizeObserver(() => setViewportHeight(el.clientHeight))
    observer.observe(el)
    setViewportHeight(el.clientHeight)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (sortColumns.length > 0 || isSearching || flat) setReorderDrag(null)
  }, [flat, isSearching, sortColumns.length])

  // An expanded empty folder receives a visual-only row. It deliberately stays outside
  // useFilesystemTree's flat item rows, so range selection and its active/anchor math only ever
  // consider actual filesystem items.
  const visualRows = useMemo(() => flatRows.flatMap<FilesystemVisualRow>(({ node, depth }) => {
    const rows: FilesystemVisualRow[] = [{ kind: 'item', node, depth }]
    if (node.item.type === 'folder' && expandedIds.has(node.item.id) && node.children.length === 0 && !node.hasHiddenChildren) {
      rows.push({ kind: 'empty-folder', folderId: node.item.id, depth })
    }
    return rows
  }), [expandedIds, flatRows])
  const totalRows = visualRows.length
  const { start, end } = visibleRowRange(scrollTop, viewportHeight, totalRows)
  const visibleSlice = visualRows.slice(start, end)
  const topSpacerHeight = start * ROW_HEIGHT
  const bottomSpacerHeight = (totalRows - end) * ROW_HEIGHT

  // Keep the viewport anchored when a folder's children are inserted or removed entirely above
  // it. A toggle at or below the viewport intentionally leaves scrollTop alone, so its children
  // push only following rows down. This wraps the existing expansion state transition; it does
  // not alter the hook's expandedIds behaviour.
  const handleToggleExpanded = (id: string): void => {
    // The folder that initiated this toggle is already visible under the pointer. Prevent the
    // selection effect below from treating this same click as an external selection reveal and
    // pulling that row to the top after the virtual rows change.
    lastAutoScrolledSelectionIdRef.current = id
    const folderIndex = visualRows.findIndex((row) => row.kind === 'item' && row.node.item.id === id)
    if (folderIndex >= 0) {
      expansionAnchorRef.current = {
        rowCount: visualRows.length,
        insertionTop: (folderIndex + 1) * ROW_HEIGHT,
        scrollTop: scrollRef.current?.scrollTop ?? scrollTop
      }
    }
    // Prompt 212 (TU-36): the files tour's `set` step is done when a closed image set opens (by its row, its icon or its triangle)
    if (nodeById.get(id)?.item.type === 'imageSet' && !expandedIds.has(id)) noteTutorialSetOpened()
    // Prompt 219 (TU-50): the files tour's `folder` step is done when a closed folder opens
    if (nodeById.get(id)?.item.type === 'folder' && !expandedIds.has(id)) noteTutorialFolderOpened()
    toggleExpanded(id)
  }

  useLayoutEffect(() => {
    const anchor = expansionAnchorRef.current
    if (!anchor) return
    expansionAnchorRef.current = null
    if (anchor.insertionTop >= anchor.scrollTop) return
    const scroller = scrollRef.current
    if (!scroller) return
    scroller.scrollTop = Math.max(0, anchor.scrollTop + (visualRows.length - anchor.rowCount) * ROW_HEIGHT)
  }, [visualRows])

  // Rev 315 DG-1 (Prompt 249): an image set accepts a dragged image that is not in a set yet (the drop adds it); anything else shows the refused look.
  // Rev 322 Q-7 (Prompt 261): a folder dragged over an image row shows the refused look too (its drop does nothing).
  const isRejectedTarget =
    draggedId !== null &&
    dragOverId !== null &&
    (nodeById.get(dragOverId)?.item.type === 'imageSet'
      ? !(nodeById.get(draggedId)?.item.type === 'image' && !nodeById.get(draggedId)?.item.image_set_id)
      : nodeById.get(dragOverId)?.item.type === 'image' && ['folder', 'imageSet'].includes(nodeById.get(draggedId)?.item.type ?? '')
        ? true
        : wouldCreateCycle(draggedId, dragOverId))

  const canAcceptReorder = (targetId: string): boolean => {
    if (flat || isSearching || sortColumns.length > 0 || !reorderDrag || reorderDrag.draggedId === targetId) return false
    const dragged = nodeById.get(reorderDrag.draggedId)?.item
    const target = nodeById.get(targetId)?.item
    return !!dragged && !!target && sameFilesystemSiblingRank(dragged, target)
  }

  const handleReorderOver = (targetId: string, e: React.DragEvent): void => {
    e.preventDefault()
    e.stopPropagation()
    if (!canAcceptReorder(targetId)) {
      setReorderDrag((current) => current && { ...current, targetId: null })
      return
    }
    const rect = e.currentTarget.getBoundingClientRect()
    setReorderDrag((current) => current && {
      ...current,
      targetId,
      placement: e.clientY - rect.top < 6 ? 'before' : 'after'
    })
  }

  const handleReorderDrop = async (targetId: string, e: React.DragEvent): Promise<void> => {
    e.preventDefault()
    e.stopPropagation()
    const activeDrag = reorderDrag
    setReorderDrag(null)
    if (!activeDrag || !canAcceptReorder(targetId)) return
    const result = await reorder(activeDrag.draggedId, targetId, activeDrag.placement)
    if (!result.ok) {
      setMoveError(result.error ?? 'Could not reorder these items.')
      setTimeout(() => setMoveError(null), 4000)
    }
  }

  // Per-row double-click-to-auto-fit (TreeRow.tsx) — the row reports the ideal width for its own
  // name; this is the only place that still applies a floor (icon-clearance), since the max-width
  // cap on manual dragging was removed entirely below.
  const handleAutoFitNameColumn = (targetWidth: number): void => {
    setNameColumnWidth(Math.max(NAME_COLUMN_MIN_WIDTH, targetWidth))
  }

  const searchResultIds = flatRows.filter(({ node }) => searchMatchIds.has(node.item.id)).map(({ node }) => node.item.id)
  const scrollSelectedIntoView = useCallback((id: string | null): void => {
    if (!id) return
    const index = visualRows.findIndex((row) => row.kind === 'item' && row.node.item.id === id)
    if (index >= 0) scrollRef.current?.scrollTo({ top: index * ROW_HEIGHT, behavior: 'auto' })
  }, [visualRows])
  // GS-2: the entry a `Go to source` named is scrolled into view (centred when it was out of view) and highlighted for REVEAL_HIGHLIGHT_MS.
  const visualRowsRef = useRef(visualRows)
  useEffect(() => {
    visualRowsRef.current = visualRows
  }, [visualRows])
  const revealRowInView = useCallback((id: string, wasOutOfView: boolean): void => {
    const el = scrollRef.current
    const index = visualRows.findIndex((row) => row.kind === 'item' && row.node.item.id === id)
    if (!el || index < 0) return
    const top = index * ROW_HEIGHT
    if (!wasOutOfView && top >= el.scrollTop && top + ROW_HEIGHT <= el.scrollTop + el.clientHeight) return
    el.scrollTo({ top: Math.max(0, top + ROW_HEIGHT / 2 - el.clientHeight / 2), behavior: 'auto' })
  }, [visualRows])
  const revealRowInViewRef = useRef(revealRowInView)
  useEffect(() => {
    revealRowInViewRef.current = revealRowInView
  }, [revealRowInView])
  const [revealedId, setRevealedId] = useState<string | null>(null)
  const revealTimerRef = useRef<number | null>(null)
  useEffect(() => () => {
    if (revealTimerRef.current !== null) window.clearTimeout(revealTimerRef.current)
  }, [])
  useEffect(
    () =>
      subscribeNavigateToImage((request) => {
        const { imageId } = request
        // §7.1.10 — a live name filter that would hide the target is cleared as part of navigating
        // (the filter's own behaviour is unchanged; this is only a programmatic clear).
        setSearchValue('')
        // Out of view now (or folded away, so not in the rows at all): the entry is centred once it has rendered.
        const el = scrollRef.current
        const index = visualRowsRef.current.findIndex((row) => row.kind === 'item' && row.node.item.id === imageId)
        const wasOutOfView = !el || index < 0 || index * ROW_HEIGHT < el.scrollTop || (index + 1) * ROW_HEIGHT > el.scrollTop + el.clientHeight
        // Two frames: the tab becomes visible, then the expanded rows have rendered.
        requestAnimationFrame(() => requestAnimationFrame(() => {
          revealRowInViewRef.current(imageId, wasOutOfView)
          if (request.goTo) noteTutorialReveal() // Prompt 206 (TU-22): the files tour's `Go to source` step counts a shown highlight
          setRevealedId(imageId)
          if (revealTimerRef.current !== null) window.clearTimeout(revealTimerRef.current)
          revealTimerRef.current = window.setTimeout(() => {
            revealTimerRef.current = null
            setRevealedId(null)
          }, REVEAL_HIGHLIGHT_MS)
        }))
      }),
    []
  )
  // §7.1.11 - flipping Spill OFF (or clicking a row's folder path) re-expands the tree to the selection and scrolls it into view once the tree has rendered.
  const scrollAfterLeavingFlatRef = useRef(false)
  useEffect(() => {
    if (flat || !scrollAfterLeavingFlatRef.current) return
    scrollAfterLeavingFlatRef.current = false
    lastAutoScrolledSelectionIdRef.current = selectedId
    scrollSelectedIntoView(selectedId)
  }, [flat, scrollSelectedIntoView, selectedId, visualRows])
  const changeFlat = (on: boolean): void => {
    if (!on) {
      revealInTree(selectedIds)
      scrollAfterLeavingFlatRef.current = true
    }
    setFlat(on)
  }
  // Prompt 219 (spec Rev 301 TU-50): the user's own press on Spill (the files tour's `spill` step counts a switch ON); a files tour step that needs the folders asks for Spill off
  const pressFlat = (on: boolean): void => {
    if (on) noteTutorialSpillOn()
    noteTutorialSpillBefore(flat) // Prompt 226 (TU-65, P-4): the tour puts the switch back to this when it ends (a no-op outside a tutorial: nothing asks for it)
    changeFlat(on)
  }
  const spillRef = useRef({ flat, changeFlat })
  useEffect(() => {
    spillRef.current = { flat, changeFlat }
  })
  useEffect(() => {
    const take = (): void => {
      const want = takeTutorialSpillRequest()
      if (want !== null && want !== spillRef.current.flat) {
        noteTutorialSpillBefore(spillRef.current.flat) // Prompt 226 (TU-65, P-4)
        spillRef.current.changeFlat(want)
      }
    }
    take()
    return subscribeTutorialSpill(take)
  }, [])
  // Prompt 219 (TU-50): a press on a column header (the files tour's `sort` step counts Name and the dates)
  const pressColumn = (field: Parameters<typeof onColumnClick>[0]): void => {
    noteTutorialSort(field)
    onColumnClick(field)
  }
  const showInTree = (id: string): void => {
    select(id)
    revealInTree([id])
    scrollAfterLeavingFlatRef.current = true
    setFlat(false)
  }
  const navigateSearchResults = (direction: 'up' | 'down'): void => {
    const currentIndex = selectedId === null ? -1 : searchResultIds.indexOf(selectedId)
    if (searchResultIds.length === 0 || (direction === 'up' && currentIndex < 0)) return
    const targetIndex = direction === 'down'
      ? currentIndex < 0 ? 0 : Math.min(currentIndex + 1, searchResultIds.length - 1)
      : Math.max(currentIndex - 1, 0)
    const id = searchResultIds[targetIndex]
    select(id)
    scrollSelectedIntoView(id)
  }

  useEffect(() => {
    if (selectedId === null) {
      lastAutoScrolledSelectionIdRef.current = null
      return
    }
    if (selectedId === lastAutoScrolledSelectionIdRef.current) return
    const index = visualRows.findIndex((row) => row.kind === 'item' && row.node.item.id === selectedId)
    if (index < 0) return
    lastAutoScrolledSelectionIdRef.current = selectedId
    scrollSelectedIntoView(selectedId)
  }, [scrollSelectedIntoView, selectedId, visualRows])

  // ---- Prompt 261 (Rev 322 Q-5): the row keyboard (the same rule as My Figures, rowKeyboard.ts) ----
  const [keyFocusId, setKeyFocusId] = useState<string | null>(null)
  const takeKeyFocus = useCallback((): void => setKeyFocusId(null), [])
  const keyRows = useMemo<RowKeyRow[]>(() => flatRows.map(({ node, depth }) => ({
    id: node.item.id,
    depth,
    expandable: node.item.type === 'folder' || (node.item.type === 'imageSet' && (node.children.length > 0 || node.hasHiddenChildren === true)),
    expanded: expandedIds.has(node.item.id)
  })), [expandedIds, flatRows])
  // the least scrolling that shows the whole row (the click-selection effect would put it at the top)
  const keepRowInView = (id: string): void => {
    const el = scrollRef.current
    const index = visualRows.findIndex((row) => row.kind === 'item' && row.node.item.id === id)
    if (!el || index < 0) return
    const top = index * ROW_HEIGHT
    if (top < el.scrollTop) el.scrollTop = top
    else if (top + ROW_HEIGHT > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW_HEIGHT - el.clientHeight
  }
  const handleRowKey = (id: string, e: React.KeyboardEvent): void => {
    if (rowKeyIgnored(e) || renamingId !== null) return
    const action = rowKeyAction(e.key, e.shiftKey, keyRows, id)
    if (!action) return
    e.preventDefault()
    e.stopPropagation()
    const item = nodeById.get(action.id)?.item
    if (!item) return
    if (action.kind === 'move') {
      lastAutoScrolledSelectionIdRef.current = action.id
      select(action.id, { shiftKey: action.extend, ctrlKey: false })
      keepRowInView(action.id)
      setKeyFocusId(action.id)
    } else if (action.kind === 'expand' || action.kind === 'collapse') {
      handleToggleExpanded(action.id)
    } else if (action.kind === 'enter') {
      // as a plain click on the row: a folder opens / closes, an image opens, an image set opens (and opens / closes when it has layers)
      if (item.type !== 'folder') select(action.id)
      if (item.type === 'folder' || keyRows.find((row) => row.id === action.id)?.expandable) handleToggleExpanded(action.id)
      if (item.type === 'image') noteTutorialTreeImageOpened()
    } else if (action.kind === 'rename') {
      if (selectedIds.has(action.id) && selectedIds.size > 1) return // the menu offers Rename only for one item
      startRename(action.id)
    } else {
      void handleArchiveRequest(selectedIds.has(action.id) ? selectedIds : [action.id])
    }
  }
  const tabStopId = rowTabStopId(visibleSlice.flatMap((row) => (row.kind === 'item' ? [row.node.item.id] : [])), selectedId)

  // Third drop case (§7.3.1), distinguished from folder-move by drag-source-type +
  // drop-target-type: dropping an image directly onto another image triggers image-set
  // create/add/reject, not a move.
  const handleDrop = async (targetId: string): Promise<void> => {
    setDragOverId(null)
    if (!draggedId) return
    if (draggedId === targetId) {
      setDraggedId(null)
      return
    }

    const draggedType = nodeById.get(draggedId)?.item.type
    const targetType = nodeById.get(targetId)?.item.type

    if (draggedType === 'image' && targetType === 'image') {
      const result = await handleImageDrop(draggedId, targetId)
      setDraggedId(null)
      if (!result.ok) {
        setMoveError(result.error ?? 'Could not group these images.')
        setTimeout(() => setMoveError(null), 4000)
      } else if (result.createdSetId) {
        // The new row may arrive in the next invalidation render; preserving its id in the
        // existing rename state lets TreeRow focus and select it as soon as it is mounted.
        startRename(result.createdSetId)
      }
      return
    }

    if (draggedType === 'image' && targetType === 'imageSet') {
      // DG-1: dropping an image on a set's row adds it to that set (the same call as a drop on one of its members)
      const dragged = nodeById.get(draggedId)?.item
      setDraggedId(null)
      if (!dragged || dragged.image_set_id) return
      const members = await window.api.imageSet.getMembers(targetId)
      if (members.length === 0) return
      const result = await handleImageDrop(draggedId, members[0].id)
      if (!result.ok) {
        setMoveError(result.error ?? 'Could not group these images.')
        setTimeout(() => setMoveError(null), 4000)
      }
      return
    }

    if (targetType !== 'folder') {
      // Only folder and image targets ever reach handleDrop (TreeRow's guard), and image-onto-
      // non-image was just handled above — nothing else is a valid move/group target.
      setDraggedId(null)
      return
    }

    await moveDragged(draggedId, targetId)
  }

  // FT-5: dragging a row that is part of a multi-selection moves every selected item (one undo step); any other row moves alone, as before.
  const moveDragged = async (dragId: string, targetId: string | null): Promise<void> => {
    const group = selectedIds.has(dragId) && selectedIds.size > 1
    setDraggedId(null)
    if (group) {
      const result = await moveMany([...selectedIds], targetId)
      const line = result.error ?? result.skipped
      if (line) {
        setMoveError(line)
        setTimeout(() => setMoveError(null), 4000)
      }
      return
    }
    const result = await move(dragId, targetId)
    if (!result.ok) {
      setMoveError(result.error ?? 'Move failed.')
      setTimeout(() => setMoveError(null), 4000)
    }
  }

  // §8.2: current folder for import is resolved from selection (resolveUploadFolder, broadcast
  // via uploadTarget.ts), not from wherever within the pane the OS files happen to land — same
  // definition used by the canvas drop zone.
  const handleFilesDropped = (e: React.DragEvent): void => {
    e.preventDefault()
    setIsFileDragOver(false)
    const paths = pathsFromDrop(e)
    const targetId = selectedId && nodeById.get(selectedId)?.item.type === 'folder' ? selectedId : null
    onImportFiles(paths, targetId)
  }

  const handleArchiveRequest = useCallback(async (ids: Iterable<string>): Promise<void> => {
    const uniqueIds = [...new Set(ids)]
    const crops = await getArchiveCropWarnings(uniqueIds)
    if (crops.length > 0) {
      setPendingArchiveCropWarning({ ids: uniqueIds, crops })
      return
    }
    await archive(uniqueIds)
  }, [archive, getArchiveCropWarnings])

  const resolveArchiveCropWarning = (discardAffectedCrops: boolean): void => {
    const pending = pendingArchiveCropWarning
    if (!pending) return
    setPendingArchiveCropWarning(null)
    void archive(pending.ids, discardAffectedCrops ? { discardAffectedCrops: true } : undefined)
  }

  // ---- §8.2.4: files dragged from the Import strip --------------------------------------------------------------------
  // §8.2.4 rev 207 — the cue follows Alt the moment it is pressed or released, not only on the next dragover (which also carries
  // altKey and repeats while the pointer rests). Only an image row's cue reacts; everything else is unchanged.
  const overImageRow = importTarget?.kind === 'image'
  useEffect(() => {
    if (!overImageRow) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Alt') return
      const held = event.type === 'keydown'
      setImportTarget((current) => (current && current.kind === 'image' && current.replace !== held ? { ...current, replace: held } : current))
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKey)
    }
  }, [overImageRow])

  const clearImportDrag = useCallback((): void => {
    setImportTarget(null)
    if (importExpandTimer.current !== null) window.clearTimeout(importExpandTimer.current)
    importExpandTimer.current = null
    importExpandFor.current = null
  }, [])

  // Esc (the browser cancels the drag), a drop elsewhere or leaving the tree must never leave a highlight behind.
  useEffect(() => {
    window.addEventListener('dragend', clearImportDrag)
    window.addEventListener('drop', clearImportDrag)
    return () => {
      window.removeEventListener('dragend', clearImportDrag)
      window.removeEventListener('drop', clearImportDrag)
    }
  }, [clearImportDrag])

  // The tree auto-scrolls while a drag hovers near its top or bottom edge (dragover repeats while the pointer rests).
  const autoScrollImportDrag = (clientY: number): void => {
    const scroller = scrollRef.current
    if (!scroller) return
    const rect = scroller.getBoundingClientRect()
    const zone = ROW_HEIGHT
    if (clientY - rect.top < zone) scroller.scrollTop -= 14
    else if (rect.bottom - clientY < zone) scroller.scrollTop += 14
  }

  const importRowKind = (id: string): 'folder' | 'image' | 'set' | 'setMember' | 'other' => {
    const item = nodeById.get(id)?.item
    if (!item) return 'other'
    if (item.type === 'folder') return 'folder'
    if (item.type === 'imageSet') return 'set'
    if (item.type === 'image') return item.image_set_id ? 'setMember' : 'image'
    return 'other'
  }

  const resolveImportTarget = (id: string, e: React.DragEvent): ImportDropTarget =>
    resolveImportDropTarget({
      rowKind: importRowKind(id),
      rowId: id,
      yInRow: e.clientY - e.currentTarget.getBoundingClientRect().top,
      rowHeight: ROW_HEIGHT,
      manualOrder: !flat && !isSearching && sortColumns.length === 0,
      alt: e.altKey
    })

  const handleImportDragOver = (id: string, e: React.DragEvent): void => {
    autoScrollImportDrag(e.clientY)
    const target = resolveImportTarget(id, e)
    if (target.kind === 'none') {
      e.dataTransfer.dropEffect = 'none' // not a target: the no-drop cursor
      setImportTarget(null)
      return
    }
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'copy'
    setImportTarget(target)
    // A collapsed folder / set auto-expands after hovering it for ~600 ms.
    const expandable = (target.kind === 'folder' || target.kind === 'set') && !expandedIds.has(target.id) && (nodeById.get(target.id)?.children.length ?? 0) > 0
    if (!expandable) {
      if (importExpandTimer.current !== null) window.clearTimeout(importExpandTimer.current)
      importExpandTimer.current = null
      importExpandFor.current = null
    } else if (importExpandFor.current !== target.id) {
      if (importExpandTimer.current !== null) window.clearTimeout(importExpandTimer.current)
      importExpandFor.current = target.id
      const expandId = target.id
      importExpandTimer.current = window.setTimeout(() => {
        importExpandTimer.current = null
        handleToggleExpanded(expandId)
      }, 600)
    }
  }

  const handleImportDrop = (id: string, e: React.DragEvent): void => {
    const target = resolveImportTarget(id, e)
    const paths = importPathsFromDrop(e)
    clearImportDrag()
    if (target.kind === 'none' || paths.length === 0) return
    e.preventDefault()
    e.stopPropagation()
    const item = nodeById.get(id)?.item
    if (!item) return
    if (target.kind === 'wedge') {
      const siblings = [...nodeById.values()].map((node) => node.item).filter((entry) => entry.parent_id === item.parent_id && !entry.image_set_id)
      onImportFiles(paths, item.parent_id, { wedgeIndex: wedgeInsertIndex(siblings, id, target.placement) })
    } else if (target.kind === 'folder') {
      onImportFiles(paths, target.id)
    } else if (target.kind === 'set') {
      onImportFiles(paths, item.parent_id, { join: { kind: 'addLayers', setId: target.id } })
    } else if (target.replace) {
      if (replaceNeedsSingleFile(paths.length)) showToast('Replace needs a single file', 'error')
      else setReplaceDrop({ imageId: target.id, filePath: paths[0] })
    } else {
      onImportFiles(paths, item.parent_id, { join: { kind: 'combine', targetImageId: target.id } })
    }
  }

  const handleRootDrop = async (e: React.DragEvent): Promise<void> => {
    // Empty tree space: import into the current folder / root, as the Import strip's own action does.
    if (isImportDrag(e)) {
      e.preventDefault()
      clearImportDrag()
      setIsFileDragOver(false)
      const paths = importPathsFromDrop(e)
      if (paths.length > 0) onImportFiles(paths, selectedId && nodeById.get(selectedId)?.item.type === 'folder' ? selectedId : null)
      return
    }
    if (isOsFileDrag(e)) {
      handleFilesDropped(e)
      return
    }
    e.preventDefault()
    setDragOverId(null)
    if (!draggedId) return
    if (flat) {
      // No folders in Spill: dropping on empty space must not move the item to the top level.
      setDraggedId(null)
      return
    }
    await moveDragged(draggedId, null)
  }

  return (
    <div className="bs-fstree">
      <div className="bs-fstree-library-header"><strong>Image library</strong><FlatToggle flat={flat} onChange={pressFlat} /></div>
      <div className="bs-fstree-toolbar">
        <div className="bs-fstree-toolbar-search">
          <EntrySearchBar
            value={searchValue}
            onChange={setSearchValue}
            onArrowIntoResults={navigateSearchResults}
            onEnter={() => {
              if (selectedId && searchResultIds.includes(selectedId)) select(selectedId)
            }}
            onEsc={() => {
              setSearchValue('')
              requestAnimationFrame(() => scrollSelectedIntoView(selectedId))
              ;(document.activeElement as HTMLElement | null)?.blur()
            }}
          />
        </div>
        <button
          type="button"
          className="bs-btn bs-btn--quiet bs-btn--sm bs-fstree-new-folder"
          onClick={() => void createFolder(selectedId && nodeById.get(selectedId)?.item.type === 'folder' ? selectedId : null)}
        >
          + New folder
        </button>
      </div>
      {moveError && <div className="bs-fstree-error">{moveError}</div>}

      <div className="bs-fstree-header-viewport">
        <div className="bs-fstree-header" style={treeHeaderStyle(scrollContentMinWidth, scrollLeft)}>
          <TreeColumnHeader
            label="Name"
            field="name"
            sortColumns={headerSort}
            onClick={pressColumn}
            cellClassName="bs-tree-cell--name"
            disabled={isSearching}
            resize={{
              width: nameColumnWidth,
              onWidthChange: setNameColumnWidth,
              minWidth: NAME_COLUMN_MIN_WIDTH,
              // P2.1: both tree UIs keep their own session width state but share this uncapped
              // rule, allowing Tags to contract rather than forcing Name back to a pane-width cap.
              maxWidth: Infinity
            }}
          />
          <TreeColumnHeader label="Edited" field="edited" sortColumns={headerSort} onClick={pressColumn} cellClassName="bs-tree-cell--edited" disabled={isSearching} />
          <TreeColumnHeader label="Created" field="created" sortColumns={headerSort} onClick={pressColumn} cellClassName="bs-tree-cell--created" disabled={isSearching} />
          <TreeColumnHeader label="Tags" field="tags" sortColumns={headerSort} onClick={pressColumn} cellClassName="bs-tree-cell--tags" disabled={isSearching} />
        </div>
      </div>

      <div
        className={`bs-fstree-scroll${isFileDragOver ? ' bs-fstree-scroll--file-drag' : ''}`}
        ref={scrollRef}
        onScroll={(e) => {
          setScrollTop(e.currentTarget.scrollTop)
          setScrollLeft(e.currentTarget.scrollLeft)
        }}
        onDragOver={(e) => {
          e.preventDefault()
          if (isImportDrag(e)) {
            // Over empty space (rows handle their own): the current folder / root is the target.
            autoScrollImportDrag(e.clientY)
            e.dataTransfer.dropEffect = 'copy'
            setImportTarget(null)
          }
          if (isOsFileDrag(e) || isImportDrag(e)) setIsFileDragOver(true)
        }}
        onDragLeave={(e) => {
          setIsFileDragOver(false)
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) clearImportDrag()
        }}
        onDrop={handleRootDrop}
      >
        <div className="bs-tree-scroll-content" style={treeColumnStyle(scrollContentMinWidth)}>
        {loading ? (
          <DelayedLoading><div className="bs-fstree-empty">Loading…</div></DelayedLoading>
        ) : totalRows === 0 ? (
          <div className="bs-fstree-empty">No items yet. Create a folder, or drag images in.</div>
        ) : (
          <>
            <div style={{ height: topSpacerHeight }} />
            {visibleSlice.map((row) => row.kind === 'empty-folder' ? (
              <EmptyFolderRow key={`empty:${row.folderId}`} depth={row.depth} nameColumnWidth={nameColumnWidth} />
            ) : (
              <TreeRow
                key={row.node.item.id}
                node={row.node}
                depth={row.depth}
                nameColumnWidth={nameColumnWidth}
                isExpanded={expandedIds.has(row.node.item.id)}
                onToggleExpanded={handleToggleExpanded}
                isSelected={selectedIds.has(row.node.item.id)}
                isNew={newItemIds.has(row.node.item.id)}
                isRevealed={revealedId === row.node.item.id}
                selectedIds={selectedIds}
                onSelect={select}
                onSelectContextTarget={selectContextTarget}
                isRenaming={renamingId === row.node.item.id}
                onStartRename={startRename}
                onCommitRename={(id, name) => void commitRename(id, name)}
                onCancelRename={cancelRename}
                onArchive={(ids) => void handleArchiveRequest(ids)}
                isDragOver={dragOverId === row.node.item.id}
                isDropRejected={isRejectedTarget}
                reorderPlacement={reorderDrag?.targetId === row.node.item.id ? reorderDrag.placement : null}
                importDrag={
                  importTarget && (importTarget.kind === 'wedge' ? importTarget.rowId : importTarget.kind === 'none' ? null : importTarget.id) === row.node.item.id
                    ? { highlight: dropVisual(importTarget).highlight, label: dropVisual(importTarget).label, cue: importTarget.kind === 'image' ? (importTarget.replace ? 'replace' : 'combine') : null, wedge: dropVisual(importTarget).line?.placement ?? null }
                    : null
                }
                onImportDragOver={handleImportDragOver}
                onImportDragLeave={() => undefined}
                onImportDrop={handleImportDrop}
                onDragStartRow={(id) => {
                  setDraggedId(id)
                  setDragOverId(null)
                  setReorderDrag({ draggedId: id, targetId: null, placement: 'before' })
                }}
                onDragEndRow={() => {
                  setDraggedId(null)
                  setDragOverId(null)
                  setReorderDrag(null)
                }}
                onDragOverRow={(id, e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  if (!isOsFileDrag(e)) setDragOverId(id)
                }}
                onDragLeaveRow={() => setDragOverId(null)}
                onDropRow={(id, e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  if (isOsFileDrag(e)) {
                    handleFilesDropped(e)
                    return
                  }
                  void handleDrop(id)
                }}
                onReorderDragOver={handleReorderOver}
                onReorderDragLeave={() => setReorderDrag((current) => current && { ...current, targetId: null })}
                onReorderDrop={(id, e) => void handleReorderDrop(id, e)}
                onRemoveFromSet={(imageId) => void removeFromSet(imageId)}
                onUngroupSet={(setId) => void ungroupSet(setId)}
                onOpenResolutionModal={onOpenResolutionModal}
                onReplaceImage={setReplaceImageId}
                onRestoreImage={setRestoreImageId}
                onEditTags={setTagEditorItem}
                onDuplicateImages={(ids) => void requestDuplicateImages([...ids].filter((id) => nodeById.get(id)?.item.type === 'image'))}
                previewSource={
                  row.node.item.type === 'image'
                    ? { kind: 'image', imageId: row.node.item.id }
                    : row.node.item.type === 'imageSet'
                      ? { kind: 'imageSet', setId: row.node.item.id }
                      : null
                }
                onRowMouseEnter={onRowMouseEnter}
                onRowMouseLeave={onRowMouseLeave}
                onCellRevealEnter={onCellRevealEnter}
                onCellRevealLeave={onCellRevealLeave}
                onAutoFitNameColumn={handleAutoFitNameColumn}
                searchQuery={searchQuery}
                isSearchMatch={searchMatchIds.has(row.node.item.id)}
                folderPath={flat ? folderPaths.get(row.node.item.id) : undefined}
                onFolderPathClick={showInTree}
                tabStop={tabStopId === row.node.item.id}
                focusNow={keyFocusId === row.node.item.id}
                onFocusTaken={takeKeyFocus}
                onRowKeyDown={handleRowKey}
              />
            ))}
            <div style={{ height: Math.max(bottomSpacerHeight, 0) }} />
          </>
        )}
        </div>
      </div>
      {tagEditorItem && <PanelTagEditor item={tagEditorItem} onClose={() => setTagEditorItem(null)} />}
      {replaceImageId && <ReplaceImageDialog imageId={replaceImageId} onClose={() => setReplaceImageId(null)} />}
      {restoreImageId && <ReplaceImageDialog imageId={restoreImageId} restore onClose={() => setRestoreImageId(null)} />}
      {replaceDrop && <ReplaceImageDialog imageId={replaceDrop.imageId} filePath={replaceDrop.filePath} onClose={() => setReplaceDrop(null)} />}
      {pendingArchiveCropWarning && (
        <TrashCropsWarningModal
          crops={pendingArchiveCropWarning.crops}
          onCancel={() => setPendingArchiveCropWarning(null)}
          onKeep={() => resolveArchiveCropWarning(false)}
          onDiscard={() => resolveArchiveCropWarning(true)}
        />
      )}
      {preview && <RowHoverPreview source={preview.source} rect={preview.rect} activeImageSetComposite={activeImageSetComposite} />}
      <CellTextReveal reveal={reveal} innerRef={revealRef} />
    </div>
  )
}

export default FilesystemTree
