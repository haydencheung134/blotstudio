import { useEffect, useRef } from 'react'
import './Stepper.css'

// §8.6: the [−][number][+] cluster, shared verbatim by the magnification control (§3.5), the
// adjustments panel (§8.6), and the per-channel preview controls (§8.7) — one implementation,
// not a fork per consumer.

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v))
}

// Rounds to `decimals` places and re-clamps — steps applied to a value already at a clean
// decimal boundary (the common case) must land back on one, not accumulate float noise.
function clampAndRound(v: number, min: number, max: number, decimals: number): number {
  const rounded = Math.round(clamp(v, min, max) * 10 ** decimals) / 10 ** decimals
  return clamp(rounded, min, max)
}

interface HoverArrowStepParams {
  enabled: boolean
  min: number
  max: number
  step: number
  decimals: number
  value: number
  onChange: (v: number) => void
}

// §8.6: "while the cursor is hovering anywhere over a given control... ArrowUp/ArrowRight
// increments, ArrowDown/ArrowLeft decrements... moving the cursor away deactivates this
// immediately" — no keyboard focus required. Exported so a wrapping row (slider + Stepper
// together, §8.6) can apply the same hover region across both elements instead of just the
// Stepper's own cluster; Stepper uses this internally too when it has no such wrapper.
export function useHoverArrowStep(params: HoverArrowStepParams): {
  onMouseEnter: () => void
  onMouseLeave: () => void
} {
  const hoveringRef = useRef(false)
  const paramsRef = useRef(params)
  // Refs must not be written during render — keep paramsRef current via an effect (runs after
  // every render, no dependency array) so the keydown handler below always reads the latest
  // value/min/max/step/decimals/onChange without re-subscribing the listener on every change.
  useEffect(() => {
    paramsRef.current = params
  })

  useEffect(() => {
    if (!params.enabled) return
    function onKeyDown(e: KeyboardEvent): void {
      if (!hoveringRef.current) return
      // Don't hijack normal text-cursor arrow-key movement while an input is focused.
      if (isEditableTarget(e.target)) return
      const p = paramsRef.current
      if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
        e.preventDefault()
        p.onChange(clampAndRound(p.value + p.step, p.min, p.max, p.decimals))
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
        e.preventDefault()
        p.onChange(clampAndRound(p.value - p.step, p.min, p.max, p.decimals))
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [params.enabled])

  return {
    onMouseEnter: () => {
      hoveringRef.current = true
    },
    onMouseLeave: () => {
      hoveringRef.current = false
    }
  }
}

// UI-34 (Prompt 173): press-and-hold on a stacked arrow. Press = begin + one step; held past REPEAT_DELAY_MS = a step every REPEAT_EVERY_MS from the value it reached (not
// from a possibly stale prop); release / leave / cancel = end. Exactly one begin / end pair per press, so a click or a hold is one undo step.
export function useHoldStep(params: {
  value: number
  min: number
  max: number
  step: number
  decimals: number
  onChange: (v: number) => void
  onHoldBegin?: () => void
  onHoldEnd?: () => void
}): { handlers: (direction: 1 | -1) => { onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => void; onPointerUp: () => void; onPointerCancel: () => void; onLostPointerCapture: () => void; onClick: (e: React.MouseEvent) => void } } {
  const paramsRef = useRef(params)
  useEffect(() => {
    paramsRef.current = params
  })
  const holdRef = useRef<{ current: number; delay: ReturnType<typeof setTimeout> | null; every: ReturnType<typeof setInterval> | null } | null>(null)
  const stop = (): void => {
    const hold = holdRef.current
    if (!hold) return
    holdRef.current = null
    if (hold.delay) clearTimeout(hold.delay)
    if (hold.every) clearInterval(hold.every)
    paramsRef.current.onHoldEnd?.()
  }
  useEffect(() => stop, []) // never leave a gesture open on unmount
  const stepOnce = (direction: 1 | -1): void => {
    const hold = holdRef.current
    const p = paramsRef.current
    if (!hold) return
    const next = clampAndRound(hold.current + direction * p.step, p.min, p.max, p.decimals)
    if (next === hold.current) return
    hold.current = next
    p.onChange(next)
  }
  return {
    handlers: (direction) => ({
      onPointerDown: (e) => {
        if (e.button !== 0 || holdRef.current) return
        e.preventDefault() // keep the focus (and any typing) where it is
        e.currentTarget.setPointerCapture?.(e.pointerId)
        paramsRef.current.onHoldBegin?.()
        holdRef.current = { current: paramsRef.current.value, delay: null, every: null }
        stepOnce(direction)
        const hold = holdRef.current
        if (hold) hold.delay = setTimeout(() => {
          if (holdRef.current === hold) hold.every = setInterval(() => stepOnce(direction), REPEAT_EVERY_MS)
        }, REPEAT_DELAY_MS)
      },
      onPointerUp: stop,
      onPointerCancel: stop,
      onLostPointerCapture: stop,
      onClick: (e) => e.preventDefault() // the step happened on press
    })
  }
}

export interface StepperProps {
  value: number
  min: number
  max: number
  step: number
  decimals: number
  onChange: (v: number) => void
  disabled?: boolean
  suffix?: string
  // Off by default: most consumers that embed a Stepper inside a larger hoverable row (e.g. the
  // slider+Stepper row in §8.6) drive useHoverArrowStep themselves on that row's wrapper, so the
  // Stepper's own internal handling would just double up. Consumers with no such wrapper (none
  // currently) can opt in.
  enableHoverArrowKeys?: boolean
  className?: string
  numberClassName?: string
  ariaLabel?: string
  // Overrides the formatted input text for cases where `value`'s numeric meaning doesn't map onto
  // its own display 1:1 — e.g. §10.7.2's Height control, where the underlying value is a plain
  // number (0 = "no override") but the field should read "—" rather than "0" in that state. Only
  // affects what's SHOWN; +/- clicks and typed-value commits still operate on the real `value`/
  // `onChange` numerically, unaffected.
  displayValue?: string
  // When set, committing an EMPTIED field calls onChange(emptyValue) instead of this component's
  // default "unparseable input reverts silently, no change" behaviour — e.g. §10.7.2's Height,
  // where clearing the field is a valid, meaningful action ("clear the override back to auto"),
  // not a typo to discard. Undefined (the default) keeps every other consumer's revert-on-blank
  // behaviour exactly as before.
  emptyValue?: number
  // UI-34 (Prompt 173): `stacked` = small up / down arrows stacked at the field's right edge (like a native number box) instead of the [−] [+] buttons. A click is one step,
  // wrapped in onHoldBegin / onHoldEnd so it is one undo step; holding an arrow repeats the step (after REPEAT_DELAY_MS, every REPEAT_EVERY_MS) inside ONE begin / end pair, so a
  // hold is one gesture (DP-10). Without the hold callbacks each step is a plain onChange.
  stacked?: boolean
  onHoldBegin?: () => void
  onHoldEnd?: () => void
}

export const REPEAT_DELAY_MS = 400
export const REPEAT_EVERY_MS = 60

function formatValue(v: number, decimals: number, suffix?: string): string {
  return `${v.toFixed(decimals)}${suffix ?? ''}`
}

function parseValue(text: string, suffix?: string): number {
  const stripped = suffix ? text.split(suffix).join('') : text
  return parseFloat(stripped.replace(/,/g, '')) // thousands separators (Prompt 133: Min / Max of a 16-bit image read "18,377")
}

// [ − ] [ value ] [ + ] — uncontrolled number field (same pattern as the pre-existing
// magnification input): remounts via `key={value}` whenever the value changes externally, so it
// always starts a fresh edit at the current value without fighting the user's in-progress typing.
function Stepper({
  value,
  min,
  max,
  step,
  decimals,
  onChange,
  disabled,
  suffix,
  enableHoverArrowKeys = false,
  className,
  numberClassName,
  ariaLabel,
  displayValue,
  emptyValue,
  stacked = false,
  onHoldBegin,
  onHoldEnd
}: StepperProps): JSX.Element {
  // Prompt 178 (LK-2): a disabled stepper has no hold handlers at all - Chromium can deliver pointer events to a disabled button, so `disabled` alone does not
  // stop a click-and-hold (the hover arrow keys are already off when disabled)
  const hover = useHoverArrowStep({ enabled: enableHoverArrowKeys && !disabled, min, max, step, decimals, value, onChange })
  const hold = useHoldStep({ value, min, max, step, decimals, onChange, onHoldBegin, onHoldEnd })

  const commit = (e: React.SyntheticEvent<HTMLInputElement>): void => {
    if (e.currentTarget.value.trim() === '' && emptyValue !== undefined) {
      onChange(clampAndRound(emptyValue, min, max, decimals))
      return
    }
    const parsed = parseValue(e.currentTarget.value, suffix)
    if (Number.isNaN(parsed)) {
      e.currentTarget.value = displayValue ?? formatValue(value, decimals, suffix) // revert, no change applied
      return
    }
    onChange(clampAndRound(parsed, min, max, decimals))
  }

  return (
    <span
      className={`bs-stepper${stacked ? ' bs-stepper--stacked' : ''}${className ? ` ${className}` : ''}`}
      onMouseEnter={hover.onMouseEnter}
      onMouseLeave={hover.onMouseLeave}
    >
      {!stacked && (
        <button
          type="button"
          className="bs-btn-bare bs-stepper-btn"
          disabled={disabled}
          onClick={() => onChange(clampAndRound(value - step, min, max, decimals))}
          aria-label={ariaLabel ? `Decrease ${ariaLabel}` : 'Decrease'}
        >
          −
        </button>
      )}
      <input
        key={value}
        className={`bs-stepper-input${numberClassName ? ` ${numberClassName}` : ''}`}
        defaultValue={displayValue ?? formatValue(value, decimals, suffix)}
        disabled={disabled}
        aria-label={ariaLabel}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') {
            e.currentTarget.value = displayValue ?? formatValue(value, decimals, suffix)
            e.currentTarget.blur()
          }
        }}
      />
      {stacked ? (
        <span className="bs-stepper-spin">
          <button type="button" tabIndex={-1} className="bs-btn-bare bs-stepper-spin__btn" disabled={disabled} aria-label={ariaLabel ? `Increase ${ariaLabel}` : 'Increase'} {...(disabled ? {} : hold.handlers(1))}>
            <svg viewBox="0 0 8 4" aria-hidden="true"><path d="M0 4 L4 0 L8 4 Z" /></svg>
          </button>
          <button type="button" tabIndex={-1} className="bs-btn-bare bs-stepper-spin__btn" disabled={disabled} aria-label={ariaLabel ? `Decrease ${ariaLabel}` : 'Decrease'} {...(disabled ? {} : hold.handlers(-1))}>
            <svg viewBox="0 0 8 4" aria-hidden="true"><path d="M0 0 L8 0 L4 4 Z" /></svg>
          </button>
        </span>
      ) : (
        <button
          type="button"
          className="bs-btn-bare bs-stepper-btn"
          disabled={disabled}
          onClick={() => onChange(clampAndRound(value + step, min, max, decimals))}
          aria-label={ariaLabel ? `Increase ${ariaLabel}` : 'Increase'}
        >
          +
        </button>
      )}
    </span>
  )
}

export default Stepper
