import { mwNumberText } from '../../../shared/mwUnits'
import type { LadderCategory, LadderDefinition } from './ladderDefinitions'

// LW-1, LW-10 (Prompt 336, spec Rev 354): the words a ladder is shown with: its maker, its name without the maker, its group and its sizes.
export const LADDER_MAKERS = ['Bio-Rad', 'LI-COR', 'NEB', 'Thermo Fisher'] as const
export const LADDER_GROUPS: ReadonlyArray<{ category: LadderCategory; label: string }> = [
  { category: 'protein', label: 'Protein' },
  { category: 'dna', label: 'DNA' },
  { category: 'rna', label: 'RNA' }
]

const makerInName = (ladder: Pick<LadderDefinition, 'name'>): string => LADDER_MAKERS.find((maker) => ladder.name.startsWith(maker)) ?? ''

// LC-5 (Prompt 337): `Thermo Fisher (Invitrogen)` for the ladders also sold as Invitrogen
export function ladderMaker(ladder: Pick<LadderDefinition, 'name' | 'maker'>): string {
  return ladder.maker ?? makerInName(ladder)
}

// `Bio-Rad Precision Plus Protein All Blue` -> `Precision Plus All Blue`; a size range or product code in brackets at the end is left out
export function ladderShortName(ladder: Pick<LadderDefinition, 'name'>): string {
  return ladder.name.slice(makerInName(ladder).length).trim().replace(/ \([^)]*\)$/, '').replace('Precision Plus Protein ', 'Precision Plus ')
}

// `10 to 250 kDa`
export function ladderRange(ladder: Pick<LadderDefinition, 'values' | 'unit'>): string {
  const sizes = ladder.values.map((entry) => entry.value)
  return `${mwNumberText(Math.min(...sizes), ladder.unit)} to ${mwNumberText(Math.max(...sizes), ladder.unit)} ${ladder.unit}`
}
