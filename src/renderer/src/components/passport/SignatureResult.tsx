import { useState } from 'react'
import { COMPARE_FINGERPRINT_LABEL, compareFingerprint, signatureTone, type SignatureCheckResult } from '../../../../shared/openblot/signatureTypes'

// Wave 296 OB-S6 (Prompt 298) - a signature check as the Verify window shows it: the headline (success / danger / neutral), the signer line, the files changed after
// signing, and `Compare with a fingerprint you trust`. P300 shows a package's result with the same component.
function SignatureResult({ result }: { result: SignatureCheckResult }): JSX.Element {
  const [trusted, setTrusted] = useState('')
  const tone = signatureTone(result.status)
  const fingerprint = result.signer?.fingerprint ?? null
  return (
    <div className={`bs-verify-signature bs-verify-signature--${tone}`} data-signature-status={result.status}>
      <p className="bs-verify-signature-text">{result.text}</p>
      {result.signerLine && <p className="bs-verify-signature-signer">{result.signerLine}</p>}
      {result.changedFiles.length > 0 && (
        <ul className="bs-verify-signature-files">
          {result.changedFiles.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
      )}
      {fingerprint && (
        <div className="bs-verify-signature-compare">
          <label htmlFor="bs-verify-trusted-fingerprint">{COMPARE_FINGERPRINT_LABEL}</label>
          <input id="bs-verify-trusted-fingerprint" type="text" spellCheck={false} value={trusted} placeholder="SHA256:…" onChange={(event) => setTrusted(event.target.value)} />
          {trusted.trim() !== '' && (
            <span className="bs-verify-signature-answer" role="status" data-fingerprint-answer="">
              {compareFingerprint(trusted, fingerprint)}
            </span>
          )}
        </div>
      )}
    </div>
  )
}

export default SignatureResult
