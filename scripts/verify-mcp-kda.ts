// Prompt 264 (spec Rev 323 KD-1, LP-1) - the arithmetic of estimate_kda and of the lane-profile peaks (src/main/mcp/kdaEstimate.ts), plain Node:
//  - marks 250, 100, 50, 25 kDa at crop heights 20, 80, 140, 220 px: exact log10-linear values between neighbouring marks (the geometric means half-way), the marks
//    themselves exact, the two marks each estimate lies between; above the top and below the bottom: extrapolated from the nearest two, flagged;
//  - one mark (or two with the same value) -> the needs-two text; marks out of order (kDa rising downwards, or two values at one height) -> the not-in-order text;
//  - two ladders (the same kDa twice) are averaged; marks without a value are ignored;
//  - peaks: two gaussian bands found at their centres with the full width at half height (2.3548 sigma); a flat profile and noise below 5 % of the range give none;
//    two maxima closer than 3 points give one (the higher); a flat top counts once at its middle;
//  - the module imports nothing (pure arithmetic: no database, no file, no Electron).
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-mcp-kda.js
import fs from 'node:fs'
import path from 'node:path'
import { estimateKdaAt, findPeaks, KDA_OUTSIDE_FLAG, kdaLadder, MSG_KDA_MIXED_UNITS, MSG_KDA_NEEDS_TWO, MSG_KDA_NOT_IN_ORDER, PEAK_RULE, type KdaLadder } from '../src/main/mcp/kdaEstimate'

const log: string[] = []
let failures = 0
function check(ok: boolean, what: string, detail = ''): void {
  if (ok) log.push(`  ok ${what}`)
  else {
    failures++
    log.push(`  FAIL ${what}${detail ? `: ${detail}` : ''}`)
  }
}
const near = (a: number, b: number, tol = 1e-9): boolean => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b))

function run(): void {
  const marks = [
    { kda: 25, height: 220 },
    { kda: 250, height: 20 },
    { kda: 50, height: 140 },
    { kda: 100, height: 80 }
  ]
  const l = kdaLadder(marks)
  check(l.ok && l.marks.map((m) => m.kda).join(',') === '250,100,50,25', 'four marks: a ladder from top to bottom (250, 100, 50, 25 kDa)', JSON.stringify(l))
  if (!l.ok) return
  const lad: KdaLadder = l
  const cases: Array<[number, number, [number, number]]> = [
    [50, Math.sqrt(250 * 100), [250, 100]],
    [110, Math.sqrt(100 * 50), [100, 50]],
    [180, Math.sqrt(50 * 25), [50, 25]],
    [40, 250 * (100 / 250) ** (20 / 60), [250, 100]],
    [20, 250, [250, 100]],
    [80, 100, [250, 100]],
    [140, 50, [100, 50]],
    [220, 25, [50, 25]]
  ]
  for (const [h, want, pair] of cases) {
    const e = estimateKdaAt(lad, h)
    check(near(e.estimatedKda, want) && e.between[0].kda === pair[0] && e.between[1].kda === pair[1] && !e.outsideMarkerRange, `height ${h} px: ${want.toFixed(4)} kDa (log-linear between ${pair[0]} and ${pair[1]}), not flagged`, JSON.stringify(e))
  }
  const above = estimateKdaAt(lad, 0)
  check(near(above.estimatedKda, 250 * 2.5 ** (1 / 3)) && above.outsideMarkerRange && above.between[0].kda === 250 && above.between[1].kda === 100, `above the top mark (0 px): extrapolated from 250 / 100 = ${above.estimatedKda.toFixed(3)} kDa, flagged`)
  const below = estimateKdaAt(lad, 250)
  check(near(below.estimatedKda, 50 * 0.5 ** (110 / 80)) && below.outsideMarkerRange && below.between[0].kda === 50 && below.between[1].kda === 25, `below the bottom mark (250 px): extrapolated from 50 / 25 = ${below.estimatedKda.toFixed(3)} kDa, flagged`)
  check(KDA_OUTSIDE_FLAG === 'outside the marker range (less reliable)', 'the flag text is the spec\'s')

  const one = kdaLadder([{ kda: 100, height: 50 }])
  check(!one.ok && one.reason === MSG_KDA_NEEDS_TWO && MSG_KDA_NEEDS_TWO === 'Needs at least two MW marks with kDa values on this crop.', 'one mark: the needs-two text', JSON.stringify(one))
  const noValue = kdaLadder([{ kda: 100, height: 50 }, { kda: null, height: 90 }])
  check(!noValue.ok && noValue.reason === MSG_KDA_NEEDS_TWO, 'one mark with a value and one without: the needs-two text')
  const same = kdaLadder([{ kda: 100, height: 50 }, { kda: 100, height: 52 }])
  check(!same.ok && same.reason === MSG_KDA_NEEDS_TWO, 'two marks of one value (two ladders, one band): the needs-two text')
  const reversed = kdaLadder([{ kda: 100, height: 20 }, { kda: 250, height: 80 }, { kda: 50, height: 140 }])
  check(!reversed.ok && reversed.reason === MSG_KDA_NOT_IN_ORDER && MSG_KDA_NOT_IN_ORDER === 'The MW marks on this crop are not in order; check them in BlotStudio.', 'marks out of order (100 above 250): the not-in-order text, no number', JSON.stringify(reversed))
  const level = kdaLadder([{ kda: 100, height: 50 }, { kda: 50, height: 50 }])
  check(!level.ok && level.reason === MSG_KDA_NOT_IN_ORDER, 'two values at one height: the not-in-order text')
  const twoLadders = kdaLadder([{ kda: 250, height: 20 }, { kda: 250, height: 22 }, { kda: 100, height: 80 }, { kda: 100, height: 84 }, { kda: null, height: 5 }])
  check(twoLadders.ok && twoLadders.marks.length === 2 && twoLadders.marks[0].height === 21 && twoLadders.marks[1].height === 82, 'two ladders: marks of the same value averaged (21 and 82 px); a mark without a value ignored', JSON.stringify(twoLadders))

  // Prompt 333 (LD-9): the same arithmetic in bp and nt; no estimate across units
  const dna = kdaLadder([{ kda: 2000, unit: 'bp', height: 50 }, { kda: 500, unit: 'bp', height: 150 }])
  check(dna.ok && dna.unit === 'bp' && near(estimateKdaAt(dna, 100).estimatedKda, 1000), 'bp marks: 1000 bp half way between 2000 and 500, unit bp')
  check(lad.unit === 'kDa', 'marks without a unit are kDa')
  // Prompt 335 (UN-3): kb and bp are one unit with one stored number
  const kb = kdaLadder([{ kda: 2000, unit: 'kb', height: 50 }, { kda: 500, unit: 'bp', height: 150 }])
  check(kb.ok && near(estimateKdaAt(kb, 100).estimatedKda, 1000), 'kb and bp marks make one ladder, estimates in bp')
  const mixed = kdaLadder([{ kda: 2000, unit: 'bp', height: 50 }, { kda: 50, height: 150 }])
  check(!mixed.ok && mixed.reason === MSG_KDA_MIXED_UNITS, 'marks of two units: no estimate')

  // peaks: background 10, bands at 60 (height 200, sigma 5) and 180 (height 100, sigma 8) on 240 points
  const n = 240
  const positions = Array.from({ length: n }, (_, i) => i + 0.5)
  const g = (x: number, c: number, s: number, a: number): number => a * Math.exp(-((x - c) ** 2) / (2 * s * s))
  const pts = positions.map((x) => 10 + g(x, 60.5, 5, 200) + g(x, 180.5, 8, 100))
  const p = findPeaks(pts, positions)
  check(p.peaks.length === 2 && near(p.peaks[0].position, 60.5) && near(p.peaks[1].position, 180.5), 'two gaussian bands: two peaks at their centres (60.5, 180.5)', JSON.stringify(p.peaks.map((k) => k.position)))
  check(p.peaks.length === 2 && Math.abs(p.peaks[0].widthAtHalfHeight - 2.3548 * 5) < 0.3 && Math.abs(p.peaks[1].widthAtHalfHeight - 2.3548 * 8) < 0.3, `width at half height = 2.3548 sigma (${p.peaks.map((k) => k.widthAtHalfHeight.toFixed(2)).join(', ')})`)
  check(near(p.background, 10, 1e-3) && p.peaks.length === 2 && near(p.peaks[0].aboveBackground, 200, 1e-3), `background = the mean of the lowest 10 % (${p.background.toFixed(4)}); height above it 200`)
  const flat = findPeaks(Array(50).fill(7), positions.slice(0, 50))
  check(flat.peaks.length === 0, 'a flat profile: no peak')
  const wobble = positions.map((x, i) => 100 + g(x, 120.5, 6, 100) + (i % 7 === 3 && i < 60 ? 3 : 0)) // baseline wiggles only
  const w = findPeaks(wobble, positions)
  check(w.peaks.length === 1 && near(w.peaks[0].position, 120.5), 'wiggles under 5 % of the range are not peaks (one band found)', JSON.stringify(w.peaks.map((k) => k.position)))
  const close = findPeaks([0, 0, 0, 5, 9, 6, 8, 3, 0, 0, 0], positions.slice(0, 11))
  check(close.peaks.length === 1 && close.peaks[0].index === 4, 'two maxima 2 points apart: one peak (the higher)', JSON.stringify(close.peaks))
  const top = findPeaks([0, 0, 2, 8, 8, 8, 2, 0, 0, 0], positions.slice(0, 10))
  check(top.peaks.length === 1 && top.peaks[0].index === 4, 'a flat top counts once, at its middle', JSON.stringify(top.peaks))
  check(/lowest 10 %/.test(PEAK_RULE) && /5 %/.test(PEAK_RULE) && /prominence/.test(PEAK_RULE) && /3 points apart/.test(PEAK_RULE), 'the stated rule names prominence, threshold, spacing and background')
  // Prompt 271 (B-4): prominence. A noisy shoulder: point 75 on the big band's flank raised by 14 (88.9, above its neighbours 85.1 and 65.6) is a local maximum
  // 79 above the background (the old rule counted it), but it rises only 3.9 above the higher of its two lowest points (85.1 toward the band, ~10 toward the end),
  // under 5 % of the range (~10), so it is not a peak; the two real bands are
  const shoulder = positions.map((x, i) => 10 + g(x, 60.5, 10, 200) + g(x, 150.5, 8, 80) + (i === 75 ? 14 : 0))
  const sh = findPeaks(shoulder, positions)
  check(sh.peaks.length === 2 && near(sh.peaks[0].position, 60.5) && near(sh.peaks[1].position, 150.5), 'a noisy shoulder (a wiggle on the band\'s flank) is not a peak; the two real bands are', JSON.stringify(sh.peaks.map((k) => [k.position, Number(k.prominence.toFixed(2))])))
  const overlap = findPeaks(positions.map((x) => 10 + g(x, 60.5, 8, 200) + g(x, 85.5, 8, 120)), positions)
  check(overlap.peaks.length === 2 && overlap.peaks[1].prominence < overlap.peaks[1].aboveBackground && overlap.peaks[1].prominence >= 0.05 * overlap.range, 'two overlapping bands: both peaks; the smaller one\'s prominence is measured from the dip between them (less than its height above background)', JSON.stringify(overlap.peaks.map((k) => [k.position, Number(k.prominence.toFixed(2)), Number(k.aboveBackground.toFixed(2))])))
  const tall = p.peaks[0]
  check(p.peaks.length === 2 && near(tall.prominence, tall.value - Math.max(pts[0], pts[n - 1]), 1e-6), 'the highest peak: prominence from the higher of the profile\'s two ends (no higher point on either side)', JSON.stringify(p.peaks.map((k) => k.prominence)))

  const src = fs.readFileSync(path.resolve('src/main/mcp/kdaEstimate.ts'), 'utf8')
  check(!/^\s*import\s/m.test(src), 'kdaEstimate.ts imports nothing (pure arithmetic)')
}

try {
  run()
} catch (error) {
  failures++
  log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
}
console.log(log.join('\n'))
console.log(failures === 0 ? 'verify-mcp-kda: all checks passed' : `verify-mcp-kda: ${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
