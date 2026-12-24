import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { PlacementMode } from '../../../../shared/editTransfer'
import type { ReplaceAnalysis, ReplaceClampCounts } from '../../../../shared/replaceImageTypes'
import { notifyDataChanged } from '../../state/dataInvalidation'
import { runMutation } from '../../state/mutationRunner'
import { showToast } from '../../state/toast'
import { getOpenImageId, setOpenImageId } from '../../state/openImage'
import { notifyStoredFilesRestored } from '../../state/storedFiles'
import { RESTORE_SAME_FILE_TEXT } from '../../../../shared/restoreTypes'
import './PasteEditsDialog.css'

// §8.3.4.2 — Replace image. Opened from its own row under `Transfer edits` (UI-16) and from the navigator row's
// right-click menu; the native picker opens first, the confirmation dialog follows. The dialog shell
// and controls are the paste dialog's (same classes), not a second set.
const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`

// Undo/redo of a replacement notifies through these same tables (history rows name them). Prompt 179: a replace writes a new image, its pasted edits, the
// re-pointed cells / charts and the archived old image.
const TOUCHED_TABLES = ['images', 'annotations', 'mw_marks', 'mw_mark_crops', 'quantification_regions', 'figure_cells', 'filesystem_items', 'filesystem_image_tags', 'annotation_hidden_channels', 'panel_shapes', 'figure_panels']

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`
  return `${bytes} B`
}

function clampText(counts: ReplaceClampCounts): string[] {
  return [
    counts.crops > 0 ? plural(counts.crops, 'crop', 'crops') : null,
    counts.marks > 0 ? plural(counts.marks, 'MW mark', 'MW marks') : null,
    counts.regions > 0 ? plural(counts.regions, 'region', 'regions') : null,
    counts.frames > 0 ? plural(counts.frames, 'figure crop frame', 'figure crop frames') : null
  ].filter((entry): entry is string => entry !== null)
}

interface ReplaceImageDialogProps {
  imageId: string
  // §8.2.4 — an Alt-drop from the Import strip supplies the file, so the picker is skipped; the confirmation dialog is unchanged.
  filePath?: string
  // Prompt 256 (RS-2): opened from `Restore image` (the image view or the right-click menu): the picker also offers All files (a scan's own file)
  restore?: boolean
  onClose: () => void
}

function ReplaceImageDialog({ imageId, filePath: suppliedPath, restore: fromRestore = false, onClose }: ReplaceImageDialogProps): JSX.Element | null {
  const [analysis, setAnalysis] = useState<ReplaceAnalysis | null>(null)
  // Prompt 256 (RS-1): the picked file is this image's own original and its stored copy is missing -> `Restore` instead of the Replace analysis
  const [restoreOffer, setRestoreOffer] = useState<{ filePath: string; imageName: string; fileName: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [mode, setMode] = useState<PlacementMode>('keep')
  const [saving, setSaving] = useState(false)
  const startedRef = useRef(false)
  const dialogRef = useRef<HTMLDivElement>(null)

  // Picker first (restricted to the accepted formats), then the analysis; cancelling the picker closes.
  useEffect(() => {
    if (startedRef.current) return
    startedRef.current = true
    void (async () => {
      const filePath = suppliedPath ?? (await window.api.replaceImage.pickFile(fromRestore))
      if (!filePath) {
        onClose()
        return
      }
      const check = await window.api.restore.check(imageId, filePath).catch(() => null)
      if (check?.restorable) {
        setRestoreOffer({ filePath, imageName: check.imageName ?? '', fileName: check.fileName ?? '' })
        return
      }
      const result = await window.api.replaceImage.analyse(imageId, filePath)
      if (!result.ok) setError(result.reason)
      else setAnalysis(result)
    })().catch(() => setError('Could not read that file.'))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (analysis || error || restoreOffer) dialogRef.current?.focus()
  }, [analysis, error, restoreOffer])

  // RS-1: no database row changes (no undo step); every view showing the image reloads it
  const runRestore = async (): Promise<void> => {
    if (!restoreOffer || saving) return
    setSaving(true)
    try {
      const result = await window.api.restore.restore(imageId, restoreOffer.filePath)
      if (!result.ok) {
        showToast(result.reason, 'error')
        setSaving(false)
        return
      }
      notifyStoredFilesRestored()
      showToast(`Restored "${restoreOffer.imageName}".`)
      onClose()
    } catch {
      showToast('Could not restore the image.', 'error')
      setSaving(false)
    }
  }

  // RN-7 (Prompt 179): an image a locked figure shows or charts is not replaced (`Unlock "Fig 2" first`); the old tick box is gone
  const lockedRefusal = analysis?.lockedRefusal ?? null
  const canReplace = !!analysis && !analysis.sameFile && !saving && lockedRefusal === null
  const effectiveMode: PlacementMode = analysis?.canScale ? mode : 'keep'

  const replace = async (): Promise<void> => {
    if (!analysis || !canReplace) return
    setSaving(true)
    try {
      const result = await runMutation(() =>
        window.api.replaceImage.replace({ imageId, filePath: analysis.filePath, mode: effectiveMode })
      )
      if (!result.ok) {
        showToast(result.reason, 'error')
        setSaving(false)
        return
      }
      // RN-1: the old image is in the Recycle Bin now; the canvas moves to the new one in its place
      if (getOpenImageId() === imageId) setOpenImageId(result.newImageId)
      for (const table of TOUCHED_TABLES) notifyDataChanged(table)
      showToast(`Replaced "${analysis.imageName}" with "${analysis.next.fileName}".`)
      onClose()
    } catch {
      showToast('Could not replace the image.', 'error')
      setSaving(false)
    }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      if (!saving) onClose()
    } else if (event.key === 'Enter' && !(event.target instanceof HTMLButtonElement) && restoreOffer) {
      event.preventDefault()
      event.stopPropagation()
      void runRestore()
    } else if (event.key === 'Enter' && !(event.target instanceof HTMLButtonElement)) {
      // Replace is a separate deliberate step: Enter never replaces a refused image (canReplace guards it), and never when a button has focus (that button's own
      // click runs).
      event.preventDefault()
      event.stopPropagation()
      void replace()
    }
  }

  if (restoreOffer) {
    return (
      <div className="bs-modal-overlay" onMouseDown={(event) => event.target === event.currentTarget && !saving && onClose()}>
        <div className="bs-paste-edits" role="dialog" aria-modal="true" aria-labelledby="bs-replace-image-title" ref={dialogRef} tabIndex={-1} onKeyDown={onKeyDown} data-restore-dialog="">
          <h2 id="bs-replace-image-title" className="bs-paste-edits-title">
            Restore image &quot;{restoreOffer.imageName}&quot;
          </h2>
          <p className="bs-paste-edits-sizeline">File: {restoreOffer.fileName}</p>
          <p className="bs-paste-edits-note" role="status">{RESTORE_SAME_FILE_TEXT}</p>
          <div className="bs-paste-edits-actions">
            <button type="button" className="bs-btn bs-paste-edits-btn" onClick={onClose} disabled={saving}>
              Cancel
            </button>
            <button type="button" className="bs-btn bs-btn--primary bs-paste-edits-btn bs-paste-edits-btn--primary" onClick={() => void runRestore()} disabled={saving}>
              Restore
            </button>
          </div>
        </div>
      </div>
    )
  }

  if (!analysis && !error) return null

  const keepMoved = analysis ? clampText(analysis.clamp.keep) : []
  const scaleMoved = analysis?.clamp.scale ? clampText(analysis.clamp.scale) : []
  const shownMoved = effectiveMode === 'scale' ? scaleMoved : keepMoved

  return (
    <div className="bs-modal-overlay" onMouseDown={(event) => event.target === event.currentTarget && !saving && onClose()}>
      <div className="bs-paste-edits" role="dialog" aria-modal="true" aria-labelledby="bs-replace-image-title" ref={dialogRef} tabIndex={-1} onKeyDown={onKeyDown}>
        <h2 id="bs-replace-image-title" className="bs-paste-edits-title">
          Replace image{analysis ? ` "${analysis.imageName}"` : ''}
        </h2>

        {error && <p className="bs-paste-edits-note bs-paste-edits-note--warn" role="alert">{error}</p>}

        {analysis && (
          <>
            <p className="bs-paste-edits-sizeline">
              Current: {analysis.current.fileName} · {analysis.current.pixelWidth} × {analysis.current.pixelHeight} · {formatBytes(analysis.current.fileSizeBytes)}
            </p>
            <p className="bs-paste-edits-sizeline">
              New: {analysis.next.fileName} · {analysis.next.pixelWidth} × {analysis.next.pixelHeight} · {formatBytes(analysis.next.fileSizeBytes)}
            </p>

            {analysis.sameFile ? (
              <p className="bs-paste-edits-note" role="status">This is the same file; nothing to replace.</p>
            ) : (
              <>
                {analysis.duplicateOf && (
                  <p className="bs-paste-edits-note bs-paste-edits-note--warn">
                    This file is already in the library as "{analysis.duplicateOf.name}". You can still replace this image with it.
                  </p>
                )}
                <p className="bs-paste-edits-note">
                  Used by {plural(analysis.cropCount, 'crop', 'crops')}, shown in {plural(analysis.figureCount, 'figure', 'figures')}.
                  {analysis.figureCount > 0 && ' Those figures will update to show the new image.'}
                </p>

                {lockedRefusal && (
                  <p className="bs-paste-edits-note bs-paste-edits-note--warn" role="alert">
                    {lockedRefusal}
                  </p>
                )}

                {analysis.sizeDiffers && (
                  <fieldset className="bs-paste-edits-size">
                    <legend>Image size</legend>
                    <label>
                      <input type="radio" name="bs-replace-mode" checked={effectiveMode === 'keep'} onChange={() => setMode('keep')} /> Keep pixel positions
                    </label>
                    <label className={analysis.canScale ? '' : 'bs-paste-edits-disabled'}>
                      <input type="radio" name="bs-replace-mode" checked={effectiveMode === 'scale'} disabled={!analysis.canScale} onChange={() => setMode('scale')} /> Scale positions to fit
                    </label>
                    {!analysis.canScale && <p className="bs-paste-edits-note">The new image is a different shape, so scaling would distort the crops.</p>}
                    {shownMoved.length > 0 && <p className="bs-paste-edits-note bs-paste-edits-note--warn">{shownMoved.join(', ')} would be moved to stay inside the image.</p>}
                  </fieldset>
                )}

                <p className="bs-paste-edits-note">The new file takes this image’s place with its edits; this image moves to the Recycle Bin. Ctrl+Z puts it back.</p>
              </>
            )}
          </>
        )}

        <div className="bs-paste-edits-actions">
          <button type="button" className="bs-btn bs-paste-edits-btn" onClick={onClose} disabled={saving}>
            {analysis && !analysis.sameFile ? 'Cancel' : 'Close'}
          </button>
          {analysis && !analysis.sameFile && (
            <button type="button" className="bs-btn bs-btn--primary bs-paste-edits-btn bs-paste-edits-btn--primary" onClick={() => void replace()} disabled={!canReplace}>
              Replace
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

export default ReplaceImageDialog
