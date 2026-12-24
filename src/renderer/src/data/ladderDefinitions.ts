import bioRadAllBlueImage from '../assets/ladders/bioRadAllBlue.svg'
import bioRadDualColorImage from '../assets/ladders/bioRadDualColor.svg'
import bioRadKaleidoscopeImage from '../assets/ladders/bioRadKaleidoscope.svg'
import licorChameleonDuoImage from '../assets/ladders/licorChameleonDuo.svg'
import nebBlueBroadRangeImage from '../assets/ladders/nebBlueBroadRange.svg'
import nebColorBroadRangeImage from '../assets/ladders/nebColorBroadRange.svg'
import nebUnstainedBroadRangeImage from '../assets/ladders/nebUnstainedBroadRange.svg'

export type LadderCategory = 'protein' | 'dna'

export interface LadderValueMark {
  kDa: number
  labelYFrac: number
}

export interface LadderReferenceCrop {
  sourceWidth: number
  sourceHeight: number
  left: number
  top: number
  width: number
  height: number
}

export interface LadderDefinition {
  id: string
  name: string
  category: LadderCategory
  referenceImage: string
  referenceCrop: LadderReferenceCrop
  values: LadderValueMark[]
}

function values(cropTop: number, cropHeight: number, entries: Array<[number, number]>): LadderValueMark[] {
  return entries.map(([kDa, sourceY]) => ({ kDa, labelYFrac: (sourceY - cropTop) / cropHeight }))
}

// The crop bounds retain only each gel lane. Authored labels, ticks, headings, and captions are
// outside the viewport and replaced by the interactive values rendered by MwLadderPanel.
export const LADDERS: LadderDefinition[] = [
  {
    id: 'bio-rad-all-blue',
    name: 'Bio-Rad Precision Plus Protein All Blue',
    category: 'protein',
    referenceImage: bioRadAllBlueImage,
    referenceCrop: { sourceWidth: 130, sourceHeight: 867, left: 0, top: 0, width: 130, height: 867 },
    values: values(3, 867, [[250, 46.5], [150, 153], [100, 256], [75, 333], [50, 437], [37, 513], [25, 619], [20, 666.5], [15, 743], [10, 820]])
  },
  {
    id: 'bio-rad-dual-color',
    name: 'Bio-Rad Precision Plus Protein Dual Color',
    category: 'protein',
    referenceImage: bioRadDualColorImage,
    referenceCrop: { sourceWidth: 144, sourceHeight: 964, left: 0, top: 0, width: 144, height: 964 },
    values: values(9, 964, [[250, 57.5], [150, 151.5], [100, 246], [75, 306], [50, 441], [37, 531], [25, 662.5], [20, 727.5], [15, 828], [10, 918]])
  },
  {
    id: 'bio-rad-kaleidoscope',
    name: 'Bio-Rad Precision Plus Protein Kaleidoscope',
    category: 'protein',
    referenceImage: bioRadKaleidoscopeImage,
    referenceCrop: { sourceWidth: 133, sourceHeight: 892, left: 0, top: 0, width: 133, height: 892 },
    values: values(2, 892, [[250, 95], [150, 174], [100, 262], [75, 319], [50, 421], [37, 512], [25, 613], [20, 670], [15, 745], [10, 828]])
  },
  {
    id: 'licor-chameleon-duo',
    name: 'LI-COR Chameleon Duo Pre-stained',
    category: 'protein',
    referenceImage: licorChameleonDuoImage,
    referenceCrop: { sourceWidth: 269, sourceHeight: 1022, left: 0, top: 0, width: 269, height: 1022 },
    values: values(77, 1022, [[260, 130], [160, 201], [125, 236], [90, 304], [70, 357], [50, 471], [38, 564], [30, 653], [25, 703], [15, 850], [8, 1002]])
  },
  {
    id: 'neb-blue-broad-range',
    name: 'NEB Blue Prestained, Broad Range (11–250 kDa)',
    category: 'protein',
    referenceImage: nebBlueBroadRangeImage,
    referenceCrop: { sourceWidth: 113, sourceHeight: 1168, left: 0, top: 0, width: 113, height: 1168 },
    values: values(55, 1168, [[250, 85], [180, 124], [130, 176.5], [95, 265.5], [72, 367], [55, 476.5], [43, 574], [34, 703], [26, 819], [17, 1051.5], [11, 1190.5]])
  },
  {
    id: 'neb-color-broad-range',
    name: 'NEB Color Prestained, Broad Range (10–250 kDa)',
    category: 'protein',
    referenceImage: nebColorBroadRangeImage,
    referenceCrop: { sourceWidth: 112, sourceHeight: 1169, left: 0, top: 0, width: 112, height: 1169 },
    values: values(52, 1169, [[250, 72.5], [180, 108.5], [130, 156], [95, 250], [72, 327.5], [55, 448.5], [43, 553.5], [34, 678.5], [26, 812], [17, 1030], [10, 1177]])
  },
  {
    id: 'neb-unstained-broad-range',
    name: 'NEB Unstained, Broad Range (10–200 kDa)',
    category: 'protein',
    referenceImage: nebUnstainedBroadRangeImage,
    referenceCrop: { sourceWidth: 113, sourceHeight: 1164, left: 0, top: 0, width: 113, height: 1164 },
    values: values(54, 1164, [[200, 76], [150, 119], [100, 230], [85, 269], [70, 343], [60, 385], [50, 479], [40, 564], [30, 701], [25, 813], [20, 878], [15, 1061], [10, 1185]])
  }
]
