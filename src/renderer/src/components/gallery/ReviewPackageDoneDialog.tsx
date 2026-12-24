import { useEffect, useRef, type KeyboardEvent } from 'react'
import { showToast } from '../../state/toast'
import { CopiedLabel, useCopied } from '../common/CopiedLabel'
import { formatBytes } from '../../../../shared/storageTypes'
import type { ReviewPackageResult } from '../../../../shared/reviewPackageTypes'
import '../transfer/PasteEditsDialog.css'
import './ReviewPackageDoneDialog.css'

// Prompt 166 (spec 10C RP-4) - the finish dialog: where the package is, its size and its SHA-256 (`Copy hash`). The dialog shell is the paste dialog's.
function ReviewPackageDoneDialog({ result, onClose }: { result: ReviewPackageResult; onClose: () => void }): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const { copied, confirm } = useCopied()
  useEffect(() => ref.current?.focus(), [])
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      onClose()
    }
  }
  const copyHash = (): void => {
    void navigator.clipboard.writeText(result.sha256).then(
      confirm, // MOT-5 (Prompt 280): `Copy hash` says `Copied` on itself; the `Unique identifier copied` toast (Prompt 196, RP-27) is dropped
      () => showToast('Could not copy the hash', 'error')
    )
  }
  return (
    <div className="bs-modal-overlay" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="bs-paste-edits bs-review-done" role="dialog" aria-modal="true" aria-labelledby="bs-review-done-title" ref={ref} tabIndex={-1} onKeyDown={onKeyDown}>
        <h2 id="bs-review-done-title" className="bs-paste-edits-title">Review package created</h2>
        <p className="bs-paste-edits-sizeline">
          {result.figureCount} figure{result.figureCount === 1 ? '' : 's'}, {result.imageCount} image{result.imageCount === 1 ? '' : 's'} · {formatBytes(result.sizeBytes)}
        </p>
        {result.lockedFigureCount > 0 && (
          <p className="bs-paste-edits-note">
            Locked {result.lockedFigureCount} figure{result.lockedFigureCount === 1 ? '' : 's'} in your library so they stay as sent. Undo or Unlock frees them.
          </p>
        )}
        <p className="bs-review-done-path">{result.filePath}</p>
        <p className="bs-paste-edits-note">Unique identifier (SHA-256), also saved beside it as a .sha256.txt file:</p>
        <p className="bs-review-done-hash">{result.sha256}</p>
        <div className="bs-paste-edits-actions">
          <button type="button" className="bs-btn bs-paste-edits-btn" onClick={copyHash}>
            <CopiedLabel copied={copied} label="Copy hash" />
          </button>
          <button type="button" className="bs-btn bs-btn--primary bs-paste-edits-btn bs-paste-edits-btn--primary" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  )
}

export default ReviewPackageDoneDialog
