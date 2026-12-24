// Prompt 305 (spec Rev 338 RS-2 / RS-3): replicate statistics for Quantify. Pure TypeScript, no package, no DOM: used by the renderer (Statistics section, charts,
// legend text) and by main (CSV export, passport, Open Blot package). Every number here is checked against independent reference values in verify-quant-stats.
//   2 testable groups: Welch's t-test, two-sided (Welch-Satterthwaite df). 3 or more: one-way ANOVA (F, df1, df2, p), then Tukey's HSD for every pair (Tukey-Kramer for
//   unequal n; p from the studentized range distribution, ptukey ported from R's nmath/ptukey.c, Copenhaver & Holland 1988). A group with n < 2 is listed, never tested.

export type QuantStatsTest = 'welch' | 'anova-tukey'

export interface QuantStatsValue {
  group: string // the entry's group name as typed (joined case-insensitive, trimmed)
  value: number // the table's final value (background-corrected; normalised to the loading control when one is set)
  imageId: string
}

export interface QuantStatsGroup {
  name: string
  n: number
  mean: number | null
  sd: number | null // n - 1; null when n < 2
  sem: number | null
  values: number[] // the values used (after control normalisation), for the replicate dots
  tested: boolean // n >= 2
}

export interface QuantStatsComparison {
  a: string
  b: string
  p: number
  stars: QuantStars
  test: QuantStatsTest
  statistic: number // Welch t or the Tukey q
  df: number
}

export type QuantStars = 'ns' | '*' | '**' | '***'

export interface QuantStatistics {
  groups: QuantStatsGroup[]
  test: QuantStatsTest | null // null = fewer than 2 testable groups
  anova: { f: number; df1: number; df2: number; p: number } | null
  comparisons: QuantStatsComparison[]
  controlGroup: string | null
  notes: string[] // plain-language notes (`Needs at least 2 replicates`, entries left out ...)
}

export const QUANT_STATS_ALPHA = 0.05
export const NEEDS_REPLICATES_NOTE = 'Needs at least 2 replicates'

export const groupKey = (name: string): string => name.trim().toLowerCase()

// ---- descriptive -----------------------------------------------------------------------------------------------------------------------------------------------

export function mean(xs: number[]): number {
  let s = 0
  for (const x of xs) s += x
  return s / xs.length
}

export function sampleVariance(xs: number[]): number {
  const m = mean(xs)
  let s = 0
  for (const x of xs) s += (x - m) * (x - m)
  return s / (xs.length - 1)
}

export const sd = (xs: number[]): number => Math.sqrt(sampleVariance(xs))
export const sem = (xs: number[]): number => sd(xs) / Math.sqrt(xs.length)

// ---- special functions -----------------------------------------------------------------------------------------------------------------------------------------

const LANCZOS = [0.9999999999998099, 676.5203681218851, -1259.1392167224028, 771.3234287776531, -176.6150291621406, 12.507343278686905, -0.13857109526572012, 0.000009984369578019572, 1.5056327351493116e-7]

export function lnGamma(x: number): number {
  if (x < 0.5) return Math.log(Math.PI / Math.abs(Math.sin(Math.PI * x))) - lnGamma(1 - x)
  const z = x - 1
  let a = LANCZOS[0]
  const t = z + 7.5
  for (let i = 1; i < 9; i++) a += LANCZOS[i] / (z + i)
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(a)
}

// erfc to about 1e-15: an all-positive series below 2.5, a continued fraction (modified Lentz) above
export function erfc(x: number): number {
  if (x < 0) return 2 - erfc(-x)
  if (x < 2.5) {
    // erf(x) = 2/sqrt(pi) e^{-x^2} sum 2^n x^{2n+1} / (1*3*...*(2n+1))
    let term = x
    let sum = x
    for (let n = 1; n < 200; n++) {
      term *= (2 * x * x) / (2 * n + 1)
      sum += term
      if (term < sum * 1e-17) break
    }
    return 1 - (2 / Math.sqrt(Math.PI)) * Math.exp(-x * x) * sum
  }
  // erfc(x) = e^{-x^2}/sqrt(pi) * 1/(x + (1/2)/(x + 1/(x + (3/2)/(x + 2/(x + ...)))))
  const tiny = 1e-300
  let f = x
  let c = x
  let d = 0
  for (let n = 1; n < 500; n++) {
    const an = n / 2
    d = x + an * d
    if (Math.abs(d) < tiny) d = tiny
    c = x + an / c
    if (Math.abs(c) < tiny) c = tiny
    d = 1 / d
    const delta = c * d
    f *= delta
    if (Math.abs(delta - 1) < 1e-16) break
  }
  return Math.exp(-x * x) / Math.sqrt(Math.PI) / f
}

// standard normal CDF Phi(x)
export const pnorm = (x: number): number => 0.5 * erfc(-x / Math.SQRT2)

// continued fraction for the incomplete beta (modified Lentz)
function betacf(a: number, b: number, x: number): number {
  const tiny = 1e-300
  const qab = a + b
  const qap = a + 1
  const qam = a - 1
  let c = 1
  let d = 1 - (qab * x) / qap
  if (Math.abs(d) < tiny) d = tiny
  d = 1 / d
  let h = d
  for (let m = 1; m <= 10000; m++) {
    const m2 = 2 * m
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2))
    d = 1 + aa * d
    if (Math.abs(d) < tiny) d = tiny
    c = 1 + aa / c
    if (Math.abs(c) < tiny) c = tiny
    d = 1 / d
    h *= d * c
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2))
    d = 1 + aa * d
    if (Math.abs(d) < tiny) d = tiny
    c = 1 + aa / c
    if (Math.abs(c) < tiny) c = tiny
    d = 1 / d
    const del = d * c
    h *= del
    if (Math.abs(del - 1) < 1e-16) break
  }
  return h
}

// regularised incomplete beta I_x(a, b)
export function incompleteBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0
  if (x >= 1) return 1
  const lnFront = lnGamma(a + b) - lnGamma(a) - lnGamma(b) + a * Math.log(x) + b * Math.log(1 - x)
  if (x < (a + 1) / (a + b + 2)) return (Math.exp(lnFront) * betacf(a, b, x)) / a
  return 1 - (Math.exp(lnFront) * betacf(b, a, 1 - x)) / b
}

// two-sided p of Student's t with df degrees of freedom (df may be fractional)
export function tTwoSidedP(t: number, df: number): number {
  if (!Number.isFinite(t)) return 0
  return incompleteBeta(df / (df + t * t), df / 2, 0.5)
}

// upper tail of the F distribution
export function fUpperP(f: number, df1: number, df2: number): number {
  if (f <= 0) return 1
  if (!Number.isFinite(f)) return 0
  return incompleteBeta(df2 / (df2 + df1 * f), df2 / 2, df1 / 2)
}

// ---- studentized range (R nmath/ptukey.c, AS 190 / Copenhaver & Holland 1988), lower tail ----------------------------------------------------------------------

const XLEG = [0.9815606342467192, 0.9041172563704749, 0.7699026741943047, 0.5873179542866175, 0.3678314989981802, 0.1252334085114689]
const ALEG = [0.04717533638651183, 0.10693932599531843, 0.16007832854334622, 0.20316742672306592, 0.2334925365383548, 0.24914704581340277]
const M_SQRT_2PI = 2.5066282746310007

// probability that the range of cc normal means is < w, raised to rr (rr = 1 for Tukey)
function wprob(w: number, rr: number, cc: number): number {
  const nleg = 12
  const ihalf = 6
  const C1 = -30
  const C3 = 60
  const bb = 8
  const wlar = 3
  const wincr1 = 2
  const wincr2 = 3
  const qsqz = w * 0.5
  if (qsqz >= bb) return 1
  let prW = 2 * pnorm(qsqz) - 1
  prW = prW >= 1 ? 1 : Math.pow(prW, cc)
  const wincr = w > wlar ? wincr1 : wincr2
  let blb = qsqz
  const binc = (bb - qsqz) / wincr
  let bub = blb + binc
  let einsum = 0
  const cc1 = cc - 1
  for (let wi = 1; wi <= wincr; wi++) {
    let elsum = 0
    const a = 0.5 * (bub + blb)
    const b = 0.5 * (bub - blb)
    for (let jj = 1; jj <= nleg; jj++) {
      let j: number
      let xx: number
      if (ihalf < jj) {
        j = nleg - jj + 1
        xx = XLEG[j - 1]
      } else {
        j = jj
        xx = -XLEG[j - 1]
      }
      const c = b * xx
      const ac = a + c
      const qexpo = ac * ac
      if (qexpo > C3) break
      const pplus = 2 * pnorm(ac)
      const pminus = 2 * pnorm(ac - w)
      let rinsum = pplus * 0.5 - pminus * 0.5
      if (rinsum >= Math.exp(C1 / cc1)) {
        rinsum = ALEG[j - 1] * Math.exp(-(0.5 * qexpo)) * Math.pow(rinsum, cc1)
        elsum += rinsum
      }
    }
    elsum *= (2 * b * cc) / M_SQRT_2PI
    einsum += elsum
    blb = bub
    bub += binc
  }
  prW += einsum
  if (prW <= Math.exp(C1 / rr)) return 0
  prW = Math.pow(prW, rr)
  return prW >= 1 ? 1 : prW
}

const XLEGQ = [0.9894009349916499, 0.9445750230732326, 0.8656312023878318, 0.755404408355003, 0.6178762444026438, 0.45801677765722737, 0.2816035507792589, 0.09501250983763744]
const ALEGQ = [0.027152459411754096, 0.062253523938647894, 0.09515851168249279, 0.12462897125553388, 0.14959598881657674, 0.16915651939500254, 0.18260341504492358, 0.1894506104550685]

const OUTER_REFINE = 8

// P(studentized range of cc means with df error degrees of freedom < q); rr = number of ranges (1)
export function ptukey(q: number, cc: number, df: number, rr = 1): number {
  const nlegq = 16
  const ihalfq = 8
  const eps1 = -30
  const eps2 = 1e-14
  const dhaf = 100
  const dquar = 800
  const deigh = 5000
  const dlarg = 25000
  if (q <= 0) return 0
  if (df < 2 || rr < 1 || cc < 2) return NaN
  if (!Number.isFinite(q)) return 1
  if (df > dlarg) return wprob(q, rr, cc)
  const f2 = df * 0.5
  let f2lf = f2 * Math.log(df) - df * Math.LN2 - lnGamma(f2)
  const f21 = f2 - 1
  const ff4 = df * 0.25
  // DEVIATION from R (Prompt 305): the outer step is 1/8 of R's ulen with 8 x as many intervals. R's step leaves up to 2e-5 relative error at p ~ 1e-4 for small df
  // (checked against an independent quadrature and against k = 2, where the range is sqrt(2) |t|); the finer step brings it under 1e-8.
  const ulen = (df <= dhaf ? 1 : df <= dquar ? 0.5 : df <= deigh ? 0.25 : 0.125) / OUTER_REFINE
  f2lf += Math.log(ulen)
  let ans = 0
  for (let i = 1; i <= 50 * OUTER_REFINE; i++) {
    let otsum = 0
    const twa1 = (2 * i - 1) * ulen
    for (let jj = 1; jj <= nlegq; jj++) {
      let j: number
      let t1: number
      if (ihalfq < jj) {
        j = jj - ihalfq - 1
        t1 = f2lf + f21 * Math.log(twa1 + XLEGQ[j] * ulen) - (XLEGQ[j] * ulen + twa1) * ff4
      } else {
        j = jj - 1
        t1 = f2lf + f21 * Math.log(twa1 - XLEGQ[j] * ulen) + (XLEGQ[j] * ulen - twa1) * ff4
      }
      if (t1 >= eps1) {
        const qsqz = ihalfq < jj ? q * Math.sqrt((XLEGQ[j] * ulen + twa1) * 0.5) : q * Math.sqrt((-(XLEGQ[j] * ulen) + twa1) * 0.5)
        const wprb = wprob(qsqz, rr, cc)
        otsum += wprb * ALEGQ[j] * Math.exp(t1)
      }
    }
    if (i * ulen >= 1 && otsum <= eps2) break
    ans += otsum
  }
  return ans > 1 ? 1 : ans
}

// ---- tests -----------------------------------------------------------------------------------------------------------------------------------------------------

export function welchTTest(x: number[], y: number[]): { t: number; df: number; p: number } {
  const vx = sampleVariance(x) / x.length
  const vy = sampleVariance(y) / y.length
  const se = Math.sqrt(vx + vy)
  const diff = mean(x) - mean(y)
  if (se === 0) {
    // both groups without spread: equal means = no difference (p 1); different means = an infinite t (p 0)
    return { t: diff === 0 ? 0 : diff > 0 ? Infinity : -Infinity, df: x.length + y.length - 2, p: diff === 0 ? 1 : 0 }
  }
  const t = diff / se
  const df = (vx + vy) * (vx + vy) / ((vx * vx) / (x.length - 1) + (vy * vy) / (y.length - 1))
  return { t, df, p: tTwoSidedP(t, df) }
}

export function oneWayAnova(groups: number[][]): { f: number; df1: number; df2: number; p: number; mse: number } {
  const all = groups.flat()
  const grand = mean(all)
  let ssb = 0
  let ssw = 0
  for (const g of groups) {
    const m = mean(g)
    ssb += g.length * (m - grand) * (m - grand)
    for (const x of g) ssw += (x - m) * (x - m)
  }
  const df1 = groups.length - 1
  const df2 = all.length - groups.length
  const mse = ssw / df2
  const f = mse === 0 ? (ssb === 0 ? 0 : Infinity) : ssb / df1 / mse
  return { f, df1, df2, p: fUpperP(f, df1, df2), mse }
}

// Tukey HSD (Tukey-Kramer for unequal n): every pair, in group order
export function tukeyHsd(groups: number[][]): Array<{ i: number; j: number; q: number; p: number; df: number }> {
  const { df2, mse } = oneWayAnova(groups)
  const k = groups.length
  const out: Array<{ i: number; j: number; q: number; p: number; df: number }> = []
  for (let i = 0; i < k; i++) {
    for (let j = i + 1; j < k; j++) {
      const diff = Math.abs(mean(groups[i]) - mean(groups[j]))
      const se = Math.sqrt((mse / 2) * (1 / groups[i].length + 1 / groups[j].length))
      const q = se === 0 ? (diff === 0 ? 0 : Infinity) : diff / se
      const p = q === 0 ? 1 : Number.isFinite(q) ? Math.min(1, Math.max(0, 1 - ptukey(q, k, df2))) : 0
      out.push({ i, j, q, p, df: df2 })
    }
  }
  return out
}

// ---- formatting ------------------------------------------------------------------------------------------------------------------------------------------------

export function starsFor(p: number): QuantStars {
  if (p < 0.001) return '***'
  if (p < 0.01) return '**'
  if (p < QUANT_STATS_ALPHA) return '*'
  return 'ns'
}

// RS-3: p to 2 significant figures, `p < 0.001` below that
export function formatP(p: number): string {
  if (p < 0.001) return 'p < 0.001'
  return Number(p.toPrecision(2)).toString()
}

// the DEFAULT decimals: mean / SD / SEM to 3 significant figures
export function sig3(x: number | null): string {
  if (x === null || !Number.isFinite(x)) return '—'
  if (x === 0) return '0'
  const abs = Math.abs(x)
  if (abs >= 1e6 || abs < 1e-4) return x.toPrecision(3)
  return Number(x.toPrecision(3)).toString()
}

export const testLabel = (test: QuantStatsTest): string => (test === 'welch' ? "Welch's t-test" : "Tukey's HSD")

// ---- the statistics of one table (plus pooled blots) -----------------------------------------------------------------------------------------------------------

// RS-2: with a control group each value is divided by the mean of the control group ON THE SAME IMAGE (so separate blots pool). Entries of an image that has no
// control entry cannot be scaled: they are left out, with a note.
export function computeQuantStatistics(values: QuantStatsValue[], controlGroup: string | null): QuantStatistics {
  const notes: string[] = []
  const named = values.filter((v) => v.group.trim() !== '' && Number.isFinite(v.value))
  let used = named
  const controlKey = controlGroup !== null && controlGroup.trim() !== '' ? groupKey(controlGroup) : null
  if (controlKey !== null) {
    const byImage = new Map<string, number[]>()
    for (const v of named) if (groupKey(v.group) === controlKey) byImage.set(v.imageId, [...(byImage.get(v.imageId) ?? []), v.value])
    let dropped = 0
    used = []
    for (const v of named) {
      const ctrl = byImage.get(v.imageId)
      const m = ctrl === undefined ? 0 : mean(ctrl)
      if (ctrl === undefined || m === 0) {
        dropped++
        continue
      }
      used.push({ ...v, value: v.value / m })
    }
    if (dropped > 0) notes.push(`${dropped} ${dropped === 1 ? 'entry' : 'entries'} left out: no control group entry on the same image`)
  }
  const order: string[] = []
  const names = new Map<string, string>()
  const byGroup = new Map<string, number[]>()
  for (const v of used) {
    const key = groupKey(v.group)
    if (!names.has(key)) {
      names.set(key, v.group.trim())
      order.push(key)
    }
    byGroup.set(key, [...(byGroup.get(key) ?? []), v.value])
  }
  const groups: QuantStatsGroup[] = order.map((key) => {
    const xs = byGroup.get(key) ?? []
    const tested = xs.length >= 2
    return { name: names.get(key) ?? key, n: xs.length, mean: xs.length > 0 ? mean(xs) : null, sd: tested ? sd(xs) : null, sem: tested ? sem(xs) : null, values: xs, tested }
  })
  if (groups.some((g) => !g.tested)) notes.push(`${groups.filter((g) => !g.tested).map((g) => g.name).join(', ')}: ${NEEDS_REPLICATES_NOTE}`)
  const testable = groups.filter((g) => g.tested)
  const controlName = controlKey === null ? null : (names.get(controlKey) ?? controlGroup?.trim() ?? null)
  if (testable.length < 2) return { groups, test: null, anova: null, comparisons: [], controlGroup: controlName, notes }
  if (testable.length === 2) {
    const r = welchTTest(testable[0].values, testable[1].values)
    return {
      groups,
      test: 'welch',
      anova: null,
      comparisons: [{ a: testable[0].name, b: testable[1].name, p: r.p, stars: starsFor(r.p), test: 'welch', statistic: r.t, df: r.df }],
      controlGroup: controlName,
      notes
    }
  }
  const sets = testable.map((g) => g.values)
  const a = oneWayAnova(sets)
  const comparisons = tukeyHsd(sets).map((c) => ({ a: testable[c.i].name, b: testable[c.j].name, p: c.p, stars: starsFor(c.p), test: 'anova-tukey' as const, statistic: c.q, df: c.df }))
  return { groups, test: 'anova-tukey', anova: { f: a.f, df1: a.df1, df2: a.df2, p: a.p }, comparisons, controlGroup: controlName, notes }
}

// RS-5: the sentence `Copy legend text` adds (null when there is nothing tested)
export function statisticsLegendSentence(stats: Pick<QuantStatistics, 'test'> & { groups: ReadonlyArray<{ n: number }> }, errorBars: QuantErrorBars = 'sd'): string | null {
  if (stats.test === null) return null
  const ns = [...new Set(stats.groups.filter((g) => g.n >= 2).map((g) => g.n))].sort((a, b) => a - b)
  const n = ns.length === 1 ? `n = ${ns[0]}` : `n = ${Math.min(...ns)}-${Math.max(...ns)}`
  const test = stats.test === 'welch' ? "Welch's t-test" : "one-way ANOVA with Tukey's test"
  return `Bars show mean ± ${errorBars === 'sd' ? 'SD' : 'SEM'} of ${n} replicates; ${test}.`
}

// the passport / Open Blot record (RS-5)
export interface QuantStatisticsRecord {
  groups: Array<{ name: string; n: number; mean: number | null; sd: number | null; sem: number | null }>
  test: QuantStatsTest | null
  comparisons: Array<{ a: string; b: string; p: number; stars: QuantStars }>
  controlGroup: string | null
  pooledImages: string[]
}

export function statisticsRecord(stats: QuantStatistics, pooledImages: string[]): QuantStatisticsRecord {
  return {
    groups: stats.groups.map((g) => ({ name: g.name, n: g.n, mean: g.mean, sd: g.sd, sem: g.sem })),
    test: stats.test,
    comparisons: stats.comparisons.map((c) => ({ a: c.a, b: c.b, p: c.p, stars: c.stars })),
    controlGroup: stats.controlGroup,
    pooledImages
  }
}

// RS-5: the two statistics tables after the rows of the quant table export (header lines exact: the group table, then the comparisons table). `sep` ','
// with CSV quoting, or '\t' for the tab-separated `Copy table` (a tab inside a name becomes a space). Numbers full precision; empty for none.
const csvQuote = (s: string): string => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)
export function statisticsCsvLines(stats: QuantStatistics, sep: ',' | '\t' = ','): string[] {
  const q = sep === ',' ? csvQuote : (s: string): string => s.replace(/[\t\n]/g, ' ')
  const lines: string[] = ['', 'Statistics', ['Group', 'n', 'Mean', 'SD', 'SEM'].join(sep)]
  for (const g of stats.groups) lines.push([q(g.name), String(g.n), g.mean === null ? '' : String(g.mean), g.sd === null ? '' : String(g.sd), g.sem === null ? '' : String(g.sem)].join(sep))
  if (stats.comparisons.length > 0) {
    lines.push('', ['Comparison', 'Test', 'p', 'Significance'].join(sep))
    for (const c of stats.comparisons) lines.push([q(`${c.a} vs ${c.b}`), q(testLabel(c.test)), String(c.p), c.stars].join(sep))
  }
  return lines
}

// significance brackets above the bars (RS-4): p < 0.05 unless showNs; stacked without overlapping, lowest first (DEFAULT): a pair spanning fewer bars sits lower
export interface QuantBracket {
  from: number // group index
  to: number
  level: number // 0 = lowest
  label: string // stars
}

export function bracketLayout(stats: QuantStatistics, showNs = false): QuantBracket[] {
  const index = new Map(stats.groups.map((g, i) => [g.name, i] as const))
  const wanted = stats.comparisons
    .filter((c) => showNs || c.p < QUANT_STATS_ALPHA)
    .map((c) => {
      const i = index.get(c.a) ?? 0
      const j = index.get(c.b) ?? 0
      return { from: Math.min(i, j), to: Math.max(i, j), label: c.stars }
    })
    .sort((x, y) => x.to - x.from - (y.to - y.from) || x.from - y.from)
  const levels: Array<Array<[number, number]>> = []
  const out: QuantBracket[] = []
  for (const w of wanted) {
    let level = 0
    while (levels[level]?.some(([a, b]) => !(w.to < a || w.from > b))) level++
    if (levels[level] === undefined) levels[level] = []
    levels[level].push([w.from, w.to])
    out.push({ ...w, level })
  }
  return out
}

// ---- per-image view settings (RS-2 DEFAULT: UI state in the app settings, not the schema) ---------------------------------------------------------------------

export type QuantErrorBars = 'sd' | 'sem'
export type QuantChartShow = 'lanes' | 'groups'

export interface QuantStatsViewSettings {
  controlGroup: string | null
  extraImageIds: string[] // `Add another blot…`: the other images pooled into this image's statistics
  show: QuantChartShow | null // null = the DEFAULT (`Groups` when any group has n >= 2, else `Lanes`)
  errorBars: QuantErrorBars
  showNs: boolean
}

export const DEFAULT_QUANT_STATS_VIEW: QuantStatsViewSettings = { controlGroup: null, extraImageIds: [], show: null, errorBars: 'sd', showNs: false }

export function normalizeQuantStatsView(value: unknown): QuantStatsViewSettings {
  if (typeof value !== 'object' || value === null) return { ...DEFAULT_QUANT_STATS_VIEW, extraImageIds: [] }
  const v = value as Record<string, unknown>
  return {
    controlGroup: typeof v.controlGroup === 'string' && v.controlGroup.trim() !== '' ? v.controlGroup : null,
    extraImageIds: Array.isArray(v.extraImageIds) ? [...new Set(v.extraImageIds.filter((x): x is string => typeof x === 'string'))].slice(0, 200) : [],
    show: v.show === 'lanes' || v.show === 'groups' ? v.show : null,
    errorBars: v.errorBars === 'sem' ? 'sem' : 'sd',
    showNs: v.showNs === true
  }
}

export function normalizeQuantStatsViews(value: unknown): Record<string, QuantStatsViewSettings> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
  const out: Record<string, QuantStatsViewSettings> = {}
  for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, 5000)) out[k] = normalizeQuantStatsView(v)
  return out
}

// RS-4 DEFAULT: `Groups` when any group has n >= 2
export const effectiveChartShow = (view: QuantStatsViewSettings, stats: QuantStatistics | null): QuantChartShow =>
  view.show ?? (stats !== null && stats.groups.some((g) => g.n >= 2) ? 'groups' : 'lanes')

// RS-4: the `Show: Groups` input of the shared chart layout (chartLayout.ts ChartLayoutGroups): bar = mean, error = SD or SEM, every replicate a dot, brackets for
// p < 0.05 (all pairs with `Show ns`)
export function groupChartInput(
  stats: QuantStatistics,
  errorBars: QuantErrorBars,
  showNs: boolean,
  colourOf: (groupName: string, index: number) => string
): { groups: Array<{ label: string; mean: number | null; error: number | null; values: number[]; colour: string }>; brackets: QuantBracket[] } {
  return {
    groups: stats.groups.map((g, i) => ({ label: g.name, mean: g.mean, error: errorBars === 'sem' ? g.sem : g.sd, values: [...g.values], colour: colourOf(g.name, i) })),
    brackets: bracketLayout(stats, showNs)
  }
}
