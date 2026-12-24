// §8.9.12 — pure checks for loading-control normalisation (plain node, no DB/Electron).
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-quant-normalisation.js
import { computeNormalisation, formatNormalised, NORM_REASONS, type NormChannel, type NormSignalRow } from '../src/shared/quantNormalisation'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

const sig = (regionId: string, entryNumber: number, backgroundSubtracted: number | null, pixelCount: number | null = 100): NormSignalRow => ({ regionId, entryNumber, pixelCount, backgroundSubtracted })
const channel = (channelId: string, signals: NormSignalRow[], hasBackground = true): NormChannel => ({ channelId, hasBackground, signals })
const cell = (channels: NormChannel[], control: string | null, channelId: string, regionId: string) => computeNormalisation(channels, control).get(channelId)?.get(regionId)

// --- the ratio: target BSV / control BSV, matched by Entry number ----------------------------------------
{
  const target = channel('C1', [sig('t1', 1, 300), sig('t2', 2, 90), sig('t3', 3, 50)])
  const control = channel('C2', [sig('c1', 1, 150), sig('c2', 2, 300), sig('c3', 3, 200)])
  const all = [target, control]
  assert(cell(all, 'C2', 'C1', 't1')!.normalised === 2 && cell(all, 'C2', 'C1', 't1')!.controlValue === 150, 'lane 1: 300 / 150 = 2, control value 150')
  assert(cell(all, 'C2', 'C1', 't2')!.normalised === 0.3, 'lane 2: 90 / 300')
  assert(cell(all, 'C2', 'C1', 't3')!.normalised === 0.25 && cell(all, 'C2', 'C1', 't3')!.reason === null, 'lane 3: 50 / 200, no reason')
  // matching is by Entry number, NOT by array position
  const shuffled = channel('C2', [sig('c3', 3, 200), sig('c1', 1, 150), sig('c2', 2, 300)])
  assert(cell([target, shuffled], 'C2', 'C1', 't1')!.normalised === 2, 'the control rows may arrive in any order: lane k is Entry number k')
  console.log('ratio: matched by Entry number')
}

// --- 3-decimal formatting input ---------------------------------------------------------------------------------
{
  assert(formatNormalised(1 / 3) === '0.333' && formatNormalised(2 / 3) === '0.667', 'rounded to 3 decimals')
  assert(formatNormalised(2) === '2.000' && formatNormalised(0.0004) === '0.000' && formatNormalised(-1.5) === '-1.500', 'always 3 decimals, sign kept')
  assert(formatNormalised(null) === '—', 'null renders as an em dash')
  const target = channel('C1', [sig('t1', 1, 1)])
  const control = channel('C2', [sig('c1', 1, 3)])
  const value = cell([target, control], 'C2', 'C1', 't1')!.normalised!
  assert(value === 1 / 3 && formatNormalised(value) === '0.333', 'the function returns the unrounded ratio; formatting is separate')
  console.log('formatting: 3 decimals')
}

// --- negative target: negative ratio, never abs() ---------------------------------------------------------------
{
  const result = cell([channel('C1', [sig('t1', 1, -150)]), channel('C2', [sig('c1', 1, 100)])], 'C2', 'C1', 't1')!
  assert(result.normalised === -1.5 && result.reason === null, 'negative target -> negative ratio')
  console.log('negative target kept negative')
}

// --- every em-dash case and its reason ---------------------------------------------------------------------------
{
  const goodControl = channel('C2', [sig('c1', 1, 100), sig('c2', 2, 100)])
  const dash = (target: NormChannel, control: NormChannel, regionId: string, reason: string, label: string): void => {
    const result = cell([target, control], control.channelId, target.channelId, regionId)!
    assert(result.normalised === null && result.controlValue === null && result.reason === reason, `${label}: ${JSON.stringify(result)}`)
  }
  // k mismatch: no control lane k
  dash(channel('C1', [sig('t1', 1, 10), sig('t2', 2, 10), sig('t3', 3, 10)]), goodControl, 't3', NORM_REASONS.noControlLane, 'no control lane 3')
  dash(channel('C1', [sig('t1', 1, 10), sig('t5', 5, 10)]), goodControl, 't5', NORM_REASONS.noControlLane, 'entry numbers are not positions: lane 5 has no counterpart')
  // control has no Background
  dash(channel('C1', [sig('t1', 1, 10)]), channel('C2', [sig('c1', 1, null)], false), 't1', NORM_REASONS.controlNoBackground, 'control without a Background')
  // control region below the pixel floor (pixelCount below QUANT_MIN_REGION_PIXELS, or unmeasured)
  dash(channel('C1', [sig('t1', 1, 10)]), channel('C2', [sig('c1', 1, 5, 15)]), 't1', NORM_REASONS.controlBelowFloor, 'control lane at 15 px (floor is 16)')
  dash(channel('C1', [sig('t1', 1, 10)]), channel('C2', [sig('c1', 1, null, null)]), 't1', NORM_REASONS.controlBelowFloor, 'control lane unmeasured')
  assert(cell([channel('C1', [sig('t1', 1, 10)]), channel('C2', [sig('c1', 1, 5, 16)])], 'C2', 'C1', 't1')!.normalised === 2, 'exactly 16 px is at the floor and allowed')
  // target below the floor / unpopulated / no Background
  dash(channel('C1', [sig('t1', 1, 10, 15)]), goodControl, 't1', NORM_REASONS.targetBelowFloor, 'target below the floor')
  dash(channel('C1', [sig('t1', 1, null)]), goodControl, 't1', NORM_REASONS.targetUnpopulated, 'target value unpopulated')
  dash(channel('C1', [sig('t1', 1, null)], false), goodControl, 't1', NORM_REASONS.targetNoBackground, 'target channel has no Background')
  // control value zero or negative
  dash(channel('C1', [sig('t1', 1, 10)]), channel('C2', [sig('c1', 1, 0)]), 't1', 'Loading control value is zero or negative', 'control zero')
  dash(channel('C1', [sig('t1', 1, 10)]), channel('C2', [sig('c1', 1, -4)]), 't1', 'Loading control value is zero or negative', 'control negative')
  assert(NORM_REASONS.controlNonPositive === 'Loading control value is zero or negative', 'the spec hover text')
  // priority: the target's own problem is reported before the control's
  dash(channel('C1', [sig('t1', 1, 10, 3)]), channel('C2', [sig('c1', 1, 0)]), 't1', NORM_REASONS.targetBelowFloor, 'target problems come first')
  console.log('every em-dash case has its reason')
}

// --- control channel itself; no control; unknown control --------------------------------------------------------------
{
  const channels = [channel('C1', [sig('t1', 1, 10)]), channel('C2', [sig('c1', 1, 100)])]
  const own = cell(channels, 'C2', 'C2', 'c1')!
  assert(own.normalised === null && own.reason === NORM_REASONS.isControl, 'the control channel\'s own rows show a dash with a reason')
  assert(computeNormalisation(channels, null).size === 0, 'no control: nothing is computed (the table is as before)')
  assert(computeNormalisation(channels, 'nope').size === 0, 'a control id that is not in the set: nothing is computed')
  // three channels: both targets are normalised against the one control
  const three = [channel('C1', [sig('a', 1, 10)]), channel('C2', [sig('b', 1, 20)]), channel('C3', [sig('c', 1, 5)])]
  assert(cell(three, 'C3', 'C1', 'a')!.normalised === 2 && cell(three, 'C3', 'C2', 'b')!.normalised === 4, 'every other channel is normalised against the single control')
  console.log('control / no control / three channels')
}

console.log('verify-quant-normalisation: all checks passed')
