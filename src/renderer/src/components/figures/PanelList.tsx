import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import RenameInput from '../common/RenameInput'
import { subscribeNavigateToFigure } from '../../state/navigateToFigure'
import { usePanelList } from './usePanelList'
import { ROW_HEIGHT, visibleRowRange } from '../filesystem/virtualization'
import { showContextMenu } from '../../state/contextMenu'
import { requestShare } from '../../state/shareRequest'
import { SHARE_LABEL } from '../../../../shared/shareTypes'
import { showToast } from '../../state/toast'
import { runMutation } from '../../state/mutationRunner'
import { notifyDataChanged, subscribeDataChanged } from '../../state/dataInvalidation'
import type { TreeNode } from '../filesystem/treeModel'
import TreeColumnHeader from '../filesystem/TreeColumnHeader'
import DisclosureTriangle from '../filesystem/DisclosureTriangle'
import { formatTimestampCompact, formatTimestampFull } from '../filesystem/treeFormat'
import { tagsForRow } from '../filesystem/treeSort'
import { autoFitNameColumnWidth, NAME_COLUMN_MIN_WIDTH } from '../filesystem/nameColumnResize'
import type { FileBrowserSelectionModifiers } from '../filesystem/fileBrowserSelection'
import { firstMatchRange, normalizeQuery } from '../filesystem/entrySearch'
import { TYPE_BADGE } from '../filesystem/TreeRow'
import { effectiveFlatSort, originChipLabel, showOriginChip } from '../filesystem/flatView'
import FlatToggle from '../filesystem/FlatToggle'
import { useFlatViewSetting } from '../filesystem/useFlatViewSetting'
import TypeIcon from '../filesystem/TypeIcon'
import EntrySearchBar from '../filesystem/EntrySearchBar'
import { defaultNameColumnWidth, FIGURE_LIST_PANE_DEFAULT_WIDTH, treeScrollContentMinWidth, treeColumnStyle, treeHeaderStyle } from '../filesystem/treeColumnLayout'
import { TREE_ROW_PADDING_PX, treeNameCellStyle } from '../filesystem/treeRowLayout'
import { sameFilesystemSiblingRank } from '../../../../shared/filesystemOrder'
import PanelTagEditor from './PanelTagEditor'
import PanelHoverPreview, { clearPanelHoverPreviewCache } from './PanelHoverPreview'
import { usePanelHoverPreview, type PanelHoverPreviewSource } from './usePanelHoverPreview'
import CellTextReveal, { useCellTextReveal } from '../filesystem/CellTextReveal'
import '../filesystem/FilesystemTree.css'
import './PanelList.css'
import { isViewOnlyNow, useViewOnly } from '../../state/viewOnly'
import { rowKeyAction, rowKeyIgnored, rowTabStopId, type RowKeyRow } from '../filesystem/rowKeyboard'
import DelayedLoading from '../common/DelayedLoading' // MOT-8 (Prompt 280): `Loading…` only after 300 ms

interface PanelListRowProps {
  node: TreeNode
  depth: number
  // §7.1.4 — the tree's own current Name column width, so every row's Name cell stays
  // pixel-aligned with the header's.
  nameColumnWidth: number
  isOpen: boolean
  isSelected: boolean
  isNew: boolean
  onSelectRow: (id: string, modifiers: FileBrowserSelectionModifiers) => void
  onSelectContextTarget: (id: string) => void
  selectedIds: Set<string>
  isExpanded: boolean
  onToggleExpanded: (id: string) => void
  onOpenPanel: (id: string, name: string) => void
  isRenaming: boolean
  onStartRename: (id: string) => void
  onCommitRename: (id: string, name: string) => void
  onCancelRename: () => void
  onCreateFolder: (parentId: string | null) => void
  onArchive: (ids: Iterable<string>) => void
  onDuplicate: (source: { id: string; name: string }) => void
  onNewTemplateFromPanel: (source: { id: string; name: string }) => void
  onDuplicateWithoutImages: (source: { id: string; name: string }) => void
  onEditTags: (panel: { id: string; name: string }) => void
  onAutoFitNameColumn: (targetWidth: number) => void
  reorderPlacement: 'before' | 'after' | null
  onReorderDragStart: (id: string, e: React.DragEvent) => void
  onReorderDragEnd: () => void
  onReorderDragOver: (id: string, e: React.DragEvent) => void
  onReorderDragLeave: () => void
  onReorderDrop: (id: string, e: React.DragEvent) => void
  onFolderDragOver: (folderId: string | null) => void // DG-2 (Prompt 249): the folder under the pointer (centre of its row), or null
  dropLook: 'ok' | 'refused' | null
  onMoveInto: (folderId: string, e: React.DragEvent) => void // dropping on the middle of a folder row puts the dragged figure(s) inside it
  onRowMouseEnter: (rowId: string, source: PanelHoverPreviewSource | null, element: HTMLElement) => void
  onRowMouseLeave: (rowId: string) => void
  onCellRevealEnter: (key: string, element: HTMLElement, text: string) => void
  onCellRevealLeave: (key: string) => void
  // §7.1.11 - Spill only: the muted folder path after the name; clicking it leaves Spill and reveals the item in the tree.
  folderPath?: string
  onFolderPathClick?: (id: string) => void
  searchQuery: string
  isSearchMatch: boolean
  // Prompt 261 (Q-5): roving tabindex, a focus the keyboard asked for, and the row's own key presses (the same rule as the image browser)
  tabStop: boolean
  focusNow: boolean
  onFocusTaken: () => void
  onRowKeyDown: (id: string, e: React.KeyboardEvent) => void
}

type PanelListVisualRow =
  | { kind: 'item'; node: TreeNode; depth: number }
  | { kind: 'empty-folder'; folderId: string; depth: number }

function PanelListRow({
  node,
  depth,
  nameColumnWidth,
  isOpen,
  isSelected,
  isNew,
  onSelectRow,
  onSelectContextTarget,
  selectedIds,
  isExpanded,
  onToggleExpanded,
  onOpenPanel,
  isRenaming,
  onStartRename,
  onCommitRename,
  onCancelRename,
  onCreateFolder,
  onArchive,
  onDuplicate,
  onNewTemplateFromPanel,
  onDuplicateWithoutImages,
  onEditTags,
  onAutoFitNameColumn,
  reorderPlacement,
  onReorderDragStart,
  onReorderDragEnd,
  onReorderDragOver,
  onReorderDragLeave,
  onReorderDrop,
  onMoveInto,
  onFolderDragOver,
  dropLook,
  onRowMouseEnter,
  onRowMouseLeave,
  onCellRevealEnter,
  onCellRevealLeave,
  searchQuery,
  isSearchMatch,
  folderPath,
  onFolderPathClick,
  tabStop,
  focusNow,
  onFocusTaken,
  onRowKeyDown
}: PanelListRowProps): JSX.Element {
  const { item } = node
  const editedText = formatTimestampFull(item.last_edited_at)
  const createdText = formatTimestampFull(item.created_at)
  const tagsText = tagsForRow(item)
  const isFolder = item.type === 'folder'
  const isFigurePanel = item.type === 'figurePanel' || item.type === 'figurePanelTemplate'
  const [isLocked, setIsLocked] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const nameSpanRef = useRef<HTMLSpanElement>(null)
  const rowRef = useRef<HTMLDivElement>(null)
  const [isFolderIconHovered, setIsFolderIconHovered] = useState(false)

  // Prompt 261 (Q-5): an arrow key moved the focus here (the row may only now be drawn, after the list scrolled)
  useEffect(() => {
    if (!focusNow) return
    rowRef.current?.focus({ preventScroll: true })
    onFocusTaken()
  }, [focusNow, onFocusTaken])

  useEffect(() => {
    if (isRenaming) {
      requestAnimationFrame(() => {
        inputRef.current?.focus()
        inputRef.current?.select()
      })
    }
  }, [isRenaming])

  useEffect(() => {
    let cancelled = false
    if (!isFigurePanel) {
      setIsLocked(false)
      return
    }
    // 2026-12-17: the lock state only (was the whole figure, per row, on every figure edit)
    void window.api.figurePanels.isLocked(item.id).then((locked) => {
      if (!cancelled) setIsLocked(locked)
    })
    return () => { cancelled = true }
  }, [isFigurePanel, item.id])

  useEffect(() => {
    if (!isFigurePanel) return
    return subscribeDataChanged('figure_panels', () => {
      void window.api.figurePanels.isLocked(item.id).then(setIsLocked)
    })
  }, [isFigurePanel, item.id])

  const toggleLock = (): void => {
    void runMutation(() => isLocked ? window.api.figurePanels.unlock(item.id) : window.api.figurePanels.lock(item.id)).then((result) => {
      if (!result.ok) return
      setIsLocked(!isLocked)
      notifyDataChanged('figure_panels')
    })
  }

  return (
    <div
      ref={rowRef}
      tabIndex={tabStop ? 0 : -1}
      onKeyDown={(e) => onRowKeyDown(item.id, e)}
      className={`bs-panel-list-row${isSelected ? ' bs-panel-list-row--selected' : ''}${isOpen ? ' bs-panel-list-row--open' : ''}${isNew ? ' bs-panel-list-row--new' : ''}${reorderPlacement ? ` bs-panel-list-row--reorder-${reorderPlacement}` : ''}${dropLook === 'ok' ? ' bs-panel-list-row--drop-ok' : dropLook === 'refused' ? ' bs-panel-list-row--drop-rejected' : ''}`}
      style={{ height: ROW_HEIGHT, paddingLeft: TREE_ROW_PADDING_PX }}
      onClick={(e) => {
        const modifiers = { shiftKey: e.shiftKey, ctrlKey: e.ctrlKey || e.metaKey }
        onSelectRow(item.id, modifiers)
        if (modifiers.shiftKey || modifiers.ctrlKey) return
        if (!isFolder) onOpenPanel(item.id, item.name)
        // IR-19 (Prompt 240, as Import and Label's tree, FT-2): one plain click anywhere on a folder row opens / closes it (the triangle and icon already did, and stop
        // their own propagation); the second click of a double-click (detail >= 2) does not toggle again. Shift / Ctrl only select (FT-4).
        else if (isFolder && !isRenaming && e.detail === 1) onToggleExpanded(item.id)
      }}
      onMouseEnter={(e) => onRowMouseEnter(
        item.id,
        isFigurePanel ? { panelId: item.id, lastEditedAt: item.last_edited_at } : null,
        e.currentTarget
      )}
      onMouseLeave={() => onRowMouseLeave(item.id)}
      draggable={!isViewOnlyNow()}
      onDragStart={(e) => {
        e.dataTransfer.setData('text/plain', item.id)
        e.dataTransfer.setData('application/x-blotstudio-filesystem-reorder', item.id)
        e.dataTransfer.effectAllowed = 'move'
        onReorderDragStart(item.id, e)
      }}
      onDragEnd={onReorderDragEnd}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('application/x-blotstudio-filesystem-reorder')) return
        const y = e.clientY - e.currentTarget.getBoundingClientRect().top
        if (y < 6 || y > 22) {
          // Edge zones are consumed even when invalid or sorted; a centre drop on a folder row moves the dragged item(s) into that folder.
          onFolderDragOver(null)
          onReorderDragOver(item.id, e)
          return
        }
        onReorderDragLeave()
        e.preventDefault()
        e.stopPropagation()
        onFolderDragOver(isFolder ? item.id : null)
        if (isFolder) e.dataTransfer.dropEffect = 'move'
      }}
      onDragLeave={(e) => {
        if (e.dataTransfer.types.includes('application/x-blotstudio-filesystem-reorder')) {
          onReorderDragLeave()
          onFolderDragOver(null)
        }
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.types.includes('application/x-blotstudio-filesystem-reorder')) return
        const y = e.clientY - e.currentTarget.getBoundingClientRect().top
        onFolderDragOver(null)
        if (y < 6 || y > 22) {
          onReorderDrop(item.id, e)
          return
        }
        onReorderDragLeave()
        e.preventDefault()
        e.stopPropagation()
        if (isFolder) onMoveInto(item.id, e) // the middle of a folder row = move INTO the folder (the edges still reorder)
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        e.stopPropagation()
        const contextIds = isSelected ? selectedIds : new Set([item.id])
        onSelectContextTarget(item.id)
        if (contextIds.size > 1) {
          showContextMenu(e.clientX, e.clientY, [{ label: 'Delete', onClick: () => onArchive(contextIds) }])
          return
        }
        if (isFolder) {
          showContextMenu(e.clientX, e.clientY, [
            { label: 'New folder', onClick: () => onCreateFolder(item.id) },
            { label: SHARE_LABEL, onClick: () => requestShare({ kind: 'figureFolder', folderId: item.id, name: item.name }) }, // SH-1 (Prompt 273)
            { label: 'Rename', onClick: () => onStartRename(item.id) },
            { label: 'Delete', onClick: () => onArchive(contextIds) }
          ])
          return
        }
        showContextMenu(e.clientX, e.clientY, [
          { label: 'Duplicate', onClick: () => onDuplicate({ id: item.id, name: item.name }) },
          { label: 'New template from figure', onClick: () => onNewTemplateFromPanel({ id: item.id, name: item.name }) },
          { label: 'Duplicate (without images)', onClick: () => onDuplicateWithoutImages({ id: item.id, name: item.name }) },
          { divider: true },
          ...(isFigurePanel ? [{ label: isLocked ? 'Unlock figure' : 'Lock figure', onClick: toggleLock }] : []),
          ...(isFigurePanel ? [{ label: 'Edit tags', onClick: () => onEditTags({ id: item.id, name: item.name }) }] : []),
          ...(isFigurePanel ? [{ label: SHARE_LABEL, onClick: () => requestShare({ kind: 'figures', figureIds: [item.id], name: item.name }) }] : []), // SH-1 (Prompt 273)
          { label: 'Rename', onClick: () => onStartRename(item.id) },
          { label: 'Delete', onClick: () => onArchive(contextIds) }
        ])
      }}
    >
      <div className={`bs-tree-cell bs-tree-cell--name${isFolder ? ' bs-tree-cell--folder' : ''}`} style={treeNameCellStyle(nameColumnWidth, depth)}>
        {/* §7.1.9 rev 205 — the same disclosure triangle as the Upload-and-Label tree: every folder can expand; figure panel
            and template rows cannot, so they show none (an empty spacer keeps the icons aligned). */}
        <DisclosureTriangle expandable={isFolder} expanded={isExpanded} noun="folder" onToggle={() => onToggleExpanded(item.id)} />
        {isFolder ? (<>
          <span
            className="bs-tree-badge bs-tree-folder-icon"
            style={{ color: TYPE_BADGE.folder.color }}
            onMouseEnter={() => setIsFolderIconHovered(true)}
            onMouseLeave={() => setIsFolderIconHovered(false)}
            onClick={(e) => {
              e.stopPropagation()
              const modifiers = { shiftKey: e.shiftKey, ctrlKey: e.ctrlKey || e.metaKey }
              onSelectRow(item.id, modifiers)
              if (!modifiers.shiftKey && !modifiers.ctrlKey) onToggleExpanded(item.id)
            }}
          >
            <TypeIcon type={isExpanded || isFolderIconHovered ? 'folderOpen' : 'folder'} />
          </span>
        </>) : (
          <span className="bs-panel-list-badge" style={{ color: TYPE_BADGE[item.type].color }}>
            <TypeIcon type={item.type} />
          </span>
        )}
        {isRenaming ? (
          <RenameInput
            ref={inputRef}
            // §8.3.10 — figure panel / template titles suggest from existing figure titles; folders stay plain.
            kind={isFigurePanel ? 'figureTitle' : null}
            className="bs-panel-list-rename-input"
            initialValue={item.name}
            onCommit={(value) => onCommitRename(item.id, value)}
            onCancel={onCancelRename}
          />
        ) : (
          // §7.1.3 — double-click enters rename mode (the removed Rename button used to call the
          // same onStartRename). A stray second double-click while already renaming is a no-op:
          // isRenaming is already true, onStartRename re-firing is harmless (same id).
          <span
            ref={nameSpanRef}
            className="bs-panel-list-name"
            onMouseEnter={(e) => onCellRevealEnter(`${item.id}:name`, e.currentTarget, item.name)}
            onMouseLeave={() => onCellRevealLeave(`${item.id}:name`)}
            onDoubleClick={(e) => { e.stopPropagation(); if (!isViewOnlyNow()) onStartRename(item.id) }}
          >
            {renderSearchName(item.name, searchQuery, isSearchMatch)}
          </span>
        )}
        {folderPath && !isRenaming && showOriginChip(nameColumnWidth) && (
          <button
            type="button"
            className="bs-btn-bare bs-tree-folder-path"
            title={`In ${folderPath} - click to show it in the tree`}
            aria-label={`Show in folder ${folderPath}`}
            onClick={(e) => { e.stopPropagation(); onFolderPathClick?.(item.id) }}
            onDoubleClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            draggable={false}
          >
            {originChipLabel(folderPath)}
          </button>
        )}
        {isFigurePanel && isLocked && <span aria-label="Figure locked" title="Figure locked">🔒</span>}
        <span
          className="bs-tree-name-autofit-handle"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => {
            e.stopPropagation()
            const span = nameSpanRef.current
            if (!span) return
            onAutoFitNameColumn(autoFitNameColumnWidth(item.name, span, nameColumnWidth))
          }}
        />
      </div>
      <div
        className="bs-tree-cell bs-tree-cell--edited"
        onMouseEnter={(e) => onCellRevealEnter(`${item.id}:edited`, e.currentTarget, editedText)}
        onMouseLeave={() => onCellRevealLeave(`${item.id}:edited`)}
      >
        {editedText}
      </div>
      <div
        className="bs-tree-cell bs-tree-cell--created"
        onMouseEnter={(e) => onCellRevealEnter(`${item.id}:created`, e.currentTarget, createdText)}
        onMouseLeave={() => onCellRevealLeave(`${item.id}:created`)}
      >
        {formatTimestampCompact(item.created_at)}
      </div>
      <div
        className="bs-tree-cell bs-tree-cell--tags"
        onMouseEnter={(e) => onCellRevealEnter(`${item.id}:tags`, e.currentTarget, tagsText)}
        onMouseLeave={() => onCellRevealLeave(`${item.id}:tags`)}
      >
        {tagsText}
      </div>
    </div>
  )
}

function EmptyFolderRow({ depth, nameColumnWidth }: { depth: number; nameColumnWidth: number }): JSX.Element {
  return (
    <div
      className="bs-panel-list-row bs-panel-list-row--empty-folder"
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

interface PanelListProps {
  openPanelId: string | null
  onOpenPanel: (id: string, name: string) => void
  onNewBlank: () => void
  onNewBasedOnPrevious: () => void
  onNewFromTemplate: () => void
  onDuplicate: (source: { id: string; name: string }) => void
  onNewTemplateFromPanel: (source: { id: string; name: string }) => void
  onDuplicateWithoutImages: (source: { id: string; name: string }) => void
  // Reports which list mode (Figures/Templates) this list is showing, so the parent can tell
  // whether Blank / From-template creation should produce a template.
  onModeChange?: (mode: 'figures' | 'templates') => void
}

// §10.0/§7.1's panel list — reuses treeModel.ts's pure tree-building functions and
// virtualization.ts's row-windowing (both generic, no Upload-and-Label coupling), plus the
// already-type-agnostic filesystem:rename/archive/move IPC calls, via usePanelList's own hook.
// NOT a reuse of FilesystemTree.tsx/TreeRow.tsx directly — see the report for why: those are
// tightly coupled to Upload-and-Label-only concerns (image-set drag/drop, star/resolution/channel
// context-menu actions, opening a selection as the CURRENT IMAGE) that don't apply here and would
// need substantial conditional branching to strip out, at real risk to that already-working
// component.
function PanelList({
  openPanelId,
  onOpenPanel,
  onNewBlank,
  onNewBasedOnPrevious,
  onNewFromTemplate,
  onDuplicate,
  onNewTemplateFromPanel,
  onDuplicateWithoutImages,
  onModeChange
}: PanelListProps): JSX.Element {
  const [searchValue, setSearchValue] = useState('')
  const searchQuery = normalizeQuery(searchValue)
  // §7.1.11 - the remembered Spill switch of this browser.
  const [flat, setFlat] = useFlatViewSetting('figures')
  const list = usePanelList(searchValue, flat)
  useEffect(() => {
    onModeChange?.(list.mode)
  }, [list.mode, onModeChange])
  // §7.1.10 — opening a search result: show the right Figures/Templates mode and drop a live name
  // filter that could hide the target (the filter's own behaviour is unchanged).
  const { setMode } = list
  useEffect(
    () =>
      subscribeNavigateToFigure(({ isTemplate }) => {
        setMode(isTemplate ? 'templates' : 'figures')
        setSearchValue('')
      }),
    [setMode]
  )
  const scrollRef = useRef<HTMLDivElement>(null)
  const expansionAnchorRef = useRef<{ rowCount: number; insertionTop: number; scrollTop: number } | null>(null)
  const lastAutoScrolledSelectionIdRef = useRef<string | null>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [scrollLeft, setScrollLeft] = useState(0)
  const [viewportHeight, setViewportHeight] = useState(0)
  const [menuOpen, setMenuOpen] = useState(false)
  const viewOnly = useViewOnly()
  const [tagEditorPanel, setTagEditorPanel] = useState<{ id: string; name: string } | null>(null)
  const [dragOverFolderId, setDragOverFolderId] = useState<string | null>(null)
  const [reorderDrag, setReorderDrag] = useState<{ draggedId: string; targetId: string | null; placement: 'before' | 'after' } | null>(null)
  const { preview, onRowMouseEnter, onRowMouseLeave } = usePanelHoverPreview()
  const { reveal, revealRef, onCellRevealEnter, onCellRevealLeave } = useCellTextReveal()
  // §7.1.4 — session-only, resets to the default on every app restart; independent of
  // Upload-and-Label's own FilesystemTree.tsx state, same "independent per tree" precedent
  // §7.1.2's own sortColumns state already established.
  // UI-18 (Prompt 172): narrower than the U&L default so the Edited date ends inside the 220px figure list
  const [nameColumnWidth, setNameColumnWidth] = useState(() => defaultNameColumnWidth(FIGURE_LIST_PANE_DEFAULT_WIDTH))
  const scrollContentMinWidth = treeScrollContentMinWidth(nameColumnWidth)

  useEffect(() => {
    const unsubscriptions = [
      'figure_panels', 'figure_rows', 'figure_cells', 'cell_groups', 'panel_shapes',
      'images', 'annotations', 'mw_marks'
    ].map((tableName) => subscribeDataChanged(tableName, clearPanelHoverPreviewCache))
    return () => unsubscriptions.forEach((unsubscribe) => unsubscribe())
  }, [])

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const observer = new ResizeObserver(() => setViewportHeight(el.clientHeight))
    observer.observe(el)
    setViewportHeight(el.clientHeight)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (list.sortColumns.length > 0 || list.isSearching || flat) setReorderDrag(null)
  }, [flat, list.isSearching, list.sortColumns.length])

  // An expanded empty folder receives a visual-only row. It deliberately stays outside
  // usePanelList's flat item rows, so range selection and its active/anchor math only ever
  // consider actual filesystem items.
  const visualRows = useMemo(() => list.flatRows.flatMap<PanelListVisualRow>(({ node, depth }) => {
    const rows: PanelListVisualRow[] = [{ kind: 'item', node, depth }]
    if (node.item.type === 'folder' && list.expandedIds.has(node.item.id) && node.children.length === 0 && !node.hasHiddenChildren) {
      rows.push({ kind: 'empty-folder', folderId: node.item.id, depth })
    }
    return rows
  }), [list.expandedIds, list.flatRows])
  const totalRows = visualRows.length
  const { start, end } = visibleRowRange(scrollTop, viewportHeight, totalRows)
  const visibleSlice = visualRows.slice(start, end)
  const topSpacerHeight = start * ROW_HEIGHT
  const bottomSpacerHeight = Math.max((totalRows - end) * ROW_HEIGHT, 0)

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
    list.toggleExpanded(id)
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

  const handleAutoFitNameColumn = (targetWidth: number): void => {
    setNameColumnWidth(Math.max(NAME_COLUMN_MIN_WIDTH, targetWidth))
  }

  const canAcceptReorder = (targetId: string): boolean => {
    if (flat || list.isSearching || list.sortColumns.length > 0 || !reorderDrag || reorderDrag.draggedId === targetId) return false
    const dragged = list.nodeById.get(reorderDrag.draggedId)?.item
    const target = list.nodeById.get(targetId)?.item
    return !!dragged && !!target && sameFilesystemSiblingRank(dragged, target)
  }

  // Move the dragged row (or every selected row, when the dragged one is part of the selection) into a folder, or to the top level (null).
  const handleMoveInto = async (targetId: string | null, e: React.DragEvent): Promise<void> => {
    e.preventDefault()
    e.stopPropagation()
    setReorderDrag(null)
    setDragOverFolderId(null)
    if (flat) return // §7.1.11: no folders in Spill - nothing to drop into, and empty space must not move an item to the top level
    const draggedId = e.dataTransfer.getData('application/x-blotstudio-filesystem-reorder')
    if (!draggedId) return
    const ids = list.selectedIds.has(draggedId) ? [...list.selectedIds] : [draggedId]
    for (const id of ids) {
      if (id === targetId) continue
      if (targetId !== null && list.wouldCreateCycle(id, targetId)) {
        showToast("Can't move a folder into itself or one of its own subfolders.", 'error')
        continue
      }
      if ((list.nodeById.get(id)?.item.parent_id ?? null) === targetId) continue
      const result = await list.move(id, targetId)
      if (!result.ok) showToast(result.error ?? 'Could not move that item.', 'error')
    }
  }

  // DG-2: the same rule as handleMoveInto - a folder into itself or one of its own subfolders is refused
  const folderDropRefused = (targetId: string, draggedId: string): boolean => {
    const ids = list.selectedIds.has(draggedId) ? [...list.selectedIds] : [draggedId]
    return ids.some((id) => (id === targetId ? id === draggedId : list.wouldCreateCycle(id, targetId)))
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
    await list.reorder(activeDrag.draggedId, targetId, activeDrag.placement)
  }

  const searchResultIds = list.flatRows.filter(({ node }) => list.searchMatchIds.has(node.item.id)).map(({ node }) => node.item.id)
  const scrollSelectedIntoView = useCallback((id: string | null): void => {
    if (!id) return
    const index = visualRows.findIndex((row) => row.kind === 'item' && row.node.item.id === id)
    if (index >= 0) scrollRef.current?.scrollTo({ top: index * ROW_HEIGHT, behavior: 'auto' })
  }, [visualRows])
  // §7.1.11 - flipping Spill OFF (or clicking a row's folder path) re-expands the tree to the selection and scrolls it into view once the tree has rendered.
  const scrollAfterLeavingFlatRef = useRef(false)
  useEffect(() => {
    if (flat || !scrollAfterLeavingFlatRef.current) return
    scrollAfterLeavingFlatRef.current = false
    lastAutoScrolledSelectionIdRef.current = list.selectedId
    scrollSelectedIntoView(list.selectedId)
  }, [flat, list.selectedId, scrollSelectedIntoView, visualRows])
  const changeFlat = (on: boolean): void => {
    if (!on) {
      list.revealInTree(list.selectedIds)
      scrollAfterLeavingFlatRef.current = true
    }
    setFlat(on)
  }
  const showInTree = (id: string): void => {
    list.select(id)
    list.revealInTree([id])
    scrollAfterLeavingFlatRef.current = true
    setFlat(false)
  }
  const headerSort = flat ? effectiveFlatSort(list.sortColumns) : list.sortColumns
  const navigateSearchResults = (direction: 'up' | 'down'): void => {
    const currentIndex = list.selectedId === null ? -1 : searchResultIds.indexOf(list.selectedId)
    if (searchResultIds.length === 0 || (direction === 'up' && currentIndex < 0)) return
    const targetIndex = direction === 'down'
      ? currentIndex < 0 ? 0 : Math.min(currentIndex + 1, searchResultIds.length - 1)
      : Math.max(currentIndex - 1, 0)
    const id = searchResultIds[targetIndex]
    list.select(id)
    scrollSelectedIntoView(id)
  }

  // ---- Prompt 261 (Rev 322 Q-5): the row keyboard (the same rule as the image browser, rowKeyboard.ts) ----
  const [keyFocusId, setKeyFocusId] = useState<string | null>(null)
  const takeKeyFocus = useCallback((): void => setKeyFocusId(null), [])
  const keyRows = useMemo<RowKeyRow[]>(() => list.flatRows.map(({ node, depth }) => ({
    id: node.item.id,
    depth,
    expandable: node.item.type === 'folder',
    expanded: list.expandedIds.has(node.item.id)
  })), [list.expandedIds, list.flatRows])
  const keepRowInView = (id: string): void => {
    const el = scrollRef.current
    const index = visualRows.findIndex((row) => row.kind === 'item' && row.node.item.id === id)
    if (!el || index < 0) return
    const top = index * ROW_HEIGHT
    if (top < el.scrollTop) el.scrollTop = top
    else if (top + ROW_HEIGHT > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW_HEIGHT - el.clientHeight
  }
  const handleRowKey = (id: string, e: React.KeyboardEvent): void => {
    if (rowKeyIgnored(e) || list.renamingId !== null) return
    const action = rowKeyAction(e.key, e.shiftKey, keyRows, id)
    if (!action) return
    e.preventDefault()
    e.stopPropagation()
    const item = list.nodeById.get(action.id)?.item
    if (!item) return
    if (action.kind === 'move') {
      // the selection moves; a figure opens with Enter (or a click), not on every arrow press
      lastAutoScrolledSelectionIdRef.current = action.id
      list.select(action.id, { shiftKey: action.extend, ctrlKey: false })
      keepRowInView(action.id)
      setKeyFocusId(action.id)
    } else if (action.kind === 'expand' || action.kind === 'collapse') {
      handleToggleExpanded(action.id)
    } else if (action.kind === 'enter') {
      list.select(action.id)
      if (item.type === 'folder') handleToggleExpanded(action.id)
      else onOpenPanel(item.id, item.name)
    } else if (action.kind === 'rename') {
      if (list.selectedIds.has(action.id) && list.selectedIds.size > 1) return // the menu offers Rename only for one item
      list.startRename(action.id)
    } else {
      void list.archive(list.selectedIds.has(action.id) ? list.selectedIds : [action.id])
    }
  }
  const tabStopId = rowTabStopId(visibleSlice.flatMap((row) => (row.kind === 'item' ? [row.node.item.id] : [])), list.selectedId ?? openPanelId)

  useEffect(() => {
    if (list.selectedId === null) {
      lastAutoScrolledSelectionIdRef.current = null
      return
    }
    if (list.selectedId === lastAutoScrolledSelectionIdRef.current) return
    const index = visualRows.findIndex((row) => row.kind === 'item' && row.node.item.id === list.selectedId)
    if (index < 0) return
    lastAutoScrolledSelectionIdRef.current = list.selectedId
    scrollSelectedIntoView(list.selectedId)
  }, [list.selectedId, scrollSelectedIntoView, visualRows])

  return (
    <div className="bs-panel-list">
      <div className="bs-panel-list-library-header"><strong>Figure library</strong><FlatToggle flat={flat} onChange={changeFlat} /></div>
      <div className="bs-panel-list-toolbar">
        {/* Prompt 174 (RP-14): no `New figure ▾` in a review package (the Figures / Templates choice stays) */}
        {!viewOnly && (
          <div className="bs-panel-list-newbtn-wrap">
            <button type="button" className="bs-btn bs-btn--sm bs-panel-list-newbtn" onClick={() => setMenuOpen((v) => !v)}>
              {list.mode === 'templates' ? 'New template ▾' : 'New figure ▾'}
            </button>
            {menuOpen && (
              <ul className="bs-panel-list-newmenu">
                <li>
                  <button className="bs-btn-bare"
                    type="button"
                    onClick={() => {
                      setMenuOpen(false)
                      onNewBlank()
                    }}
                  >
                    Blank
                  </button>
                </li>
                <li>
                  <button className="bs-btn-bare"
                    type="button"
                    onClick={() => {
                      setMenuOpen(false)
                      onNewBasedOnPrevious()
                    }}
                  >
                    Based on previous figure
                  </button>
                </li>
                <li>
                  <button className="bs-btn-bare"
                    type="button"
                    onClick={() => {
                      setMenuOpen(false)
                      onNewFromTemplate()
                    }}
                  >
                    From template
                  </button>
                </li>
              </ul>
            )}
          </div>
        )}
        <select className="bs-panel-list-mode" value={list.mode} onChange={(e) => list.setMode(e.target.value as 'figures' | 'templates')}>
          <option value="figures">Figures</option>
          <option value="templates">Templates</option>
        </select>
      </div>

      {/* Prompt 261 (Rev 322 Q-6): the search box and `+ New folder` share one row, as in the image browser (same classes, same look) */}
      <div className="bs-fstree-toolbar">
        <div className="bs-fstree-toolbar-search">
          <EntrySearchBar
            value={searchValue}
            onChange={setSearchValue}
            onArrowIntoResults={navigateSearchResults}
            onEnter={() => {
              if (list.selectedId && searchResultIds.includes(list.selectedId)) {
                const item = list.nodeById.get(list.selectedId)?.item
                if (item && item.type !== 'folder') onOpenPanel(item.id, item.name)
              }
            }}
            onEsc={() => {
              setSearchValue('')
              requestAnimationFrame(() => scrollSelectedIntoView(list.selectedId))
              ;(document.activeElement as HTMLElement | null)?.blur()
            }}
          />
        </div>
        {!viewOnly && (
          <button
            type="button"
            className="bs-btn bs-btn--quiet bs-btn--sm bs-fstree-new-folder"
            onClick={() => void list.createFolder(list.selectedId && list.nodeById.get(list.selectedId)?.item.type === 'folder' ? list.selectedId : null)}
          >
            + New folder
          </button>
        )}
      </div>

      <div className="bs-fstree-header-viewport">
        <div className="bs-fstree-header" style={treeHeaderStyle(scrollContentMinWidth, scrollLeft)}>
          <TreeColumnHeader
            label="Name"
            field="name"
            sortColumns={headerSort}
            onClick={list.onColumnClick}
            cellClassName="bs-tree-cell--name"
            disabled={list.isSearching}
            resize={{
              width: nameColumnWidth,
              onWidthChange: setNameColumnWidth,
              minWidth: NAME_COLUMN_MIN_WIDTH,
              maxWidth: Infinity
            }}
          />
          <TreeColumnHeader label="Edited" field="edited" sortColumns={headerSort} onClick={list.onColumnClick} cellClassName="bs-tree-cell--edited" disabled={list.isSearching} />
          <TreeColumnHeader label="Created" field="created" sortColumns={headerSort} onClick={list.onColumnClick} cellClassName="bs-tree-cell--created" disabled={list.isSearching} />
          <TreeColumnHeader label="Tags" field="tags" sortColumns={headerSort} onClick={list.onColumnClick} cellClassName="bs-tree-cell--tags" disabled={list.isSearching} />
        </div>
      </div>

      <div
        className="bs-panel-list-scroll"
        ref={scrollRef}
        onScroll={(e) => {
          setScrollTop(e.currentTarget.scrollTop)
          setScrollLeft(e.currentTarget.scrollLeft)
        }}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('application/x-blotstudio-filesystem-reorder')) e.preventDefault()
        }}
        onDrop={(e) => {
          // Rows stop their own drops, so one that reaches here landed on empty space: move the item(s) out to the top level.
          if (e.dataTransfer.types.includes('application/x-blotstudio-filesystem-reorder')) void handleMoveInto(null, e)
        }}
        onContextMenu={(e) => {
          e.preventDefault()
          showContextMenu(e.clientX, e.clientY, [{ label: 'New folder', onClick: () => void list.createFolder(null) }])
        }}
      >
        <div className="bs-tree-scroll-content" style={treeColumnStyle(scrollContentMinWidth)}>
        {list.loading ? (
          <DelayedLoading><div className="bs-panel-list-empty">Loading…</div></DelayedLoading>
        ) : totalRows === 0 ? (
          <div className="bs-panel-list-empty">
            {list.mode === 'templates' ? 'No templates yet.' : 'No figures yet. Create one above.'}
          </div>
        ) : (
          <>
            <div style={{ height: topSpacerHeight }} />
            {visibleSlice.map((row) => row.kind === 'empty-folder' ? (
              <EmptyFolderRow key={`empty:${row.folderId}`} depth={row.depth} nameColumnWidth={nameColumnWidth} />
            ) : (
              <PanelListRow
                key={row.node.item.id}
                node={row.node}
                depth={row.depth}
                nameColumnWidth={nameColumnWidth}
                isOpen={openPanelId === row.node.item.id}
                isSelected={list.selectedIds.has(row.node.item.id)}
                isNew={list.newItemIds.has(row.node.item.id)}
                onSelectRow={list.select}
                onSelectContextTarget={list.selectContextTarget}
                selectedIds={list.selectedIds}
                isExpanded={list.expandedIds.has(row.node.item.id)}
                onToggleExpanded={handleToggleExpanded}
                onOpenPanel={onOpenPanel}
                isRenaming={list.renamingId === row.node.item.id}
                onStartRename={list.startRename}
                onCommitRename={(id, name) => void list.commitRename(id, name)}
                onCancelRename={list.cancelRename}
                onCreateFolder={(parentId) => void list.createFolder(parentId)}
                onArchive={(ids) => void list.archive(ids)}
                onDuplicate={onDuplicate}
                onNewTemplateFromPanel={onNewTemplateFromPanel}
                onDuplicateWithoutImages={onDuplicateWithoutImages}
                onEditTags={setTagEditorPanel}
                onAutoFitNameColumn={handleAutoFitNameColumn}
                reorderPlacement={reorderDrag?.targetId === row.node.item.id ? reorderDrag.placement : null}
                onReorderDragStart={(id) => setReorderDrag({ draggedId: id, targetId: null, placement: 'before' })}
                onReorderDragEnd={() => { setReorderDrag(null); setDragOverFolderId(null) }}
                onFolderDragOver={(id) => setDragOverFolderId((current) => (current === id ? current : id))}
                dropLook={dragOverFolderId === row.node.item.id && !flat && reorderDrag ? (folderDropRefused(dragOverFolderId, reorderDrag.draggedId) ? 'refused' : 'ok') : null}
                onReorderDragOver={handleReorderOver}
                onReorderDragLeave={() => setReorderDrag((current) => current && { ...current, targetId: null })}
                onReorderDrop={(id, e) => void handleReorderDrop(id, e)}
                onMoveInto={(id, e) => void handleMoveInto(id, e)}
                onRowMouseEnter={onRowMouseEnter}
                onRowMouseLeave={onRowMouseLeave}
                onCellRevealEnter={onCellRevealEnter}
                onCellRevealLeave={onCellRevealLeave}
                searchQuery={searchQuery}
                isSearchMatch={list.searchMatchIds.has(row.node.item.id)}
                folderPath={flat ? list.folderPaths.get(row.node.item.id) : undefined}
                onFolderPathClick={showInTree}
                tabStop={tabStopId === row.node.item.id}
                focusNow={keyFocusId === row.node.item.id}
                onFocusTaken={takeKeyFocus}
                onRowKeyDown={handleRowKey}
              />
            ))}
            <div style={{ height: bottomSpacerHeight }} />
          </>
        )}
        </div>
      </div>
      {tagEditorPanel && <PanelTagEditor panel={tagEditorPanel} onClose={() => setTagEditorPanel(null)} />}
      {preview && <PanelHoverPreview source={preview.source} rect={preview.rect} />}
      <CellTextReveal reveal={reveal} innerRef={revealRef} />
    </div>
  )
}

function renderSearchName(name: string, query: string, isMatch: boolean): JSX.Element | string {
  if (!isMatch) return name
  const range = firstMatchRange(name, query)
  if (!range) return name
  return <>{name.slice(0, range[0])}<mark className="bs-entry-search-match">{name.slice(range[0], range[1])}</mark>{name.slice(range[1])}</>
}

export default PanelList
