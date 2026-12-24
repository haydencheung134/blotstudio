// Prompt 257 (spec Rev 319 OC-2) - `This library is open on another computer`: shown before a library opens when another computer's open-note is fresh (heartbeat
// newer than 3 min). `Cancel` is the standout (focused; Esc): the library is let go and the chooser shows. `Open anyway` opens it and writes this computer's note.
// The split dialog (SD-2), when both apply, comes first. Same dialog look as the split dialog.
import { useEffect, useRef, useState } from 'react'
import type { LibraryStatus } from '../../../../shared/libraryTypes'
import { OPEN_ELSEWHERE_OPEN, OPEN_ELSEWHERE_RISK, OPEN_ELSEWHERE_TITLE, openElsewhereText, type OpenElsewhereReport } from '../../../../shared/libraryOpenNote'
import { formatTimestampFull } from '../filesystem/treeFormat'
import { userErrorText } from '../../../../shared/userErrorText'
import './LibrarySplitDialog.css'

interface LibraryOpenElsewhereDialogProps {
  report: OpenElsewhereReport
  onDone: (status: LibraryStatus | null) => void
  // Prompt 258 (OC-6): the paused window's re-take answers itself (`Cancel` keeps the window paused; `Open anyway` goes on with the re-take)
  onAnswer?: (kind: 'open' | 'cancel') => void
}

function LibraryOpenElsewhereDialog({ report, onDone, onAnswer }: LibraryOpenElsewhereDialogProps): JSX.Element {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    cancelRef.current?.focus()
  }, [])

  const answer = async (kind: 'open' | 'cancel'): Promise<void> => {
    if (busy) return
    if (onAnswer) {
      onAnswer(kind)
      return
    }
    setBusy(true)
    setError(null)
    try {
      const result = await window.api.library.resolveOpenElsewhere(kind)
      if (!result.ok) {
        setError(result.error ?? 'Something went wrong.')
        setBusy(false)
        return
      }
      onDone(result.status)
    } catch (e) {
      setError(userErrorText(e) ?? 'Something went wrong.')
      setBusy(false)
    }
  }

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
      <div className="bs-split-dialog bs-open-elsewhere" role="dialog" aria-modal="true" aria-labelledby="bs-open-elsewhere-title">
        <h2 id="bs-open-elsewhere-title" className="bs-split-title">{OPEN_ELSEWHERE_TITLE}</h2>
        <p className="bs-split-text bs-open-elsewhere-who">{openElsewhereText(report.computer, formatTimestampFull(report.openedAt), report.minutesAgo)}</p>
        <p className="bs-split-text">{OPEN_ELSEWHERE_RISK}</p>
        {error && <p className="bs-split-error" role="alert">{error}</p>}
        <div className="bs-split-actions">
          <span className="bs-split-actions-gap" />
          <button type="button" className="bs-btn bs-split-btn bs-open-elsewhere-open" disabled={busy} onClick={() => void answer('open')}>
            {OPEN_ELSEWHERE_OPEN}
          </button>
          <button ref={cancelRef} type="button" className="bs-btn bs-btn--primary bs-split-btn bs-split-btn--primary bs-open-elsewhere-cancel" disabled={busy} onClick={() => void answer('cancel')}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  )
}

export default LibraryOpenElsewhereDialog
