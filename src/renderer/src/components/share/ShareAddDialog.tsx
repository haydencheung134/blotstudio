// Prompt 274 (spec Rev 326 SH-4, SH-5, SH-7) - adding a share to this library: `Add <name> to this library?` with `From <library>, shared <date>: ...`, `Into`
// (DEFAULTED: the image browser's current folder for a share of images only, else the top level), primary `Add to library`, `Look inside` (view only, as a review
// package), `Cancel`. A share added before (same share id) first asks `You added this on <date>. Add again as a copy / Cancel`. The share comes from main's pending
// slot: `Open shared file` (the library chooser), a dropped share folder or .blotshare (this host's window listeners), and the open-from-Windows queue (main).
// Done: one undo step `Add shared <name>`; the toast `Added <name>.` (+ SH-7's duplicates sentence) has `Undo` while it is still the latest step.
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { showToast } from '../../state/toast'
import { isViewOnlyNow } from '../../state/viewOnly'
import { notifyDataChanged } from '../../state/dataInvalidation'
import { refreshHistoryStatus } from '../../state/historyStatus'
import { undoIfLatestStep } from '../../state/useUndoRedo'
import { getUploadTargetFolderId } from '../../state/uploadTarget'
import { getOpenImageId, subscribeOpenImage } from '../../state/openImage'
import { userErrorText } from '../../../../shared/userErrorText'
import {
  looksLikeSharePath,
  SHARE_ADD_AGAIN,
  SHARE_ADD_PRIMARY,
  SHARE_LOOK_INSIDE,
  SHARE_PAUSED_TEXT,
  SHARE_VIEW_ONLY_TEXT,
  shareAddedBeforeText,
  shareAddTitle,
  shareAddUndoLabel,
  shareFontMissingText,
  type ShareAddPreview
} from '../../../../shared/shareTypes'
import { notifyLibraryItemCreated } from '../../state/libraryItemCreated'
import '../transfer/PasteEditsDialog.css'
import './ShareDialog.css'

type Ready = Extract<ShareAddPreview, { ok: true }>

// SH-11 (Prompt 275): a font is on this computer when text in it measures differently from both generic fallbacks; the stand-in is the installed font its text
// measures the same as (the browser's own fallback when none of the usual ones match)
const STAND_IN_CANDIDATES = ['Times New Roman', 'Arial', 'Segoe UI', 'Calibri', 'Courier New']
const SAMPLE = 'mmmmmmmmmlli WQ 0123456789 kDa'
function missingFontStandIns(fonts: string[]): Array<{ font: string; shownIn: string }> {
  const ctx = document.createElement('canvas').getContext('2d')
  if (!ctx) return []
  const width = (font: string): number => {
    ctx.font = `40px ${font}`
    return ctx.measureText(SAMPLE).width
  }
  const out: Array<{ font: string; shownIn: string }> = []
  for (const font of fonts) {
    if (/^(serif|sans-serif|monospace|cursive|fantasy|system-ui)$/i.test(font)) continue
    const q = `"${font.replace(/"/g, '')}"`
    const present = width(`${q}, monospace`) !== width('monospace') || width(`${q}, serif`) !== width('serif')
    if (present) continue
    const alone = width(q)
    const shownIn = STAND_IN_CANDIDATES.find((c) => c.toLowerCase() !== font.toLowerCase() && width(`"${c}"`) === alone) ?? 'the default font'
    out.push({ font, shownIn })
  }
  return out
}

// SH-11: images whose format needs the experimental switch: said once, at their first opening (this session)
const experimentalNotes = new Map<string, string>()
subscribeOpenImage(() => {
  const id = getOpenImageId()
  const text = id ? experimentalNotes.get(id) : undefined
  if (!id || !text) return
  experimentalNotes.delete(id)
  showToast(text, 'info')
})

// every table an added share writes: told after the add so every open view re-reads
const ADDED_TABLES = ['filesystem_items', 'images', 'acquisitions', 'annotations', 'mw_marks', 'quantification_regions', 'tags', 'annotation_tags', 'filesystem_image_tags', 'figure_panels', 'figure_panel_tags', 'figure_rows', 'figure_cells', 'panel_shapes', 'crop_antibodies', 'shared_from']

export function ShareAddHost(): JSX.Element | null {
  const [preview, setPreview] = useState<Ready | null>(null)
  const [askAgain, setAskAgain] = useState(false)
  const [into, setInto] = useState<string>('')
  const [busy, setBusy] = useState(false)
  const dialogRef = useRef<HTMLDivElement>(null)

  const inspect = useCallback(async (sharePath: string): Promise<void> => {
    if (isViewOnlyNow()) return showToast(SHARE_VIEW_ONLY_TEXT, 'error')
    try {
      if ((await window.api.library.autoReleaseState()).paused) return showToast(SHARE_PAUSED_TEXT, 'error')
    } catch {
      // no pause state: go on
    }
    const p = await window.api.share.inspect(sharePath)
    if (!p.ok) return showToast(p.reason, 'error')
    const current = p.figureCount === 0 ? getUploadTargetFolderId() : null
    setInto(current !== null && p.folders.some((f) => f.id === current) ? current : '')
    setAskAgain(p.addedBefore !== null)
    setPreview(p)
  }, [])

  // the pending share: at mount (chosen before a library was open) and whenever main says one is waiting
  useEffect(() => {
    let live = true
    const take = (): void => {
      void window.api.share.takePending().then((p) => {
        if (live && p) void inspect(p)
      })
    }
    take()
    const off = window.api.share.onAddPending(take)
    return () => {
      live = false
      off()
    }
  }, [inspect])

  // SH-4: a share folder or a .blotshare dropped on the window where it takes dropped files (the image browser, the import strip, the canvas): caught before those
  // drop zones import it. Elsewhere the window takes no drop, as before (DEFAULTED: no new drop target over the whole window).
  useEffect(() => {
    const onDropCapture = (e: DragEvent): void => {
      const share = Array.from(e.dataTransfer?.files ?? [])
        .map((f) => window.api.getPathForFile(f))
        .find((p) => p.length > 0 && looksLikeSharePath(p))
      if (!share) return
      e.preventDefault()
      e.stopPropagation()
      void window.api.share.requestAdd(share)
    }
    window.addEventListener('drop', onDropCapture, true)
    return () => window.removeEventListener('drop', onDropCapture, true)
  }, [])

  useEffect(() => {
    if (preview) dialogRef.current?.focus()
  }, [preview, askAgain])

  const close = (): void => {
    if (preview) void window.api.share.close(preview.token)
    setPreview(null)
    setAskAgain(false)
    setBusy(false)
  }

  const add = async (p: Ready): Promise<void> => {
    setBusy(true)
    try {
      const outcome = await window.api.share.add(p.token, into === '' ? null : into)
      if (!outcome.ok) {
        showToast(outcome.details ? `${outcome.reason} Details: ${outcome.details}` : outcome.reason, 'error')
        close()
        return
      }
      const token = await window.api.history.latestStep()
      for (const table of ADDED_TABLES) notifyDataChanged(table)
      // MOT-6 (Prompt 280): the added images, image sets and figures are marked new in their trees (the inset bar) and flash once
      notifyLibraryItemCreated('images', [...outcome.result.imageIds, ...outcome.result.setIds])
      notifyLibraryItemCreated('figures', outcome.result.figureIds)
      await refreshHistoryStatus()
      setPreview(null)
      setAskAgain(false)
      for (const note of outcome.result.experimental ?? []) experimentalNotes.set(note.imageId, note.text)
      // SH-11: one toast for the fonts the added figures use that this computer does not have (the figure is drawn in the stand-in)
      const missing = missingFontStandIns(outcome.result.fonts ?? [])
      if (missing.length > 0) window.setTimeout(() => showToast(missing.map((m) => shareFontMissingText(m.font, m.shownIn)).join(' '), 'info'), 400)
      showToast(outcome.result.message, 'info', {
        actions: [
          {
            label: 'Undo',
            onClick: () =>
              void undoIfLatestStep(token).then((undone) => {
                if (!undone) showToast(`Not undone: "${shareAddUndoLabel(p.name)}" is no longer the latest change. Use Undo in the top bar.`, 'error')
              })
          }
        ]
      })
    } catch (e) {
      showToast(userErrorText(e) ?? 'Could not add the shared file.', 'error')
      close()
    } finally {
      setBusy(false)
    }
  }

  const lookInside = async (p: Ready): Promise<void> => {
    setBusy(true)
    const outcome = await window.api.share.lookInside(p.token)
    setPreview(null)
    setBusy(false)
    if (!outcome.ok) showToast(outcome.reason, 'error')
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      close()
    }
  }

  if (!preview) return null
  return (
    <div className="bs-modal-overlay" onMouseDown={(event) => event.target === event.currentTarget && !busy && close()}>
      <div className="bs-paste-edits bs-share-dialog" role="dialog" aria-modal="true" aria-labelledby="bs-share-add-title" ref={dialogRef} tabIndex={-1} onKeyDown={onKeyDown} data-share-add-dialog="">
        <h2 id="bs-share-add-title" className="bs-paste-edits-title">
          {shareAddTitle(preview.name)}
        </h2>
        {askAgain ? (
          <>
            <p className="bs-paste-edits-sizeline" data-share-added-before="">
              {shareAddedBeforeText(preview.addedBefore ?? '')}
            </p>
            <div className="bs-paste-edits-actions">
              <button type="button" className="bs-btn bs-paste-edits-btn" onClick={close}>
                Cancel
              </button>
              <button type="button" className="bs-btn bs-btn--primary bs-paste-edits-btn bs-paste-edits-btn--primary" onClick={() => setAskAgain(false)}>
                {SHARE_ADD_AGAIN}
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="bs-paste-edits-sizeline" data-share-from="">
              {preview.fromLine}
            </p>
            {preview.newerLine ? (
              <p className="bs-paste-edits-sizeline" data-share-newer="">
                {preview.newerLine}
              </p>
            ) : null}
            <label className="bs-share-saveto">
              <span className="bs-share-saveto-label">Into</span>
              <select className="bs-share-into" value={into} onChange={(e) => setInto(e.target.value)} disabled={busy}>
                {preview.folders.map((f) => (
                  <option key={f.id ?? ''} value={f.id ?? ''}>
                    {f.label}
                  </option>
                ))}
              </select>
            </label>
            <div className="bs-paste-edits-actions">
              {preview.newer ? null : (
                <button type="button" className="bs-btn bs-paste-edits-btn" onClick={() => void lookInside(preview)} disabled={busy} title="Open it view only, like a review package">
                  {SHARE_LOOK_INSIDE}
                </button>
              )}
              <button type="button" className="bs-btn bs-paste-edits-btn" onClick={close} disabled={busy}>
                Cancel
              </button>
              <button type="button" className="bs-btn bs-btn--primary bs-paste-edits-btn bs-paste-edits-btn--primary" onClick={() => void add(preview)} disabled={busy}>
                {busy ? 'Adding…' : SHARE_ADD_PRIMARY}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
