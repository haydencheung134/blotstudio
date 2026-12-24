import './PasteImageConfirmModal.css'

interface PasteImageConfirmModalProps {
  previewDataUrl: string
  onCancel: () => void
  onPaste: () => void
}

// §10.4.1 — Ctrl/Cmd+V into an empty figure cell, when the OS clipboard has a real image on it.
// [design decision, spec.md] a required confirmation step WITH an actual preview of the decoded
// image — not just a bare Yes/No prompt — since the system clipboard could easily be holding a
// stale, unrelated image (e.g. from this same app's own Copy as PNG/Copy as Image elsewhere)
// rather than whatever the user just copied from another app; seeing what's actually about to be
// pasted is the point of requiring confirmation at all.
function PasteImageConfirmModal({ previewDataUrl, onCancel, onPaste }: PasteImageConfirmModalProps): JSX.Element {
  return (
    <div className="bs-modal-overlay" onClick={onCancel}>
      <div className="bs-paste-image-modal" onClick={(e) => e.stopPropagation()}>
        <p className="bs-paste-image-modal-title">Paste image from clipboard into this cell?</p>
        <div className="bs-paste-image-modal-preview-wrap">
          <img className="bs-paste-image-modal-preview" src={previewDataUrl} alt="Clipboard image preview" />
        </div>
        <div className="bs-paste-image-modal-actions">
          <button type="button" className="bs-btn bs-paste-image-modal-btn" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="bs-btn bs-btn--primary bs-paste-image-modal-btn bs-paste-image-modal-btn--primary" onClick={onPaste}>
            Paste
          </button>
        </div>
      </div>
    </div>
  )
}

export default PasteImageConfirmModal
