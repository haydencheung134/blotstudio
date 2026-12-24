import type { SortColumnState, SortField } from './treeSort'
import { sortIndicatorFor } from '../../../../shared/sortIndicator'

// §7.1.4 — Name column only: explicit pixel width + drag-resize handle, supplied by whichever
// tree's own top-level component owns the `nameColumnWidth` state (nameColumnResize.ts). Omitted
// for every other column (Edited/Created stay fixed via CSS, Tags stays flex:1).
interface ResizeProps {
  width: number
  onWidthChange: (width: number) => void
  minWidth: number
  maxWidth: number
}

interface TreeColumnHeaderProps {
  label: string
  field: SortField
  sortColumns: readonly SortColumnState[]
  onClick: (field: SortField) => void
  cellClassName: string
  resize?: ResizeProps
  disabled?: boolean
}

// §7.1.2's header UI — shared by both Filesystem View tree UIs (FilesystemTree.tsx and
// PanelList.tsx) so the arrow/highlight treatment can never drift between them. An inactive
// column shows neither arrow nor highlight; the active column (SINGLE active field only, rev 55)
// gets the highlight — "primary" is now just "the active column's highlight," the old two-column
// "secondary" tint and priority badge (¹/²) are gone, no point numbering a solo sort.
function TreeColumnHeader({ label, field, sortColumns, onClick, cellClassName, resize, disabled = false }: TreeColumnHeaderProps): JSX.Element {
  const indicator = sortIndicatorFor(sortColumns, field)
  const active = indicator.state !== 'inactive'

  return (
    <div
      className={`bs-tree-cell ${cellClassName} bs-tree-col-header${active ? ' bs-tree-col-header--primary' : ''}${resize ? ' bs-tree-col-header--resizable' : ''}${disabled ? ' bs-tree-col-header--disabled' : ''}`}
      style={resize ? { width: resize.width, flex: 'none' } : undefined}
      role="columnheader"
      aria-sort={indicator.ariaSort}
      aria-disabled={disabled || undefined}
      onClick={disabled ? undefined : () => onClick(field)}
    >
      {label}
      {/* §7.1.2 rev 205 — a fixed-size slot, so the header never changes size between states: ▲ over ▼ (muted) when not the
          active sort, a single stronger ▲ / ▼ on the active column. */}
      <svg
        className={`bs-tree-col-arrow${indicator.strong ? ' bs-tree-col-arrow--active' : ''}`}
        width="8"
        height="12"
        viewBox="0 0 8 12"
        fill="currentColor"
        aria-hidden="true"
      >
        {indicator.showUp && <path d="M4 0.5 7.5 5H0.5Z" />}
        {indicator.showDown && <path d="M4 11.5 0.5 7H7.5Z" />}
      </svg>
      {resize && !disabled && (
        <span
          className="bs-tree-col-resize-handle"
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => {
            // §7.1.4 — a press-drag starting on the handle must never also fire the header
            // cell's own sort-click handler (separate DOM element, stopPropagation as an extra
            // guard against the parent header cell's own onClick).
            e.stopPropagation()
            e.preventDefault()
            const startX = e.clientX
            const startWidth = resize.width
            const pointerId = e.pointerId
            const handle = e.currentTarget
            handle.setPointerCapture(pointerId)

            const onMove = (moveEvent: PointerEvent): void => {
              // Callers supply the complete range. In particular, P2.1 deliberately passes
              // Infinity so this shared gesture never invents a competing Tags-protecting cap.
              const next = Math.min(resize.maxWidth, Math.max(resize.minWidth, startWidth + (moveEvent.clientX - startX)))
              resize.onWidthChange(next)
            }
            const onUp = (): void => {
              handle.releasePointerCapture(pointerId)
              window.removeEventListener('pointermove', onMove)
              window.removeEventListener('pointerup', onUp)
            }
            window.addEventListener('pointermove', onMove)
            window.addEventListener('pointerup', onUp)
          }}
        />
      )}
    </div>
  )
}

export default TreeColumnHeader
