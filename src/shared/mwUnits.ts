// Prompt 333 (spec Rev 348 LD-5) - the unit of a ladder and of an MW mark: protein `kDa`, DNA `bp`, RNA `nt`. A mark stores its number in that unit (DNA in bp, never kb).
// formatMwValue is the ONE rule every place shows a mark value with (canvas, ladder list, value bubble, figure labels, exports, reports, AI tool output); the Open Blot
// viewer is a self-contained page with its own copy of it (viewer.js `mwText`, compared with this one by verify-ladder-units-db).
export type MwUnit = 'kDa' | 'bp' | 'nt'
export const MW_UNITS: readonly MwUnit[] = ['kDa', 'bp', 'nt']

// a stored or received unit; anything else (an older library, share or package without it) is kDa
export function asMwUnit(value: unknown): MwUnit {
  return value === 'bp' || value === 'nt' ? value : 'kDa'
}

// `500 bp`, `1.5 kb`, `6000 nt`, `50 kDa`. `bareKda`: a kDa value as its number alone (canvas bubbles, the ladder's value list and figure labels, as before units existed).
export function formatMwValue(value: number, unit: MwUnit, options: { bareKda?: boolean } = {}): string {
  if (unit === 'nt') return `${value} nt`
  if (unit === 'bp') return value >= 1000 ? `${Math.round(value / 10) / 100} kb` : `${value} bp`
  return options.bareKda ? String(value) : `${value} kDa`
}

// A typed value: a number, optionally with a unit (`1.5 kb` = 1500 bp). Without one it is in `unit`. null = not a value.
export function parseMwValue(text: string, unit: MwUnit): { value: number; unit: MwUnit } | null {
  const m = /^(-?(?:\d+\.?\d*|\.\d+))\s*(kda|kb|bp|nt)?$/i.exec(text.trim())
  if (!m) return null
  const value = Number(m[1])
  if (!Number.isFinite(value)) return null
  const typed = m[2]?.toLowerCase()
  if (typed === 'kb') return { value: Number((value * 1000).toPrecision(12)), unit: 'bp' }
  return { value, unit: typed === undefined ? unit : typed === 'kda' ? 'kDa' : (typed as MwUnit) }
}

// LD-7: the unit of an image = that of its marks with a value (an empty mark has none yet); null = no such mark
export function mwUnitOfMarks(marks: ReadonlyArray<{ value_kda: number | null; value_unit: MwUnit }>): MwUnit | null {
  return marks.find((m) => m.value_kda !== null)?.value_unit ?? null
}
