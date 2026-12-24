// Prompt 273 (spec Rev 326 SH-2, SH-3, SH-10) - the `Share <name>` dialog and the share's progress line. The dialog shows what goes in and its size, the three
// tick boxes (names off, every channel on, zip off), `Save to` (the last folder used, else the Desktop) and the 25 MB email line. Images with no stored file
// are refused first (SH-10) with `Share without them`, which lists what would be dropped. `Share` draws each figure here (the Export renderers), then main
// builds the folder; the progress line has `Cancel`. Done: a toast `Shared: <folder>` with `Show in File Explorer`. The dialog shell is the paste dialog's.
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { showToast } from '../../state/toast'
import { clearShareRequest, useShareRequest } from '../../state/shareRequest'
import { isViewOnlyNow } from '../../state/viewOnly'
import { renderExportPng, renderSvg } from '../gallery/galleryExport'
import { emptyLayoutRecord } from '../figures/figureExport'
import { readFigureBackground } from '../figures/figureBackground'
import { formatBytes } from '../../../../shared/storageTypes'
import { userErrorText } from '../../../../shared/userErrorText'
import {
  SHARE_EMAIL_LIMIT_BYTES,
  SHARE_EMAIL_TEXT,
  SHARE_EVERY_CHANNEL_LABEL,
  SHARE_INCLUDE_NAMES_LABEL,
  SHARE_PAUSED_TEXT,
  SHARE_VIEW_ONLY_TEXT,
  SHARE_WITHOUT_MISSING_LABEL,
  SHARE_ZIP_LABEL,
  shareCountsText,
  shareMissingText,
  type ShareFigureRender,
  type SharePreview,
  type ShareTarget
} from '../../../../shared/shareTypes'
import '../transfer/PasteEditsDialog.css'
import './ShareDialog.css'

type Ready = Extract<SharePreview, { ok: true }>

interface Running {
  label: string
  done: number
  total: number
  cancelling: boolean
}

export function ShareHost(): JSX.Element | null {
  const target = useShareRequest()
  const [preview, setPreview] = useState<Ready | null>(null)
  const [everyChannel, setEveryChannel] = useState(true)
  const [includeNames, setIncludeNames] = useState(false)
  const [zip, setZip] = useState(false)
  const [folder, setFolder] = useState('')
  const [withoutMissing, setWithoutMissing] = useState(false)
  const [running, setRunning] = useState<Running | null>(null)
  const jobRef = useRef<string | null>(null)
  const cancelRef = useRef(false)
  const dialogRef = useRef<HTMLDivElement>(null)

  // a new request: refuse in a package / while paused, else read the preview (and again when `every channel` changes)
  useEffect(() => {
    if (!target) return
    let live = true
    void (async () => {
      if (isViewOnlyNow()) {
        showToast(SHARE_VIEW_ONLY_TEXT, 'error')
        clearShareRequest()
        return
      }
      try {
        if ((await window.api.library.autoReleaseState()).paused) {
          showToast(SHARE_PAUSED_TEXT, 'error')
          clearShareRequest()
          return
        }
      } catch {
        // no pause state: go on
      }
      const p = await window.api.share.preview(target, everyChannel)
      if (!live) return
      if (!p.ok) {
        showToast(p.reason, 'error')
        clearShareRequest()
        setPreview(null)
        return
      }
      setPreview(p)
      setFolder((f) => f || p.defaultFolder)
    })()
    return () => {
      live = false
    }
  }, [target, everyChannel])

  useEffect(() => {
    if (preview) dialogRef.current?.focus()
  }, [preview])

  const close = (): void => {
    setPreview(null)
    setWithoutMissing(false)
    setEveryChannel(true)
    setIncludeNames(false)
    setZip(false)
    setFolder('')
    clearShareRequest()
  }

  const start = async (t: ShareTarget, p: Ready): Promise<void> => {
    const options = { everyChannel, includeNames, zip, folder, withoutMissing }
    close()
    const jobId = crypto.randomUUID()
    jobRef.current = jobId
    cancelRef.current = false
    setRunning({ label: 'Drawing the figures', done: 0, total: p.figures.length, cancelling: false })
    let poll: ReturnType<typeof setInterval> | null = null
    try {
      const background = await readFigureBackground()
      const figures: ShareFigureRender[] = []
      for (const f of p.figures) {
        if (cancelRef.current) {
          showToast('Share cancelled; nothing was written.')
          return
        }
        const layout = emptyLayoutRecord()
        const png = await renderExportPng(f.id, layout, background)
        const svg = await renderSvg(f.id)
        figures.push({ panelId: f.id, title: f.title, png: await png.blob.arrayBuffer(), svg: svg.svg, layout, failedCropCells: png.failedCropCells, sourceChangedSinceLock: png.sourceChangedSinceLock })
        setRunning((r) => (r ? { ...r, done: r.done + 1 } : r))
      }
      poll = setInterval(() => {
        void window.api.share.progress(jobId).then((pr) => {
          if (pr) setRunning((r) => (r ? { ...r, label: pr.phase, done: pr.done, total: pr.total } : r))
        })
      }, 300)
      const outcome = await window.api.share.create({ jobId, target: t, ...options, figures })
      if (!outcome.ok) {
        showToast(outcome.reason, outcome.cancelled ? 'info' : 'error')
        return
      }
      const r = outcome.result
      showToast(`Shared: ${r.folderName}${r.zipPath ? ' (and a .zip file beside it)' : ''}`, 'info', {
        actions: [
          {
            label: 'Show in File Explorer',
            onClick: () => {
              void window.api.fileNav.showInExplorer(r.folderPath, 'file').then((why) => {
                if (why) showToast(why, 'error')
              })
            }
          }
        ]
      })
      if (r.warnings.length > 0) showToast(`Shared; ${r.warnings.join('; ')}`, 'error')
    } catch (e) {
      showToast(userErrorText(e) ?? 'Could not share.', 'error')
    } finally {
      if (poll) clearInterval(poll)
      jobRef.current = null
      setRunning(null)
    }
  }

  const cancel = (): void => {
    cancelRef.current = true
    setRunning((r) => (r ? { ...r, cancelling: true } : r))
    if (jobRef.current) void window.api.share.cancel(jobRef.current)
  }

  const pickFolder = async (): Promise<void> => {
    const picked = await window.api.share.pickFolder(folder)
    if (picked) setFolder(picked)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      close()
    }
  }

  const progress = running && (
    <div className="bs-share-progress" role="status" data-share-progress="">
      <span className="bs-share-progress-label">
        Sharing: {running.label}
        {running.total > 0 ? ` (${running.done} of ${running.total})` : ''}…
      </span>
      <progress max={Math.max(1, running.total)} value={running.done} />
      <button type="button" className="bs-btn bs-paste-edits-btn" onClick={cancel} disabled={running.cancelling}>
        {running.cancelling ? 'Cancelling…' : 'Cancel'}
      </button>
    </div>
  )

  if (!target || !preview) return progress || null
  const missing = preview.missing.length > 0 && !withoutMissing
  return (
    <>
      {progress}
      <div className="bs-modal-overlay" onMouseDown={(event) => event.target === event.currentTarget && close()}>
        <div className="bs-paste-edits bs-share-dialog" role="dialog" aria-modal="true" aria-labelledby="bs-share-title" ref={dialogRef} tabIndex={-1} onKeyDown={onKeyDown} data-share-dialog="">
          <h2 id="bs-share-title" className="bs-paste-edits-title">
            Share {preview.name}
          </h2>
          {missing ? (
            <>
              <p className="bs-share-refusal" data-share-missing="">
                {shareMissingText(preview.missing.length)}
              </p>
              <ul className="bs-share-list">
                {preview.missing.map((m) => (
                  <li key={m.imageId}>{m.name}</li>
                ))}
              </ul>
              {preview.dropped.length > 0 && (
                <>
                  <p className="bs-paste-edits-note">Sharing without them leaves out:</p>
                  <ul className="bs-share-list">
                    {preview.dropped.map((d) => (
                      <li key={d}>{d}</li>
                    ))}
                  </ul>
                </>
              )}
              <div className="bs-paste-edits-actions">
                <button type="button" className="bs-btn bs-paste-edits-btn" onClick={close}>
                  Cancel
                </button>
                <button type="button" className="bs-btn bs-btn--primary bs-paste-edits-btn bs-paste-edits-btn--primary" onClick={() => setWithoutMissing(true)}>
                  {SHARE_WITHOUT_MISSING_LABEL}
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="bs-paste-edits-sizeline" data-share-counts="">
                {shareCountsText(preview.figureCount, preview.imageCount - (withoutMissing ? preview.missing.length : 0), preview.setCount)} · {formatBytes(preview.sizeBytes)}
              </p>
              {withoutMissing && <p className="bs-paste-edits-note">Without the {preview.missing.length} image{preview.missing.length === 1 ? '' : 's'} that have no stored file.</p>}
              <label className="bs-share-tick">
                <input type="checkbox" checked={includeNames} onChange={(e) => setIncludeNames(e.target.checked)} /> {SHARE_INCLUDE_NAMES_LABEL}
              </label>
              <label className="bs-share-tick">
                <input type="checkbox" checked={everyChannel} onChange={(e) => setEveryChannel(e.target.checked)} /> {SHARE_EVERY_CHANNEL_LABEL}
              </label>
              <label className="bs-share-tick">
                <input type="checkbox" checked={zip} onChange={(e) => setZip(e.target.checked)} /> {SHARE_ZIP_LABEL}
              </label>
              <div className="bs-share-saveto">
                <span className="bs-share-saveto-label">Save to</span>
                <span className="bs-share-saveto-path" title={folder}>
                  {folder}
                </span>
                <button type="button" className="bs-btn bs-paste-edits-btn" onClick={() => void pickFolder()}>
                  Change
                </button>
              </div>
              {preview.sizeBytes > SHARE_EMAIL_LIMIT_BYTES && <p className="bs-paste-edits-note">{SHARE_EMAIL_TEXT}</p>}
              <div className="bs-paste-edits-actions">
                <button type="button" className="bs-btn bs-paste-edits-btn" onClick={close}>
                  Cancel
                </button>
                <button type="button" className="bs-btn bs-btn--primary bs-paste-edits-btn bs-paste-edits-btn--primary" disabled={!folder || running !== null} onClick={() => void start(target, preview)}>
                  Share
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </>
  )
}
