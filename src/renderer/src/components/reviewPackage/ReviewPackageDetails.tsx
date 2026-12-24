// Prompt 196 (spec 10C RP-26, RP-27) - the open review package's details, shown at the top of the Library window (Library ▾). It replaces the title-bar chip's
// popover: the name, the file, the made-with version, the older-format note, the unique identifier (the SHA-256 of the package file, in full, with Copy), the compare
// line and `Close package`. Renders nothing when no package is open (the chooser then looks as it always did).
import { useState } from 'react'
import type { ReviewPackageSession } from '../../../../shared/libraryTypes'
import { userErrorText } from '../../../../shared/userErrorText'
import { showToast } from '../../state/toast'
import { CopiedLabel, useCopied } from '../common/CopiedLabel'
import { COMPARE_HASH_LINE } from './ReviewPackageBar'
import './ReviewPackageDetails.css'

export const UNIQUE_IDENTIFIER_LABEL = 'Unique identifier (SHA-256)' // RP-27: the name for people; the .sha256.txt file, the passport and Verify keep their own texts

function ReviewPackageDetails({ session }: { session: ReviewPackageSession | null | undefined }): JSX.Element | null {
  const [closing, setClosing] = useState(false)
  const { copied, confirm } = useCopied() // MOT-5 (Prompt 280): `Copy` says `Copied` on itself (the `Unique identifier copied` toast is dropped)
  if (!session) return null
  return (
    <section className="bs-review-details" aria-label="Open now: review package">
      <p className="bs-review-details__heading">Open now: review package</p>
      <div className="bs-review-details__name" title={session.fileName}>{session.name}</div>
      <div className="bs-review-details__muted">{session.fileName}</div>
      {session.madeWith && <div className="bs-review-details__muted">Made with BlotStudio {session.madeWith}</div>}
      {session.migratedFromSchema !== null && (
        <div className="bs-review-details__muted">Opened from an older format (this copy was updated; the package file was not)</div>
      )}
      <div className="bs-review-details__label">{UNIQUE_IDENTIFIER_LABEL}</div>
      <div className="bs-review-details__hash">{session.sha256}</div>
      <div className="bs-review-details__muted">{COMPARE_HASH_LINE}</div>
      <div className="bs-review-details__actions">
        <button className="bs-btn bs-btn--sm"
          type="button"
          onClick={() => void navigator.clipboard.writeText(session.sha256).then(confirm, () => showToast('Could not copy', 'error'))}
        >
          <CopiedLabel copied={copied} label="Copy" />
        </button>
        <button className="bs-btn bs-btn--sm"
          type="button"
          disabled={closing}
          onClick={() => {
            setClosing(true)
            void window.api.reviewPackage.close().catch((error: unknown) => {
              setClosing(false)
              showToast(userErrorText(error) ?? String(error), 'error')
            })
          }}
        >
          {closing ? 'Closing…' : 'Close package'}
        </button>
      </div>
    </section>
  )
}

export default ReviewPackageDetails
