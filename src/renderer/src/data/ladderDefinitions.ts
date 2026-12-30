import bioRadAllBlueImage from '../assets/ladders/bioRadAllBlue.svg'
import bioRadDualColorImage from '../assets/ladders/bioRadDualColor.svg'
import bioRadKaleidoscopeImage from '../assets/ladders/bioRadKaleidoscope.svg'
import licorChameleonDuoImage from '../assets/ladders/licorChameleonDuo.svg'
import nebBlueBroadRangeImage from '../assets/ladders/nebBlueBroadRange.svg'
import nebColorBroadRangeImage from '../assets/ladders/nebColorBroadRange.svg'
import nebUnstainedBroadRangeImage from '../assets/ladders/nebUnstainedBroadRange.svg'
import thermoHiMarkPrestainedImage from '../assets/ladders/thermoHiMarkPrestained.svg'
import thermoHiMarkUnstainedImage from '../assets/ladders/thermoHiMarkUnstained.svg'
import thermoIBrightPrestainedImage from '../assets/ladders/thermoIBrightPrestained.svg'
import thermoMagicMarkXpWesternImage from '../assets/ladders/thermoMagicMarkXpWestern.svg'
import thermoPageRulerPlusPrestainedImage from '../assets/ladders/thermoPageRulerPlusPrestained.svg'
import thermoPageRulerUnstainedImage from '../assets/ladders/thermoPageRulerUnstained.svg'
import thermoPageRulerUnstainedBroadRangeImage from '../assets/ladders/thermoPageRulerUnstainedBroadRange.svg'
import thermoSeeBluePrestainedImage from '../assets/ladders/thermoSeeBluePrestained.svg'
import thermoSpectraMulticolorBroadRangeImage from '../assets/ladders/thermoSpectraMulticolorBroadRange.svg'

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

// Order (LD-1): protein ladders by vendor (Bio-Rad, LI-COR, NEB, Thermo Fisher), then by name.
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
  },
  {
    id: 'thermo-himark-prestained',
    name: 'Thermo Fisher HiMark Pre-stained',
    category: 'protein',
    referenceImage: thermoHiMarkPrestainedImage,
    referenceCrop: { sourceWidth: 90.4, sourceHeight: 751.4, left: 0, top: 0, width: 90.4, height: 751.4 },
    values: values(54.8, 751.4, [[460, 97.77], [268, 174.29], [238, 193.26], [171, 294.66], [117, 399.23], [71, 544.18], [55, 638.66], [41, 723.64], [31, 775.65]])
  },
  {
    id: 'thermo-himark-unstained',
    name: 'Thermo Fisher HiMark Unstained',
    category: 'protein',
    referenceImage: thermoHiMarkUnstainedImage,
    referenceCrop: { sourceWidth: 27, sourceHeight: 220, left: 0, top: 0, width: 27, height: 220 },
    values: values(7.5, 220, [[500, 27.68], [290, 49.27], [240, 58.93], [160, 97.95], [116, 124.27], [97, 139.27], [66, 171.6], [55, 195.25], [40, 217.29]])
  },
  {
    id: 'thermo-ibright-prestained',
    name: 'Thermo Fisher iBright Prestained (LC5615)',
    category: 'protein',
    referenceImage: thermoIBrightPrestainedImage,
    referenceCrop: { sourceWidth: 29.3, sourceHeight: 300.3, left: 0, top: 0, width: 29.3, height: 300.3 },
    values: values(12.85, 300.3, [[250, 29.14], [130, 63.35], [95, 87.99], [70, 115.21], [55, 144.05], [43, 165.06], [34, 194.21], [26, 220.69], [15, 269.21], [10, 297.6]])
  },
  {
    id: 'thermo-magicmark-xp-western',
    name: 'Thermo Fisher MagicMark XP Western',
    category: 'protein',
    referenceImage: thermoMagicMarkXpWesternImage,
    referenceCrop: { sourceWidth: 81, sourceHeight: 682, left: 0, top: 0, width: 81, height: 682 },
    values: values(72, 682, [[220, 133.5], [120, 199.5], [100, 220.83], [80, 261.27], [60, 325.57], [50, 372.69], [40, 439.11], [30, 526.91], [20, 628.82]])
  },
  {
    id: 'thermo-pageruler-plus-prestained',
    name: 'Thermo Fisher PageRuler Plus Prestained (10–250 kDa)',
    category: 'protein',
    referenceImage: thermoPageRulerPlusPrestainedImage,
    referenceCrop: { sourceWidth: 52, sourceHeight: 306, left: 0, top: 0, width: 52, height: 306 },
    values: values(20.5, 306, [[250, 55.94], [130, 97.24], [100, 123.24], [70, 147.01], [55, 171.24], [35, 212.97], [25, 237.3], [15, 277.91], [10, 313.3]])
  },
  {
    id: 'thermo-pageruler-unstained',
    name: 'Thermo Fisher PageRuler Unstained (26614)',
    category: 'protein',
    referenceImage: thermoPageRulerUnstainedImage,
    referenceCrop: { sourceWidth: 49, sourceHeight: 305, left: 0, top: 0, width: 49, height: 305 },
    values: values(22, 305, [[200, 41.78], [150, 52.71], [120, 66.04], [100, 81.41], [85, 91.41], [70, 111.56], [60, 125.12], [50, 145.78], [40, 167.16], [30, 211.22], [25, 227.56], [20, 248.84], [15, 280.81], [10, 305.84]])
  },
  {
    id: 'thermo-pageruler-unstained-broad-range',
    name: 'Thermo Fisher PageRuler Unstained Broad Range (26630)',
    category: 'protein',
    referenceImage: thermoPageRulerUnstainedBroadRangeImage,
    referenceCrop: { sourceWidth: 173.6, sourceHeight: 1219.6, left: 0, top: 0, width: 173.6, height: 1219.6 },
    values: values(86.2, 1219.6, [[250, 224.74], [150, 319.69], [100, 441.15], [70, 546.24], [50, 654.72], [40, 725.63], [30, 848], [20, 959.8], [15, 1068.68], [10, 1165.78], [5, 1196.94]])
  },
  {
    id: 'thermo-seeblue-prestained',
    name: 'Thermo Fisher SeeBlue Pre-stained (LC5625)',
    category: 'protein',
    referenceImage: thermoSeeBluePrestainedImage,
    referenceCrop: { sourceWidth: 14.1, sourceHeight: 119.1, left: 0, top: 0, width: 14.1, height: 119.1 },
    values: values(8.45, 119.1, [[198, 23.66], [62, 41], [49, 47.73], [38, 56.89], [28, 65.88], [18, 81.15], [14, 85.96], [6, 102.73], [3, 115.41]])
  },
  {
    id: 'thermo-spectra-multicolor-broad-range',
    name: 'Thermo Fisher Spectra Multicolor Broad Range',
    category: 'protein',
    referenceImage: thermoSpectraMulticolorBroadRangeImage,
    referenceCrop: { sourceWidth: 53, sourceHeight: 305, left: 0, top: 0, width: 53, height: 305 },
    values: values(21.5, 305, [[260, 47.71], [140, 83.09], [100, 112.17], [70, 135.43], [50, 167.57], [40, 193.51], [35, 212.11], [25, 235.11], [15, 273.55], [10, 302.36]])
  }
]
