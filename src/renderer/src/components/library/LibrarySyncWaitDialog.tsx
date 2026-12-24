// Prompt 258 (spec Rev 319 OC-7) - `Waiting for OneDrive to bring the newest version…` at a normal open (after the open-on-another-computer warning): another
// computer saved a newer version that this project.sqlite is not yet. Checks again every 5 s and opens by itself when the file matches; `Open this copy anyway`
// opens it as it is; `Cancel` (the standout, focused; Esc) goes back to the chooser. The library is never opened older silently.
import { useEffect, useRef, useState } from 'react'
import type { LibraryStatus } from '../../../../shared/libraryTypes'
import { SYNC_WAIT_OPEN_ANYWAY, SYNC_WAIT_TITLE, syncWaitText, type SyncWaitReport } from '../../../../shared/autoRelease'
import { formatTimestampFull } from '../filesystem/treeFormat'
import { userErrorText } from '../../../../shared/userErrorText'
import './LibrarySplitDialog.css'

interface LibrarySyncWaitDialogProps {
  report: SyncWaitReport
  onDone: (status: LibraryStatus | null) => void
}

function LibrarySyncWaitDialog({ report, onDone }: LibrarySyncWaitDialogProps): JSX.Element {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const busyRef = useRef(false)

  useEffect(() => {
    cancelRef.current?.focus()
  }, [])

  const answer = async (kind: 'check' | 'open' | 'cancel'): Promise<void> => {
    if (busyRef.current) return
    busyRef.current = true
    if (kind !== 'check') setBusy(true)
    setError(null)
    try {
      const result = await window.api.library.resolveSyncWait(kind)
      if (!result.ok) setError(result.error ?? 'Something went wrong.')
      else if (kind !== 'check' || !result.status.syncWait) onDone(result.status)
    } catch (e) {
      setError(userErrorText(e) ?? 'Something went wrong.')
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  useEffect(() => {
    const timer = window.setInterval(() => void answer('check'), Math.max(200, report.checkEveryMs))
    return () => window.clearInterval(timer)
  })

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        void answer('cancel')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  return (
    <div className="bs-split-overlay">
      <div className="bs-split-dialog bs-paused-card bs-sync-wait" role="dialog" aria-modal="true" aria-labelledby="bs-sync-wait-title">
        <h2 id="bs-sync-wait-title" className="bs-split-title">{SYNC_WAIT_TITLE}</h2>
        <p className="bs-split-text">{syncWaitText(report.computer, formatTimestampFull(report.savedAt))}</p>
        {error && <p className="bs-split-error" role="alert">{error}</p>}
        <div className="bs-split-actions">
          <span className="bs-split-actions-gap" />
          <button type="button" className="bs-btn bs-split-btn bs-sync-wait-open" disabled={busy} onClick={() => void answer('open')}>
            {SYNC_WAIT_OPEN_ANYWAY}
          </button>
          <button ref={cancelRef} type="button" className="bs-btn bs-btn--primary bs-split-btn bs-split-btn--primary bs-sync-wait-cancel" disabled={busy} onClick={() => void answer('cancel')}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  )
}

export default LibrarySyncWaitDialog
