// Prompt 175 (spec Rev 277 FA-4) - the ONE question for files opened from Windows: `Import N files into <library>?`. App-styled (UI-32: no native dialogs),
// the same modal look and Enter / Escape handling as the other confirmation boxes. `Import` hands the files to the ordinary import (duplicates, formats,
// instrument routing all as for a drop) into the current Import folder.
import { useEffect } from 'react'
import { importQuestionText } from '../../../../shared/openFilesQuestion'
import '../canvas/DeleteCropConfirmModal.css'
import './OpenFilesQuestionModal.css'

interface OpenFilesQuestionModalProps {
  files: string[]
  libraryName: string
  onCancel: () => void
  onImport: () => void
}

function baseName(p: string): string {
  return p.split(/[\\/]/).pop() ?? p
}

const SHOWN_NAMES = 5

function OpenFilesQuestionModal({ files, libraryName, onCancel, onImport }: OpenFilesQuestionModalProps): JSX.Element {
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Enter') {
        event.preventDefault()
        onImport()
      } else if (event.key === 'Escape') {
        event.preventDefault()
        onCancel()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onCancel, onImport])

  const question = importQuestionText(files.length, libraryName)
  const names = files.slice(0, SHOWN_NAMES).map(baseName)
  const more = files.length - names.length
  return (
    <div className="bs-modal-overlay" onClick={onCancel}>
      <div className="bs-delete-crop-modal" role="dialog" aria-modal="true" aria-label={question} onClick={(event) => event.stopPropagation()}>
        <p className="bs-delete-crop-modal-title">{question}</p>
        <p className="bs-open-files-names">
          {names.join(', ')}
          {more > 0 ? ` and ${more} more` : ''}
        </p>
        <div className="bs-delete-crop-modal-actions">
          <button type="button" className="bs-btn bs-delete-crop-modal-btn" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="bs-btn bs-btn--primary bs-delete-crop-modal-btn bs-open-files-import" onClick={onImport}>
            Import
          </button>
        </div>
      </div>
    </div>
  )
}

export default OpenFilesQuestionModal
