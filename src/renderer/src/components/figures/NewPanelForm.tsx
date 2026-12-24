import { useEffect, useId, useRef, useState } from 'react'
import Stepper from '../common/Stepper'
import TagInput, { type TagInputHandle } from '../common/TagInput'
import SuggestInput from '../common/SuggestInput'
import { runMutation } from '../../state/mutationRunner'
import { notifyDataChanged } from '../../state/dataInvalidation'
import { notifyLibraryItemCreated } from '../../state/libraryItemCreated'
import './NewPanelForm.css'

// Discriminates the five ways this form can be reached (§10.0): a fresh Blank panel needs the
// lane-count field; every other path already has a source panel picked (via the picker for
// "Based on previous figure"/"From template," or directly via right-click for Duplicate/New
// template from panel/Duplicate (without images)) and shows the read-only inherited-lanes line
// instead, differing only in asTemplate/stripImages.
export type NewPanelFormMode =
  | { kind: 'blank'; asTemplate?: boolean }
  | { kind: 'fromSource'; sourceId: string; sourceName: string; asTemplate: boolean; stripImages: boolean }

interface NewPanelFormProps {
  mode: NewPanelFormMode
  parentId: string | null
  defaultTitle: string
  onCancel: () => void
  onCreated: (panelId: string, panelName: string) => void
}

// §10.0.1's inline (not modal) creation form — replaces the grid canvas's empty-state area for
// the duration of the form. Clearing Title and submitting reverts to the auto-generated default
// rather than blocking submission (spec's own explicit "no error" wording).
function NewPanelForm({ mode, parentId, defaultTitle, onCancel, onCreated }: NewPanelFormProps): JSX.Element {
  const [numLanes, setNumLanes] = useState(12)
  const [title, setTitle] = useState(defaultTitle)
  const [notes, setNotes] = useState('')
  const [tagNames, setTagNames] = useState<string[]>([])
  const [submitting, setSubmitting] = useState(false)
  const titleInputRef = useRef<HTMLInputElement>(null)
  const tagInputRef = useRef<TagInputHandle>(null)
  const tagInputId = useId()

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      titleInputRef.current?.focus()
      titleInputRef.current?.select()
    })
    return () => cancelAnimationFrame(frame)
  }, [])

  const commitTitle = (): void => {
    if (!title.trim()) setTitle(defaultTitle)
  }

  const handleSubmit = async (): Promise<void> => {
    if (submitting) return
    setSubmitting(true)
    const finalTitle = title.trim() || defaultTitle
    try {
      // §8.3.8.1 — a tag typed but not yet confirmed is part of what is being created.
      const pendingTags = (await tagInputRef.current?.commitPending()) ?? []
      const finalTagNames = [...tagNames, ...pendingTags.filter((name) => !tagNames.some((existing) => existing.toLowerCase() === name.toLowerCase()))]
      const result = await runMutation(() =>
        mode.kind === 'blank'
          ? window.api.figurePanels.createBlank({ parentId, title: finalTitle, numLanes, notes, tagNames: finalTagNames, asTemplate: mode.asTemplate ?? false })
          : window.api.figurePanels.createFromSource({
              sourceId: mode.sourceId,
              parentId,
              title: finalTitle,
              notes,
              tagNames: finalTagNames,
              asTemplate: mode.asTemplate,
              stripImages: mode.stripImages
            })
      )
      notifyLibraryItemCreated('figures', [result.id])
      notifyDataChanged('filesystem_items')
      onCreated(result.id, result.name)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="bs-new-panel-form">
      <div className="bs-new-panel-form-title">{mode.asTemplate ? 'New template' : 'New figure'}</div>

      {mode.kind === 'blank' ? (
        <label className="bs-crop-field">
          <span className="bs-crop-field-label">Number of lanes</span>
          <Stepper value={numLanes} min={1} max={60} step={1} decimals={0} onChange={(v) => setNumLanes(Math.round(v))} ariaLabel="Number of lanes" />
        </label>
      ) : (
        <div className="bs-new-panel-form-inherited">Lanes: inherited from &quot;{mode.sourceName}&quot;</div>
      )}

      <label className="bs-crop-field">
        <span className="bs-crop-field-label">Title</span>
        {/* §8.3.10 — suggests from existing figure/template titles; clearing the field and submitting still reverts to the default. */}
        <SuggestInput ref={titleInputRef} kind="figureTitle" className="bs-crop-field-input" value={title} onValueChange={setTitle} onBlur={commitTitle} />
      </label>

      <label className="bs-crop-field">
        <span className="bs-crop-field-label">Notes</span>
        <textarea className="bs-new-panel-form-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Add notes…" />
      </label>

      <div className="bs-crop-field">
        {/* A sibling label (never a wrapping one): a label around chip buttons forwards stray clicks to the first chip's remove button. */}
        <label className="bs-crop-field-label" htmlFor={tagInputId}>Tags</label>
        <TagInput
          ref={tagInputRef}
          inputId={tagInputId}
          tags={tagNames.map((name) => ({ id: name, name }))}
          onAdd={(name) => setTagNames((previous) => (previous.some((existing) => existing.toLowerCase() === name.toLowerCase()) ? previous : [...previous, name]))}
          onRemove={(tag) => setTagNames((previous) => previous.filter((name) => name !== tag.name))}
        />
      </div>

      <div className="bs-new-panel-form-actions">
        <button type="button" className="bs-btn bs-new-panel-form-btn" onClick={onCancel} disabled={submitting}>
          Cancel
        </button>
        <button type="button" className="bs-btn bs-btn--primary bs-new-panel-form-btn bs-new-panel-form-btn--primary" onClick={() => void handleSubmit()} disabled={submitting}>
          {mode.asTemplate ? 'Create template' : 'Create figure'}
        </button>
      </div>
    </div>
  )
}

export default NewPanelForm
