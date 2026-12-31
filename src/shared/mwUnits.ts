// Prompt 333 (spec Rev 348 LD-5), Prompt 335 (spec Rev 354 UN-1..UN-5) - the unit of a ladder and of an MW mark: protein `kDa`, DNA `kb` or `bp`, RNA `nt`.
// `kb` only says how the size is SHOWN: the stored number of a kb mark is in bp, like that of a bp mark, so changing an image between bp and kb changes no number.
// formatMwValue is the ONE rule every place shows a mark value with (canvas, ladder list, value bubble, figure labels, exports, reports, AI tool output); the Open Blot
// viewer is a self-contained page with its own copy of it (viewer.js `mwText`, compared with this one by verify-ladder-units-db).
export type MwUnit = 'kDa' | 'kb' | 'bp' | 'nt'
export const MW_UNITS: readonly MwUnit[] = ['kDa', 'kb', 'bp', 'nt']

// a stored or received unit; anything else (an older library, share or package without it) is kDa
export function asMwUnit(value: unknown): MwUnit {
  return value === 'kb' || value === 'bp' || value === 'nt' ? value : 'kDa'
}

// UN-3: kb and bp are one family (the same stored number); kDa, nt and that family never mix on one image
export type MwUnitFamily = 'kDa' | 'dna' | 'nt'
export function mwUnitFamily(unit: MwUnit): MwUnitFamily {
  return unit === 'kb' || unit === 'bp' ? 'dna' : unit
}
export function sameMwFamily(a: MwUnit, b: MwUnit): boolean {
  return mwUnitFamily(a) === mwUnitFamily(b)
}

// UN-2: the number alone, as shown in `unit`: 1517 -> `1.517` in kb (exact, no trailing zeros), `1517` in bp
export function mwNumberText(value: number, unit: MwUnit): string {
  return String(unit === 'kb' ? Number((value / 1000).toPrecision(12)) : value)
}

// `1517 bp`, `1.517 kb`, `6000 nt`, `50 kDa`: always the unit asked for, never switching part-way.
// `bareKda`: a kDa value as its number alone (the ladder's value list, and figure labels of a figure without a unit setting, as before units existed).
export function formatMwValue(value: number, unit: MwUnit, options: { bareKda?: boolean } = {}): string {
  const text = mwNumberText(value, unit)
  return unit === 'kDa' && options.bareKda ? text : `${text} ${unit}`
}

// A typed value: a number, optionally with a unit (`1.5 kb` = 1500, unit kb). Without one it is in `unit` (`1.5` on a kb image = 1500). `value` is the number to store.
// null = not a value.
export function parseMwValue(text: string, unit: MwUnit): { value: number; unit: MwUnit } | null {
  const m = /^(-?(?:\d+\.?\d*|\.\d+))\s*(kda|kb|bp|nt)?$/i.exec(text.trim())
  if (!m) return null
  const number = Number(m[1])
  if (!Number.isFinite(number)) return null
  const typed = m[2]?.toLowerCase()
  const inUnit = typed === undefined ? unit : typed === 'kda' ? 'kDa' : (typed as MwUnit)
  return { value: inUnit === 'kb' ? Number((number * 1000).toPrecision(12)) : number, unit: inUnit }
}

// LD-7: the unit of an image = that of its marks with a value (an empty mark has none yet); null = no such mark
export function mwUnitOfMarks(marks: ReadonlyArray<{ value_kda: number | null; value_unit: MwUnit }>): MwUnit | null {
  return marks.find((m) => m.value_kda !== null)?.value_unit ?? null
}
