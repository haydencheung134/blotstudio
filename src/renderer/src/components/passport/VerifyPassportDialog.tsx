import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { verifyReportText, type PassportVerifyResult, type VerifyRow } from '../../../../shared/passport/verifyTypes'
import { showToast } from '../../state/toast'
import { CopiedLabel, useCopied } from '../common/CopiedLabel'
import { noteTutorialVerifyShown } from '../../state/tutorial'
import '../transfer/PasteEditsDialog.css'
import './VerifyPassportDialog.css'
import { userErrorText } from '../../../../shared/userErrorText'
import type { SignatureCheckResult } from '../../../../shared/openblot/signatureTypes'
import SignatureResult from './SignatureResult'

// Prompt 165 (spec 10B FP-10) - `Verify passport` (Settings > Export, rendered once at the top of the app by VerifyPassportHost, and the figure's `Export Figure ▾` menu). The picker opens first; the result window shows
// one summary line, the file rows, the figure row and one row per panel. Read-only: nothing is written anywhere. The dialog shell is the paste dialog's.
function Row({ row }: { row: VerifyRow }): JSX.Element {
  return (
    <li className={`bs-verify-row bs-verify-row--${row.status}`}>
      <span className="bs-verify-row-title">{row.title}</span>
      <span className="bs-verify-row-status">{row.statusText}</span>
      {row.details.length > 0 && (
        <ul className="bs-verify-row-details">
          {row.details.map((d, i) => (
            <li key={i}>{d}</li>
          ))}
        </ul>
      )}
    </li>
  )
}

function VerifyPassportDialog({ onClose }: { onClose: () => void }): JSX.Element | null {
  const [filePath, setFilePath] = useState<string | null>(null)
  const { copied, confirm } = useCopied() // MOT-5 (Prompt 280): `Copy report` says `Copied`; the `Passport check copied` toast is dropped
  const [result, setResult] = useState<PassportVerifyResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [errorSignature, setErrorSignature] = useState<SignatureCheckResult | null>(null) // OB-S6: a signed file with no passport of its own (a PDF)
  const [checking, setChecking] = useState(false)
  const startedRef = useRef(false)
  const dialogRef = useRef<HTMLDivElement>(null)

  const check = useCallback(async (p: string): Promise<void> => {
    setChecking(true)
    setError(null)
    setErrorSignature(null)
    try {
      const outcome = await window.api.passport.verify(p)
      if (outcome.ok) setResult(outcome.result)
      else {
        setResult(null)
        setError(outcome.reason)
        setErrorSignature(outcome.signature ?? null)
      }
      if (outcome.ok) noteTutorialVerifyShown() // TU-7: the verify step counts a shown result
    } catch (e) {
      setResult(null)
      setError(userErrorText(e) ?? String(e))
    } finally {
      setChecking(false)
    }
  }, [])

  useEffect(() => {
    if (startedRef.current) return
    startedRef.current = true
    void (async () => {
      const picked = await window.api.passport.pickVerifyInput()
      if (!picked) {
        onClose()
        return
      }
      setFilePath(picked)
      await check(picked)
    })()
  }, [check, onClose])

  useEffect(() => {
    if (filePath) dialogRef.current?.focus()
  }, [filePath])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      onClose()
    }
  }

  const copyReport = (): void => {
    if (!result) return
    void navigator.clipboard.writeText(verifyReportText(result)).then(
      confirm,
      () => showToast('Could not copy the report', 'error')
    )
  }

  if (!filePath) return null
  const summaryClass = result ? (result.differences === 0 ? 'bs-verify-summary bs-verify-summary--ok' : 'bs-verify-summary bs-verify-summary--diff') : 'bs-verify-summary'
  return (
    <div className="bs-modal-overlay" data-tutorial="verify-dialog" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="bs-paste-edits bs-verify" role="dialog" aria-modal="true" aria-labelledby="bs-verify-title" ref={dialogRef} tabIndex={-1} onKeyDown={onKeyDown}>
        <h2 id="bs-verify-title" className="bs-paste-edits-title">
          Verify passport{result ? `: ${result.figureName}` : ''}
        </h2>
        {checking && !result && <p className="bs-paste-edits-note" role="status">Checking…</p>}
        {errorSignature && <SignatureResult result={errorSignature} />}
        {error && <p className="bs-paste-edits-note bs-paste-edits-note--warn" role="alert">{error}</p>}
        {result && (
          <>
            <p className={summaryClass} role="status">{checking ? 'Checking…' : result.summary}</p>
            <p className="bs-paste-edits-note">
              {result.inputName} · passport {result.passportId.slice(0, 8)} · checked {result.checkedAt.slice(0, 19).replace('T', ' ')}
            </p>
            {result.signature && (
              <>
                <h3 className="bs-verify-heading">Signature</h3>
                <SignatureResult result={result.signature} />
              </>
            )}
            <h3 className="bs-verify-heading">Files</h3>
            <ul className="bs-verify-rows">{result.files.map((r) => <Row key={r.key} row={r} />)}</ul>
            <h3 className="bs-verify-heading">Figure</h3>
            <ul className="bs-verify-rows"><Row row={result.figure} /></ul>
            {/* OB-D4 (Prompt 300): an Open Blot package has file rows only (its panels are checked by its viewer) */}
            {result.panels.length > 0 && (
              <>
                <h3 className="bs-verify-heading">Panels</h3>
                <ul className="bs-verify-rows">{result.panels.map((r) => <Row key={r.key} row={r} />)}</ul>
              </>
            )}
          </>
        )}
        <div className="bs-paste-edits-actions">
          <button type="button" className="bs-btn bs-paste-edits-btn" onClick={() => void check(filePath)} disabled={checking}>
            Check again
          </button>
          <button type="button" className="bs-btn bs-paste-edits-btn" onClick={copyReport} disabled={!result}>
            <CopiedLabel copied={copied} label="Copy report" />
          </button>
          <button type="button" className="bs-btn bs-btn--primary bs-paste-edits-btn bs-paste-edits-btn--primary" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  )
}

export default VerifyPassportDialog
