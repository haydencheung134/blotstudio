import { useCallback, useEffect, useId, useRef, useState } from 'react'
import InspectorSection from '../canvas/InspectorSection'
import TagInput from '../common/TagInput'
import ViewOnlyFieldset from '../common/ViewOnlyFieldset'
import { ChartInspector } from './ChartInspector'
import { useTrendShapesBridge } from './TrendShapesBridge'
import { formatTimestampFull } from '../filesystem/treeFormat'
import { runMutation } from '../../state/mutationRunner'
import { notifyDataChanged, subscribeDataChanged } from '../../state/dataInvalidation'
import { showToast } from '../../state/toast'
import { SharedFromLine } from '../share/SharedFromLine'
import './FigureDetailsStrip.css'

// §10.0.4 — the right-hand Details strip of My Figures: Notes, Tags and the read-only dates of the
// open figure panel / template. The pane (collapse + width) is MyFiguresView's CollapsibleResizablePane;
// this is only its content. Collapsing unmounts it, so every piece of pending state is flushed on
// unmount. Locked figures (§10.11): tags and notes both stay editable, exactly as the panel-list tag
// dialog does today (locking freezes rendered content only).

interface FigureDetailsStripProps {
  panelId: string | null
  // The figure's saved notes, from the open panel's contents (refreshes on `figure_panels`).
  savedNotes: string | null
  // The filesystem_items values (refresh on `filesystem_items`): the canonical Created / Date edited.
  createdAt: string | null
  lastEditedAt: string | null
}

function FigureDetailsStrip({ panelId, savedNotes, createdAt, lastEditedAt }: FigureDetailsStripProps): JSX.Element {
  // Prompt 185 (CHT-2): the selected chart's settings, an expandable group at the top (in place, one level). The grid publishes the selection through the bridge.
  const { selectedChart } = useTrendShapesBridge()
  return (
    <div className="bs-details-strip">
      <h2 className="bs-details-strip-title">Details</h2>
      {panelId === null ? (
        <p className="bs-details-strip-empty">No figure open</p>
      ) : (
        // Keyed by panel: switching panels unmounts the editors, which commits any pending notes first.
        <div key={panelId}>
          {selectedChart && selectedChart.panelId === panelId && (
            <InspectorSection title="Chart" key={selectedChart.shapeId}>
              <ViewOnlyFieldset>
                <ChartInspector chart={selectedChart} />
              </ViewOnlyFieldset>
            </InspectorSection>
          )}
          <InspectorSection title="Notes">
            <ViewOnlyFieldset>
              <NotesEditor panelId={panelId} saved={savedNotes ?? ''} />
            </ViewOnlyFieldset>
          </InspectorSection>
          <InspectorSection title="Tags">
            <ViewOnlyFieldset>
              <TagsEditor panelId={panelId} />
            </ViewOnlyFieldset>
          </InspectorSection>
          <InspectorSection title="Dates">
            <dl className="bs-details-strip-dates">
              <dt>Created</dt>
              <dd>{createdAt ? formatTimestampFull(createdAt) : '—'}</dd>
              <dt>Date edited</dt>
              <dd>{lastEditedAt ? formatTimestampFull(lastEditedAt) : '—'}</dd>
            </dl>
            {/* Prompt 274 (SH-6): `Shared from <library> on <date>` for a figure added from a share; nothing otherwise */}
            <SharedFromLine itemId={panelId} />
          </InspectorSection>
        </div>
      )}
    </div>
  )
}

function NotesEditor({ panelId, saved }: { panelId: string; saved: string }): JSX.Element {
  const [draft, setDraft] = useState(saved)
  const draftRef = useRef(draft)
  // The last text known to be stored: the prop, or what this editor itself just wrote.
  const storedRef = useRef(saved)
  const focusedRef = useRef(false)
  const id = useId()

  const updateDraft = (value: string): void => {
    draftRef.current = value
    setDraft(value)
  }

  // An outside change (undo/redo, another editor) reaches an idle field; a field being typed in keeps
  // the user's text.
  useEffect(() => {
    storedRef.current = saved
    if (!focusedRef.current) updateDraft(saved)
  }, [saved])

  const commit = useCallback(async (): Promise<void> => {
    const text = draftRef.current
    if (text === storedRef.current) return
    storedRef.current = text
    try {
      const ok = await runMutation(() => window.api.figurePanels.updateNotes(panelId, text))
      if (!ok) throw new Error('missing')
      notifyDataChanged('figure_panels')
      notifyDataChanged('filesystem_items')
    } catch {
      showToast('Could not save notes.', 'error')
    }
  }, [panelId])

  // Collapsing the strip or switching panel unmounts this: commit what is pending.
  useEffect(
    () => () => {
      void commit()
    },
    [commit]
  )

  return (
    <textarea
      id={id}
      className="bs-crop-field-input bs-details-strip-notes"
      aria-label="Notes"
      placeholder="Add notes…"
      rows={6}
      value={draft}
      onChange={(event) => updateDraft(event.currentTarget.value)}
      onFocus={() => {
        focusedRef.current = true
      }}
      onBlur={() => {
        focusedRef.current = false
        void commit()
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          // Restores the last saved text; never reaches the grid's own Escape handling.
          event.stopPropagation()
          updateDraft(storedRef.current)
        }
      }}
    />
  )
}

function TagsEditor({ panelId }: { panelId: string }): JSX.Element {
  const [names, setNames] = useState<string[]>([])
  const namesRef = useRef<string[]>([])
  const inputId = useId()

  const load = useCallback((): void => {
    void window.api.figurePanels.getTagNames(panelId).then((loaded) => {
      if (loaded === undefined) return
      namesRef.current = loaded
      setNames(loaded)
    })
  }, [panelId])

  useEffect(() => {
    load()
    // Tags changed by the panel-list dialog (`filesystem_items`) or by undo/redo (`figure_panel_tags`).
    const unsubscribers = [subscribeDataChanged('filesystem_items', load), subscribeDataChanged('figure_panel_tags', load)]
    return () => unsubscribers.forEach((unsubscribe) => unsubscribe())
  }, [load])

  const apply = async (next: string[]): Promise<void> => {
    const ok = await runMutation(() => window.api.figurePanels.replaceTagNames(panelId, next))
    if (!ok) throw new Error('This figure is no longer available.')
    namesRef.current = next
    setNames(next)
    notifyDataChanged('filesystem_items')
  }

  return (
    <TagInput
      inputId={inputId}
      tags={names.map((name) => ({ id: name, name }))}
      onAdd={(name) =>
        namesRef.current.some((existing) => existing.toLowerCase() === name.toLowerCase()) ? undefined : apply([...namesRef.current, name])
      }
      onRemove={(tag) => apply(namesRef.current.filter((name) => name !== tag.name))}
    />
  )
}

export default FigureDetailsStrip
