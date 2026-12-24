// Prompt 245 (spec Rev 314 SD-2, SD-4, SD-5) - `This library has two versions`: shown before a library is used when a sync app kept a second copy of its
// project.sqlite (and from the banner's `Details` while it is open, SD-6). One row per version; `Open with project.sqlite` is the one standout; each readable copy
// that is not newer offers `Use <name> instead`, which asks first (the swap keeps both files). Nothing here merges or deletes.
import { useEffect, useState } from 'react'
import type { LibraryStatus } from '../../../../shared/libraryTypes'
import {
  SPLIT_DONT_SHOW,
  SPLIT_INTRO,
  SPLIT_NEWER,
  SPLIT_OLDER,
  SPLIT_OPEN_IN_USE,
  SPLIT_TITLE,
  SPLIT_UNDER_ROWS,
  SPLIT_UNREADABLE,
  replacedName,
  splitConfirmText,
  splitCountsText,
  splitUseLabel,
  type LibrarySplitReport,
  type SplitResolveAction,
  type SplitVersion
} from '../../../../shared/librarySplit'
import { formatTimestampFull } from '../filesystem/treeFormat'
import { userErrorText } from '../../../../shared/userErrorText'
import './LibrarySplitDialog.css'

interface LibrarySplitDialogProps {
  report: LibrarySplitReport
  // `open` and `cancel` are answered here; with a library open (the banner's Details) they only close the dialog
  onDone: (status: LibraryStatus | null) => void
  // the library is open: `Use … instead` closes it, swaps and opens it again (the caller takes the shell down and loads the page again)
  libraryOpen?: boolean
  onUseWhileOpen?: (fileName: string, dontShowAgain: boolean, keptName: string) => void
  // Prompt 258: `Open with project.sqlite` from the paused window's re-take (it goes on with the re-take; `Cancel` stays paused)
  onOpenWhileOpen?: () => void
}

function VersionRow({ v, busy, onUse }: { v: SplitVersion; busy: boolean; onUse: (name: string) => void }): JSX.Element {
  const counts = v.readable ? splitCountsText(v) : ''
  return (
    <li className={`bs-split-row${v.inUse ? ' bs-split-row--in-use' : ''}`} data-file={v.fileName}>
      <div className="bs-split-row-head">
        <span className="bs-split-row-name">{v.fileName}</span>
        {v.inUse && <span className="bs-split-row-tag">In use</span>}
      </div>
      {v.modifiedMs > 0 && <p className="bs-split-row-line">Last changed {formatTimestampFull(new Date(v.modifiedMs).toISOString())}</p>}
      {!v.readable && <p className="bs-split-row-line bs-split-row-problem">{SPLIT_UNREADABLE}</p>}
      {v.readable && v.made === 'older' && <p className="bs-split-row-line bs-split-row-note">{SPLIT_OLDER}</p>}
      {v.readable && v.made === 'newer' && <p className="bs-split-row-line bs-split-row-note">{SPLIT_NEWER}</p>}
      {counts && <p className="bs-split-row-line">{counts}</p>}
      {v.readable && v.newest.length > 0 && <p className="bs-split-row-line bs-split-row-newest">Newest: {v.newest.join(', ')}</p>}
      {v.canUse && (
        <button type="button" className="bs-btn bs-split-btn bs-split-use" disabled={busy} onClick={() => onUse(v.fileName)}>
          {splitUseLabel(v.fileName)}
        </button>
      )}
    </li>
  )
}

function LibrarySplitDialog({ report, onDone, libraryOpen = false, onUseWhileOpen, onOpenWhileOpen }: LibrarySplitDialogProps): JSX.Element {
  const [dontShow, setDontShow] = useState(false)
  const [confirming, setConfirmingName] = useState<string | null>(null)
  const [keptName, setKeptName] = useState('')
  // the name project.sqlite will be kept under is fixed when the confirm opens, and main uses exactly that name (when it is still free)
  const setConfirming = (name: string | null): void => {
    setKeptName(replacedName(new Date()))
    setConfirmingName(name)
  }
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inUse = report.versions.find((v) => v.inUse)
  const copies = report.versions.filter((v) => !v.inUse)

  const answer = async (action: SplitResolveAction): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const result = await window.api.library.resolveSplit(action)
      if (!result.ok) {
        setError(result.error ?? 'Something went wrong.')
        setBusy(false)
        setConfirming(null)
        return
      }
      onDone(result.status)
    } catch (e) {
      setError(userErrorText(e) ?? 'Something went wrong.')
      setBusy(false)
    }
  }

  const cancel = (): void => {
    if (busy) return
    if (confirming) {
      setConfirming(null)
      return
    }
    if (libraryOpen) onDone(null)
    else void answer({ kind: 'cancel' })
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        cancel()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const openInUse = (): void => {
    if (libraryOpen) {
      if (onOpenWhileOpen) {
        // Prompt 258: the paused window's re-take goes on (the copies are remembered first when ticked)
        if (dontShow) void window.api.library.resolveSplit({ kind: 'open', dontShowAgain: true }).finally(onOpenWhileOpen)
        else onOpenWhileOpen()
      } else if (dontShow) void answer({ kind: 'open', dontShowAgain: true })
      else onDone(null)
    } else void answer({ kind: 'open', dontShowAgain: dontShow })
  }

  const swap = (): void => {
    if (!confirming) return
    if (libraryOpen && onUseWhileOpen) {
      onUseWhileOpen(confirming, dontShow, keptName)
      return
    }
    void answer({ kind: 'use', fileName: confirming, dontShowAgain: dontShow, keptName })
  }

  return (
    <div className="bs-split-overlay">
      <div className="bs-split-dialog" role="dialog" aria-modal="true" aria-labelledby="bs-split-title">
        <h2 id="bs-split-title" className="bs-split-title">{SPLIT_TITLE}</h2>
        <p className="bs-split-text">{SPLIT_INTRO}</p>
        <ul className="bs-split-rows">
          {inUse && <VersionRow v={inUse} busy={busy} onUse={setConfirming} />}
          {copies.map((v) => (
            <VersionRow key={v.fileName} v={v} busy={busy} onUse={setConfirming} />
          ))}
        </ul>
        <p className="bs-split-text bs-split-under">{SPLIT_UNDER_ROWS}</p>
        {error && <p className="bs-split-error" role="alert">{error}</p>}
        <label className="bs-split-check">
          <input type="checkbox" checked={dontShow} onChange={(e) => setDontShow(e.target.checked)} />
          {SPLIT_DONT_SHOW}
        </label>
        <div className="bs-split-actions">
          <button type="button" className="bs-btn bs-split-btn" disabled={busy} onClick={() => void window.api.library.showSplitInFolder(copies[0]?.fileName ?? 'project.sqlite')}>
            Show in folder
          </button>
          <span className="bs-split-actions-gap" />
          <button type="button" className="bs-btn bs-split-btn" disabled={busy} onClick={cancel}>
            Cancel
          </button>
          <button type="button" className="bs-btn bs-btn--primary bs-split-btn bs-split-btn--primary" disabled={busy} onClick={openInUse}>
            {SPLIT_OPEN_IN_USE}
          </button>
        </div>
      </div>
      {confirming && (
        <div className="bs-split-overlay bs-split-overlay--confirm">
          <div className="bs-split-confirm" role="alertdialog" aria-modal="true" aria-label={splitUseLabel(confirming)}>
            <p className="bs-split-text">{splitConfirmText(keptName, confirming)}</p>
            <div className="bs-split-actions">
              <span className="bs-split-actions-gap" />
              <button type="button" className="bs-btn bs-split-btn" disabled={busy} onClick={() => setConfirming(null)}>
                Cancel
              </button>
              <button type="button" className="bs-btn bs-btn--primary bs-split-btn bs-split-btn--primary bs-split-confirm-use" disabled={busy} onClick={swap}>
                {splitUseLabel(confirming)}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default LibrarySplitDialog
