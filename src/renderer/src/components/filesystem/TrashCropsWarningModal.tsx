import { useEffect } from 'react'
import type { ArchiveCropWarning } from '../../../../shared/filesystemTypes'
import './TrashCropsWarningModal.css'

interface TrashCropsWarningModalProps {
  crops: ArchiveCropWarning[]
  onCancel: () => void
  onKeep: () => void
  onDiscard: () => void
}

// §12.3 — the primary path deliberately preserves the archive-time orphan/dormant handling
// already owned by filesystemRepository. Discard is explicit because it removes whole regions.
function TrashCropsWarningModal({ crops, onCancel, onKeep, onDiscard }: TrashCropsWarningModalProps): JSX.Element {
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      if (e.key === 'Enter') {
        e.preventDefault()
        onKeep()
      } else if (e.key === 'Escape') {
        e.preventDefault()
        onCancel()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onCancel, onKeep])

  return (
    <div className="bs-modal-overlay" onClick={onCancel}>
      <div className="bs-trash-crops-warning-modal" role="dialog" aria-modal="true" aria-labelledby="trash-crops-warning-title" onClick={(e) => e.stopPropagation()}>
        <p id="trash-crops-warning-title" className="bs-trash-crops-warning-modal-title">
          {crops.length === 1
            ? 'Deleting this image will leave this crop without a live channel.'
            : `Deleting these images will leave ${crops.length} crops without a live channel.`}
        </p>
        <ul className="bs-trash-crops-warning-modal-list">
          {crops.map((crop) => <li key={crop.id}>{crop.name.trim() || 'Unnamed crop'}</li>)}
        </ul>
        <p className="bs-trash-crops-warning-modal-copy">Keep crops for restoration, or discard them permanently.</p>
        <div className="bs-trash-crops-warning-modal-actions">
          <button type="button" className="bs-btn bs-btn--danger bs-trash-crops-warning-modal-btn bs-trash-crops-warning-modal-btn--danger" onClick={onDiscard}>Discard crops</button>
          <button type="button" className="bs-btn bs-trash-crops-warning-modal-btn" onClick={onCancel}>Cancel</button>
          <button type="button" className="bs-btn bs-btn--primary bs-trash-crops-warning-modal-btn bs-trash-crops-warning-modal-btn--primary" autoFocus onClick={onKeep}>Keep crops</button>
        </div>
      </div>
    </div>
  )
}

export default TrashCropsWarningModal
