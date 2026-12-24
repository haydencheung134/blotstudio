// Prompt 261 (Rev 322 Q-5): the row keyboard of both browsers (the image browser and My Figures), one rule for both.
// Pure: the browser gives its visible rows in order (depth from flattenVisible) and the focused row; the answer says what to do.
import { isViewOnlyNow } from '../../state/viewOnly'

export interface RowKeyRow {
  id: string
  depth: number
  expandable: boolean
  expanded: boolean
}

export type RowKeyAction =
  | { kind: 'move'; id: string; extend: boolean }
  | { kind: 'expand'; id: string }
  | { kind: 'collapse'; id: string }
  | { kind: 'enter'; id: string }
  | { kind: 'rename'; id: string }
  | { kind: 'delete'; id: string }

// Up / Down move (Shift extends), Right opens a closed folder or goes to its first child, Left closes an open folder or goes to the
// parent (as in Windows File Explorer), Enter opens, F2 renames, Delete deletes. Anything else is not a row key (null).
export function rowKeyAction(key: string, shiftKey: boolean, rows: readonly RowKeyRow[], currentId: string): RowKeyAction | null {
  const index = rows.findIndex((row) => row.id === currentId)
  if (index < 0) return null
  const row = rows[index]
  switch (key) {
    case 'ArrowDown':
      return index + 1 < rows.length ? { kind: 'move', id: rows[index + 1].id, extend: shiftKey } : null
    case 'ArrowUp':
      return index > 0 ? { kind: 'move', id: rows[index - 1].id, extend: shiftKey } : null
    case 'ArrowRight':
      if (shiftKey) return null
      if (row.expandable && !row.expanded) return { kind: 'expand', id: row.id }
      if (row.expandable && row.expanded && rows[index + 1]?.depth === row.depth + 1) return { kind: 'move', id: rows[index + 1].id, extend: false }
      return null
    case 'ArrowLeft': {
      if (shiftKey) return null
      if (row.expandable && row.expanded) return { kind: 'collapse', id: row.id }
      for (let i = index - 1; i >= 0; i--) if (rows[i].depth < row.depth) return { kind: 'move', id: rows[i].id, extend: false }
      return null
    }
    case 'Enter':
      return shiftKey ? null : { kind: 'enter', id: row.id }
    case 'F2':
      return shiftKey ? null : { kind: 'rename', id: row.id }
    case 'Delete':
      return shiftKey ? null : { kind: 'delete', id: row.id }
    default:
      return null
  }
}

// The row's own key press only: never one from the rename box inside the row, never with Ctrl / Alt / Meta (shortcuts stay global),
// never in a review package (view only) and never while a dialog is open. The tutorial's key gate (capture phase) has already
// stopped any key its step does not ask for, so nothing extra is needed for it here.
export function rowKeyIgnored(e: React.KeyboardEvent): boolean {
  if (e.target !== e.currentTarget) return true
  if (e.ctrlKey || e.altKey || e.metaKey) return true
  if (isViewOnlyNow()) return true
  return document.querySelector('[aria-modal="true"]') !== null
}

// The row Tab lands on (roving tabindex): the selected row when it is drawn, else the first drawn row.
export function rowTabStopId(drawnIds: readonly string[], selectedId: string | null): string | null {
  if (selectedId !== null && drawnIds.includes(selectedId)) return selectedId
  return drawnIds[0] ?? null
}
