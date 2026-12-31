import { useEffect, useState } from 'react'
import { ORCID_INVALID_TEXT, isValidOrcid } from '../../../../shared/openblot/signatureTypes'
import type { SigningStatus } from '../../../../shared/openblot/signingApi'
import { CopiedLabel, useCopied } from '../common/CopiedLabel'
import { failureMessage } from '../../../../shared/userErrorText'
import { SettingsGroup, SettingsNote, SettingsRow, SwitchRow } from './settingsControls'
import './SigningSettings.css'

// Wave 296 OB-S3 (Prompt 298), in the rows of mock-up 2 (Prompt 343) - Settings > Signing. No key: Name, ORCID iD, `Create signing key`, `Import key backup`. A key: who it says it
// is, its fingerprint (monospace, `Copy`), `Sign everything I export`, `Export public key`, `Export key backup`, `Delete signing key`. Each question (a password, the
// delete) is an inline dialog of the Settings page with one primary button. No safeStorage: the page says so and offers no button.
export const SIGNING_INTRO = 'A signature shows that a file has not changed since you exported it. It does not prove who you are.'
export const FINGERPRINT_NOTE = 'Put it where people know it is yours, such as your lab page or ORCID profile.'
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
    <SettingsGroup name="signing">
      {status === null && <SettingsNote>Reading the signing key…</SettingsNote>}
      {status !== null && !status.available && (
        <>
          <SettingsRow label="Sign what you export" note={SIGNING_INTRO} off />
          <SettingsNote role="status" data-signing-unavailable="">
            {SIGNING_UNAVAILABLE}
          </SettingsNote>
        </>
      )}
      {status?.available && !status.key && panel.kind !== 'import' && (
        <>
          <SettingsRow name="signing-create" label="Create a signing key" note={SIGNING_INTRO} />
          <SettingsRow label="Name">
            <input type="text" className="bs-settings-input" aria-label="Name" aria-required="true" placeholder="As on your papers" value={name} onChange={(event) => setName(event.target.value)} />
          </SettingsRow>
          <SettingsRow
            label="ORCID iD"
            note={
              orcidBad ? (
                <span className="bs-signing-error" id="bs-signing-orcid-error" role="alert" data-orcid-error="">
                  {ORCID_INVALID_TEXT}
                </span>
              ) : (
                'Optional'
              )
            }
          >
            <input type="text" className="bs-settings-input" aria-label="ORCID iD" placeholder="0000-0000-0000-0000" spellCheck={false} value={orcid} onChange={(event) => setOrcid(event.target.value)} aria-invalid={orcidBad} aria-describedby={orcidBad ? 'bs-signing-orcid-error' : undefined} />
          </SettingsRow>
          <SettingsRow>
            <button type="button" className="bs-btn" disabled={busy} onClick={() => void pickBackup()}>
              Import key backup
            </button>
            <button type="button" className="bs-btn" disabled={busy || name.trim() === '' || orcidBad} onClick={() => void create()}>
              Create signing key
            </button>
          </SettingsRow>
        </>
      )}
      {status?.available && panel.kind === 'import' && (
        <div className="bs-settings-question" role="alertdialog" aria-label="Import key backup" data-signing-panel="import">
          <p className="bs-settings-question-text">
            {panel.fileName}: the key of {panel.name}, {panel.fingerprint}. Type the backup&apos;s password.
          </p>
          <PasswordField label="Password" value={password} first onChange={setPassword} onEnter={() => password !== '' && void importBackup()} />
          {panelError && <p className="bs-signing-error" role="alert">{panelError}</p>}
          <div className="bs-settings-question-buttons">
            <button type="button" className="bs-btn" onClick={closePanel}>
              Cancel
            </button>
            <button type="button" className="bs-btn bs-btn--primary" disabled={busy || password === ''} onClick={() => void importBackup()}>
              Import
            </button>
          </div>
        </div>
      )}
      {status?.available && status.key && (
        <>
          <SwitchRow
            name="sign-exports"
            label="Sign everything I export"
            note="PNG and SVG figures carry the signature inside the file; a TIFF or PDF gets a .signature.json file beside it; the passport folder gets a signature.json."
            checked={status.signExports}
            onChange={setSignExports}
          />
          <SettingsRow label="Name">
            <span className="bs-signing-fact">{status.key.name}</span>
          </SettingsRow>
          <SettingsRow label="ORCID iD">
            <span className="bs-signing-fact">{status.key.orcid ? `${status.key.orcid} (stated, not checked)` : 'None'}</span>
          </SettingsRow>
          <SettingsRow label="Fingerprint" note={FINGERPRINT_NOTE} wide>
            <code className="bs-signing-fingerprint" data-signing-fingerprint="">
              {status.key.fingerprint}
            </code>
            <button type="button" className="bs-btn" onClick={() => copyFingerprint(status.key?.fingerprint ?? '')}>
              <CopiedLabel copied={copied} label="Copy" />
            </button>
          </SettingsRow>
          <SettingsRow label="Public key" note="A file others can check your signatures with.">
            <button type="button" className="bs-btn" onClick={() => void exportPublic()}>
              Export public key
            </button>
          </SettingsRow>
          {panel.kind === 'backup' ? (
            <div className="bs-settings-question" role="alertdialog" aria-label="Export key backup" data-signing-panel="backup">
              <p className="bs-settings-question-text">The backup holds your private key, locked with this password (at least {MIN_PASSWORD} characters). Without the password it cannot be opened.</p>
              <PasswordField label="Password" value={password} first onChange={setPassword} />
              <PasswordField label="Password again" value={password2} onChange={setPassword2} />
              {passwordShort && <p className="bs-signing-error">The password needs at least {MIN_PASSWORD} characters</p>}
              {passwordsDiffer && <p className="bs-signing-error">The two passwords are not the same</p>}
              {panelError && <p className="bs-signing-error" role="alert">{panelError}</p>}
              <div className="bs-settings-question-buttons">
                <button type="button" className="bs-btn" onClick={closePanel}>
                  Cancel
                </button>
                <button type="button" className="bs-btn bs-btn--primary" disabled={busy || password.length < MIN_PASSWORD || password !== password2} onClick={() => void exportBackup()}>
                  Export
                </button>
              </div>
            </div>
          ) : (
            <SettingsRow label="Key backup" note="Your private key in a file, locked with a password.">
              <button type="button" className="bs-btn" onClick={() => openPanel({ kind: 'backup' })}>
                Export key backup
              </button>
            </SettingsRow>
          )}
          {panel.kind === 'delete' ? (
            <div className="bs-settings-question" role="alertdialog" aria-label="Delete signing key" data-signing-panel="delete">
              <p className="bs-settings-question-text">{DELETE_KEY_CONFIRM}</p>
              <div className="bs-settings-question-buttons">
                <button type="button" className="bs-btn" onClick={closePanel}>
                  Cancel
                </button>
                <button type="button" className="bs-btn bs-btn--danger" onClick={() => void deleteKey()}>
                  Delete
                </button>
              </div>
            </div>
          ) : (
            <SettingsRow label="Delete the key" note="Files you signed stay signed.">
              <button type="button" className="bs-btn" onClick={() => openPanel({ kind: 'delete' })}>
                Delete signing key
              </button>
            </SettingsRow>
          )}
        </>
      )}
      {note && (
        <SettingsNote role="status" data-signing-note="">
          {note}
        </SettingsNote>
      )}
    </SettingsGroup>
  )
}

function PasswordField({ label, value, first, onChange, onEnter }: { label: string; value: string; first?: boolean; onChange: (value: string) => void; onEnter?: () => void }): JSX.Element {
  return (
    <label className="bs-signing-field">
      <span>{label}</span>
      <input type="password" className="bs-settings-input" value={value} autoFocus={first} aria-label={label} onChange={(event) => onChange(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && onEnter?.()} />
    </label>
  )
}

export default SigningSettings
