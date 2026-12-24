import { useEffect } from 'react'
import './DeleteCropConfirmModal.css'

interface DeleteCropConfirmModalProps {
  refCount: number
  count?: number
  // R5-CANVAS Task 1 (§8.9.7 rev 172): generalized to cover quantification-region deletion too,
  // rather than forking a sibling modal — the `refCount > 0` reference clause already had no
  // analogue for regions (they never appear in a figure panel, §8.9.5) and simply doesn't render
  // when a caller always passes refCount 0, so the only real generalization needed was the noun
  // itself. Defaults to 'crop' so every existing crop call site is byte-for-byte unaffected.
  noun?: string
  // §8.7.1 (rev 173): generalised again for the image-flip confirmation, rather than forking a
  // third modal. When `message` is given it replaces the delete copy entirely, and
  // `confirmLabel` replaces the primary button's label ('Delete'/'Delete anyway'). Every existing
  // call site omits both and is unaffected.
  message?: string
  confirmLabel?: string
  onCancel: () => void
  onConfirm: () => void
}

// §8.3.1's exact confirmation copy, reference-count-aware. Enter triggers the same action as the
// primary (destructive) button; Esc cancels (§3.4's existing modal convention). A window-level
// listener, not onKeyDown on the content div — this modal is commonly triggered by Delete/
// Backspace on a selection (§8.3.1/§8.9.7), where nothing inside the modal has DOM focus yet, so a
// div-scoped handler would never fire until the user clicked something first. Matches
// ContextMenu.tsx's own established window-level-Escape-listener convention for the same reason.
function DeleteCropConfirmModal({ refCount, count = 1, noun = 'crop', message, confirmLabel, onCancel, onConfirm }: DeleteCropConfirmModalProps): JSX.Element {
  const plural = `${noun}s`
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      if (e.key === 'Enter') {
        e.preventDefault()
        onConfirm()
      } else if (e.key === 'Escape') {
        e.preventDefault()
        onCancel()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onConfirm, onCancel])

  return (
    <div className="bs-modal-overlay" onClick={onCancel}>
      <div className="bs-delete-crop-modal" onClick={(e) => e.stopPropagation()}>
        <p className="bs-delete-crop-modal-title">
          {message !== undefined
            ? message
            : refCount > 0
            ? `${count === 1 ? `This ${noun} is` : `These ${count} ${plural} are`} used in ${refCount} figure cell${refCount === 1 ? '' : 's'}. Deleting ${count === 1 ? 'it' : 'them'} will remove ${count === 1 ? 'it' : 'them'} from those figures too.`
            : count === 1 ? `Delete this ${noun}?` : `Delete these ${count} ${plural}?`}
        </p>
        <div className="bs-delete-crop-modal-actions">
          <button type="button" className="bs-btn bs-delete-crop-modal-btn" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="bs-btn bs-btn--danger bs-delete-crop-modal-btn bs-delete-crop-modal-btn--danger" onClick={onConfirm}>
            {confirmLabel ?? (refCount > 0 ? 'Delete anyway' : 'Delete')}
          </button>
        </div>
      </div>
    </div>
  )
}

export default DeleteCropConfirmModal
