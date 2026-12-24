// Wave 296 OB-S (Prompt 298) - the Open Blot signature: the envelope (OB-S4), the subjects of signed single files (OB-S5), the signer fingerprint (OB-S2), the ORCID iD
// checksum (ISO 7064 11,2) and the verify words (OB-S6). Pure TS (no Node, no DOM): main, the renderer and the browser pages (P299) share these names and texts.
// What is signed: the UTF-8 bytes of JCS(statement) (./jcs.ts), with Ed25519; `signature` is base64url of the 64 signature bytes.

import { sha256Bytes, toHex } from './sha256'

export const SIGNATURE_FORMAT = 'openblot-signature'
export const SIGNATURE_VERSION = '1'
export const SIGNATURE_ALGORITHM = 'Ed25519'
export const SIGNATURE_CANONICALIZATION = 'JCS (RFC 8785)'

// where a signature lives
export const PACKAGE_SIGNATURE_PATH = 'signature/signature.json' // OB-S4, inside an .openblot.zip
export const FOLDER_SIGNATURE_NAME = 'signature.json' // OB-S5, inside a passport folder (library copy and Get Figure Passport)
export const PNG_SIGNATURE_KEYWORD = 'OpenBlot-Signature' // OB-S5: an uncompressed iTXt chunk just before IEND
export const SVG_SIGNATURE_METADATA_ID = 'openblot-signature' // OB-S5: <metadata id="openblot-signature"><![CDATA[...]]></metadata>
export const SIDECAR_SIGNATURE_SUFFIX = '.signature.json' // OB-S5: `<file name>.signature.json` beside a TIFF / PDF
export const sidecarNameOf = (fileName: string): string => `${fileName}${SIDECAR_SIGNATURE_SUFFIX}`

export interface SignerIdentity {
  name: string
  orcid: string | null // stated by the signer, never checked against ORCID
  publicKey: string // base64url of the 32-byte raw Ed25519 public key
  fingerprint: string // OB-S2
}

export interface SignedFileEntry {
  path: string // `/`-separated, relative to the package / folder root
  sizeBytes: number
  sha256: string // hex, lower case
}

export type SignatureSubject =
  | { kind: 'openblot-package'; openblotJsonSha256: string }
  | { kind: 'passport-folder'; passportJsonSha256: string }
  | { kind: 'png' | 'svg'; sha256: string; passportId: string | null } // sha256 of the file with the signature chunk / element removed
  | { kind: 'file'; sha256: string } // a sidecar: sha256 of the whole file

export interface SignatureStatement {
  packageId?: string // openblot-package
  passportId?: string // passport-folder
  signedAt: string // the signer's clock, ISO 8601 UTC
  signer: SignerIdentity
  subject: SignatureSubject
  files?: SignedFileEntry[] // openblot-package and passport-folder: every file except the signature itself
}

export interface SignatureEnvelope {
  format: typeof SIGNATURE_FORMAT
  version: typeof SIGNATURE_VERSION
  algorithm: typeof SIGNATURE_ALGORITHM
  canonicalization: typeof SIGNATURE_CANONICALIZATION
  statement: SignatureStatement
  signature: string // base64url
}

export const envelopeOf = (statement: SignatureStatement, signature: string): SignatureEnvelope => ({
  format: SIGNATURE_FORMAT,
  version: SIGNATURE_VERSION,
  algorithm: SIGNATURE_ALGORITHM,
  canonicalization: SIGNATURE_CANONICALIZATION,
  statement,
  signature
})

export const envelopeText = (envelope: SignatureEnvelope): string => JSON.stringify(envelope, null, 2) + '\n'

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

// The envelope when the text is one this version reads (format, version, algorithm, canonicalization, a statement with a signer and a subject); null otherwise
// (`Signature format not recognised`).
export function parseEnvelope(text: string): SignatureEnvelope | null {
  let v: unknown
  try {
    v = JSON.parse(text)
  } catch {
    return null
  }
  if (!isRecord(v) || v.format !== SIGNATURE_FORMAT || v.version !== SIGNATURE_VERSION || v.algorithm !== SIGNATURE_ALGORITHM || v.canonicalization !== SIGNATURE_CANONICALIZATION) return null
  if (typeof v.signature !== 'string' || !isRecord(v.statement)) return null
  const s = v.statement
  if (typeof s.signedAt !== 'string' || !isRecord(s.signer) || !isRecord(s.subject) || typeof s.subject.kind !== 'string') return null
  if (typeof s.signer.name !== 'string' || typeof s.signer.publicKey !== 'string' || typeof s.signer.fingerprint !== 'string') return null
  if (s.files !== undefined && !(Array.isArray(s.files) && s.files.every((f) => isRecord(f) && typeof f.path === 'string' && typeof f.sha256 === 'string' && typeof f.sizeBytes === 'number'))) return null
  return v as unknown as SignatureEnvelope
}

// ---------------------------------------------------------------- OB-S2 fingerprint
// `SHA256:` + the first 16 bytes of SHA-256 of the 32-byte raw public key, hex, in groups of 4: `SHA256:3f2a 9c01 ...` (8 groups)
export function fingerprintOf(publicKeyRaw32: Uint8Array): string {
  if (publicKeyRaw32.length !== 32) throw new Error('An Ed25519 public key has 32 bytes')
  const hex = toHex(sha256Bytes(publicKeyRaw32).subarray(0, 16))
  return 'SHA256:' + (hex.match(/.{4}/g) ?? []).join(' ')
}

// `Compare with a fingerprint you trust`: spaces, case and the `SHA256:` prefix do not matter
const fingerprintCore = (text: string): string => text.trim().replace(/^sha256:/i, '').replace(/\s+/g, '').toLowerCase()
export const SAME_KEY = 'Same key'
export const DIFFERENT_KEY = 'Different key'
export function compareFingerprint(trusted: string, actual: string): typeof SAME_KEY | typeof DIFFERENT_KEY {
  const t = fingerprintCore(trusted)
  return t !== '' && t === fingerprintCore(actual) ? SAME_KEY : DIFFERENT_KEY
}

// ---------------------------------------------------------------- OB-S2 ORCID iD (ISO 7064 11,2)
export const ORCID_INVALID_TEXT = 'Not a valid ORCID iD'

// `0000-0002-1825-0097` from the iD itself or its https://orcid.org/ URL (spaces allowed around it); null when the form or the check digit is wrong
export function normalizeOrcid(text: string): string | null {
  const s = text.trim().replace(/^https?:\/\/(www\.)?orcid\.org\//i, '')
  const m = /^(\d{4})-?(\d{4})-?(\d{4})-?(\d{3}[\dXx])$/.exec(s)
  if (!m) return null
  const digits = (m[1] + m[2] + m[3] + m[4]).toUpperCase()
  let total = 0
  for (let i = 0; i < 15; i++) total = (total + Number(digits[i])) * 2
  const result = (12 - (total % 11)) % 11
  const check = result === 10 ? 'X' : String(result)
  return check === digits[15] ? `${digits.slice(0, 4)}-${digits.slice(4, 8)}-${digits.slice(8, 12)}-${digits.slice(12)}` : null
}
export const isValidOrcid = (text: string): boolean => normalizeOrcid(text) !== null

// ---------------------------------------------------------------- OB-S6 verify results (the same words in the app, the verifier page and the viewer)
export type SignatureStatus = 'valid' | 'changed' | 'mismatch' | 'not-signed' | 'unrecognised'

export const SIGNED_UNCHANGED_TEXT = 'Signed, unchanged since signing'
export const SIGNATURE_MISMATCH_TEXT = 'Signature does not match'
export const NOT_SIGNED_TEXT = 'Not signed'
export const SIGNATURE_UNRECOGNISED_TEXT = 'Signature format not recognised'
export const changedAfterSigningText = (n: number): string => `Changed after signing: ${n} file(s)`
export const COMPARE_FINGERPRINT_LABEL = 'Compare with a fingerprint you trust'

// success / danger / neutral: how the status is shown
export const signatureTone = (status: SignatureStatus): 'success' | 'danger' | 'neutral' => (status === 'valid' ? 'success' : status === 'changed' || status === 'mismatch' ? 'danger' : 'neutral')

// `Signed by <name> (ORCID <id>, stated, not checked) with key <fingerprint> on <signedAt> (the signer's clock)`; without an ORCID iD the bracket is left out (P298 DEFAULT)
export function signerLine(signer: Pick<SignerIdentity, 'name' | 'orcid' | 'fingerprint'>, signedAt: string): string {
  const orcid = signer.orcid ? ` (ORCID ${signer.orcid}, stated, not checked)` : ''
  return `Signed by ${signer.name}${orcid} with key ${signer.fingerprint} on ${signedAt} (the signer's clock)`
}

export interface SignatureCheckResult {
  status: SignatureStatus
  text: string // the OB-S6 headline
  signer: SignerIdentity | null // as stated in the signature (null when not signed / not recognised)
  signedAt: string | null
  signerLine: string | null
  subjectKind: SignatureSubject['kind'] | null
  changedFiles: string[] // `Changed after signing`: the paths (or the file name) that differ, are missing or were added
}

export function signatureResult(status: SignatureStatus, envelope: SignatureEnvelope | null, changedFiles: string[] = []): SignatureCheckResult {
  const text =
    status === 'valid' ? SIGNED_UNCHANGED_TEXT : status === 'changed' ? changedAfterSigningText(changedFiles.length) : status === 'mismatch' ? SIGNATURE_MISMATCH_TEXT : status === 'not-signed' ? NOT_SIGNED_TEXT : SIGNATURE_UNRECOGNISED_TEXT
  const statement = status === 'not-signed' || status === 'unrecognised' ? null : (envelope?.statement ?? null)
  return {
    status,
    text,
    signer: statement?.signer ?? null,
    signedAt: statement?.signedAt ?? null,
    signerLine: statement ? signerLine(statement.signer, statement.signedAt) : null,
    subjectKind: statement?.subject.kind ?? null,
    changedFiles
  }
}

// The paths whose recorded size / hash differ from what is there now (`now` = null: missing), plus the files that are there but were not signed (`extra`).
export function changedFilesOf(recorded: readonly SignedFileEntry[], now: (path: string) => { sizeBytes: number; sha256: string } | null, extra: readonly string[] = []): string[] {
  const out: string[] = []
  for (const f of recorded) {
    const n = now(f.path)
    if (!n || n.sizeBytes !== f.sizeBytes || n.sha256.toLowerCase() !== f.sha256.toLowerCase()) out.push(f.path)
  }
  const listed = new Set(recorded.map((f) => f.path))
  for (const p of extra) if (!listed.has(p)) out.push(p)
  return out
}
