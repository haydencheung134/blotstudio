// §10.7.7 / §10.7.7.1 — text rotation range and stepping. Widened in rev 222 from -90..90 (step 5) to -180..180, step 1, by the Angle menu
// (angleAnchor.ts owns the numbers; these names are kept for the existing call sites). A typed whole-degree value is NOT snapped.
import { ANGLE_MAX, ANGLE_MIN, ANGLE_STEP, clampAngle } from './angleAnchor'

export const ROTATION_MIN = ANGLE_MIN
export const ROTATION_MAX = ANGLE_MAX
export const ROTATION_STEP = ANGLE_STEP

export function clampRotation(value: number): number {
  return clampAngle(value)
}

export function stepRotation(current: number, direction: 1 | -1): number {
  return clampRotation(current + direction * ROTATION_STEP)
}
