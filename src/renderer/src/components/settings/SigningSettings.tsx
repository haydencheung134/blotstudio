import { useEffect, useState } from 'react'
import { ORCID_INVALID_TEXT, isValidOrcid } from '../../../../shared/openblot/signatureTypes'
import type { SigningStatus } from '../../../../shared/openblot/signingApi'
import { CopiedLabel, useCopied } from '../common/CopiedLabel'
import { failureMessage } from '../../../../shared/userErrorText'
import './SigningSettings.css'

// Wave 296 OB-S3 (Prompt 298) - Settings > Signing. The exact texts of OB-S3. No key: Name, ORCID iD, `Create signing key`, `Import key backup`. A key: who it says it
// is, its fingerprint (monospace, `Copy`), `Sign everything I export`, `Export public key`, `Export key backup`, `Delete signing key`. Each question (a password, the
// delete) is an inline dialog of the Settings page with one primary button. No safeStorage: the page says so and offers no button.
export const SIGNING_INTRO =
  "Sign what you export so anyone can check it has not changed since. A signature proves the files are unchanged and were signed with this key. It does not prove who you are: put your key's fingerprint where people know it is yours, such as your lab page or ORCID profile."
export const SIGNING_UNAVAILABLE = 'Signing is not available on this computer: Windows cannot protect the key.'
export const DELETE_KEY_CONFIRM = 'Delete this signing key? Files you signed stay signed, but you can never sign with this key again unless you have a backup.'
const MIN_PASSWORD = 10

type Panel = { kind: 'none' } | { kind: 'delete' } | { kind: 'backup' } | { kind: 'import'; fileName: string; name: string; fingerprint: string }

function SigningSettings(): JSX.Element {
  const [status, setStatus] = useState<SigningStatus | null>(null)
  const [name, setName] = useState('')
  const [orcid, setOrcid] = useState('')
  const [panel, setPanel] = useState<Panel>({ kind: 'none' })
  const [password, setPassword] = useState('')
  const [password2, setPassword2] = useState('')
  const [note, setNote] = useState<string | null>(null)
  const [panelError, setPanelError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const { copied, confirm } = useCopied()

  useEffect(() => {
    void window.api.signing.status().then(setStatus).catch(() => setStatus({ available: false, key: null, signExports: false }))
  }, [])

  const openPanel = (p: Panel): void => {
    setPanel(p)
    setPassword('')
    setPassword2('')
    setPanelError(null)
    setNote(null)
  }
  const closePanel = (): void => openPanel({ kind: 'none' })

  const orcidBad = orcid.trim() !== '' && !isValidOrcid(orcid)
  const create = async (): Promise<void> => {
    setBusy(true)
    setNote(null)
    try {
      const r = await window.api.signing.create(name.trim(), orcid.trim() === '' ? null : orcid.trim())
      if (r.ok) {
        setStatus(r.status)
        setName('')
        setOrcid('')
      } else setNote(failureMessage('create the signing key', r.reason))
    } finally {
      setBusy(false)
    }
  }
  const exportPublic = async (): Promise<void> => {
    const r = await window.api.signing.exportPublicKey().catch((e: unknown) => ({ ok: false as const, reason: String(e) }))
    if (r) setNote(r.ok ? `Saved: ${r.filePath}` : failureMessage('export the public key', r.reason))
  }
  const exportBackup = async (): Promise<void> => {
    setBusy(true)
    try {
      const r = await window.api.signing.exportBackup(password)
      if (r === null) return
      if (r.ok) {
        closePanel()
        setNote(`Saved: ${r.filePath}`)
      } else setPanelError(r.reason)
    } finally {
      setBusy(false)
    }
  }
  const pickBackup = async (): Promise<void> => {
    setNote(null)
    const r = await window.api.signing.pickBackup()
    if (r === null) return
    if (r.ok) openPanel({ kind: 'import', fileName: r.fileName, name: r.name, fingerprint: r.fingerprint })
    else setNote(r.reason)
  }
  const importBackup = async (): Promise<void> => {
    setBusy(true)
    try {
      const r = await window.api.signing.importBackup(password)
      if (r.ok) {
        setStatus(r.status)
        closePanel()
      } else setPanelError(r.reason)
    } finally {
      setBusy(false)
    }
  }
  const deleteKey = async (): Promise<void> => {
    setStatus(await window.api.signing.deleteKey())
    closePanel()
  }
  const setSignExports = (on: boolean): void => {
    if (status) setStatus({ ...status, signExports: on })
    void window.api.signing
      .setSignExports(on)
      .then(setStatus)
      .catch(() => status && setStatus({ ...status, signExports: !on }))
  }
  const copyFingerprint = (fingerprint: string): void => {
    void navigator.clipboard.writeText(fingerprint).then(confirm, () => setNote('Could not copy the fingerprint'))
  }

  const passwordShort = password.length > 0 && password.length < MIN_PASSWORD
  const passwordsDiffer = password2.length > 0 && password !== password2
  return (
    <div className="bs-signing" data-settings-row="signing">
      <p className="bs-settings-note">{SIGNING_INTRO}</p>
      {status === null && <p className="bs-settings-note">Reading the signing key…</p>}
      {status !== null && !status.available && (
        <p className="bs-settings-note" role="status" data-signing-unavailable="">
          {SIGNING_UNAVAILABLE}
        </p>
      )}
      {status?.available && !status.key && panel.kind !== 'import' && (
        <div className="bs-signing-create" data-signing-create="">
          <label className="bs-signing-field">
            <span>Name</span>
            <input type="text" value={name} onChange={(event) => setName(event.target.value)} aria-required="true" />
          </label>
          <label className="bs-signing-field">
            <span>ORCID iD (optional)</span>
            <input type="text" value={orcid} placeholder="0000-0000-0000-0000" spellCheck={false} onChange={(event) => setOrcid(event.target.value)} aria-invalid={orcidBad} aria-describedby={orcidBad ? 'bs-signing-orcid-error' : undefined} />
          </label>
          {orcidBad && (
            <p className="bs-signing-error" id="bs-signing-orcid-error" data-orcid-error="">
              {ORCID_INVALID_TEXT}
            </p>
          )}
          <div className="bs-settings-tutorial">
            <button type="button" className="bs-btn bs-settings-close" disabled={busy || name.trim() === '' || orcidBad} onClick={() => void create()}>
              Create signing key
            </button>
            <button type="button" className="bs-btn bs-settings-close" disabled={busy} onClick={() => void pickBackup()}>
              Import key backup
            </button>
          </div>
        </div>
      )}
      {status?.available && panel.kind === 'import' && (
        <div className="bs-settings-confirm bs-signing-panel" role="alertdialog" aria-label="Import key backup" data-signing-panel="import">
          <p className="bs-settings-note">
            {panel.fileName}: the key of {panel.name}, {panel.fingerprint}. Type the backup&apos;s password.
          </p>
          <label className="bs-signing-field">
            <span>Password</span>
            <input type="password" value={password} autoFocus onChange={(event) => setPassword(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && password !== '' && void importBackup()} />
          </label>
          {panelError && <p className="bs-signing-error" role="alert">{panelError}</p>}
          <div className="bs-settings-tutorial">
            <button type="button" className="bs-btn bs-settings-close" onClick={closePanel}>
              Cancel
            </button>
            <button type="button" className="bs-btn bs-btn--primary bs-settings-close" disabled={busy || password === ''} onClick={() => void importBackup()}>
              Import
            </button>
          </div>
        </div>
      )}
      {status?.available && status.key && (
        <div className="bs-signing-key" data-signing-key="">
          <dl className="bs-signing-facts">
            <dt>Name</dt>
            <dd>{status.key.name}</dd>
            <dt>ORCID iD</dt>
            <dd>{status.key.orcid ? `${status.key.orcid} (stated, not checked)` : 'None'}</dd>
            <dt>Fingerprint</dt>
            <dd className="bs-signing-fingerprint-row">
              <code className="bs-signing-fingerprint" data-signing-fingerprint="">
                {status.key.fingerprint}
              </code>
              <button type="button" className="bs-btn bs-settings-close" onClick={() => copyFingerprint(status.key?.fingerprint ?? '')}>
                <CopiedLabel copied={copied} label="Copy" />
              </button>
            </dd>
          </dl>
          <label className="bs-settings-check">
            <input type="checkbox" checked={status.signExports} onChange={(event) => setSignExports(event.target.checked)} />
            <span>Sign everything I export</span>
          </label>
          <p className="bs-settings-note">Saved PNG and SVG figures carry the signature inside the file; a TIFF or PDF gets a .signature.json file beside it; the passport folder gets a signature.json.</p>
          {panel.kind === 'none' && (
            <div className="bs-settings-tutorial">
              <button type="button" className="bs-btn bs-settings-close" onClick={() => void exportPublic()}>
                Export public key
              </button>
              <button type="button" className="bs-btn bs-settings-close" onClick={() => openPanel({ kind: 'backup' })}>
                Export key backup
              </button>
              <button type="button" className="bs-btn bs-settings-close" onClick={() => openPanel({ kind: 'delete' })}>
                Delete signing key
              </button>
            </div>
          )}
          {panel.kind === 'backup' && (
            <div className="bs-settings-confirm bs-signing-panel" role="alertdialog" aria-label="Export key backup" data-signing-panel="backup">
              <p className="bs-settings-note">The backup holds your private key, locked with this password (at least {MIN_PASSWORD} characters). Without the password it cannot be opened.</p>
              <label className="bs-signing-field">
                <span>Password</span>
                <input type="password" value={password} autoFocus onChange={(event) => setPassword(event.target.value)} />
              </label>
              <label className="bs-signing-field">
                <span>Password again</span>
                <input type="password" value={password2} onChange={(event) => setPassword2(event.target.value)} />
              </label>
              {passwordShort && <p className="bs-signing-error">The password needs at least {MIN_PASSWORD} characters</p>}
              {passwordsDiffer && <p className="bs-signing-error">The two passwords are not the same</p>}
              {panelError && <p className="bs-signing-error" role="alert">{panelError}</p>}
              <div className="bs-settings-tutorial">
                <button type="button" className="bs-btn bs-settings-close" onClick={closePanel}>
                  Cancel
                </button>
                <button type="button" className="bs-btn bs-btn--primary bs-settings-close" disabled={busy || password.length < MIN_PASSWORD || password !== password2} onClick={() => void exportBackup()}>
                  Export
                </button>
              </div>
            </div>
          )}
          {panel.kind === 'delete' && (
            <div className="bs-settings-confirm bs-signing-panel" role="alertdialog" aria-label="Delete signing key" data-signing-panel="delete">
              <p className="bs-settings-note">{DELETE_KEY_CONFIRM}</p>
              <div className="bs-settings-tutorial">
                <button type="button" className="bs-btn bs-settings-close" onClick={closePanel}>
                  Cancel
                </button>
                <button type="button" className="bs-btn bs-btn--danger bs-settings-close" onClick={() => void deleteKey()}>
                  Delete
                </button>
              </div>
            </div>
          )}
        </div>
      )}
      {note && (
        <p className="bs-settings-note" role="status" data-signing-note="">
          {note}
        </p>
      )}
    </div>
  )
}

export default SigningSettings
