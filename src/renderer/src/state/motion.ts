import { normalizeAnimationSpeed, normalizeMotionSetting, type AnimationSpeed, type MotionSetting } from '../../../shared/appSettingsTypes'

// MOT-3 (Prompt 276, spec Rev 328): Settings > Appearance `Motion`. The chosen setting (`follow` / `reduced` / `off`) is resolved to the EFFECTIVE motion and written as
// `data-motion` on <html> (`full` / `reduced` / `off`); tokens.css turns that into durations (reduced: at most 120 ms, no movement; off: 0). `follow` tracks the Windows
// "Animation effects" setting (prefers-reduced-motion) live. A localStorage mirror applies it before the first paint, as the theme does. Nothing here touches a project.
export type EffectiveMotion = 'full' | 'reduced' | 'off'
const MIRROR_KEY = 'bs-motion'
const SPEED_MIRROR_KEY = 'bs-animation-speed'
let current: MotionSetting = 'follow'
let osQuery: MediaQueryList | null = null
let osListener: (() => void) | null = null

function osReduced(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

export function effectiveMotion(setting: MotionSetting = current): EffectiveMotion {
  if (setting === 'off') return 'off'
  if (setting === 'reduced') return 'reduced'
  return osReduced() ? 'reduced' : 'full'
}

// true when nothing may move (Reduced, Off, or Follow Windows with Windows' animations off): no confetti, the demo cursor jumps, pickers close without the slide
export function motionReduced(): boolean {
  return effectiveMotion() !== 'full'
}

// the Settings page greys `Animation speed` while nothing moves, also when Windows' own setting changes under `Follow Windows`
const listeners = new Set<() => void>()
export function subscribeMotion(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function paint(): void {
  document.documentElement.dataset.motion = effectiveMotion()
  for (const listener of listeners) listener()
}

// AS-1 (Prompt 338, spec Rev 354): Settings > Appearance `Animation speed`, written as `data-animation-speed` on <html>; tokens.css multiplies the movement tokens by it
// (Reduced and Off set the factors back to 1 there, so they win). Mirrored in localStorage like the Motion setting.
export function applyAnimationSpeed(raw: unknown): void {
  const speed: AnimationSpeed = normalizeAnimationSpeed(raw)
  document.documentElement.dataset.animationSpeed = speed
  try {
    localStorage.setItem(SPEED_MIRROR_KEY, speed)
  } catch {
    // storage unavailable: the next start paints Relaxed first, then the saved setting
  }
}

// a duration token as a number of milliseconds, for a script that has to wait for a movement or draw one. The scaled tokens are registered as times (tokens.css), so this
// is the finished value at every speed; 0 with Motion Off.
export function durationMs(token: string): number {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(token).trim()
  const value = parseFloat(raw)
  if (!Number.isFinite(value)) return 0
  return raw.endsWith('ms') ? value : value * 1000
}

// --bs-ease-enter as a function: how far a movement has got (0..1) after the fraction `t` of its time. For what CSS cannot do: the histogram handles, and going on from the
// place an interrupted movement had reached.
export function easeEnter(t: number): number {
  if (t <= 0) return 0
  if (t >= 1) return 1
  const at = (s: number, p1: number, p2: number): number => 3 * (1 - s) * (1 - s) * s * p1 + 3 * (1 - s) * s * s * p2 + s * s * s
  let lo = 0
  let hi = 1
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2
    if (at(mid, 0.22, 0.36) < t) lo = mid
    else hi = mid
  }
  return at((lo + hi) / 2, 1, 1)
}

export function applyMotion(raw: unknown): void {
  current = normalizeMotionSetting(raw)
  paint()
  try {
    localStorage.setItem(MIRROR_KEY, current)
  } catch {
    // storage unavailable: the next start paints Follow Windows first, then the saved setting
  }
  if (osQuery && osListener) osQuery.removeEventListener('change', osListener)
  osQuery = null
  osListener = null
  if (current === 'follow' && typeof window.matchMedia === 'function') {
    osQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
    osListener = () => paint()
    osQuery.addEventListener('change', osListener)
  }
}

// before React renders: the mirrored setting, synchronously
export function applyMirroredMotion(): void {
  let raw: unknown
  try {
    raw = localStorage.getItem(MIRROR_KEY)
  } catch {
    raw = null
  }
  applyMotion(raw)
  let speed: unknown
  try {
    speed = localStorage.getItem(SPEED_MIRROR_KEY)
  } catch {
    speed = null
  }
  applyAnimationSpeed(speed)
}

// after the window opens: the saved setting is the truth
export function loadSavedMotion(): void {
  void window.api.fileNav
    .readSettings()
    .then((settings) => {
      applyMotion(settings.motion)
      applyAnimationSpeed(settings.animationSpeed)
    })
    .catch(() => undefined)
}
