// Prompt 332 (spec Rev 348 LD-1/LD-2) - the bundled ladders (plain Node): ids unique, every picture file present and free of c2pa, sizes strictly falling down the lane, positions
// inside 0..1, the nine Thermo Fisher protein ladders there and the list in vendor order; for each of those nine, the cropped SVG is rendered (1 unit = 1 px) and every size must sit
// within 2 px of a drawn band. Prompt 333 (LD-3..LD-5): the same for the sixteen DNA and two RNA ladders; every ladder has a category and one unit, and the list is
// protein, DNA, RNA. Prompt 335 (UN-1): the unit printed on the ladder's own reference: kb for five DNA ladders, bp for the others. Run: npm run verify -- --only ladder-definitions
import fs from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import ts from 'typescript'
import { formatMwValue, parseMwValue, type MwUnit } from '../src/shared/mwUnits'

interface Ladder {
  id: string
  category: string
  unit: string
  name: string
  maker?: string
  code: string
  type: string
  referenceImage: string
  referenceCrop: { left: number; top: number; width: number; height: number }
  values: Array<{ value: number; labelYFrac: number }>
}

// Prompt 337 (LC-4): product code and type, looked up at the makers for the approved mock-up (wave-331/mockup-src/codes.json, copied here)
const CODES: Record<string, [string, string]> = {
  'bio-rad-all-blue': ['1610373', 'Protein, prestained'],
  'bio-rad-dual-color': ['1610374', 'Protein, prestained'],
  'bio-rad-kaleidoscope': ['1610375', 'Protein, prestained'],
  'licor-chameleon-duo': ['928-60000', 'Protein, fluorescent'],
  'neb-blue-broad-range': ['P7718', 'Protein, prestained'],
  'neb-color-broad-range': ['P7719', 'Protein, prestained'],
  'neb-unstained-broad-range': ['P7717', 'Protein, unstained'],
  'thermo-himark-prestained': ['LC5699', 'Protein, prestained'],
  'thermo-himark-unstained': ['LC5688', 'Protein, unstained'],
  'thermo-ibright-prestained': ['LC5615', 'Protein, prestained'],
  'thermo-magicmark-xp-western': ['LC5602', 'Protein, western'],
  'thermo-pageruler-plus-prestained': ['26619', 'Protein, prestained'],
  'thermo-pageruler-unstained': ['26614', 'Protein, unstained'],
  'thermo-pageruler-unstained-broad-range': ['26630', 'Protein, unstained'],
  'thermo-seeblue-prestained': ['LC5625', 'Protein, prestained'],
  'thermo-spectra-multicolor-broad-range': ['26634', 'Protein, prestained'],
  'bio-rad-1kb-molecular-ruler': ['1708204', 'DNA'],
  'bio-rad-100bp-molecular-ruler': ['1708202', 'DNA'],
  'bio-rad-ez-load-1kb-molecular-ruler': ['1708355', 'DNA'],
  'bio-rad-ez-load-100bp-molecular-ruler': ['1708352', 'DNA'],
  'neb-1kb': ['N3232', 'DNA'],
  'neb-1kb-plus': ['N3200', 'DNA'],
  'neb-100bp': ['N3231', 'DNA'],
  'neb-quick-load-1kb-extend': ['N3239', 'DNA'],
  'neb-quick-load-100bp': ['N0467', 'DNA'],
  'thermo-generuler-1kb': ['SM0313', 'DNA'],
  'thermo-generuler-1kb-plus': ['SM1333', 'DNA'],
  'thermo-generuler-100bp': ['SM0243', 'DNA'],
  'thermo-generuler-100bp-plus': ['SM0323', 'DNA'],
  'thermo-generuler-50bp': ['SM0373', 'DNA'],
  'thermo-generuler-low-range': ['SM1193', 'DNA'],
  'thermo-generuler-ultra-low-range': ['SM1213', 'DNA'],
  'thermo-riboruler-high-range': ['SM1821', 'RNA'],
  'thermo-riboruler-low-range': ['SM1831', 'RNA']
}
const NEW_IDS = [
  'thermo-himark-prestained',
  'thermo-himark-unstained',
  'thermo-ibright-prestained',
  'thermo-magicmark-xp-western',
  'thermo-pageruler-plus-prestained',
  'thermo-pageruler-unstained',
  'thermo-pageruler-unstained-broad-range',
  'thermo-seeblue-prestained',
  'thermo-spectra-multicolor-broad-range'
]
const NUCLEIC_IDS = [
  'bio-rad-100bp-molecular-ruler',
  'bio-rad-1kb-molecular-ruler',
  'bio-rad-ez-load-100bp-molecular-ruler',
  'bio-rad-ez-load-1kb-molecular-ruler',
  'neb-100bp',
  'neb-1kb',
  'neb-1kb-plus',
  'neb-quick-load-100bp',
  'neb-quick-load-1kb-extend',
  'thermo-generuler-50bp',
  'thermo-generuler-100bp',
  'thermo-generuler-100bp-plus',
  'thermo-generuler-1kb',
  'thermo-generuler-1kb-plus',
  'thermo-generuler-low-range',
  'thermo-generuler-ultra-low-range',
  'thermo-riboruler-high-range',
  'thermo-riboruler-low-range'
]
const UNITS: Record<string, string> = { protein: 'kDa', dna: 'bp', rna: 'nt' }
const KB_IDS = ['bio-rad-1kb-molecular-ruler', 'bio-rad-ez-load-1kb-molecular-ruler', 'neb-1kb', 'neb-1kb-plus', 'neb-quick-load-1kb-extend']
const unitOf = (l: { id: string; category: string }): string => (KB_IDS.includes(l.id) ? 'kb' : UNITS[l.category])
const CATEGORIES = Object.keys(UNITS)
const VENDORS = ['Bio-Rad', 'LI-COR', 'NEB', 'Thermo Fisher']
const TOLERANCE_PX = 2
const MIN_CONTRAST = 6 // colour distance (0-441) a band must stand above the lane right beside it

let failures = 0
function check(cond: boolean, label: string): void {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

const dataDir = path.join(process.cwd(), 'src/renderer/src/data')

// The definitions module imports its pictures the Vite way, so it is transpiled here with each import giving the picture's file path.
function loadLadders(): Ladder[] {
  const source = fs.readFileSync(path.join(dataDir, 'ladderDefinitions.ts'), 'utf8')
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText
  const module = { exports: {} as { LADDERS: Ladder[] } }
  new Function('require', 'module', 'exports', code)((spec: string) => ({ default: path.resolve(dataDir, spec), __esModule: true }), module, module.exports)
  return module.exports.LADDERS
}

// How far each row of the lane's middle stands from the lane's background (per channel the 90th percentile over the rows, so a tinted lane counts as background;
// `median` for the DNA and RNA gels, whose lanes are dark or full of bands).
async function rowProfile(file: string, quantile: number): Promise<number[]> {
  const svg = fs.readFileSync(file)
  const { data, info } = await sharp(svg, { density: 72 }).flatten({ background: '#ffffff' }).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const x0 = Math.floor(info.width * 0.3)
  const x1 = Math.max(x0 + 1, Math.ceil(info.width * 0.7))
  const rows: number[][] = []
  for (let y = 0; y < info.height; y++) {
    const sum = [0, 0, 0]
    for (let x = x0; x < x1; x++) for (let c = 0; c < 3; c++) sum[c] += data[(y * info.width + x) * info.channels + c]
    rows.push(sum.map((v) => v / (x1 - x0)))
  }
  const background = [0, 1, 2].map((c) => [...rows.map((r) => r[c])].sort((a, b) => a - b)[Math.floor(rows.length * quantile)])
  return rows.map((r) => Math.hypot(r[0] - background[0], r[1] - background[1], r[2] - background[2]))
}

// A band at `y`: the strongest row near it (never past half way to the next size), the run around it that is within 5 % of that peak, whose middle is within the tolerance of `y`.
function bandError(profile: number[], y: number, reach: number): { offset: number; contrast: number } {
  // the outer 3 rows are the lane's own outline, never a band
  const from = Math.max(3, Math.round(y - reach))
  const to = Math.min(profile.length - 4, Math.round(y + reach))
  let peak = from
  for (let i = from; i <= to; i++) if (profile[i] > profile[peak]) peak = i
  const lowAbove = Math.min(...profile.slice(Math.max(3, peak - 30), peak + 1))
  const lowBelow = Math.min(...profile.slice(peak, Math.min(profile.length - 3, peak + 30) + 1))
  const contrast = profile[peak] - Math.max(lowAbove, lowBelow)
  const floor = profile[peak] - contrast * 0.05
  let a = peak
  let b = peak
  while (a > from && profile[a - 1] >= floor) a--
  while (b < to && profile[b + 1] >= floor) b++
  return { offset: Math.abs((a + b + 1) / 2 - y), contrast }
}

async function main(): Promise<void> {
  const ladders = loadLadders()
  const ids = ladders.map((l) => l.id)
  check(new Set(ids).size === ids.length, `every ladder has a unique id (${ids.length})`)
  check(NEW_IDS.every((id) => ids.includes(id)), 'the nine Thermo Fisher protein ladders are there')
  check(NUCLEIC_IDS.every((id) => ids.includes(id)), 'the sixteen DNA and two RNA ladders are there')
  check(ladders.every((l) => CATEGORIES.includes(l.category) && l.unit === unitOf(l)), 'every ladder has a category and its unit (protein kDa, DNA bp or for five ladders kb, RNA nt)')
  check(KB_IDS.every((id) => ids.includes(id)) && ladders.filter((l) => l.unit === 'kb').length === KB_IDS.length, 'the five kb ladders are the ones of UN-1')
  check(ladders.every((l) => l.values.every((v) => formatMwValue(v.value, l.unit as MwUnit).endsWith(` ${l.unit}`) && parseMwValue(formatMwValue(v.value, l.unit as MwUnit), 'kDa')?.value === v.value)), 'no ladder shows two units, and every size it shows reads back to its exact number')
  check(ladders.every((l) => (l.category === 'protein') === !NUCLEIC_IDS.includes(l.id)), 'the DNA and RNA ladders are in their categories')
  check(
    ladders.length === Object.keys(CODES).length && ladders.every((l) => CODES[l.id]?.[0] === l.code && CODES[l.id][1] === l.type),
    `LC-4: every ladder has the code and type that were looked up (${ladders.filter((l) => CODES[l.id]?.[0] !== l.code || CODES[l.id][1] !== l.type).map((l) => l.id).join() || 'all 34'})`
  )
  check(ladders.every((l) => l.type.toLowerCase().startsWith(l.category)), 'LC-4: the type agrees with the category')
  check(ladders.filter((l) => l.maker === 'Thermo Fisher (Invitrogen)').map((l) => l.code).sort().join() === 'LC5602,LC5615,LC5625,LC5688,LC5699' && ladders.filter((l) => l.maker !== undefined).length === 5, 'LC-5: the five ladders also sold as Invitrogen say so')
  const order = ladders.map((l) => CATEGORIES.indexOf(l.category) * VENDORS.length + VENDORS.findIndex((v) => l.name.startsWith(v)))
  check(
    ladders.every((l) => VENDORS.some((v) => l.name.startsWith(v))) &&
      order.every((v, i) => (i === 0 || order[i - 1] < v || (order[i - 1] === v && ladders[i - 1].name.localeCompare(ladders[i].name) < 0))),
    'the list is protein, DNA, RNA, each in vendor order (Bio-Rad, LI-COR, NEB, Thermo Fisher), then by name'
  )
  for (const ladder of ladders) {
    const exists = fs.existsSync(ladder.referenceImage)
    check(exists && !/c2pa/i.test(fs.readFileSync(ladder.referenceImage, 'utf8')), `${ladder.id}: the picture exists and holds no c2pa text`)
    const v = ladder.values
    check(
      v.length > 0 && v.every((m, i) => m.labelYFrac >= 0 && m.labelYFrac <= 1 && (i === 0 || (m.value < v[i - 1].value && m.labelYFrac > v[i - 1].labelYFrac))),
      `${ladder.id}: ${v.length} sizes fall strictly down the lane, all inside it`
    )
    const nucleic = NUCLEIC_IDS.includes(ladder.id)
    if (!exists || !(nucleic || NEW_IDS.includes(ladder.id))) continue
    const profile = await rowProfile(ladder.referenceImage, nucleic ? 0.5 : 0.9)
    const ys = v.map((m) => m.labelYFrac * ladder.referenceCrop.height)
    check(Math.abs(profile.length - ladder.referenceCrop.height) <= 1, `${ladder.id}: the picture is cropped to the definition's lane (${profile.length} px vs ${ladder.referenceCrop.height})`)
    const bad: string[] = []
    ys.forEach((y, i) => {
      const gap = Math.min(i === 0 ? 40 : y - ys[i - 1], i === ys.length - 1 ? 40 : ys[i + 1] - y)
      const { offset, contrast } = bandError(profile, y, Math.max(TOLERANCE_PX + 1, Math.min(8, gap / 2)))
      if (offset > TOLERANCE_PX || contrast < MIN_CONTRAST) bad.push(`${v[i].value} ${ladder.unit} (off ${offset.toFixed(1)} px, contrast ${contrast.toFixed(1)})`)
    })
    check(bad.length === 0, `${ladder.id}: a band within ${TOLERANCE_PX} px of every size${bad.length ? `; not at ${bad.join(', ')}` : ''}`)
    // the check can fail: the same sizes moved 6 px down must not all pass
    const moved = ys.filter((y) => {
      const r = bandError(profile, y + 6, TOLERANCE_PX + 2)
      return r.offset <= TOLERANCE_PX && r.contrast >= MIN_CONTRAST
    })
    check(moved.length < ys.length / 2, `${ladder.id}: positions moved 6 px are refused (${moved.length} of ${ys.length} still pass)`)
  }
  console.log(failures === 0 ? 'verify-ladder-definitions: all checks passed' : `verify-ladder-definitions: ${failures} FAILED`)
  process.exit(failures === 0 ? 0 : 1)
}

void main()
