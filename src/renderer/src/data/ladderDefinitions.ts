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
import bioRad1kbMolecularRulerImage from '../assets/ladders/bioRad1kbMolecularRuler.svg'
import bioRad100bpMolecularRulerImage from '../assets/ladders/bioRad100bpMolecularRuler.svg'
import neb1kbImage from '../assets/ladders/neb1kb.svg'
import neb1kbPlusImage from '../assets/ladders/neb1kbPlus.svg'
import neb100bpImage from '../assets/ladders/neb100bp.svg'
import nebQuickLoad1kbExtendImage from '../assets/ladders/nebQuickLoad1kbExtend.svg'
import nebQuickLoad100bpImage from '../assets/ladders/nebQuickLoad100bp.svg'
import thermoGeneRuler1kbImage from '../assets/ladders/thermoGeneRuler1kb.svg'
import thermoGeneRuler1kbPlusImage from '../assets/ladders/thermoGeneRuler1kbPlus.svg'
import thermoGeneRuler100bpImage from '../assets/ladders/thermoGeneRuler100bp.svg'
import thermoGeneRuler100bpPlusImage from '../assets/ladders/thermoGeneRuler100bpPlus.svg'
import thermoGeneRuler50bpImage from '../assets/ladders/thermoGeneRuler50bp.svg'
import thermoGeneRulerLowRangeImage from '../assets/ladders/thermoGeneRulerLowRange.svg'
import thermoGeneRulerUltraLowRangeImage from '../assets/ladders/thermoGeneRulerUltraLowRange.svg'
import thermoRiboRulerHighRangeImage from '../assets/ladders/thermoRiboRulerHighRange.svg'
import thermoRiboRulerLowRangeImage from '../assets/ladders/thermoRiboRulerLowRange.svg'
import type { MwUnit } from '../../../shared/mwUnits'

export type LadderCategory = 'protein' | 'dna' | 'rna'

// LD-5, UN-1 (Prompt 335): every ladder has ONE unit, the one printed on its reference: that of its category, except the DNA ladders marked `unit: 'kb'` below. The values of a kb
// ladder are numbers in bp, like those of a bp ladder (UN-2: kb only says how a size is shown)
export const LADDER_UNITS: Record<LadderCategory, MwUnit> = { protein: 'kDa', dna: 'bp', rna: 'nt' }

export interface LadderValueMark {
  value: number // in the ladder's unit (kb: in bp)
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

// LC-4 (Prompt 337): what a ladder is sold as. The product codes were looked up at the makers: never add or change one from memory.
export type LadderType = 'Protein, prestained' | 'Protein, unstained' | 'Protein, fluorescent' | 'Protein, western' | 'DNA' | 'RNA'

export interface LadderDefinition {
  id: string
  name: string
  maker?: string // LC-5: only where it is not simply the maker the name starts with (ladderMaker in ladderText.ts gives it for every ladder)
  code: string // the maker's product code
  type: LadderType
  category: LadderCategory
  unit: MwUnit
  referenceImage: string
  referenceCrop: LadderReferenceCrop
  values: LadderValueMark[]
}

function values(cropTop: number, cropHeight: number, entries: Array<[number, number]>): LadderValueMark[] {
  return entries.map(([value, sourceY]) => ({ value, labelYFrac: (sourceY - cropTop) / cropHeight }))
}

// Order (LD-1): protein ladders by vendor (Bio-Rad, LI-COR, NEB, Thermo Fisher), then by name; then the DNA ladders and the RNA ladders
// (Prompt 333, LD-4), each in the same order. The two EZ Load rulers share the plain rulers' pictures: the user's drawings of each pair are the same file.
// The crop bounds retain only each gel lane. Authored labels, ticks, headings, and captions are
// outside the viewport and replaced by the interactive values rendered by MwLadderPanel.
const DEFINITIONS: Array<Omit<LadderDefinition, 'unit'> & { unit?: MwUnit }> = [
  {
    id: 'bio-rad-all-blue',
    name: 'Bio-Rad Precision Plus Protein All Blue',
    code: '1610373',
    type: 'Protein, prestained',
    category: 'protein',
    referenceImage: bioRadAllBlueImage,
    referenceCrop: { sourceWidth: 130, sourceHeight: 867, left: 0, top: 0, width: 130, height: 867 },
    values: values(3, 867, [[250, 46.5], [150, 153], [100, 256], [75, 333], [50, 437], [37, 513], [25, 619], [20, 666.5], [15, 743], [10, 820]])
  },
  {
    id: 'bio-rad-dual-color',
    name: 'Bio-Rad Precision Plus Protein Dual Color',
    code: '1610374',
    type: 'Protein, prestained',
    category: 'protein',
    referenceImage: bioRadDualColorImage,
    referenceCrop: { sourceWidth: 144, sourceHeight: 964, left: 0, top: 0, width: 144, height: 964 },
    values: values(9, 964, [[250, 57.5], [150, 151.5], [100, 246], [75, 306], [50, 441], [37, 531], [25, 662.5], [20, 727.5], [15, 828], [10, 918]])
  },
  {
    id: 'bio-rad-kaleidoscope',
    name: 'Bio-Rad Precision Plus Protein Kaleidoscope',
    code: '1610375',
    type: 'Protein, prestained',
    category: 'protein',
    referenceImage: bioRadKaleidoscopeImage,
    referenceCrop: { sourceWidth: 133, sourceHeight: 892, left: 0, top: 0, width: 133, height: 892 },
    values: values(2, 892, [[250, 95], [150, 174], [100, 262], [75, 319], [50, 421], [37, 512], [25, 613], [20, 670], [15, 745], [10, 828]])
  },
  {
    id: 'licor-chameleon-duo',
    name: 'LI-COR Chameleon Duo Pre-stained',
    code: '928-60000',
    type: 'Protein, fluorescent',
    category: 'protein',
    referenceImage: licorChameleonDuoImage,
    referenceCrop: { sourceWidth: 269, sourceHeight: 1022, left: 0, top: 0, width: 269, height: 1022 },
    values: values(77, 1022, [[260, 130], [160, 201], [125, 236], [90, 304], [70, 357], [50, 471], [38, 564], [30, 653], [25, 703], [15, 850], [8, 1002]])
  },
  {
    id: 'neb-blue-broad-range',
    name: 'NEB Blue Prestained, Broad Range (11–250 kDa)',
    code: 'P7718',
    type: 'Protein, prestained',
    category: 'protein',
    referenceImage: nebBlueBroadRangeImage,
    referenceCrop: { sourceWidth: 113, sourceHeight: 1168, left: 0, top: 0, width: 113, height: 1168 },
    values: values(55, 1168, [[250, 85], [180, 124], [130, 176.5], [95, 265.5], [72, 367], [55, 476.5], [43, 574], [34, 703], [26, 819], [17, 1051.5], [11, 1190.5]])
  },
  {
    id: 'neb-color-broad-range',
    name: 'NEB Color Prestained, Broad Range (10–250 kDa)',
    code: 'P7719',
    type: 'Protein, prestained',
    category: 'protein',
    referenceImage: nebColorBroadRangeImage,
    referenceCrop: { sourceWidth: 112, sourceHeight: 1169, left: 0, top: 0, width: 112, height: 1169 },
    values: values(52, 1169, [[250, 72.5], [180, 108.5], [130, 156], [95, 250], [72, 327.5], [55, 448.5], [43, 553.5], [34, 678.5], [26, 812], [17, 1030], [10, 1177]])
  },
  {
    id: 'neb-unstained-broad-range',
    name: 'NEB Unstained, Broad Range (10–200 kDa)',
    code: 'P7717',
    type: 'Protein, unstained',
    category: 'protein',
    referenceImage: nebUnstainedBroadRangeImage,
    referenceCrop: { sourceWidth: 113, sourceHeight: 1164, left: 0, top: 0, width: 113, height: 1164 },
    values: values(54, 1164, [[200, 76], [150, 119], [100, 230], [85, 269], [70, 343], [60, 385], [50, 479], [40, 564], [30, 701], [25, 813], [20, 878], [15, 1061], [10, 1185]])
  },
  {
    id: 'thermo-himark-prestained',
    name: 'Thermo Fisher HiMark Pre-stained',
    maker: 'Thermo Fisher (Invitrogen)',
    code: 'LC5699',
    type: 'Protein, prestained',
    category: 'protein',
    referenceImage: thermoHiMarkPrestainedImage,
    referenceCrop: { sourceWidth: 90.4, sourceHeight: 751.4, left: 0, top: 0, width: 90.4, height: 751.4 },
    values: values(54.8, 751.4, [[460, 97.77], [268, 174.29], [238, 193.26], [171, 294.66], [117, 399.23], [71, 544.18], [55, 638.66], [41, 723.64], [31, 775.65]])
  },
  {
    id: 'thermo-himark-unstained',
    name: 'Thermo Fisher HiMark Unstained',
    maker: 'Thermo Fisher (Invitrogen)',
    code: 'LC5688',
    type: 'Protein, unstained',
    category: 'protein',
    referenceImage: thermoHiMarkUnstainedImage,
    referenceCrop: { sourceWidth: 27, sourceHeight: 220, left: 0, top: 0, width: 27, height: 220 },
    values: values(7.5, 220, [[500, 27.68], [290, 49.27], [240, 58.93], [160, 97.95], [116, 124.27], [97, 139.27], [66, 171.6], [55, 195.25], [40, 217.29]])
  },
  {
    id: 'thermo-ibright-prestained',
    name: 'Thermo Fisher iBright Prestained (LC5615)',
    maker: 'Thermo Fisher (Invitrogen)',
    code: 'LC5615',
    type: 'Protein, prestained',
    category: 'protein',
    referenceImage: thermoIBrightPrestainedImage,
    referenceCrop: { sourceWidth: 29.3, sourceHeight: 300.3, left: 0, top: 0, width: 29.3, height: 300.3 },
    values: values(12.85, 300.3, [[250, 29.14], [130, 63.35], [95, 87.99], [70, 115.21], [55, 144.05], [43, 165.06], [34, 194.21], [26, 220.69], [15, 269.21], [10, 297.6]])
  },
  {
    id: 'thermo-magicmark-xp-western',
    name: 'Thermo Fisher MagicMark XP Western',
    maker: 'Thermo Fisher (Invitrogen)',
    code: 'LC5602',
    type: 'Protein, western',
    category: 'protein',
    referenceImage: thermoMagicMarkXpWesternImage,
    referenceCrop: { sourceWidth: 81, sourceHeight: 682, left: 0, top: 0, width: 81, height: 682 },
    values: values(72, 682, [[220, 133.5], [120, 199.5], [100, 220.83], [80, 261.27], [60, 325.57], [50, 372.69], [40, 439.11], [30, 526.91], [20, 628.82]])
  },
  {
    id: 'thermo-pageruler-plus-prestained',
    name: 'Thermo Fisher PageRuler Plus Prestained (10–250 kDa)',
    code: '26619',
    type: 'Protein, prestained',
    category: 'protein',
    referenceImage: thermoPageRulerPlusPrestainedImage,
    referenceCrop: { sourceWidth: 52, sourceHeight: 306, left: 0, top: 0, width: 52, height: 306 },
    values: values(20.5, 306, [[250, 55.94], [130, 97.24], [100, 123.24], [70, 147.01], [55, 171.24], [35, 212.97], [25, 237.3], [15, 277.91], [10, 313.3]])
  },
  {
    id: 'thermo-pageruler-unstained',
    name: 'Thermo Fisher PageRuler Unstained (26614)',
    code: '26614',
    type: 'Protein, unstained',
    category: 'protein',
    referenceImage: thermoPageRulerUnstainedImage,
    referenceCrop: { sourceWidth: 49, sourceHeight: 305, left: 0, top: 0, width: 49, height: 305 },
    values: values(22, 305, [[200, 41.78], [150, 52.71], [120, 66.04], [100, 81.41], [85, 91.41], [70, 111.56], [60, 125.12], [50, 145.78], [40, 167.16], [30, 211.22], [25, 227.56], [20, 248.84], [15, 280.81], [10, 305.84]])
  },
  {
    id: 'thermo-pageruler-unstained-broad-range',
    name: 'Thermo Fisher PageRuler Unstained Broad Range (26630)',
    code: '26630',
    type: 'Protein, unstained',
    category: 'protein',
    referenceImage: thermoPageRulerUnstainedBroadRangeImage,
    referenceCrop: { sourceWidth: 173.6, sourceHeight: 1219.6, left: 0, top: 0, width: 173.6, height: 1219.6 },
    values: values(86.2, 1219.6, [[250, 224.74], [150, 319.69], [100, 441.15], [70, 546.24], [50, 654.72], [40, 725.63], [30, 848], [20, 959.8], [15, 1068.68], [10, 1165.78], [5, 1196.94]])
  },
  {
    id: 'thermo-seeblue-prestained',
    name: 'Thermo Fisher SeeBlue Pre-stained (LC5625)',
    maker: 'Thermo Fisher (Invitrogen)',
    code: 'LC5625',
    type: 'Protein, prestained',
    category: 'protein',
    referenceImage: thermoSeeBluePrestainedImage,
    referenceCrop: { sourceWidth: 14.1, sourceHeight: 119.1, left: 0, top: 0, width: 14.1, height: 119.1 },
    values: values(8.45, 119.1, [[198, 23.66], [62, 41], [49, 47.73], [38, 56.89], [28, 65.88], [18, 81.15], [14, 85.96], [6, 102.73], [3, 115.41]])
  },
  {
    id: 'thermo-spectra-multicolor-broad-range',
    name: 'Thermo Fisher Spectra Multicolor Broad Range',
    code: '26634',
    type: 'Protein, prestained',
    category: 'protein',
    referenceImage: thermoSpectraMulticolorBroadRangeImage,
    referenceCrop: { sourceWidth: 53, sourceHeight: 305, left: 0, top: 0, width: 53, height: 305 },
    values: values(21.5, 305, [[260, 47.71], [140, 83.09], [100, 112.17], [70, 135.43], [50, 167.57], [40, 193.51], [35, 212.11], [25, 235.11], [15, 273.55], [10, 302.36]])
  },
  {
    id: 'bio-rad-1kb-molecular-ruler',
    name: 'Bio-Rad 1 kb Molecular Ruler',
    code: '1708204',
    type: 'DNA',
    category: 'dna', unit: 'kb',
    referenceImage: bioRad1kbMolecularRulerImage,
    referenceCrop: { sourceWidth: 106, sourceHeight: 738, left: 0, top: 0, width: 106, height: 738 },
    values: values(3, 738, [[15000, 86.38], [10000, 144.5], [7000, 209.13], [5000, 275.5], [4000, 325.13], [3000, 396.13], [2000, 501.75], [1000, 681.13]])
  },
  {
    id: 'bio-rad-100bp-molecular-ruler',
    name: 'Bio-Rad 100 bp Molecular Ruler',
    code: '1708202',
    type: 'DNA',
    category: 'dna',
    referenceImage: bioRad100bpMolecularRulerImage,
    referenceCrop: { sourceWidth: 39, sourceHeight: 233, left: 0, top: 0, width: 39, height: 233 },
    values: values(17, 233, [[1000, 25.86], [900, 33.5], [800, 42.43], [700, 52.5], [600, 65.14], [500, 79.79], [400, 98.79], [300, 123.43], [200, 156.86], [100, 206.57]])
  },
  {
    id: 'bio-rad-ez-load-1kb-molecular-ruler',
    name: 'Bio-Rad EZ Load 1 kb Molecular Ruler',
    code: '1708355',
    type: 'DNA',
    category: 'dna', unit: 'kb',
    referenceImage: bioRad1kbMolecularRulerImage,
    referenceCrop: { sourceWidth: 106, sourceHeight: 738, left: 0, top: 0, width: 106, height: 738 },
    values: values(3, 738, [[15000, 86.38], [10000, 144.5], [7000, 209.13], [5000, 275.5], [4000, 325.13], [3000, 396.13], [2000, 501.75], [1000, 681.13]])
  },
  {
    id: 'bio-rad-ez-load-100bp-molecular-ruler',
    name: 'Bio-Rad EZ Load 100 bp Molecular Ruler',
    code: '1708352',
    type: 'DNA',
    category: 'dna',
    referenceImage: bioRad100bpMolecularRulerImage,
    referenceCrop: { sourceWidth: 39, sourceHeight: 233, left: 0, top: 0, width: 39, height: 233 },
    values: values(17, 233, [[1000, 25.86], [900, 33.5], [800, 42.43], [700, 52.5], [600, 65.14], [500, 79.79], [400, 98.79], [300, 123.43], [200, 156.86], [100, 206.57]])
  },
  {
    id: 'neb-1kb',
    name: 'NEB 1 kb DNA Ladder',
    code: 'N3232',
    type: 'DNA',
    category: 'dna', unit: 'kb',
    referenceImage: neb1kbImage,
    referenceCrop: { sourceWidth: 110, sourceHeight: 755, left: 0, top: 0, width: 110, height: 755 },
    values: values(46, 755, [[10000, 64.5], [8000, 88], [6000, 124], [5000, 152.88], [4000, 193.25], [3000, 266.63], [2000, 373], [1500, 460.88], [1000, 585.13], [500, 774.38]])
  },
  {
    id: 'neb-1kb-plus',
    name: 'NEB 1 kb Plus DNA Ladder',
    code: 'N3200',
    type: 'DNA',
    category: 'dna', unit: 'kb',
    referenceImage: neb1kbPlusImage,
    referenceCrop: { sourceWidth: 120, sourceHeight: 782, left: 0, top: 0, width: 120, height: 782 },
    values: values(42, 782, [[10000, 63.63], [8000, 77.13], [6000, 94.13], [5000, 105.88], [4000, 127.25], [3000, 176.75], [2000, 238.5], [1500, 303.25], [1200, 361.13], [1000, 402.63], [900, 427.13], [800, 452.75], [700, 485.25], [600, 519.13], [500, 562], [400, 606.63], [300, 662.63], [200, 728.25], [100, 807.5]])
  },
  {
    id: 'neb-100bp',
    name: 'NEB 100 bp DNA Ladder',
    code: 'N3231',
    type: 'DNA',
    category: 'dna',
    referenceImage: neb100bpImage,
    referenceCrop: { sourceWidth: 115.5, sourceHeight: 630.5, left: 0, top: 0, width: 115.5, height: 630.5 },
    values: values(37.25, 630.5, [[1517, 59.13], [1200, 131.5], [1000, 188.13], [900, 215.88], [800, 248.75], [700, 286.38], [600, 326.13], [500, 373.38], [400, 423.63], [300, 482.13], [200, 546], [100, 614]])
  },
  {
    id: 'neb-quick-load-1kb-extend',
    name: 'NEB Quick-Load 1 kb Extend DNA Ladder',
    code: 'N3239',
    type: 'DNA',
    category: 'dna', unit: 'kb',
    referenceImage: nebQuickLoad1kbExtendImage,
    referenceCrop: { sourceWidth: 111, sourceHeight: 637, left: 0, top: 0, width: 111, height: 637 },
    values: values(16, 637, [[48500, 103.63], [20000, 120.25], [15000, 139.63], [10000, 179.5], [8000, 207.13], [6000, 242.63], [5000, 266.63], [4000, 299], [3000, 345.75], [2000, 412.88], [1500, 463.13], [1000, 529.25], [500, 618]])
  },
  {
    id: 'neb-quick-load-100bp',
    name: 'NEB Quick-Load 100 bp DNA Ladder',
    code: 'N0467',
    type: 'DNA',
    category: 'dna',
    referenceImage: nebQuickLoad100bpImage,
    referenceCrop: { sourceWidth: 111, sourceHeight: 627, left: 0, top: 0, width: 111, height: 627 },
    values: values(39, 627, [[1517, 59.13], [1200, 131.13], [1000, 187.63], [900, 217.25], [800, 248], [700, 286.25], [600, 326.63], [500, 371.5], [400, 422.63], [300, 481.13], [200, 544.25], [100, 613.63]])
  },
  {
    id: 'thermo-generuler-1kb',
    name: 'Thermo Fisher GeneRuler 1 kb (ready-to-use)',
    code: 'SM0313',
    type: 'DNA',
    category: 'dna',
    referenceImage: thermoGeneRuler1kbImage,
    referenceCrop: { sourceWidth: 57, sourceHeight: 418, left: 0, top: 0, width: 57, height: 418 },
    values: values(70, 418, [[10000, 181.75], [8000, 189.75], [6000, 201.38], [5000, 210.75], [4000, 221.75], [3500, 228], [3000, 237.13], [2500, 247.75], [2000, 262], [1500, 282.38], [1000, 312.13], [750, 332.75], [500, 360.13], [250, 394.13]])
  },
  {
    id: 'thermo-generuler-1kb-plus',
    name: 'Thermo Fisher GeneRuler 1 kb Plus',
    code: 'SM1333',
    type: 'DNA',
    category: 'dna',
    referenceImage: thermoGeneRuler1kbPlusImage,
    referenceCrop: { sourceWidth: 175, sourceHeight: 1303, left: 0, top: 0, width: 175, height: 1303 },
    values: values(21, 1303, [[20000, 346.63], [10000, 379.5], [7000, 423.25], [5000, 468.5], [4000, 506.25], [3000, 555], [2000, 635.63], [1500, 699.25], [1000, 797], [700, 879.25], [500, 949.13], [400, 991.63], [300, 1037.75], [200, 1087.75], [75, 1143.75]])
  },
  {
    id: 'thermo-generuler-100bp',
    name: 'Thermo Fisher GeneRuler 100 bp',
    code: 'SM0243',
    type: 'DNA',
    category: 'dna',
    referenceImage: thermoGeneRuler100bpImage,
    referenceCrop: { sourceWidth: 46.5, sourceHeight: 349.2, left: 0, top: 0, width: 46.5, height: 349.2 },
    values: values(6.3, 349.2, [[1000, 126.5], [900, 134.5], [800, 144.1], [700, 154.1], [600, 166.8], [500, 181.8], [400, 198.8], [300, 219.5], [200, 244.9], [100, 277.3]])
  },
  {
    id: 'thermo-generuler-100bp-plus',
    name: 'Thermo Fisher GeneRuler 100 bp Plus',
    code: 'SM0323',
    type: 'DNA',
    category: 'dna',
    referenceImage: thermoGeneRuler100bpPlusImage,
    referenceCrop: { sourceWidth: 29, sourceHeight: 217, left: 0, top: 0, width: 29, height: 217 },
    values: values(61, 217, [[3000, 101.29], [2000, 112.29], [1500, 122.29], [1200, 132.29], [1000, 140.71], [900, 145.86], [800, 151.86], [700, 158.5], [600, 166.5], [500, 176.14], [400, 187.5], [300, 200.5], [200, 217.71], [100, 238.86]])
  },
  {
    id: 'thermo-generuler-50bp',
    name: 'Thermo Fisher GeneRuler 50 bp',
    code: 'SM0373',
    type: 'DNA',
    category: 'dna',
    referenceImage: thermoGeneRuler50bpImage,
    referenceCrop: { sourceWidth: 108, sourceHeight: 816, left: 0, top: 0, width: 108, height: 816 },
    values: values(228, 816, [[1000, 414.63], [900, 430.38], [800, 449.13], [700, 470.75], [600, 497.13], [500, 529.25], [400, 569.63], [300, 621.13], [250, 651.38], [200, 689.13], [150, 732.13], [100, 781.5], [50, 853.25]])
  },
  {
    id: 'thermo-generuler-low-range',
    name: 'Thermo Fisher GeneRuler Low Range',
    code: 'SM1193',
    type: 'DNA',
    category: 'dna',
    referenceImage: thermoGeneRulerLowRangeImage,
    referenceCrop: { sourceWidth: 30, sourceHeight: 221, left: 0, top: 0, width: 30, height: 221 },
    values: values(62, 221, [[700, 96], [500, 108.43], [400, 116.79], [300, 129.79], [200, 147.43], [150, 161.07], [100, 178.43], [75, 189.36], [50, 204.86], [25, 226.79]])
  },
  {
    id: 'thermo-generuler-ultra-low-range',
    name: 'Thermo Fisher GeneRuler Ultra Low Range',
    code: 'SM1213',
    type: 'DNA',
    category: 'dna',
    referenceImage: thermoGeneRulerUltraLowRangeImage,
    referenceCrop: { sourceWidth: 28, sourceHeight: 209, left: 0, top: 0, width: 28, height: 209 },
    values: values(62, 209, [[300, 85.88], [200, 96.75], [150, 105.5], [100, 119.25], [75, 129.31], [50, 144.19], [35, 157.5], [25, 170], [20, 177.56], [15, 187.81], [10, 204.25]])
  },
  {
    id: 'thermo-riboruler-high-range',
    name: 'Thermo Fisher RiboRuler High Range',
    code: 'SM1821',
    type: 'RNA',
    category: 'rna',
    referenceImage: thermoRiboRulerHighRangeImage,
    referenceCrop: { sourceWidth: 44, sourceHeight: 328, left: 0, top: 0, width: 44, height: 328 },
    values: values(11, 328, [[6000, 74.6], [4000, 101.3], [3000, 118], [2000, 143.4], [1500, 156.4], [1000, 176.4], [500, 206.8], [200, 242]])
  },
  {
    id: 'thermo-riboruler-low-range',
    name: 'Thermo Fisher RiboRuler Low Range',
    code: 'SM1831',
    type: 'RNA',
    category: 'rna',
    referenceImage: thermoRiboRulerLowRangeImage,
    referenceCrop: { sourceWidth: 43, sourceHeight: 326, left: 0, top: 0, width: 43, height: 326 },
    values: values(10, 326, [[1000, 112], [800, 126], [600, 141], [400, 161], [300, 180], [200, 199], [100, 225]])
  }
]

export const LADDERS: LadderDefinition[] = DEFINITIONS.map((ladder) => ({ ...ladder, unit: ladder.unit ?? LADDER_UNITS[ladder.category] }))
