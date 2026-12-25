import { useEffect, useRef, useState } from 'react'
import type { TreeNode } from './treeModel'
import { ROW_HEIGHT } from './virtualization'
import { isImportDrag, isOsFileDrag } from '../../state/dragUtils'
import { showContextMenu, type ContextMenuEntry } from '../../state/contextMenu'
import { formatTimestampCompact, formatTimestampFull } from './treeFormat'
import { tagsForRow } from './treeSort'
import { autoFitNameColumnWidth } from './nameColumnResize'
import type { FileBrowserSelectionModifiers } from './fileBrowserSelection'
import type { RowHoverPreviewSource } from './useRowHoverPreview'
import { firstMatchRange } from './entrySearch'
import TypeIcon, { DropCueIcon, TEMPLATE_ACCENT } from './TypeIcon'
import RenameInput from '../common/RenameInput'
import { TREE_ROW_PADDING_PX, treeNameCellStyle } from './treeRowLayout'
import { layerNameCellWidth } from './treeColumnLayout'
import DisclosureTriangle from './DisclosureTriangle'
import { originChipLabel, showOriginChip } from './flatView'
import { isViewOnlyNow } from '../../state/viewOnly'
import { noteTutorialTreeImageOpened } from '../../state/tutorial'
import { RESTORE_IMAGE_LABEL } from '../../../../shared/restoreTypes'
import { SHARE_LABEL } from '../../../../shared/shareTypes'
import { DUPLICATE_IMAGE_LABEL } from '../../state/duplicateImages'
import { requestConvertFigureHelp } from '../../state/convertFigureHelp'
import { CONVERT_MENU_LABEL } from '../../../../shared/newFigureProposal'
import { requestShare } from '../../state/shareRequest'


// Exported for §12.3's Trash view (TrashModal.tsx) — the same type badge convention reused
// verbatim rather than a second copy, since Trash spans every one of these five types too.
export const TYPE_BADGE: Record<string, { label: string; color: string }> = {
  folder: { label: 'F', color: '#94a3b8' },
  image: { label: 'I', color: '#2563eb' },
  imageSet: { label: 'S', color: '#7c3aed' },
  figurePanel: { label: 'P', color: '#16a34a' },
  figurePanelTemplate: { label: 'T', color: TEMPLATE_ACCENT }
}

interface TreeRowProps {
  node: TreeNode
  depth: number
  // §7.1.4 — the tree's own current Name column width, so every row's Name cell stays
  // pixel-aligned with the header's.
  nameColumnWidth: number
  isExpanded: boolean
  onToggleExpanded: (id: string) => void
  isSelected: boolean
  isNew: boolean
  // GS-2: the temporary highlight of a `Go to source` target (FilesystemTree gives it for about 2 s).
  isRevealed: boolean
  selectedIds: Set<string>
  onSelect: (id: string, modifiers: FileBrowserSelectionModifiers) => void
  onSelectContextTarget: (id: string) => void
  isRenaming: boolean
  onStartRename: (id: string) => void
  onCommitRename: (id: string, name: string) => void
  onCancelRename: () => void
  onArchive: (ids: Iterable<string>) => void
  isDragOver: boolean
  isDropRejected: boolean
  reorderPlacement: 'before' | 'after' | null
  // §8.2.4 — a drag from the Import strip: the visual for this row (soft / replace highlight, label, wedge line) and handlers.
  importDrag: { highlight: 'none' | 'soft' | 'replace'; label: string | null; cue: 'combine' | 'replace' | null; wedge: 'before' | 'after' | null } | null
  onImportDragOver: (id: string, e: React.DragEvent) => void
  onImportDragLeave: () => void
  onImportDrop: (id: string, e: React.DragEvent) => void
  onDragStartRow: (id: string) => void
  onDragEndRow: () => void
  onDragOverRow: (id: string, e: React.DragEvent) => void
  onDragLeaveRow: () => void
  onDropRow: (id: string, e: React.DragEvent) => void
  onReorderDragOver: (id: string, e: React.DragEvent) => void
  onReorderDragLeave: () => void
  onReorderDrop: (id: string, e: React.DragEvent) => void
  onRemoveFromSet: (imageId: string) => void
  onUngroupSet: (setId: string) => void
  onOpenResolutionModal: (imageId: string, imageName: string) => void
  // §8.3.4.2 — opens the Replace image flow for this image row.
  onReplaceImage: (imageId: string) => void
  // Prompt 256 (RS-2): `Restore image`, offered only while the image's stored file is missing
  onRestoreImage: (imageId: string) => void
  onEditTags: (item: { id: string; name: string }) => void
  // Prompt 302 (DU-2): `Duplicate image` for these ids (the tree keeps only the images among them)
  onDuplicateImages?: (ids: ReadonlySet<string>) => void
  // §7.1.6 — null for a folder (or anything else with no photo to preview); the hook
  // itself no-ops when null, so this is always wired unconditionally.
  previewSource: RowHoverPreviewSource | null
  onRowMouseEnter: (rowId: string, source: RowHoverPreviewSource | null, element: HTMLElement) => void
  onRowMouseLeave: (rowId: string) => void
  // Inline reveal of a clipped cell's full text on hover (replaces the native `title` tooltip).
  onCellRevealEnter: (key: string, element: HTMLElement, text: string) => void
  onCellRevealLeave: (key: string) => void
  // Double-click-to-auto-fit (per-row) — grows or shrinks the shared Name column to exactly fit
  // THIS row's own name. The caller (FilesystemTree.tsx) owns nameColumnWidth and applies its own
  // floor clamp; this only reports the ideal target width.
  onAutoFitNameColumn: (targetWidth: number) => void
  // §7.1.11 - Spill only: the muted `Folder / Subfolder` after the name ('' / undefined = nothing); clicking it leaves Spill and reveals the item in the tree.
  folderPath?: string
  onFolderPathClick?: (id: string) => void
  searchQuery?: string
  isSearchMatch?: boolean
  // Prompt 261 (Q-5): roving tabindex (only this row is a Tab stop), a focus the keyboard asked for, and the row's own key presses
  tabStop?: boolean
  focusNow?: boolean
  onFocusTaken?: () => void
  onRowKeyDown?: (id: string, e: React.KeyboardEvent) => void
}

function TreeRow({
  node,
  depth,
  nameColumnWidth,
  isExpanded,
  onToggleExpanded,
  isSelected,
  isNew,
  isRevealed,
  selectedIds,
  onSelect,
  onSelectContextTarget,
  isRenaming,
  onStartRename,
  onCommitRename,
  onCancelRename,
  onArchive,
  isDragOver,
  isDropRejected,
  reorderPlacement,
  importDrag,
  onImportDragOver,
  onImportDragLeave,
  onImportDrop,
  onDragStartRow,
  onDragEndRow,
  onDragOverRow,
  onDragLeaveRow,
  onDropRow,
  onReorderDragOver,
  onReorderDragLeave,
  onReorderDrop,
  onRemoveFromSet,
  onUngroupSet,
  onOpenResolutionModal,
  onReplaceImage,
  onRestoreImage,
  onEditTags,
  onDuplicateImages,
  previewSource,
  onRowMouseEnter,
  onRowMouseLeave,
  onCellRevealEnter,
  onCellRevealLeave,
  onAutoFitNameColumn,
  searchQuery = '',
  isSearchMatch = false,
  folderPath,
  onFolderPathClick,
  tabStop = false,
  focusNow = false,
  onFocusTaken,
  onRowKeyDown
}: TreeRowProps): JSX.Element {
  const { item, children } = node
  const editedText = formatTimestampFull(item.last_edited_at)
  const createdText = formatTimestampFull(item.created_at)
  const tagsText = tagsForRow(item)
  const hasChildren = children.length > 0 || node.hasHiddenChildren === true
  const inputRef = useRef<HTMLInputElement>(null)
  const nameSpanRef = useRef<HTMLSpanElement>(null)
  const rowRef = useRef<HTMLDivElement>(null)
  const [isFolderIconHovered, setIsFolderIconHovered] = useState(false)
  const badge = TYPE_BADGE[item.type] ?? { label: '?', color: '#94a3b8' }
  // §7.3.1: only image rows carry these (LEFT JOINed from `images`); undefined/null for others.
  const isSetMember = item.type === 'image' && item.image_set_id != null
  // An image set that has layers: its triangle AND type icon form one expand/collapse region.
  const isExpandableSet = item.type === 'imageSet' && hasChildren

  // Uncontrolled input, freshly mounted each time isRenaming flips true (the span/input swap
  // below), so it naturally starts at item.name with no derived-state effect needed.
  useEffect(() => {
    if (isRenaming) {
      requestAnimationFrame(() => {
        inputRef.current?.focus()
        inputRef.current?.select()
      })
    }
  }, [isRenaming])

  // Prompt 261 (Q-5): an arrow key moved the focus here (the row may only now be drawn, after the list scrolled)
  useEffect(() => {
    if (!focusNow) return
    rowRef.current?.focus({ preventScroll: true })
    onFocusTaken?.()
  }, [focusNow, onFocusTaken])

  return (
    <div
      ref={rowRef}
      tabIndex={tabStop ? 0 : -1}
      onKeyDown={(e) => onRowKeyDown?.(item.id, e)}
      data-tree-name={item.name}
      className={`bs-tree-row${isSelected ? ' bs-tree-row--selected' : ''}${isNew ? ' bs-tree-row--new' : ''}${isRevealed ? ' bs-tree-row--revealed' : ''}${
        isDragOver ? (isDropRejected ? ' bs-tree-row--drop-rejected' : ' bs-tree-row--drop-ok') : ''
      }${reorderPlacement ? ` bs-tree-row--reorder-${reorderPlacement}` : ''}${
        importDrag?.highlight === 'soft' ? ' bs-tree-row--import-soft' : importDrag?.highlight === 'replace' ? ' bs-tree-row--import-replace' : ''
      }${importDrag?.wedge ? ` bs-tree-row--import-wedge-${importDrag.wedge}` : ''}`}
      style={{ height: ROW_HEIGHT, paddingLeft: TREE_ROW_PADDING_PX }}
      onClick={(e) => {
        onSelect(item.id, { shiftKey: e.shiftKey, ctrlKey: e.ctrlKey || e.metaKey })
        // One plain click anywhere on a folder row opens / closes it (the triangle and icon already did, and stop their own propagation); the second click of a
        // double-click (detail >= 2) does not toggle again, so a double-click still just renames.
        if (item.type === 'folder' && !isRenaming && !e.shiftKey && !e.ctrlKey && !e.metaKey && e.detail === 1) onToggleExpanded(item.id)
        // UQ-6 (Prompt 313, restores the pre-K-8 target): the whole area left of the set's name - the triangle, the gap and the icon, full row height - opens / closes an
        // expandable image set; a click on the name (or anywhere right of the icon) only selects it, and a double-click still renames.
        if (isExpandableSet && !isRenaming && !e.shiftKey && !e.ctrlKey && !e.metaKey && e.detail === 1) {
          const target = e.target as HTMLElement
          if (target === e.currentTarget || target.classList.contains('bs-tree-cell--name') || target.closest('.bs-tree-badge')) onToggleExpanded(item.id)
        }
        // Prompt 219 (TU-50): a plain click on an image row opens it (the files tour's `single` step counts it)
        if (item.type === 'image' && !isRenaming && !e.shiftKey && !e.ctrlKey && !e.metaKey && e.detail === 1) noteTutorialTreeImageOpened()
      }}
      onMouseEnter={(e) => onRowMouseEnter(item.id, previewSource, e.currentTarget)}
      onMouseLeave={() => onRowMouseLeave(item.id)}
      draggable={!isSetMember && !isViewOnlyNow()}
      onDragStart={(e) => {
        e.dataTransfer.setData('text/plain', item.id)
        // A row's destination zone, not a dedicated handle, decides whether this is a
        // same-parent reorder or the established centre-row drop behaviour.
        e.dataTransfer.setData('application/x-blotstudio-filesystem-reorder', item.id)
        e.dataTransfer.effectAllowed = 'move'
        onDragStartRow(item.id)
      }}
      onDragEnd={onDragEndRow}
      onDragOver={(e) => {
        // §8.2.4 — files dragged from the Import strip (told apart by payload type, before anything else).
        if (isImportDrag(e)) {
          onImportDragOver(item.id, e)
          return
        }
        // A layer row under an expanded image set is neither a reorder nor an image-set drop
        // target (the set's own row is).
        if (isSetMember) return
        if (e.dataTransfer.types.includes('application/x-blotstudio-filesystem-reorder')) {
          const y = e.clientY - e.currentTarget.getBoundingClientRect().top
          if (y < 6 || y > 22) {
            // Consume all edge drops, including invalid/sorted/self targets, so they never
            // turn into a folder move or image-set grouping operation.
            onReorderDragOver(item.id, e)
            return
          }
          onReorderDragLeave()
        }
        // OS file drags are valid over any row (target folder is resolved from selection, not
        // the row). Internal drags: a folder row means "move into"; an image row means
        // "image-set drop" (§7.3.1) — the actual case (create/add/reject) is resolved by the
        // drop handler once it knows both the dragged AND target item types, not here.
        const isFileDrag = isOsFileDrag(e)
        if (item.type !== 'folder' && item.type !== 'image' && item.type !== 'imageSet' && !isFileDrag) return
        onDragOverRow(item.id, e)
      }}
      onDragLeave={(e) => {
        if (isImportDrag(e)) {
          onImportDragLeave()
          return
        }
        if (e.dataTransfer.types.includes('application/x-blotstudio-filesystem-reorder')) {
          onReorderDragLeave()
        }
        onDragLeaveRow()
      }}
      onDrop={(e) => {
        if (isImportDrag(e)) {
          onImportDrop(item.id, e)
          return
        }
        if (isSetMember) return
        if (e.dataTransfer.types.includes('application/x-blotstudio-filesystem-reorder')) {
          const y = e.clientY - e.currentTarget.getBoundingClientRect().top
          if (y < 6 || y > 22) {
            onReorderDrop(item.id, e)
            return
          }
          onReorderDragLeave()
        }
        const isFileDrag = isOsFileDrag(e)
        if (item.type !== 'folder' && item.type !== 'image' && item.type !== 'imageSet' && !isFileDrag) return
        onDropRow(item.id, e)
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        const contextIds = isSelected ? selectedIds : new Set([item.id])
        onSelectContextTarget(item.id)
        if (isViewOnlyNow()) return // Prompt 167: every entry here changes the library (rename, delete, tags, sets, resolution, replace)
        if (contextIds.size > 1) {
          // DU-2: a multi-selection duplicates each image in it (offered when the row right-clicked is an image)
          showContextMenu(e.clientX, e.clientY, [
            ...(item.type === 'image' && onDuplicateImages ? [{ label: DUPLICATE_IMAGE_LABEL, onClick: () => onDuplicateImages(contextIds) }] : []),
            { label: 'Delete', onClick: () => onArchive(contextIds) }
          ])
          return
        }
        // §7.3.1 Case 4 ("Remove from image set") and §6.7 ("Set image resolution" on an image
        // row) — §8.7's own channel management moved to the persistent right panel (shown
        // automatically while a set is open), so there's no more right-click entry point for it
        // here. Crop tools (§8.3.x) add their own entries elsewhere via the same
        // showContextMenu() primitive.
        const x = e.clientX
        const y = e.clientY
        // RI-4 (Prompt 162): an image row asks main whether Replace is offered (plain-file test) before the menu opens; any failure leaves it enabled
        // (Replace itself refuses main-side with the same words).
        const show = (replaceRefusal: string | null, storedMissing = false): void => {
          const entries: ContextMenuEntry[] = []
          if (isSetMember) {
            entries.push({ label: 'Remove from image set', onClick: () => onRemoveFromSet(item.id) })
          }
          if (item.type === 'imageSet') {
            entries.push({ label: 'Ungroup', onClick: () => onUngroupSet(item.id) })
          }
          if (item.type === 'image') {
            entries.push({ label: 'Set image resolution', onClick: () => onOpenResolutionModal(item.id, item.name) })
            if (storedMissing) entries.push({ label: RESTORE_IMAGE_LABEL, onClick: () => onRestoreImage(item.id) })
            entries.push({ label: 'Replace image', onClick: () => onReplaceImage(item.id), disabled: replaceRefusal !== null, ...(replaceRefusal ? { disabledReason: replaceRefusal } : {}) })
            if (onDuplicateImages) entries.push({ label: DUPLICATE_IMAGE_LABEL, onClick: () => onDuplicateImages(new Set([item.id])), disabled: storedMissing, ...(storedMissing ? { disabledReason: 'The stored file is missing' } : {}) })
            // Prompt 306 (AF-3): the help page with this image's name filled in (a set's channel is not a picture of an old figure)
            if (!isSetMember) entries.push({ label: CONVERT_MENU_LABEL, onClick: () => requestConvertFigureHelp({ imageName: item.name, imageId: item.id }) })
          }
          if (item.type === 'image' || item.type === 'folder') {
            entries.push({ label: 'Edit tags', onClick: () => onEditTags({ id: item.id, name: item.name }) })
          }
          // SH-1 (Prompt 273): an image, an image set or a folder, as an editable copy
          if (item.type === 'image') entries.push({ label: SHARE_LABEL, onClick: () => requestShare({ kind: 'images', imageIds: [item.id], name: item.name }) })
          if (item.type === 'imageSet') entries.push({ label: SHARE_LABEL, onClick: () => requestShare({ kind: 'imageSet', setId: item.id, name: item.name }) })
          if (item.type === 'folder') entries.push({ label: SHARE_LABEL, onClick: () => requestShare({ kind: 'imageFolder', folderId: item.id, name: item.name }) })
          // §7.1.3 — Rename/Delete, unconditionally offered regardless of item type (the removed
          // row-action buttons used to cover this).
          entries.push({ label: 'Rename', onClick: () => onStartRename(item.id) })
          entries.push({ label: 'Delete', onClick: () => onArchive(contextIds) })
          showContextMenu(x, y, entries)
        }
        if (item.type === 'image') window.api.replaceImage.status(item.id).then((status) => show(status.refusal, status.storedMissing === true), () => show(null))
        else show(null)
      }}
    >
      {/* §8.2.4 rev 207 — the drop cue on an image row: the `Combine as set` glyph for a plain drop, swapped for the `Replace`
          glyph (and its label) the moment Alt is held. It sits at the row's right edge and takes no layout space. */}
      {importDrag?.cue && (
        <span className={`bs-tree-drop-cue bs-tree-drop-cue--${importDrag.cue}`} aria-hidden="true">
          <span key={importDrag.cue} className="bs-tree-drop-cue__glyph"><DropCueIcon kind={importDrag.cue} /></span>
          {importDrag.label && <span className="bs-tree-drop-cue__label">{importDrag.label}</span>}
        </span>
      )}
      <div className={`bs-tree-cell bs-tree-cell--name${item.type === 'folder' ? ' bs-tree-cell--folder' : ''}`} style={treeNameCellStyle(isSetMember ? layerNameCellWidth(nameColumnWidth) : nameColumnWidth, depth)}>
        {/* §7.1.9 rev 205 — one disclosure triangle for every row that can expand: every folder, and an image set that has
            layers. Rows that cannot expand get an empty spacer (no dead triangle) so the icons stay aligned. */}
        <DisclosureTriangle
          expandable={item.type === 'folder' || isExpandableSet}
          expanded={isExpanded}
          noun={item.type === 'folder' ? 'folder' : 'image set'}
          // FT-4: a Shift / Ctrl click on an image set's triangle only changes the selection, like the rest of its row
          onToggle={(modifiers) => (item.type === 'imageSet' && (modifiers.shiftKey || modifiers.ctrlKey) ? onSelect(item.id, modifiers) : onToggleExpanded(item.id))}
        />
        <span className="bs-tree-toggle" onClick={(e) => {
          e.stopPropagation()
          const modifiers = { shiftKey: e.shiftKey, ctrlKey: e.ctrlKey || e.metaKey }
          if (modifiers.shiftKey || modifiers.ctrlKey) onSelect(item.id, modifiers)
            else onToggleExpanded(item.id)
        }}>
          {hasChildren ? (isExpanded ? '▾' : '▸') : ''}
        </span>
        <span
          className={`bs-tree-badge${item.type === 'folder' ? ' bs-tree-folder-icon' : ''}${isExpandableSet ? ' bs-tree-badge--set-toggle' : ''}`}
          // An expandable set's icon is part of the expand hit region (§7.1.9 rev 179): full row
          // height, directly adjacent to the left-margin triangle button, so there is no dead gap.
          style={{ color: badge.color, ...(isExpandableSet ? { height: ROW_HEIGHT } : undefined) }}
          onMouseEnter={() => (item.type === 'folder' || item.type === 'imageSet') && setIsFolderIconHovered(true)}
          onMouseLeave={() => (item.type === 'folder' || item.type === 'imageSet') && setIsFolderIconHovered(false)}
          onClick={(e) => {
            if (item.type !== 'folder') return // an image set's icon click is handled by the row (UQ-6: the area left of the name toggles the set)
            e.stopPropagation()
            const modifiers = { shiftKey: e.shiftKey, ctrlKey: e.ctrlKey || e.metaKey }
            onSelect(item.id, modifiers)
            // FT-2: on a folder the icon opens a closed row and closes an open one, like the rest of the row
            if (!modifiers.shiftKey && !modifiers.ctrlKey) onToggleExpanded(item.id)
          }}
        >
          {/* The image-SET glyph fans out while hovered, exactly like the folder glyph opens (rev 203); the swap is a
              short animation that is off under prefers-reduced-motion. */}
          <TypeIcon
            type={
              item.type === 'folder' && (isExpanded || isFolderIconHovered)
                ? 'folderOpen'
                : item.type === 'imageSet' && ((isExpandableSet && isExpanded) || isFolderIconHovered)
                  ? 'imageSetOpen'
                  : item.type
            }
            className={item.type === 'imageSet' || item.type === 'folder' ? 'bs-type-icon--swap' : undefined}
          />
        </span>
        {isRenaming ? (
          <RenameInput
            ref={inputRef}
            // §8.3.10 — an image set's title (including the immediate-name field right after a set is
            // created) suggests from existing set titles; images and folders stay plain.
            kind={item.type === 'imageSet' ? 'imageSetTitle' : null}
            className="bs-tree-rename-input"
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
            className="bs-tree-name"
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
      {/* A layer row under an image set shows just its icon and its full name: its Name cell already spans the date columns, so
          there are no Edited / Created cells (the Tags cell stays, empty, so the row keeps its width). */}
      {!isSetMember && (
        <>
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
        </>
      )}
      <div
        className="bs-tree-cell bs-tree-cell--tags"
        onMouseEnter={isSetMember ? undefined : (e) => onCellRevealEnter(`${item.id}:tags`, e.currentTarget, tagsText)}
        onMouseLeave={isSetMember ? undefined : () => onCellRevealLeave(`${item.id}:tags`)}
      >
        {isSetMember ? '' : tagsText}
      </div>
    </div>
  )
}

function renderSearchName(name: string, query: string, isMatch: boolean): JSX.Element | string {
  if (!isMatch) return name
  const range = firstMatchRange(name, query)
  if (!range) return name
  return <>{name.slice(0, range[0])}<mark className="bs-entry-search-match">{name.slice(range[0], range[1])}</mark>{name.slice(range[1])}</>
}

export default TreeRow
