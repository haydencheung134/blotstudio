// Prompt 191 (AB-3) - the ranking of antibody suggestions, pure. Inputs: this library's earlier entries (one row per distinct antibody / product code / supplier with its use count,
// the newest use time and the dilution of that newest use) and the user's catalogue. Output: up to 5 rows, the library's own first (most used first), then catalogue matches.
import { ANTIBODY_SUGGESTION_LIMIT, type AntibodyField, type AntibodySuggestion, type CatalogueEntry } from './antibodyTypes'

export interface LibraryAntibodyRow {
  antibody: string
  productCode: string
  supplier: string
  dilution: string // the one used the last time this antibody / code / supplier was written
  count: number
  lastAt: string
}

export const ANTIBODY_LIBRARY_ROW_LIMIT = 400

// a match rank for one value against the typed text: 0 = starts with it, 1 = a word of it starts with it, 2 = contains it, -1 = no match
export function matchRank(value: string, text: string): number {
  const v = value.toLowerCase()
  const t = text.toLowerCase()
  if (t === '') return -1
  if (v.startsWith(t)) return 0
  if (new RegExp(`(^|[\\s\\-_/.(])${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(v)) return 1
  return v.includes(t) ? 2 : -1
}

const keyOf = (a: string, c: string): string => `${a.toLowerCase()}\u0001${c.toLowerCase()}`

export function suggestAntibodies(args: {
  field: AntibodyField
  text: string
  antibody: string // what the antibody field holds now (a dilution suggestion prefers the dilutions used with it)
  library: readonly LibraryAntibodyRow[]
  catalogue: readonly CatalogueEntry[]
  limit?: number
}): AntibodySuggestion[] {
  const { field, library, catalogue } = args
  const text = args.text.trim()
  const limit = args.limit ?? ANTIBODY_SUGGESTION_LIMIT
  if (text === '') return []

  if (field === 'dilution') {
    // distinct dilutions used in this library, the ones used with the same antibody first, then most used
    const sameAntibody = args.antibody.trim().toLowerCase()
    const byValue = new Map<string, { count: number; lastAt: string; withSame: boolean }>()
    for (const r of library) {
      if (r.dilution === '') continue
      const cur = byValue.get(r.dilution) ?? { count: 0, lastAt: '', withSame: false }
      cur.count += r.count
      if (r.lastAt > cur.lastAt) cur.lastAt = r.lastAt
      if (sameAntibody !== '' && r.antibody.toLowerCase() === sameAntibody) cur.withSame = true
      byValue.set(r.dilution, cur)
    }
    return [...byValue.entries()]
      .map(([value, info]) => ({ value, info, rank: matchRank(value, text) }))
      .filter((e) => e.rank >= 0)
      .sort((a, b) => Number(b.info.withSame) - Number(a.info.withSame) || a.rank - b.rank || b.info.count - a.info.count || (a.info.lastAt < b.info.lastAt ? 1 : -1) || a.value.localeCompare(b.value))
      .slice(0, limit)
      .map((e): AntibodySuggestion => ({ antibody: '', productCode: '', supplier: '', dilution: e.value, source: 'library' }))
  }

  const valueOf = (e: { antibody: string; productCode: string }): string => (field === 'antibody' ? e.antibody : e.productCode)
  const out: AntibodySuggestion[] = []
  const seen = new Set<string>()
  // one row per antibody / code / supplier: the uses add up, the dilution is that of the newest use
  const folded = new Map<string, LibraryAntibodyRow>()
  for (const r of library) {
    if (r.antibody === '' && r.productCode === '') continue // a dilution-only record has nothing to offer here
    const key = `${keyOf(r.antibody, r.productCode)}\u0001${r.supplier.toLowerCase()}`
    const cur = folded.get(key)
    if (!cur) folded.set(key, { ...r })
    else {
      cur.count += r.count
      if (r.lastAt > cur.lastAt && r.dilution !== '') cur.dilution = r.dilution
      if (r.lastAt > cur.lastAt) cur.lastAt = r.lastAt
      else if (cur.dilution === '' && r.dilution !== '') cur.dilution = r.dilution
    }
  }
  const fromLibrary = [...folded.values()]
    .map((r) => ({ r, rank: matchRank(valueOf(r), text) }))
    .filter((e) => e.rank >= 0)
    .sort((a, b) => b.r.count - a.r.count || a.rank - b.rank || (a.r.lastAt < b.r.lastAt ? 1 : -1) || a.r.antibody.localeCompare(b.r.antibody))
  for (const { r } of fromLibrary) {
    const key = keyOf(r.antibody, r.productCode)
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ antibody: r.antibody, productCode: r.productCode, supplier: r.supplier, dilution: r.dilution, source: 'library' })
  }
  // the dilution "last used with that antibody" is also offered on a catalogue row for an antibody this library has used
  const lastDilutionOf = new Map<string, { dilution: string; at: string }>()
  for (const r of library) {
    if (r.dilution === '') continue
    const k = r.antibody.toLowerCase()
    const cur = lastDilutionOf.get(k)
    if (!cur || r.lastAt > cur.at) lastDilutionOf.set(k, { dilution: r.dilution, at: r.lastAt })
  }
  const fromCatalogue = catalogue
    .map((e) => ({ e, rank: matchRank(valueOf(e), text) }))
    .filter((x) => x.rank >= 0)
    .sort((a, b) => a.rank - b.rank || valueOf(a.e).length - valueOf(b.e).length || a.e.antibody.localeCompare(b.e.antibody))
  for (const { e } of fromCatalogue) {
    const key = keyOf(e.antibody, e.productCode)
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ antibody: e.antibody, productCode: e.productCode, supplier: e.supplier, dilution: lastDilutionOf.get(e.antibody.toLowerCase())?.dilution ?? '', source: 'catalogue' })
  }
  return out.slice(0, limit)
}
