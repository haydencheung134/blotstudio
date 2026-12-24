import { useEffect, useId, useRef, useState } from 'react'
import { runMutation } from '../../state/mutationRunner'
import { notifyDataChanged } from '../../state/dataInvalidation'
import TagInput, { type TagInputHandle } from '../common/TagInput'

type PanelTagEditorProps = {
  panel: { id: string; name: string }
  item?: never
  onClose: () => void
} | {
  item: { id: string; name: string }
  panel?: never
  onClose: () => void
}

// P4.6's single-panel editor. It deliberately reads names from the association API instead of
// treating the tree's human-readable comma-joined Tags cell as editable state.
function PanelTagEditor({ panel, item, onClose }: PanelTagEditorProps): JSX.Element {
  const target = panel ?? item
  const isFilesystemItem = item !== undefined
  const unavailableMessage = isFilesystemItem ? 'This library item is no longer available.' : 'This figure is no longer available.'
  const [tagNames, setTagNames] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const tagInputRef = useRef<TagInputHandle>(null)
  const tagInputId = useId()

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    void (isFilesystemItem ? window.api.filesystem : window.api.figurePanels)
      .getTagNames(target.id)
      .then((names) => {
        if (cancelled) return
        if (names === undefined) setError(unavailableMessage)
        else setTagNames(names)
        setLoading(false)
      })
      .catch(() => {
        if (cancelled) return
        setError('Tags could not be loaded.')
        setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [isFilesystemItem, target.id, unavailableMessage])

  const save = async (): Promise<void> => {
    if (saving || loading || error) return
    setSaving(true)
    try {
      // §8.3.8.1 — a tag typed but not yet confirmed is saved too.
      const pending = (await tagInputRef.current?.commitPending()) ?? []
      const finalNames = [...tagNames, ...pending.filter((name) => !tagNames.some((existing) => existing.toLowerCase() === name.toLowerCase()))]
      const saved = await runMutation(() =>
        (isFilesystemItem ? window.api.filesystem : window.api.figurePanels).replaceTagNames(target.id, finalNames)
      )
      if (!saved) {
        setError(unavailableMessage)
        return
      }
      notifyDataChanged('filesystem_items')
      onClose()
    } catch {
      setError('Tags could not be saved.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="bs-modal-overlay" onClick={() => !saving && onClose()}>
      <div
        className="bs-panel-tag-editor"
        role="dialog"
        aria-modal="true"
        aria-labelledby="bs-panel-tag-editor-title"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !saving) onClose()
        }}
      >
        <h2 id="bs-panel-tag-editor-title" className="bs-panel-tag-editor-title">
          Edit tags for {target.name}
        </h2>
        {loading ? (
          <p className="bs-panel-tag-editor-message">Loading tags…</p>
        ) : error ? (
          <>
            <p className="bs-panel-tag-editor-message" role="alert">
              {error}
            </p>
            <div className="bs-panel-tag-editor-actions">
              <button type="button" className="bs-btn bs-btn--sm bs-panel-tag-editor-btn" onClick={onClose}>
                Cancel
              </button>
            </div>
          </>
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              void save()
            }}
          >
            <div className="bs-crop-field">
              <label className="bs-crop-field-label" htmlFor={tagInputId}>Tags</label>
              <TagInput
                ref={tagInputRef}
                inputId={tagInputId}
                autoFocus
                tags={tagNames.map((name) => ({ id: name, name }))}
                onAdd={(name) => setTagNames((previous) => (previous.some((existing) => existing.toLowerCase() === name.toLowerCase()) ? previous : [...previous, name]))}
                onRemove={(tag) => setTagNames((previous) => previous.filter((name) => name !== tag.name))}
              />
            </div>
            <div className="bs-panel-tag-editor-actions">
              <button type="button" className="bs-btn bs-btn--sm bs-panel-tag-editor-btn" onClick={onClose} disabled={saving}>
                Cancel
              </button>
              <button type="submit" className="bs-btn bs-btn--sm bs-btn--primary bs-panel-tag-editor-btn bs-panel-tag-editor-btn--primary" disabled={saving}>
                Save
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}

export default PanelTagEditor
