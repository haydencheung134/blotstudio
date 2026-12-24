import { useState } from 'react'
import ReplaceImageDialog from '../transfer/ReplaceImageDialog'
import { RESTORE_IMAGE_LABEL, STORED_FILE_MISSING_TEXT } from '../../../../shared/restoreTypes'
import '../common/EmptyStateAction.css'
import './StoredFileMissing.css'

// Prompt 256 (spec Rev 319 RS-2): the image view of an image whose stored original is missing. A calm empty state where the picture would be (muted text,
// not orange, not red) and `Restore image` (a file dialog, then Replace image's Restore). Not in a review package (no Restore anywhere there).
function StoredFileMissing({ imageId, imageName, viewOnly }: { imageId: string; imageName: string; viewOnly: boolean }): JSX.Element {
  const [restoring, setRestoring] = useState(false)
  return (
    <div className="bs-stored-missing" role="status" data-stored-missing={imageId}>
      <div className="bs-stored-missing__title">{STORED_FILE_MISSING_TEXT}</div>
      <p className="bs-stored-missing__note">
        The picture file of &quot;{imageName}&quot; is not in the library folder. Its crops, display settings and figures are kept: pick the same original file to put it back.
      </p>
      {!viewOnly && (
        <button type="button" className="bs-btn bs-btn--primary bs-empty-action" onClick={() => setRestoring(true)}>
          {RESTORE_IMAGE_LABEL}
        </button>
      )}
      {restoring && <ReplaceImageDialog imageId={imageId} restore onClose={() => setRestoring(false)} />}
    </div>
  )
}

export default StoredFileMissing
