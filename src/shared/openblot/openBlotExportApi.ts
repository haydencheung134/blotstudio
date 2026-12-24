// Prompt 300 (spec Rev 337 OB-D1, OB-D2) - the in-app Open Blot export: the deposit dialog's fields, their parsing, and the IPC shapes (window.api.openblot).
// Pure: the renderer validates with the same functions main uses.
import { normalizeOrcid } from './signatureTypes'
import type { OpenBlotCreator, OpenBlotDeposit, OpenBlotLicence } from './openBlotTypes'
import type { ExportLayoutRecord } from '../passport/passportTypes'

export const EXPORT_PACKAGE_LABEL = 'Export Open Blot package' // OB-D1
export const EXPORT_INTERACTIVE_LABEL = 'Export interactive figure (HTML)' // OB-D1
export const DEPOSIT_DIALOG_TITLE = 'Export for a data repository' // OB-D2
export const DEPOSIT_LICENCES: readonly OpenBlotLicence[] = ['CC BY 4.0', 'CC0 1.0', 'All rights reserved']
export const DEFAULT_DEPOSIT_LICENCE: OpenBlotLicence = 'CC BY 4.0'
export const SIGN_PACKAGE_LABEL = 'Sign this package'
export const SIGN_NEEDS_KEY_TEXT = 'Create a signing key in Settings > Signing to sign'
export const WRITING_PACKAGE_TEXT = 'Writing the package…'
export const INTERACTIVE_SUFFIX = ' - interactive.html'

export const normalizeLicence = (value: unknown): OpenBlotLicence | null => (DEPOSIT_LICENCES.includes(value as OpenBlotLicence) ? (value as OpenBlotLicence) : null)

// the dialog's fields as the user typed them
export interface DepositForm {
  title: string
  creators: string // one per line, `Name; ORCID iD` (the iD optional)
  description: string
  licence: OpenBlotLicence
  keywords: string // comma separated
}

export interface DepositDefaults extends DepositForm {
  canSign: boolean // a signing key exists on this computer
  signerName: string | null
  fileName: string // `<figure name>.openblot.zip`
  interactiveFileName: string // `<figure name> - interactive.html`
}

// `Name; ORCID iD` per line. An iD may be the bare 16 digits (with or without hyphens) or the https://orcid.org/ URL. Errors are one plain line each.
export function parseCreators(text: string): { creators: OpenBlotCreator[]; errors: string[] } {
  const creators: OpenBlotCreator[] = []
  const errors: string[] = []
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim()
    if (!line) return
    const [namePart, ...rest] = line.split(';')
    const name = namePart.trim()
    const idText = rest.join(';').trim()
    if (!name) {
      errors.push(`Creators, line ${i + 1}: a name is needed before the semicolon`)
      return
    }
    let orcid: string | null = null
    if (idText) {
      orcid = normalizeOrcid(idText.replace(/^https?:\/\/(www\.)?orcid\.org\//i, ''))
      if (!orcid) {
        errors.push(`Creators, line ${i + 1}: "${idText}" is not a valid ORCID iD`)
        return
      }
    }
    creators.push({ name, orcid })
  })
  if (creators.length === 0 && errors.length === 0) errors.push('Creators: give at least one name')
  return { creators, errors }
}

export const creatorsText = (creators: readonly OpenBlotCreator[]): string => creators.map((c) => (c.orcid ? `${c.name}; ${c.orcid}` : c.name)).join('\n')

export function parseKeywords(text: string): string[] {
  const out: string[] = []
  for (const k of text.split(',').map((s) => s.trim()).filter(Boolean)) if (!out.some((o) => o.toLowerCase() === k.toLowerCase())) out.push(k)
  return out
}

// DEFAULT (prompt): proteins then antibody names, de-duplicated (case ignored), in figure order
export function defaultKeywords(proteins: readonly (string | null | undefined)[], antibodies: readonly (string | null | undefined)[]): string {
  return parseKeywords([...proteins, ...antibodies].filter((s): s is string => typeof s === 'string' && s.trim() !== '').map((s) => s.replace(/,/g, ' ')).join(', ')).join(', ')
}

// The deposit the package writer gets, or the errors in plain lines
export function depositOf(form: DepositForm): { deposit: OpenBlotDeposit | null; errors: string[] } {
  const { creators, errors } = parseCreators(form.creators)
  const title = form.title.trim()
  if (!title) errors.unshift('Title: give the package a title')
  const licence = normalizeLicence(form.licence)
  if (!licence) errors.push('Licence: choose one of the three')
  if (errors.length > 0 || !licence) return { deposit: null, errors }
  return { deposit: { title, creators, description: form.description.trim(), licence, keywords: parseKeywords(form.keywords) }, errors: [] }
}

// what the renderer drew (the same exporters as Save: a 3x white PNG with its layout, and the SVG)
export interface OpenBlotRenderPayload {
  jobId: string
  panelId: string
  png: ArrayBuffer
  pngLayout: ExportLayoutRecord
  svg: string
  failedCropCells: number
  sourceChangedSinceLock: boolean
}

export interface OpenBlotPackageRequest extends OpenBlotRenderPayload {
  filePath: string // a path this session's save dialog returned
  form: DepositForm
  sign: boolean
}

export interface OpenBlotInteractiveRequest extends OpenBlotRenderPayload {
  filePath: string
}

export type OpenBlotExportOutcome = { ok: true; filePath: string; fileName: string; sizeBytes: number; signed: boolean; warnings: string[] } | { ok: false; reason: string }

export interface OpenBlotApi {
  depositDefaults: (panelId: string) => Promise<DepositDefaults>
  pickPackagePath: (fileName: string) => Promise<string | null>
  writePackage: (request: OpenBlotPackageRequest) => Promise<OpenBlotExportOutcome>
  pickInteractivePath: (fileName: string) => Promise<string | null>
  writeInteractive: (request: OpenBlotInteractiveRequest) => Promise<OpenBlotExportOutcome>
  showFile: (filePath: string) => Promise<void>
}
