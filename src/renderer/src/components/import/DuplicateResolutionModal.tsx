import type { DuplicateImportResult } from '../../../../shared/importTypes'
import './DuplicateResolutionModal.css'

interface DuplicateResolutionModalProps {
  duplicates: DuplicateImportResult[]
  totalSelected: number
  onSkip: () => void
  onImportAll: () => void
  onCancel: () => void
}

// §0.4 — fixed YYYY-MM-DD, zero-padded, deliberately NOT locale-dependent (replaces the previous
// toLocaleDateString call).
function formatUploadedDate(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function basename(path: string): string {
  return path.split(/[/\\]/).pop() ?? path
}

// §8.2.3
function DuplicateResolutionModal({
  duplicates,
  totalSelected,
  onSkip,
  onImportAll,
  onCancel
}: DuplicateResolutionModalProps): JSX.Element {
  return (
    <div className="bs-modal-overlay" onClick={onCancel}>
      <div className="bs-dup-modal" onClick={(e) => e.stopPropagation()}>
        <p className="bs-dup-modal-title">
          {duplicates.length} of {totalSelected} selected files appear to already be in your library:
        </p>
        <ul className="bs-dup-modal-list">
          {duplicates.map((d) => (
            <li key={d.path} className="bs-dup-modal-row">
              <img className="bs-dup-modal-thumb" src={d.thumbnailDataUrl} alt="" />
              <span className="bs-dup-modal-name">{basename(d.path)}</span>
              <span className="bs-dup-modal-arrow">→</span>
              <span className="bs-dup-modal-match">
                matches existing &quot;{d.existingName}&quot; (uploaded {formatUploadedDate(d.existingUploadedAt)})
              </span>
            </li>
          ))}
        </ul>
        <div className="bs-dup-modal-actions">
          <button type="button" className="bs-btn bs-dup-modal-btn" onClick={onSkip}>
            Skip duplicates
          </button>
          <button type="button" className="bs-btn bs-dup-modal-btn" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="bs-btn bs-btn--primary bs-dup-modal-btn bs-dup-modal-btn--primary" onClick={onImportAll}>
            Import all anyway
          </button>
        </div>
      </div>
    </div>
  )
}

export default DuplicateResolutionModal
