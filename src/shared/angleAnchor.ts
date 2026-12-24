// §10.7.7.1 (rev 222) — the Angle menu's data: where a rotated word is pinned, and the overlap switch. Pure (no React, no DOM).
//
//   style_json.angleAnchor?: { text: 'start' | 'middle' | 'end'; x: 0 | 0.5 | 1; y: 0 | 0.5 | 1 }
//   style_json.allowOverlap?: boolean
//
// `text` is which point of the word (along its own baseline; the block of lines for multi-line text) is pinned, `x`/`y` where in the cell
// (or merged block) it is pinned. Absent / invalid = no anchor = today's alignment-driven pivot exactly (§10.7.7). The anchor only has an
// effect while the angle is not 0.
export type AngleTextPoint = 'start' | 'middle' | 'end'
export type AnglePointFraction = 0 | 0.5 | 1

export interface AngleAnchor {
  text: AngleTextPoint
  x: AnglePointFraction
  y: AnglePointFraction
  // true once the user chose the text point themselves (the Pin row): the default-by-edge rule below then leaves it alone.
  manual?: true
}

// Defaults the first time a user sets an anchor: pin the word's START to the cell CENTRE.
export const DEFAULT_ANGLE_ANCHOR: AngleAnchor = { text: 'start', x: 0.5, y: 0.5 }

export const ANGLE_MIN = -180
export const ANGLE_MAX = 180
export const ANGLE_STEP = 15 // the +/- buttons move in 15-degree steps; a typed whole-degree value is not snapped

export const ANGLE_TEXT_POINTS: readonly AngleTextPoint[] = ['start', 'middle', 'end']
export const ANGLE_POINT_FRACTIONS: readonly AnglePointFraction[] = [0, 0.5, 1]

export function clampAngle(value: number): number {
  return Math.max(ANGLE_MIN, Math.min(ANGLE_MAX, Math.round(value)))
}

// A stored value is honoured only when it is exactly the documented shape; anything else means "no anchor".
export function normalizeAngleAnchor(raw: unknown): AngleAnchor | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined
  const { text, x, y } = raw as { text?: unknown; x?: unknown; y?: unknown }
  if (text !== 'start' && text !== 'middle' && text !== 'end') return undefined
  if (x !== 0 && x !== 0.5 && x !== 1) return undefined
  if (y !== 0 && y !== 0.5 && y !== 1) return undefined
  return (raw as { manual?: unknown }).manual === true ? { text, x, y, manual: true } : { text, x, y }
}

export function normalizeAllowOverlap(raw: unknown): true | undefined {
  return raw === true ? true : undefined
}

export function anglesAnchorEqual(a: AngleAnchor | undefined, b: AngleAnchor | undefined): boolean {
  if (a === undefined || b === undefined) return a === b
  return a.text === b.text && a.x === b.x && a.y === b.y && a.manual === b.manual
}

// The anchor decides the word's position only while it is set AND the word is actually rotated.
export function isAnchorActive(angle: number, anchor: AngleAnchor | undefined): boolean {
  return anchor !== undefined && angle !== 0
}

// Allow overlap acts only on a rotated word (angle 0 is plain, clipped text exactly as before).
export function isOverlapActive(angle: number, allowOverlap: boolean | undefined): boolean {
  return allowOverlap === true && angle !== 0
}

// Where a text point sits along the word's width: 0 = start, 0.5 = middle, 1 = end.
export function textPointFraction(point: AngleTextPoint): number {
  return point === 'start' ? 0 : point === 'middle' ? 0.5 : 1
}

// The pin is NOT exactly on the border: a pin on a border sits INSIDE it, so the word's nearest ink keeps a small fixed gap from the border (or from
// the end of an inward tick mark): rotationPivot in figureLayout.ts works out how far (Prompt 289; before it, one font size). The middle (0.5) has no offset.
// Returns the direction of that inward offset along one axis: +1 for 0 (push towards the far side), -1 for 1, 0 for 0.5.
export function anchorInsetSign(fraction: AnglePointFraction): -1 | 0 | 1 {
  return fraction === 0 ? 1 : fraction === 1 ? -1 : 0
}

// Default text point by edge and direction (used until the user picks a text point themselves): an anchor on the TOP edge with an angle from
// -180 up to (not including) 0 pins the END of the word; an anchor on the BOTTOM edge with an angle above 0 up to 180 pins the START.
// Anything else has no rule (null = leave the text point as it is).
export function defaultTextPointFor(y: AnglePointFraction, angle: number): AngleTextPoint | null {
  if (y === 0 && angle >= ANGLE_MIN && angle < 0) return 'end'
  if (y === 1 && angle > 0 && angle <= ANGLE_MAX) return 'start'
  return null
}

// The angle stepper is a loop: from +180 the next + goes round to 0, and from -180 the next - goes round to 0 (never a dead end). The
// Stepper is given a range one step wider than +-180; `requested` is what it asked for. Reaching 180 from below stops AT 180 first.
export const ANGLE_STEPPER_MIN = ANGLE_MIN - ANGLE_STEP
export const ANGLE_STEPPER_MAX = ANGLE_MAX + ANGLE_STEP
export function resolveSteppedAngle(current: number, requested: number): number {
  if (requested > ANGLE_MAX) return current === ANGLE_MAX ? 0 : ANGLE_MAX
  if (requested < ANGLE_MIN) return current === ANGLE_MIN ? 0 : ANGLE_MIN
  return requested
}
