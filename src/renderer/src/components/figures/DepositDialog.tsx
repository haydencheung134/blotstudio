// Prompt 300 (spec Rev 337 OB-D2) - `Export for a data repository`: the fields of the Open Blot package's metadata (RO-Crate, .zenodo.json, LICENSE.txt), the signing
// checkbox and `Export` / `Cancel`. The shell is the paste dialog's (as Share and Verify). One primary button (`Export`). The fields arrive filled (main's
// depositDefaults: Title = the figure name, Creators remembered with the signer first, Description = the legend, Licence remembered, Keywords = proteins then
// antibodies). Errors are one plain line under the fields.
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { DEPOSIT_DIALOG_TITLE, DEPOSIT_LICENCES, SIGN_NEEDS_KEY_TEXT, SIGN_PACKAGE_LABEL, depositOf, type DepositDefaults, type DepositForm } from '../../../../shared/openblot/openBlotExportApi'
import type { OpenBlotLicence } from '../../../../shared/openblot/openBlotTypes'
import '../transfer/PasteEditsDialog.css'
import './DepositDialog.css'

export interface DepositDialogProps {
  defaults: DepositDefaults
  busy: boolean
  error: string | null
  onExport: (form: DepositForm, sign: boolean) => void
  onCancel: () => void
}

function DepositDialog({ defaults, busy, error, onExport, onCancel }: DepositDialogProps): JSX.Element {
  const [form, setForm] = useState<DepositForm>({ title: defaults.title, creators: defaults.creators, description: defaults.description, licence: defaults.licence, keywords: defaults.keywords })
  const [sign, setSign] = useState(defaults.canSign)
  const [localError, setLocalError] = useState<string | null>(null)
  const titleRef = useRef<HTMLInputElement>(null)
  useEffect(() => titleRef.current?.focus(), [])
  const set = (key: keyof DepositForm) => (value: string): void => setForm((f) => ({ ...f, [key]: value }))
  const shown = localError ?? error

  const submit = (): void => {
    const { errors } = depositOf(form)
    if (errors.length > 0) {
      setLocalError(errors[0])
      return
    }
    setLocalError(null)
    onExport(form, sign && defaults.canSign)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      if (!busy) onCancel()
    }
  }

  return (
    <div className="bs-modal-overlay" onMouseDown={(event) => event.target === event.currentTarget && !busy && onCancel()}>
      <div className="bs-paste-edits bs-deposit" role="dialog" aria-modal="true" aria-labelledby="bs-deposit-title" tabIndex={-1} onKeyDown={onKeyDown} data-deposit-dialog="">
        <h2 id="bs-deposit-title" className="bs-paste-edits-title">
          {DEPOSIT_DIALOG_TITLE}
        </h2>
        <div className="bs-deposit-fields">
          <label className="bs-deposit-field">
            <span className="bs-deposit-label">Title</span>
            <input ref={titleRef} type="text" value={form.title} onChange={(e) => set('title')(e.target.value)} data-deposit-field="title" />
          </label>
          <label className="bs-deposit-field">
            <span className="bs-deposit-label">Creators</span>
            <textarea rows={3} value={form.creators} spellCheck={false} onChange={(e) => set('creators')(e.target.value)} data-deposit-field="creators" aria-describedby="bs-deposit-creators-hint" />
            <span id="bs-deposit-creators-hint" className="bs-deposit-hint">
              One per line: Name; ORCID iD
            </span>
          </label>
          <label className="bs-deposit-field">
            <span className="bs-deposit-label">Description</span>
            <textarea rows={4} value={form.description} onChange={(e) => set('description')(e.target.value)} data-deposit-field="description" />
          </label>
          <label className="bs-deposit-field">
            <span className="bs-deposit-label">Licence</span>
            <select value={form.licence} onChange={(e) => set('licence')(e.target.value as OpenBlotLicence)} data-deposit-field="licence">
              {DEPOSIT_LICENCES.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label className="bs-deposit-field">
            <span className="bs-deposit-label">Keywords</span>
            <input type="text" value={form.keywords} onChange={(e) => set('keywords')(e.target.value)} data-deposit-field="keywords" aria-describedby="bs-deposit-keywords-hint" />
            <span id="bs-deposit-keywords-hint" className="bs-deposit-hint">
              Comma separated
            </span>
          </label>
          <label className={`bs-deposit-sign${defaults.canSign ? '' : ' bs-deposit-sign--off'}`}>
            <input type="checkbox" checked={sign && defaults.canSign} disabled={!defaults.canSign} onChange={(e) => setSign(e.target.checked)} data-deposit-field="sign" aria-describedby={defaults.canSign ? undefined : 'bs-deposit-sign-hint'} />{' '}
            {SIGN_PACKAGE_LABEL}
          </label>
          {!defaults.canSign && (
            <p id="bs-deposit-sign-hint" className="bs-deposit-hint" data-deposit-sign-hint="">
              {SIGN_NEEDS_KEY_TEXT}
            </p>
          )}
        </div>
        {shown && (
          <p className="bs-deposit-error" role="alert" data-deposit-error="">
            {shown}
          </p>
        )}
        <div className="bs-paste-edits-actions">
          <button type="button" className="bs-btn bs-paste-edits-btn" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="bs-btn bs-btn--primary bs-paste-edits-btn bs-paste-edits-btn--primary" onClick={submit} disabled={busy} data-deposit-export="">
            Export
          </button>
        </div>
      </div>
    </div>
  )
}

export default DepositDialog
