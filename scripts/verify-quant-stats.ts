// Prompt 305 (spec Rev 338 RS-3) - pure checks of src/shared/quantStats.ts (plain node, no DB / Electron).
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-quant-stats.js
// REFERENCE VALUES: neither R nor SciPy is installed on this machine (and installs are not allowed), so every constant below was produced by an INDEPENDENT
// computation, `python scripts/helpers/quantStatsReference.py` (Python 3 standard library only: tanh-sinh quadrature of the textbook t / F densities and of the
// double integral that defines the studentized range; converged to about 1e-13 when the quadrature level is raised), and it agrees with the printed tables:
// q(0.95; 3, 10) = 3.877, q(0.95; 4, 20) = 3.958, t(0.975; 10) = 2.228, F(0.95; 2, 12) = 3.89 (all give 0.0500 there). The R calls that give the same numbers are
// noted per case (`t.test(a, b)` is Welch by default in R; `TukeyHSD(aov(v ~ g))`; `ptukey(q, k, df, lower.tail = FALSE)`).
import {
  bracketLayout,
  computeQuantStatistics,
  formatP,
  fUpperP,
  mean,
  oneWayAnova,
  ptukey,
  sd,
  sem,
  sig3,
  starsFor,
  statisticsCsvLines,
  statisticsLegendSentence,
  statisticsRecord,
  tTwoSidedP,
  tukeyHsd,
  welchTTest
} from '../src/shared/quantStats'

let failures = 0
const log: string[] = []
function check(cond: unknown, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const rel = (got: number, want: number): number => Math.abs(got - want) / Math.abs(want)
// RS-3 tolerance: 1e-6 relative for p > 1e-6; a smaller p is checked to 1e-4 relative
const near = (got: number, want: number, label: string): void => {
  const tol = want > 1e-6 ? 1e-6 : 1e-4
  check(rel(got, want) <= tol, `${label}: ${got} vs ${want} (rel ${rel(got, want).toExponential(2)}, tol ${tol})`)
}

log.push('descriptive')
check(mean([1, 2, 3, 4]) === 2.5, 'mean')
check(Math.abs(sd([2, 4, 4, 4, 5, 5, 7, 9]) - 2.138089935299395) < 1e-14, 'SD uses n - 1')
check(Math.abs(sem([1, 2, 3, 4]) - sd([1, 2, 3, 4]) / 2) < 1e-15, 'SEM = SD / sqrt(n)')

log.push('t and F tails (table values)')
// R: 2 * pt(2.228, 10, lower.tail = FALSE)
near(tTwoSidedP(2.228, 10), 0.05001177181711146, 't 2.228, df 10')
// R: pf(3.89, 2, 12, lower.tail = FALSE)
near(fUpperP(3.89, 2, 12), 0.0498574144494646, 'F 3.89, df 2 / 12')

log.push('Welch t-test')
// R: t.test(c(1.0, 1.2, 0.9, 1.1), c(1.5, 1.7, 1.4))  (unequal n)
let w = welchTTest([1.0, 1.2, 0.9, 1.1], [1.5, 1.7, 1.4])
near(w.t, -4.422458539645533, 'unequal n: t')
near(w.df, 3.9593147751605993, 'unequal n: Welch-Satterthwaite df')
near(w.p, 0.011756015260926757, 'unequal n: p')
// R: t.test(c(0.82, 1.05), c(1.31, 1.62))  (n = 2 per group)
w = welchTTest([0.82, 1.05], [1.31, 1.62])
near(w.df, 1.8449144978817682, 'n = 2 each: df')
near(w.p, 0.12101278037534607, 'n = 2 each: p')
// R: t.test(c(1.0, 1.3, 0.8, 1.1, 1.24), c(1.32, 1.05, 1.6, 1.45, 1.62))  (p just under 0.05)
w = welchTTest([1.0, 1.3, 0.8, 1.1, 1.24], [1.32, 1.05, 1.6, 1.45, 1.62])
near(w.p, 0.0492178639208205, 'p near 0.05 (below)')
check(starsFor(w.p) === '*', 'p 0.0492 is *')
// R: t.test(c(1.0, 1.3, 0.8, 1.1, 1.25), c(1.32, 1.05, 1.6, 1.45, 1.66))  (p just over 0.05)
w = welchTTest([1.0, 1.3, 0.8, 1.1, 1.25], [1.32, 1.05, 1.6, 1.45, 1.66])
near(w.p, 0.05112855959486644, 'p near 0.05 (above)')
check(starsFor(w.p) === 'ns', 'p 0.0511 is ns')
// R: t.test(c(1.00, 1.01, 0.99, 1.005), c(2.00, 2.01, 1.99, 2.02))  (a tiny p)
w = welchTTest([1.0, 1.01, 0.99, 1.005], [2.0, 2.01, 1.99, 2.02])
near(w.t, -129.6962002058122, 'tiny p: t')
near(w.p, 2.466623106922914e-10, 'tiny p')
check(formatP(w.p) === 'p < 0.001' && starsFor(w.p) === '***', 'tiny p shows as p < 0.001, ***')

log.push('studentized range (ptukey)')
// R: ptukey(q, k, df, lower.tail = FALSE)
const tukeyRefs: Array<[number, number, number, number]> = [
  [3.5, 3, 12, 0.06999548527518645],
  [2.0, 4, 20, 0.5054403454121128],
  [4.5, 5, 8, 0.07256176822744748],
  [3.877, 3, 10, 0.049987088753254375],
  [3.958, 4, 20, 0.05002121113515046],
  [5.0, 2, 3, 0.038486444853250756]
]
for (const [q, k, df, want] of tukeyRefs) near(1 - ptukey(q, k, df), want, `ptukey(${q}, ${k}, ${df}) upper`)
// k = 2: the studentized range is sqrt(2) |t|
near(1 - ptukey(5.0, 2, 3), tTwoSidedP(5 / Math.SQRT2, 3), 'k = 2 equals the two-sided t with q / sqrt(2)')

log.push('one-way ANOVA + Tukey HSD, 3 groups, unequal n')
// R: v <- c(1.0, 1.1, 0.95, 1.4, 1.55, 1.35, 1.5, 0.7, 0.8); g <- factor(rep(c('A', 'B', 'C'), c(3, 4, 2))); summary(aov(v ~ g)); TukeyHSD(aov(v ~ g))
const g3 = [[1.0, 1.1, 0.95], [1.4, 1.55, 1.35, 1.5], [0.7, 0.8]]
const a3 = oneWayAnova(g3)
near(a3.f, 52.800000000000004, 'F')
check(a3.df1 === 2 && a3.df2 === 6, 'df 2 / 6')
near(a3.p, 0.00015540363296396981, 'ANOVA p')
const t3 = tukeyHsd(g3)
near(t3[0].p, 0.0011992173595456541, 'Tukey A-B')
near(t3[1].p, 0.029511649825854133, 'Tukey A-C')
near(t3[2].p, 0.0001696892576568434, 'Tukey B-C')
near(t3[2].q, 13.717142559585797, 'Tukey B-C q (Tukey-Kramer)')

log.push('Tukey HSD, 4 groups')
// R: v <- c(1.0, 1.2, 0.9, 1.3, 1.5, 1.4, 0.6, 0.75, 0.7, 1.1, 1.25, 1.05); g <- gl(4, 3); TukeyHSD(aov(v ~ g))
const g4 = [[1.0, 1.2, 0.9], [1.3, 1.5, 1.4], [0.6, 0.75, 0.7], [1.1, 1.25, 1.05]]
const a4 = oneWayAnova(g4)
near(a4.f, 21.08333333333333, 'F (4 groups)')
near(a4.p, 0.00037313140653985464, 'ANOVA p (4 groups)')
const t4 = tukeyHsd(g4)
const want4 = [0.01628649895924989, 0.02083451057831602, 0.7019655604602558, 0.00023009091208453535, 0.07434919854434034, 0.005041096589308094]
t4.forEach((c, i) => near(c.p, want4[i], `Tukey ${c.i + 1}-${c.j + 1}`))

log.push('computeQuantStatistics')
const vals = (group: string, xs: number[], imageId = 'img-1') => xs.map((value) => ({ group, value, imageId }))
let s = computeQuantStatistics([...vals('Ctrl', [1.0, 1.2, 0.9, 1.1]), ...vals(' ctrl ', []), ...vals('Drug', [1.5, 1.7, 1.4]), ...vals('', [9])], null)
check(s.groups.length === 2 && s.groups[0].name === 'Ctrl' && s.groups[0].n === 4 && s.test === 'welch', '2 groups -> Welch; an empty group name is not in the statistics')
near(s.comparisons[0].p, 0.011756015260926757, 'the Welch comparison p')
check(s.comparisons[0].a === 'Ctrl' && s.comparisons[0].b === 'Drug' && s.comparisons[0].stars === '*', 'Ctrl vs Drug *')
s = computeQuantStatistics([...vals('A', [1.0]), ...vals('a ', [1.1, 0.95]), ...vals('B', [1.4, 1.55, 1.35, 1.5]), ...vals('C', [0.7, 0.8])], null)
check(s.groups[0].name === 'A' && s.groups[0].n === 3, 'names join case-insensitive and trimmed (first spelling kept)')
check(s.test === 'anova-tukey' && s.anova !== null && s.comparisons.length === 3, '3 groups -> ANOVA + 3 Tukey pairs')
s = computeQuantStatistics([...vals('A', [1.0, 1.1]), ...vals('B', [2.0, 2.1]), ...vals('Solo', [3])], null)
check(s.groups.length === 3 && !s.groups[2].tested && s.groups[2].sd === null && s.test === 'welch' && s.notes.some((n) => n.includes('Needs at least 2 replicates')), 'n = 1: listed, not tested, the note')
s = computeQuantStatistics([...vals('Only', [1, 2])], null)
check(s.test === null && s.comparisons.length === 0, 'one group: no test')

log.push('control group normalisation (per image)')
// blot 1: control mean 2 -> values / 2; blot 2: control mean 4 -> values / 4
s = computeQuantStatistics([...vals('Ctrl', [1.8, 2.2], 'b1'), ...vals('Drug', [3, 5], 'b1'), ...vals('Ctrl', [3.6, 4.4], 'b2'), ...vals('Drug', [6, 10], 'b2'), ...vals('Drug', [7], 'b3')], 'ctrl')
const ctrl = s.groups.find((g) => g.name === 'Ctrl')
const drug = s.groups.find((g) => g.name === 'Drug')
check(ctrl !== undefined && Math.abs((ctrl.mean ?? 0) - 1) < 1e-12 && ctrl.n === 4, 'the control itself is shown (mean 1, n 4)')
check(drug !== undefined && drug.n === 4 && Math.abs((drug.mean ?? 0) - 2) < 1e-12 && drug.values.map((v) => +v.toFixed(6)).join() === '1.5,2.5,1.5,2.5', 'each value / the control mean on its own image (pooled)')
check(s.controlGroup === 'Ctrl' && s.notes.some((n) => n.startsWith('1 entry left out')), 'an image without the control group: its entries left out, with a note')
check(s.test === 'welch' && s.comparisons.length === 1, 'the control is compared like any other group')

log.push('formatting, records, brackets')
check(formatP(0.04921) === '0.049' && formatP(0.0012) === '0.0012' && formatP(0.5054) === '0.51' && formatP(0.0009) === 'p < 0.001', 'p to 2 significant figures, p < 0.001 below')
check(starsFor(0.05) === 'ns' && starsFor(0.0499) === '*' && starsFor(0.0099) === '**' && starsFor(0.00099) === '***', 'stars thresholds')
check(sig3(1.23456) === '1.23' && sig3(0.0012345) === '0.00123' && sig3(12345) === '12300' && sig3(null) === '—', '3 significant figures')
s = computeQuantStatistics([...vals('A', [1.0, 1.2, 0.9]), ...vals('B', [1.3, 1.5, 1.4]), ...vals('C', [0.6, 0.75, 0.7]), ...vals('D', [1.1, 1.25, 1.05])], null)
check(statisticsLegendSentence(s) === "Bars show mean ± SD of n = 3 replicates; one-way ANOVA with Tukey's test.", 'legend sentence (ANOVA)')
const two = computeQuantStatistics([...vals('A', [1.0, 1.2, 0.9]), ...vals('B', [1.3, 1.5, 1.4])], null)
check(statisticsLegendSentence(two) === "Bars show mean ± SD of n = 3 replicates; Welch's t-test.", 'legend sentence (Welch)')
check(statisticsLegendSentence(computeQuantStatistics(vals('A', [1, 2]), null)) === null, 'no sentence without a test')
const rec = statisticsRecord(s, ['img-1'])
check(rec.groups.length === 4 && rec.test === 'anova-tukey' && rec.comparisons.length === 6 && rec.pooledImages[0] === 'img-1' && rec.controlGroup === null && !('values' in rec.groups[0]), 'the passport record shape')
const csv = statisticsCsvLines(s)
check(csv.includes('Group,n,Mean,SD,SEM') && csv.includes('Comparison,Test,p,Significance') && csv.some((l) => l.startsWith("A vs B,Tukey's HSD,")), 'CSV tables')
const br = bracketLayout(s)
// significant pairs (p < 0.05): A-B, A-C, B-C, C-D; each one-bar pair sits on level 0 unless it touches another at that level
check(br.length === 4 && br.every((b) => b.label !== 'ns'), `4 brackets for p < 0.05 (got ${br.length})`)
const overlaps = br.some((x, i) => br.some((y, j) => i !== j && x.level === y.level && !(x.to < y.from || x.from > y.to)))
check(!overlaps, 'brackets on one level never overlap')
check(br.filter((b) => b.to - b.from === 1).every((b) => br.filter((c) => c.to - c.from > 1).every((c) => c.level >= b.level)), 'the shortest brackets are lowest')
check(bracketLayout(s, true).length === 6, 'Show ns adds the ns pairs')

console.log(log.join('\n'))
console.log(failures === 0 ? 'verify-quant-stats: all checks passed' : `verify-quant-stats: ${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
