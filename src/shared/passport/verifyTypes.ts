import type { SignatureCheckResult } from '../openblot/signatureTypes'

// Prompt 165 (spec 10B FP-10) - Verify Figure Passport: the result shape and the PURE text parts (summary line, `Copy report`). Main builds the rows
// (src/main/passport/verifyPassport.ts); the renderer only shows them.

// matches / differs / missing: a file check; changed: a library fact moved since the export; not-in-library: that id is not in the open library (only the
// file checks apply); not-checkable / info: stated, never counted as a difference.
// decoder-updated (IR-4, Prompt 239): the crop pixels differ only because the decoder that reads the SAME source file has a newer version; stated, not counted.
export type VerifyStatus = 'matches' | 'differs' | 'missing' | 'changed' | 'not-in-library' | 'not-checkable' | 'info' | 'decoder-updated'

export interface VerifyRow {
  key: string
  title: string // e.g. `Exported file blot.png`, `Source 01 blot.tif`, `P1 · blot.tif`
  status: VerifyStatus
  statusText: string // the plain words shown beside the title (`Matches`, `Differs`, `Source file replaced on 6 Dec 2026 after this export`...)
  details: string[] // one plain-words line each (`Min 120 -> 140`)
}

export interface PassportVerifyResult {
  passportId: string
  checkedAt: string // local ISO-8601 with offset
  inputName: string // the file / folder name the user picked (name only)
  figureName: string
  copy: 'sidecar' | 'embedded' // which copy was read
  summary: string
  differences: number
  filesOnly: boolean
  files: VerifyRow[]
  figure: VerifyRow
  panels: VerifyRow[]
  signature?: SignatureCheckResult // Wave 296 OB-S6 (Prompt 298): the file's / folder's signature (absent in results made before it)
}

// `signature` on a failure: a signed file that holds no passport of its own (a PDF, a sidecar's file) still shows its signature check
export type PassportVerifyOutcome = { ok: true; result: PassportVerifyResult } | { ok: false; reason: string; signature?: SignatureCheckResult; inputName?: string }

const COUNTED: ReadonlySet<VerifyStatus> = new Set(['differs', 'missing', 'changed'])
export const isDifference = (row: VerifyRow): boolean => COUNTED.has(row.status)

// Prompt 243 (IR-11): the offline verifier page's default file name (Settings > Export `Save offline verifier`; the package README names it)
export const OFFLINE_VERIFIER_FILE_NAME = 'BlotStudio passport verifier.html'

export const VERIFY_ALL_MATCH = 'Everything matches'
export const VERIFY_FILES_ONLY = 'Checked files only - figure not in this library'

export function verifySummary(rows: readonly VerifyRow[], filesOnly: boolean): { summary: string; differences: number } {
  const differences = rows.filter(isDifference).length
  const counted = differences === 0 ? VERIFY_ALL_MATCH : `${differences} ${differences === 1 ? 'difference' : 'differences'}`
  if (filesOnly) return { summary: differences === 0 ? VERIFY_FILES_ONLY : `${VERIFY_FILES_ONLY}; ${counted}`, differences }
  return { summary: counted, differences }
}

// OB-S6 in the report: the headline, the signer line, the changed files
export function signatureReportLines(s: SignatureCheckResult): string[] {
  return [`Signature: ${s.text}`, ...(s.signerLine ? [`  ${s.signerLine}`] : []), ...s.changedFiles.map((f) => `    - ${f}`)]
}

// `Copy report`: the result as plain text, with the passport id and the check time.
export function verifyReportText(r: PassportVerifyResult): string {
  const block = (heading: string, rows: readonly VerifyRow[]): string[] =>
    rows.length === 0 ? [] : ['', heading, ...rows.flatMap((row) => [`  ${row.title}: ${row.statusText}`, ...row.details.map((d) => `    - ${d}`)])]
  return [
    'BlotStudio - Figure Passport check',
    `Passport: ${r.passportId}`,
    `Figure: ${r.figureName}`,
    `Checked: ${r.checkedAt}`,
    `Read from: ${r.inputName} (${r.copy === 'sidecar' ? 'passport.json' : 'the copy embedded in the image'})`,
    ...(r.signature ? signatureReportLines(r.signature) : []),
    '',
    r.summary,
    ...block('Files', r.files),
    ...block('Figure', [r.figure]),
    ...block('Panels', r.panels)
  ].join('\n') + '\n'
}
