import { useState } from 'react'
import { SCAN_DETAILS_DEFAULT_OPEN } from '../../../../shared/sampleInfo'
import { showToast } from '../../state/toast'
import { CopiedLabel, useCopied } from '../common/CopiedLabel'
import './ScanDetails.css'

// IM-1 / IM-2 (Prompt 146): `Show all scan details` - the instrument's full text (monospace, wrapped, selectable, with a Copy button) and the `Notes` list of facts that need no
// action, collapsed by default. Used by the import card and the Inspector's Acquisition section. Nothing here is stored or changed: it only presents what was read.
interface ScanDetailsProps {
  text: string | null
  notes?: readonly string[]
}

function ScanDetails({ text, notes = [] }: ScanDetailsProps): JSX.Element | null {
  const [open, setOpen] = useState(SCAN_DETAILS_DEFAULT_OPEN)
  const { copied, confirm } = useCopied() // MOT-5 (Prompt 280): the button says `Copied`; no toast
  if (!text && notes.length === 0) return null
  return (
    <div className="bs-scan-details">
      <button type="button" className="bs-btn-bare bs-scan-details__toggle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span aria-hidden="true">{open ? '▾' : '▸'}</span> {open ? 'Hide all scan details' : 'Show all scan details'}
      </button>
      {open && (
        <div className="bs-scan-details__body">
          {notes.length > 0 && (
            <div className="bs-scan-details__notes">
              <div className="bs-scan-details__heading">Notes</div>
              <ul>
                {notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            </div>
          )}
          {text && (
            <>
              <pre className="bs-scan-details__text">{text}</pre>
              <button
                type="button"
                className="bs-btn bs-btn--sm bs-scan-details__copy"
                onClick={() => {
                  void navigator.clipboard.writeText(text).then(
                    confirm,
                    () => showToast('Could not copy to the clipboard.', 'error')
                  )
                }}
              >
                <CopiedLabel copied={copied} label="Copy" />
              </button>
            </>
          )}
        </div>
      )}
    </div>
  )
}

export default ScanDetails
