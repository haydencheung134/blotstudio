import { useEffect, useRef } from 'react'
import type { MergeBlocker } from '../../../../shared/figurePanelTypes'
import './MergeBlockedModal.css'

interface MergeBlockedModalProps {
  action: string // 'paste' | 'move'
  blockers: MergeBlocker[]
  onCancel: () => void
  onSplit: () => void
}

// Prompt 222 (MG-4) - the merged-cell warning: an edit refused only because merged cells are in the way names those cells and offers
// `Split these cells` (the primary button: splits only those merges, then does the edit, one undo step) or `Cancel` (nothing changes).
// Enter = Split these cells, Escape = Cancel (window-level, like the other figure confirmations: the dialog opens from a key or a drag).
function MergeBlockedModal({ action, blockers, onCancel, onSplit }: MergeBlockedModalProps): JSX.Element {
  const splitRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    splitRef.current?.focus()
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Enter') {
        event.preventDefault()
        event.stopPropagation()
        onSplit()
      } else if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onCancel()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [onCancel, onSplit])

  const one = blockers.length === 1
  return (
    <div className="bs-modal-overlay" onClick={onCancel}>
      <div className="bs-merge-blocked-modal" role="dialog" aria-modal="true" aria-label="Merged cells are in the way" onClick={(event) => event.stopPropagation()}>
        <p className="bs-merge-blocked-modal-title">Merged cells are in the way</p>
        <p className="bs-merge-blocked-modal-text">
          This {action} would cut through {one ? 'a merged cell' : 'merged cells'}. Split {one ? 'it' : 'them'} into single cells and {action === 'paste' ? 'paste' : 'move'}?
        </p>
        <ul className="bs-merge-blocked-modal-list">
          {blockers.map((b) => (
            <li key={b.groupId}>{b.cells}</li>
          ))}
        </ul>
        <div className="bs-merge-blocked-modal-actions">
          <button type="button" className="bs-btn bs-merge-blocked-modal-btn" onClick={onCancel}>
            Cancel
          </button>
          <button ref={splitRef} type="button" className="bs-btn bs-btn--primary bs-merge-blocked-modal-btn bs-merge-blocked-modal-btn--primary" onClick={onSplit}>
            Split these cells
          </button>
        </div>
      </div>
    </div>
  )
}

export default MergeBlockedModal
