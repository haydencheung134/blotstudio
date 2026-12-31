// Prompt 264 (spec Rev 323 KD-1, LP-1) - the arithmetic of the AI assistant's kDa estimates and lane-profile peaks, on stored values only (nothing measured into
// the library, nothing stored). Pure: no database, no file, no Electron, so a plain-Node test can check the numbers.
//   estimateKdaAt: linear in log10(kDa) between the two neighbouring MW marks (the usual rule); outside the marks: extrapolated from the nearest two and flagged.
//   findPeaks:     local maxima whose prominence (above the higher of the two lowest points toward the nearest higher point on each side) is at least 5 % of its range
//                  (Prompt 271, B-4; was: above the background), at least 3 points apart; no smoothing.

// Prompt 333 (LD-9): the same rule in the marks' own unit (kDa, kb, bp or nt; the numbers of kb marks are in bp, so kb and bp marks go together, Prompt 335); the `kda` names stay (stored ids), `unit` says what the number is.
type MwUnit = 'kDa' | 'kb' | 'bp' | 'nt' // shared/mwUnits.ts MwUnit; this file imports nothing

export const MSG_KDA_NEEDS_TWO = 'Needs at least two MW marks with kDa values on this crop.'
export const MSG_KDA_MIXED_UNITS = 'The MW marks on this crop have different units (kDa, kb or bp, nt); no estimate is made.'
export const MSG_KDA_NOT_IN_ORDER = 'The MW marks on this crop are not in order; check them in BlotStudio.'
export const KDA_OUTSIDE_FLAG = 'outside the marker range (less reliable)'
export const kdaMethod = (unit: string): string => `linear in log10(${unit === 'kb' ? 'bp' : unit}) between the two neighbouring MW marks; outside the marks, extrapolated from the nearest two (flagged)`
export const KDA_METHOD = kdaMethod('kDa')

export interface KdaMark {
  kda: number | null
  unit?: MwUnit // absent = kDa
  height: number // any unit, growing downwards (crop px or a fraction of the height)
}

export interface KdaLadder {
  ok: true
  unit: MwUnit
  marks: Array<{ kda: number; height: number }> // one per kDa value (marks with the same value averaged), top to bottom
}

export type KdaLadderResult = KdaLadder | { ok: false; reason: string }

export interface KdaEstimate {
  estimatedKda: number
  between: [{ kda: number; height: number }, { kda: number; height: number }]
  outsideMarkerRange: boolean
}

// the usable marks of a crop: those with a value, all in one unit; marks with the same value (two ladders) are averaged; the size must fall from top to bottom
export function kdaLadder(marks: readonly KdaMark[]): KdaLadderResult {
  const byValue = new Map<number, number[]>()
  const units = new Set<MwUnit>()
  for (const m of marks) {
    if (typeof m.kda !== 'number' || !Number.isFinite(m.kda) || m.kda <= 0 || !Number.isFinite(m.height)) continue
    const list = byValue.get(m.kda) ?? []
    list.push(m.height)
    units.add(m.unit ?? 'kDa')
    byValue.set(m.kda, list)
  }
  if (units.has('kb')) units.delete('bp')
  if (units.size > 1) return { ok: false, reason: MSG_KDA_MIXED_UNITS }
  if (byValue.size < 2) return { ok: false, reason: units.size === 1 && !units.has('kDa') ? MSG_KDA_NEEDS_TWO.replace('kDa', [...units][0]) : MSG_KDA_NEEDS_TWO }
  const ladder = [...byValue.entries()].map(([kda, hs]) => ({ kda, height: hs.reduce((s, h) => s + h, 0) / hs.length })).sort((a, b) => a.height - b.height || b.kda - a.kda)
  for (let i = 1; i < ladder.length; i++) if (!(ladder[i].height > ladder[i - 1].height && ladder[i].kda < ladder[i - 1].kda)) return { ok: false, reason: MSG_KDA_NOT_IN_ORDER }
  return { ok: true, unit: [...units][0], marks: ladder }
}

export function estimateKdaAt(ladder: KdaLadder, height: number): KdaEstimate {
  const m = ladder.marks
  let i = 0 // the pair (i, i + 1)
  while (i < m.length - 2 && height > m[i + 1].height) i++
  const a = m[i]
  const b = m[i + 1]
  const t = (height - a.height) / (b.height - a.height)
  const log = Math.log10(a.kda) + t * (Math.log10(b.kda) - Math.log10(a.kda))
  return { estimatedKda: 10 ** log, between: [a, b], outsideMarkerRange: height < m[0].height || height > m[m.length - 1].height }
}

export const roundKda = (v: number): number => Number(v.toPrecision(4))

// ---------------------------------------------------------------- peaks of a profile
export const PEAK_RULE =
  'A peak is a local maximum of the returned points (a flat top counts once, at its middle; no smoothing) whose prominence is at least 5 % of the profile’s range (highest minus lowest point): prominence = its height minus the HIGHER of the two lowest points between it and the nearest higher point on each side (or the profile’s end there), so a wiggle on a band’s shoulder is not a peak; two peaks are at least 3 points apart (of two closer ones the higher is kept). Height above background and width use the profile’s own background (the mean of its lowest 10 % of points); width is the full width at half height above that background, interpolated between points.'

export interface Peak {
  index: number // point index (the middle of a flat top may be .5)
  position: number // profile position (same units as `positions`)
  value: number
  prominence: number // Prompt 271 (B-4): height minus the higher of the two lowest points between it and the nearest higher point on each side (or the end)
  aboveBackground: number
  widthAtHalfHeight: number // profile position units
  widthReachesEnd: boolean
}

export interface PeakResult {
  background: number
  range: number
  peaks: Peak[]
}

export function findPeaks(points: readonly number[], positions: readonly number[]): PeakResult {
  const n = points.length
  if (n === 0) return { background: 0, range: 0, peaks: [] }
  const sorted = [...points].sort((a, b) => a - b)
  const low = sorted.slice(0, Math.max(1, Math.ceil(n * 0.1)))
  const background = low.reduce((s, v) => s + v, 0) / low.length
  const range = sorted[n - 1] - sorted[0]
  if (!(range > 0) || n < 3) return { background, range, peaks: [] }
  // Prompt 271 (B-4): prominence, measured from the higher of the two lowest points between the maximum and the nearest higher point on each side (or the end)
  const lowestToward = (start: number, step: 1 | -1, v: number): number => {
    let low = Infinity
    for (let k = start; k >= 0 && k < n; k += step) {
      if (points[k] > v) break
      if (points[k] < low) low = points[k]
    }
    return low
  }
  const candidates: Array<{ index: number; from: number; to: number; value: number; prominence: number }> = []
  let i = 1
  while (i < n - 1) {
    let j = i
    while (j + 1 < n && points[j + 1] === points[i]) j++ // a flat top i..j
    if (j < n - 1 && points[i] > points[i - 1] && points[i] > points[j + 1]) {
      const prominence = points[i] - Math.max(lowestToward(i - 1, -1, points[i]), lowestToward(j + 1, 1, points[i]))
      if (prominence >= 0.05 * range) candidates.push({ index: (i + j) / 2, from: i, to: j, value: points[i], prominence })
    }
    i = j + 1
  }
  const kept: typeof candidates = []
  for (const c of [...candidates].sort((a, b) => b.value - a.value || a.index - b.index)) if (kept.every((k) => Math.abs(k.index - c.index) >= 3)) kept.push(c)
  kept.sort((a, b) => a.index - b.index)
  const posAt = (x: number): number => {
    const k = Math.max(0, Math.min(n - 1, Math.floor(x)))
    const k1 = Math.min(n - 1, k + 1)
    return positions[k] + (x - k) * (positions[k1] - positions[k])
  }
  const peaks = kept.map((c): Peak => {
    const half = background + (c.value - background) / 2
    let reachesEnd = false
    let l = c.from
    while (l > 0 && points[l - 1] >= half) l--
    let left: number
    if (l === 0) {
      left = 0
      reachesEnd = true
    } else left = l - 1 + (half - points[l - 1]) / (points[l] - points[l - 1])
    let r = c.to
    while (r < n - 1 && points[r + 1] >= half) r++
    let right: number
    if (r === n - 1) {
      right = n - 1
      reachesEnd = true
    } else right = r + (points[r] - half) / (points[r] - points[r + 1])
    return { index: c.index, position: posAt(c.index), value: c.value, prominence: c.prominence, aboveBackground: c.value - background, widthAtHalfHeight: posAt(right) - posAt(left), widthReachesEnd: reachesEnd }
  })
  return { background, range, peaks }
}
