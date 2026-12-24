import { normalizeMotionSetting, type MotionSetting } from '../../../shared/appSettingsTypes'

// MOT-3 (Prompt 276, spec Rev 328): Settings > Appearance `Motion`. The chosen setting (`follow` / `reduced` / `off`) is resolved to the EFFECTIVE motion and written as
// `data-motion` on <html> (`full` / `reduced` / `off`); tokens.css turns that into durations (reduced: at most 120 ms, no movement; off: 0). `follow` tracks the Windows
// "Animation effects" setting (prefers-reduced-motion) live. A localStorage mirror applies it before the first paint, as the theme does. Nothing here touches a project.
export type EffectiveMotion = 'full' | 'reduced' | 'off'
const MIRROR_KEY = 'bs-motion'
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

function paint(): void {
  document.documentElement.dataset.motion = effectiveMotion()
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
}

// after the window opens: the saved setting is the truth
export function loadSavedMotion(): void {
  void window.api.fileNav
    .readSettings()
    .then((settings) => applyMotion(settings.motion))
    .catch(() => undefined)
}
