import { useEffect } from 'react'
import '../canvas/DeleteCropConfirmModal.css'

interface ReplaceBoundAnnotationConfirmModalProps {
  labelKind?: 'MW label' | 'protein-name label'
  // 10.7.12: a custom confirmation sentence (a Trend Shape drawn over existing content); defaults to the bound-label wording.
  message?: string
  onCancel: () => void
  onReplace: () => void
}

// P54 — deliberately follows DeleteCropConfirmModal's window-level Enter/Escape handling: this
// modal opens from a canvas context menu, so neither button is guaranteed to have focus.
function ReplaceBoundAnnotationConfirmModal({ labelKind, message, onCancel, onReplace }: ReplaceBoundAnnotationConfirmModalProps): JSX.Element {
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Enter') {
        event.preventDefault()
        onReplace()
      } else if (event.key === 'Escape') {
        event.preventDefault()
        onCancel()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onCancel, onReplace])

  return (
    <div className="bs-modal-overlay" onClick={onCancel}>
      <div className="bs-delete-crop-modal" role="dialog" aria-modal="true" aria-label={message ?? `Replace cell contents with ${labelKind}`} onClick={(event) => event.stopPropagation()}>
        <p className="bs-delete-crop-modal-title">{message ?? `Replace the contents of this cell with the ${labelKind}?`}</p>
        <div className="bs-delete-crop-modal-actions">
          <button type="button" className="bs-btn bs-delete-crop-modal-btn" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="bs-btn bs-btn--danger bs-delete-crop-modal-btn bs-delete-crop-modal-btn--danger" onClick={onReplace}>
            Replace
          </button>
        </div>
      </div>
    </div>
  )
}

export default ReplaceBoundAnnotationConfirmModal
