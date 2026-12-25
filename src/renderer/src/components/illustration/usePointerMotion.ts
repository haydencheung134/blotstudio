// Prompt 322 (spec Rev 343 MO-1): the ONE shared pointer-motion loop for the illustrations of the welcome page and the Assemble landing page (Prompt 323 uses it there).
// An illustration loops ONLY WHILE THE POINTER MOVES inside its frame. When the pointer stops for POINTER_MOTION_IDLE_MS (400 ms, the DEFAULT) or leaves the frame, the cycle
// that is running finishes and the picture settles in its rest state: the loop's keyframes start and end at rest, and the frame drops its motion attribute only at the end of a
// cycle (`animationiteration`), so it never jumps. One cycle is POINTER_MOTION_CYCLE (3 x --bs-dur-illustration = 1.26 s); transform / opacity only (pointerMotion.css).
// No timers while idle: the one timeout is armed by a pointer move and cleared by the next move, by leaving or on unmount; nothing polls.
// Motion Off / Reduced and prefers-reduced-motion (state/motion.ts motionReduced(): Follow Windows maps the OS setting onto it): the attribute is never set, nothing moves.
//
// Use: spread the returned props on the frame element and give it the class `bs-illustration-frame`; mark each looping part with `bs-illustration-loop` plus a CSS rule on
// `.bs-illustration-frame[data-illustration-motion] .your-part` that runs keyframes named `bs-illustration-<name>` for calc(var(--bs-dur-illustration) * 3), infinite, with
// keyframes at rest at 0% and 100% (only those names end a cycle), and the same selector switched off under :root[data-motion='reduced'] / 'off' (verify-motion-rules).
// Every loop in a frame uses the same cycle and no delay. See welcome.css for the pattern.
import { useCallback, useEffect, useRef, useState, type AnimationEvent, type PointerEvent } from 'react'
import { motionReduced } from '../../state/motion'
import './pointerMotion.css'

export const POINTER_MOTION_IDLE_MS = 400
export const POINTER_MOTION_CYCLE = 'calc(var(--bs-dur-illustration) * 3)'
export const POINTER_MOTION_ANIMATION_PREFIX = 'bs-illustration-'

export type PointerMotionState = 'rest' | 'moving' | 'settling'

export interface PointerMotionProps {
  onPointerMove: (event: PointerEvent<HTMLElement>) => void
  onPointerLeave: () => void
  onAnimationIteration: (event: AnimationEvent<HTMLElement>) => void
  'data-illustration-motion'?: 'moving' | 'settling'
}

// full motion only: Settings > Appearance > Motion (Follow Windows resolves the OS prefers-reduced-motion into it), as written on <html> and as state/motion.ts resolves it
export function pointerMotionAllowed(): boolean {
  return document.documentElement.dataset.motion === 'full' && !motionReduced()
}

export function usePointerMotion(): { state: PointerMotionState; props: PointerMotionProps } {
  const [state, setState] = useState<PointerMotionState>('rest')
  const stateRef = useRef<PointerMotionState>('rest')
  const timer = useRef<number | null>(null)
  const go = useCallback((next: PointerMotionState) => {
    stateRef.current = next
    setState(next)
  }, [])
  const clearTimer = (): void => {
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = null
  }
  useEffect(() => clearTimer, [])
  const onPointerMove = useCallback(() => {
    if (!pointerMotionAllowed()) return
    if (stateRef.current !== 'moving') go('moving')
    clearTimer()
    timer.current = window.setTimeout(() => {
      timer.current = null
      if (stateRef.current === 'moving') go('settling')
    }, POINTER_MOTION_IDLE_MS)
  }, [go])
  const onPointerLeave = useCallback(() => {
    clearTimer()
    if (stateRef.current === 'moving') go('settling')
  }, [go])
  // the end of a cycle: a settling picture is at rest now, so the loop can stop without a jump
  const onAnimationIteration = useCallback((event: AnimationEvent<HTMLElement>) => {
    if (stateRef.current === 'settling' && event.animationName.startsWith(POINTER_MOTION_ANIMATION_PREFIX)) go('rest')
  }, [go])
  return {
    state,
    props: { onPointerMove, onPointerLeave, onAnimationIteration, 'data-illustration-motion': state === 'rest' ? undefined : state }
  }
}
