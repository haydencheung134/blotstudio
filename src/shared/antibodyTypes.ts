// Prompt 191 (spec AB-1..AB-6) - the antibody record of a crop: four optional text fields. A crop with none has no row (`crop_antibodies`, schema v32).
export interface AntibodyRecord {
  antibody: string // e.g. `anti-GAPDH`
  productCode: string // e.g. `sc-47724`
  dilution: string // free text, e.g. `1:5000`
  supplier: string
}

export const EMPTY_ANTIBODY: AntibodyRecord = { antibody: '', productCode: '', dilution: '', supplier: '' }

export type AntibodyField = 'antibody' | 'productCode' | 'dilution'

export function normaliseAntibody(r: Partial<AntibodyRecord>): AntibodyRecord {
  return { antibody: (r.antibody ?? '').trim(), productCode: (r.productCode ?? '').trim(), dilution: (r.dilution ?? '').trim(), supplier: (r.supplier ?? '').trim() }
}

export function isEmptyAntibody(r: AntibodyRecord | null | undefined): boolean {
  return !r || (r.antibody === '' && r.productCode === '' && r.dilution === '' && r.supplier === '')
}

// AB-2: the collapsed group's one line - `anti-GAPDH · sc-47724 · 1:5000`, or `Add antibody` when empty (the supplier is not in the line)
export function antibodySummary(r: AntibodyRecord | null | undefined): string {
  if (isEmptyAntibody(r)) return 'Add antibody'
  const parts = [r!.antibody, r!.productCode, r!.dilution].filter((p) => p !== '')
  return parts.length > 0 ? parts.join(' · ') : r!.supplier
}

// one line of the user's catalogue (AB-4)
export interface CatalogueEntry {
  antibody: string
  productCode: string
  supplier: string
}

// one suggestion row (AB-3). `dilution` is the one last used with that antibody in this library ('' for a catalogue row).
export interface AntibodySuggestion {
  antibody: string
  productCode: string
  supplier: string
  dilution: string
  source: 'library' | 'catalogue'
}

export const ANTIBODY_SUGGESTION_LIMIT = 5

export interface CatalogueImportResult {
  ok: boolean
  canceled?: boolean
  message?: string // one sentence, when refused
  count: number // entries in the catalogue after the call
  added?: number
}

export interface AntibodyCatalogueApi {
  status(): Promise<{ count: number }>
  importList(mode: 'add' | 'replace'): Promise<CatalogueImportResult>
  clear(): Promise<{ count: number }>
}

// AB-5: the passport report's line for a panel - `anti-GAPDH; product code sc-47724; dilution 1:5000; supplier Santa Cruz` (only the fields that are filled)
export function antibodyReportLine(r: AntibodyRecord): string {
  return [r.antibody, r.productCode && `product code ${r.productCode}`, r.dilution && `dilution ${r.dilution}`, r.supplier && `supplier ${r.supplier}`].filter((p): p is string => !!p).join('; ')
}
