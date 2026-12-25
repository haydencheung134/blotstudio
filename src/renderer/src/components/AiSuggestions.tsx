import { useCallback, useEffect, useRef, useState } from 'react'
import { goToSourceImage, requestNavigateToImage } from '../state/navigateToImage'
import { requestNavigateToFigure } from '../state/navigateToFigure'
import { notifyDataChanged } from '../state/dataInvalidation'
import { notifyLibraryItemCreated } from '../state/libraryItemCreated'
import { runMutation } from '../state/mutationRunner'
import { userErrorText } from '../../../shared/userErrorText'
import { MSG_CHANGED_SINCE, MSG_DROPPED, MSG_LOCKED_SINCE, type SuggestionList, type SuggestionRow } from '../../../shared/aiSuggestionTypes'
import { MSG_PICTURE_CHANGED, newFigurePanelsText, newFigureSizeText } from '../../../shared/newFigureProposal'
import AiFigurePreview from './AiFigurePreview'
import './AiSuggestions.css'

// Prompt 266 (spec Rev 323 SG-3, SG-4) - the title bar's `Suggestions (<n>)` while an AI assistant's suggested changes wait for the open library, and its panel: one row per
// suggestion (what, the item - click to go to it -, old -> new, the assistant's reason as quoted plain text), `Accept` / `Reject` per row, `Accept all` / `Reject all` at the top.
// A calm button (the title bar's plain style; not orange, not a standout). Accept goes through main's normal edit path; `Accept all` is one undo step.
export const SUGGESTIONS_POLL_MS = 3000 // DEFAULT: the server writes the file while the app runs; the count is read again this often and when the window gets focus

// the tables an accepted suggestion can change: their views reload
// (Prompt 306: a new figure also writes its rows, cells, merges and its crops' MW-mark links)
const TABLES = ['filesystem_items', 'annotations', 'annotation_tags', 'figure_panels', 'figure_panel_tags', 'crop_antibodies', 'tags', 'filesystem_image_tags', 'filesystem_folder_tags', 'figure_rows', 'figure_cells', 'cell_groups', 'mw_mark_crops']

function goTo(row: SuggestionRow): void {
  const g = row.goTo
  if (!g) return
  if (g.kind === 'crop') void goToSourceImage(g.id)
  else if (g.kind === 'figure') requestNavigateToFigure({ panelId: g.id, name: row.itemName, isTemplate: g.isTemplate === true })
  else requestNavigateToImage({ imageId: g.id })
}

function AiSuggestions(): JSX.Element | null {
  const [count, setCount] = useState(0)
  const [open, setOpen] = useState(false)
  const [list, setList] = useState<SuggestionList | null>(null)
  const [refused, setRefused] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)

  // one count call at a time: while the library is released (OC-5) a call waits for the re-take, so the poll must not pile calls up behind it
  const counting = useRef(false)
  const refreshCount = useCallback(() => {
    if (counting.current) return
    counting.current = true
    void window.api.aiSuggestions
      .count()
      .then(setCount)
      .catch(() => undefined)
      .finally(() => {
        counting.current = false
      })
  }, [])
  useEffect(() => {
    refreshCount()
    const timer = window.setInterval(refreshCount, SUGGESTIONS_POLL_MS)
    window.addEventListener('focus', refreshCount)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', refreshCount)
    }
  }, [refreshCount])

  const show = (next: SuggestionList): void => {
    setList(next)
    setCount(next.rows.length)
  }
  const openPanel = (): void => {
    setOpen(true)
    setRefused({})
    void window.api.aiSuggestions.list().then(show).catch(() => undefined)
  }
  const close = (): void => {
    setOpen(false)
    setList(null)
    refreshCount()
  }
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const accept = async (ids: string[]): Promise<void> => {
    if (ids.length === 0 || busy) return
    setBusy(true)
    try {
      const outcome = await runMutation(() => window.api.aiSuggestions.accept(ids))
      if (outcome.accepted > 0) for (const t of TABLES) notifyDataChanged(t)
      setRefused(Object.fromEntries(outcome.refused.map((r) => [r.id, r.message])))
      show(outcome.list)
      // Prompt 306 (AF-2): an accepted new figure opens
      if (outcome.opened) {
        notifyLibraryItemCreated('figures', [outcome.opened.panelId])
        close()
        requestNavigateToFigure({ panelId: outcome.opened.panelId, name: outcome.opened.name, isTemplate: false })
      }
    } catch (error) {
      const message = userErrorText(error) ?? 'Could not accept it.'
      setRefused(Object.fromEntries(ids.map((id) => [id, message])))
    } finally {
      setBusy(false)
    }
  }
  const reject = async (ids: string[]): Promise<void> => {
    if (ids.length === 0 || busy) return
    setBusy(true)
    try {
      show(await window.api.aiSuggestions.reject(ids))
    } finally {
      setBusy(false)
    }
  }

  if (count === 0 && !open) return null
  const rows = list?.rows ?? []
  const blocked = (r: SuggestionRow): string | null => (r.locked ? MSG_LOCKED_SINCE : r.changed ? (r.figure ? MSG_PICTURE_CHANGED : MSG_CHANGED_SINCE) : null) // Prompt 271 (B-9): locked first
  const acceptable = rows.filter((r) => blocked(r) === null).map((r) => r.id)
  return (
    <>
      <button type="button" className="bs-btn bs-btn--quiet bs-btn--sm bs-topbar-history-btn bs-ai-suggestions-btn" onClick={openPanel} title="Changes an AI assistant suggested: nothing changes until you accept them">
        Suggestions ({count})
      </button>
      {open && (
        <div className="bs-modal-overlay" onClick={close}>
          <div className="bs-ai-suggestions" role="dialog" aria-label="Suggested changes" onClick={(e) => e.stopPropagation()}>
            <div className="bs-ai-suggestions-header">
              <p className="bs-ai-suggestions-title">Suggested changes</p>
              <button type="button" className="bs-btn bs-btn--quiet bs-btn--sm bs-btn--icon bs-btn--glyph bs-ai-suggestions-close" onClick={close} aria-label="Close">
                ✕
              </button>
            </div>
            <p className="bs-ai-suggestions-note">An AI assistant suggested these. Nothing changes until you accept it.</p>
            {list !== null && list.dropped > 0 && (
              <p className="bs-ai-suggestions-note bs-ai-suggestions-dropped" role="status">
                {MSG_DROPPED(list.dropped)}
              </p>
            )}
            {rows.length > 0 && (
              <div className="bs-ai-suggestions-all">
                <button type="button" className="bs-btn bs-btn--sm bs-ai-suggestions-action" disabled={busy || acceptable.length === 0} onClick={() => void accept(acceptable)}>
                  Accept all
                </button>
                <button type="button" className="bs-btn bs-btn--sm bs-ai-suggestions-action" disabled={busy} onClick={() => void reject(rows.map((r) => r.id))}>
                  Reject all
                </button>
              </div>
            )}
            {list !== null && rows.length === 0 && <p className="bs-ai-suggestions-note">No suggestions are waiting.</p>}
            <ul className="bs-ai-suggestions-list">
              {rows.map((row) => (
                <li key={row.id} className={`bs-ai-suggestions-row${row.figure ? ' bs-ai-suggestions-row--figure' : ''}`} data-suggestion-id={row.id} data-suggestion-kind={row.kind}>
                  <div className="bs-ai-suggestions-main">
                    <div className="bs-ai-suggestions-what">
                      <span>{row.what}</span>{' '}
                      {row.goTo ? (
                        <button type="button" className="bs-btn-bare bs-ai-suggestions-item" onClick={() => { goTo(row); close() }} title="Go to it">
                          {row.itemName}
                        </button>
                      ) : (
                        <span className="bs-ai-suggestions-item-text">{row.itemName}</span>
                      )}
                    </div>
                    {row.figure ? (
                      // Prompt 306 (AF-2): the new figure's card: name, size, panels, the preview
                      <>
                        <div className="bs-ai-figure-facts">
                          <span className="bs-ai-suggestions-new">{row.figure.name}</span>
                          <span>{newFigureSizeText(row.figure.rows, row.figure.cols)}</span>
                          <span>{newFigurePanelsText(row.figure.panels)}</span>
                        </div>
                        <AiFigurePreview suggestionId={row.id} name={row.figure.name} />
                      </>
                    ) : (
                      <div className="bs-ai-suggestions-change">
                        <span className="bs-ai-suggestions-old">{row.oldText}</span>
                        <span aria-hidden="true"> → </span>
                        <span className="bs-ai-suggestions-new">{row.newText}</span>
                      </div>
                    )}
                    {/* the assistant's reason: data in quotes, plain text, never a link or an instruction */}
                    <q className="bs-ai-suggestions-reason">{row.reason}</q>
                    {blocked(row) !== null && <p className="bs-ai-suggestions-flag">{blocked(row)}</p>}
                    {refused[row.id] && blocked(row) === null && (
                      <p className="bs-ai-suggestions-flag" role="status">
                        {refused[row.id]}
                      </p>
                    )}
                  </div>
                  <div className="bs-ai-suggestions-buttons">
                    <button type="button" className="bs-btn bs-btn--sm bs-ai-suggestions-action" disabled={busy || blocked(row) !== null} title={blocked(row) ?? undefined} onClick={() => void accept([row.id])}>
                      Accept
                    </button>
                    <button type="button" className="bs-btn bs-btn--sm bs-ai-suggestions-action" disabled={busy} onClick={() => void reject([row.id])}>
                      Reject
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </>
  )
}

export default AiSuggestions
