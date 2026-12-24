import { useState } from 'react'
import './CreateLibraryForm.css'

interface CreateLibraryFormProps {
  onCancel: () => void
  onCreated: () => void
}

// §0.5's "Create new library" form — `window.prompt()` is unavailable in this app's Electron
// renderer (§10.7.2's own already-established finding), so this is a small in-app modal instead,
// reusing this app's existing `.bs-modal-overlay` centred-panel convention (CiteModal/
// DuplicateResolutionModal) rather than a floating x/y-anchored popup like the Row spacing
// override… control — that popup type is anchored to a specific clicked control's own position,
// which doesn't apply here (this form is reached from a full-window screen with no single anchor
// point), so the centred-modal convention is the closer fit of this app's two existing small-form
// patterns.
function CreateLibraryForm({ onCancel, onCreated }: CreateLibraryFormProps): JSX.Element {
  const [parentFolder, setParentFolder] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const pickParentFolder = async (): Promise<void> => {
    const chosen = await window.api.library.chooseFolder()
    if (chosen) setParentFolder(chosen)
  }

  const handleCreate = async (): Promise<void> => {
    if (submitting) return
    if (!parentFolder) {
      setError('Choose a parent folder first.')
      return
    }
    if (!name.trim()) {
      setError('Please enter a library name.')
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      const result = await window.api.library.createLibrary(parentFolder, name.trim())
      if (!result.ok) {
        setError(result.error ?? 'Could not create that library.')
        setSubmitting(false)
        return
      }
      onCreated()
      // Deliberately no setSubmitting(false) on success — if a library was already open, this
      // process is about to relaunch (app.exit(0)); the form must stay disabled through that, not
      // flash back to an interactive state a moment before the window disappears.
    } catch {
      setError('Could not create that library.')
      setSubmitting(false)
    }
  }

  return (
    <div className="bs-modal-overlay" onClick={submitting ? undefined : onCancel}>
      <div className="bs-create-library-modal" onClick={(e) => e.stopPropagation()}>
        <p className="bs-create-library-title">Create new library</p>

        <label className="bs-crop-field">
          <span className="bs-crop-field-label">Parent folder</span>
          <div className="bs-create-library-folder-row">
            <span className="bs-create-library-folder-path">{parentFolder ?? 'No folder chosen'}</span>
            <button type="button" className="bs-btn bs-create-library-browse-btn" onClick={() => void pickParentFolder()} disabled={submitting}>
              Browse
            </button>
          </div>
        </label>

        <label className="bs-crop-field">
          <span className="bs-crop-field-label">Library name</span>
          <input
            className="bs-crop-field-input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. MyBlotLibrary"
            disabled={submitting}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleCreate()
              if (e.key === 'Escape') onCancel()
            }}
          />
        </label>

        {error && <p className="bs-create-library-error">{error}</p>}

        <div className="bs-create-library-actions">
          <button type="button" className="bs-btn bs-new-panel-form-btn" onClick={onCancel} disabled={submitting}>
            Cancel
          </button>
          <button type="button" className="bs-btn bs-btn--primary bs-new-panel-form-btn bs-new-panel-form-btn--primary" onClick={() => void handleCreate()} disabled={submitting}>
            {submitting ? 'Creating…' : 'Create library'}
          </button>
        </div>
      </div>
    </div>
  )
}

export default CreateLibraryForm
