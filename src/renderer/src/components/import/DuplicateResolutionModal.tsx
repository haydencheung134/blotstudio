import { useState } from 'react'
import type { DuplicateImportResult } from '../../../../shared/importTypes'
import './DuplicateResolutionModal.css'

// Prompt 302 (DU-1): the third choice on a row that matches a LIVE image; unticked by default, so the modal's buttons decide that row as before
export const IMPORT_AS_COPY_LABEL = 'Import as a copy'

interface DuplicateResolutionModalProps {
  duplicates: DuplicateImportResult[]
  totalSelected: number
  // `copies`: the paths of the rows ticked `Import as a copy` (imported as copies whichever button is pressed, except Cancel)
  onSkip: (copies: ReadonlySet<string>) => void
  onImportAll: (copies: ReadonlySet<string>) => void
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
  const [copies, setCopies] = useState<ReadonlySet<string>>(() => new Set())
  const toggleCopy = (path: string): void =>
    setCopies((previous) => {
      const next = new Set(previous)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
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
              <label className="bs-dup-modal-copy" title="A new entry named with (copy) that shares the stored file, with no crops">
                <input type="checkbox" checked={copies.has(d.path)} onChange={() => toggleCopy(d.path)} data-import-as-copy={d.path} />
                {IMPORT_AS_COPY_LABEL}
              </label>
            </li>
          ))}
        </ul>
        <div className="bs-dup-modal-actions">
          <button type="button" className="bs-btn bs-dup-modal-btn" onClick={() => onSkip(copies)}>
            Skip duplicates
          </button>
          <button type="button" className="bs-btn bs-dup-modal-btn" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="bs-btn bs-btn--primary bs-dup-modal-btn bs-dup-modal-btn--primary" onClick={() => onImportAll(copies)}>
            Import all anyway
          </button>
        </div>
      </div>
    </div>
  )
}

export default DuplicateResolutionModal
