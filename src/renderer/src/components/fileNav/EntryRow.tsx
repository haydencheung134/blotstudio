import { IMPORT_DRAG_TYPE } from '../../state/dragUtils'
import TypeIcon from '../filesystem/TypeIcon'
import type { EnrichedEntry } from './useFileNavigator'
import { isImportableExtension, isZipExtension } from './imageExtensions'

interface EntryRowProps {
  entry: EnrichedEntry
  isSelected: boolean
  onClick: (e: React.MouseEvent) => void
  onDoubleClick: () => void
  onBadgeClick: () => void
  // IM-4: `Restore` on an `In the Recycle Bin` badge
  onRestoreBinned?: () => void
  // Prompt 255 (FE-2): the right-click menu (Show in File Explorer)
  onContextMenu?: (e: React.MouseEvent) => void
  // §8.2.4 — the paths this row drags onto the library tree (the whole selection when this row is part of it).
  // Omitted: the row is not draggable.
  dragPaths?: () => string[]
  // Prompt 136: the offered instrument formats' extensions (from the registry, via the navigator)
  instrumentExtensions?: readonly string[]
}

// A small count badge shown under the pointer while dragging files out of the Import strip.
function setCountDragImage(e: React.DragEvent, count: number): void {
  const badge = document.createElement('div')
  badge.textContent = count === 1 ? '1 file' : `${count} files`
  badge.style.cssText = 'position:fixed;top:-100px;left:-100px;padding:4px 10px;border-radius:12px;background:#2563eb;color:#fff;font:600 12px sans-serif;box-shadow:0 1px 4px rgba(0,0,0,.3)'
  document.body.appendChild(badge)
  e.dataTransfer.setDragImage(badge, 12, 12)
  window.setTimeout(() => badge.remove(), 0)
}

export function EntryRow({ entry, isSelected, onClick, onDoubleClick, onBadgeClick, onRestoreBinned, onContextMenu, dragPaths, instrumentExtensions = [] }: EntryRowProps): JSX.Element {
  const isFolder = entry.type === 'directory'
  const selectable = !isFolder && isImportableExtension(entry.name, instrumentExtensions)
  const isArchive = !isFolder && isZipExtension(entry.name)

  return (
    <div
      className={`bs-filenav-entry${isSelected ? ' bs-filenav-entry--selected' : ''}${
        !isFolder && !selectable ? ' bs-filenav-entry--disabled' : ''
      }`}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
      draggable={selectable && dragPaths !== undefined}
      onDragStart={(e) => {
        const paths = dragPaths?.()
        if (!selectable || !paths || paths.length === 0) {
          e.preventDefault()
          return
        }
        e.dataTransfer.setData(IMPORT_DRAG_TYPE, JSON.stringify(paths))
        e.dataTransfer.effectAllowed = 'copy'
        setCountDragImage(e, paths.length)
      }}
    >
      <span className="bs-filenav-entry-badge" style={{ color: isFolder ? '#94a3b8' : selectable ? '#2563eb' : '#9aa3af' }}>
        <TypeIcon type={isFolder ? 'folder' : isArchive ? 'archive' : selectable ? 'image' : 'file'} />
      </span>
      <span className="bs-filenav-entry-name" title={entry.name}>
        {entry.name}
      </span>
      {isArchive && entry.hint && <span className="bs-filenav-entry-hint">{entry.hint}</span>}
      {!isFolder && entry.dupResolved === 'duplicate' && (
        <span className="bs-filenav-badge bs-filenav-badge--confirmed" title={`Matches existing "${entry.existingDuplicateName}"`}>
          duplicate
        </span>
      )}
      {!isFolder && entry.inRecycleBin && (
        <>
          <span className="bs-filenav-badge bs-filenav-badge--possible" title={`The same file was deleted with "${entry.inRecycleBin.hiderName}". It imports as new.`}>
            In the Recycle Bin
          </span>
          {onRestoreBinned && (
            <button
              type="button"
              className="bs-btn-bare bs-filenav-badge bs-filenav-badge--possible"
              onClick={(event) => {
                event.stopPropagation()
                onRestoreBinned()
              }}
              title="Bring the deleted entry back instead of importing a second copy"
            >
              Restore
            </button>
          )}
        </>
      )}
      {!isFolder && entry.dupResolved === null && entry.possibleDuplicate && (
        <button
          type="button"
          className="bs-btn-bare bs-filenav-badge bs-filenav-badge--possible"
          onClick={(e) => {
            e.stopPropagation()
            onBadgeClick()
          }}
          title="Click to check"
        >
          possible duplicate
        </button>
      )}
    </div>
  )
}
