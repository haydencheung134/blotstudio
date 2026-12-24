// DP-10 (Prompt 150) - the gesture layer, PURE. One held drag (a histogram handle, a slider, a Channels-strip edit) is ONE gesture: the numbers live in memory and drive the picture,
// NOTHING is written until the gesture ends, then ONE write (one undo step). The reducer is the whole rule; the hooks only translate DOM events into its events.
//   begin(start)  - a gesture opens at the numbers it starts from
//   update(patch) - a frame: the numbers so far (a pause of any length changes nothing)
//   end           - the pointer was released / capture was lost / the window blurred / the component unmounted: commit (once)
//   cancel        - Escape: restore the starting numbers, write nothing
// `end` with no change from the start writes nothing. Every event after the gesture closed is ignored, so a late `lostpointercapture` or an unmount after `up` cannot write twice.
export type GestureValues = Record<string, number | boolean>

export interface GestureState {
  open: boolean
  start: GestureValues
  current: GestureValues
}
export type GestureEvent = { type: 'begin'; start: GestureValues } | { type: 'update'; patch: GestureValues } | { type: 'end' } | { type: 'cancel' }
export interface GestureResult {
  state: GestureState
  // the ONE write to make (the changed fields only), or null
  commit: GestureValues | null
  // the numbers the live display must show after this event (cancel restores the start)
  live: GestureValues | null
}

export const IDLE_GESTURE: GestureState = { open: false, start: {}, current: {} }

function changedFields(start: GestureValues, current: GestureValues): GestureValues | null {
  const out: GestureValues = {}
  let any = false
  for (const key of Object.keys(current)) {
    if (current[key] !== start[key]) {
      out[key] = current[key]
      any = true
    }
  }
  return any ? out : null
}

export function gestureReduce(state: GestureState, event: GestureEvent): GestureResult {
  switch (event.type) {
    case 'begin':
      // a second begin while one is open is the same gesture (a repeated pointerdown must not move the starting numbers)
      if (state.open) return { state, commit: null, live: null }
      return { state: { open: true, start: { ...event.start }, current: { ...event.start } }, commit: null, live: null }
    case 'update': {
      if (!state.open) return { state, commit: null, live: null }
      const current = { ...state.current, ...event.patch }
      return { state: { ...state, current }, commit: null, live: current }
    }
    case 'end': {
      if (!state.open) return { state, commit: null, live: null }
      return { state: IDLE_GESTURE, commit: changedFields(state.start, state.current), live: null }
    }
    case 'cancel': {
      if (!state.open) return { state, commit: null, live: null }
      return { state: IDLE_GESTURE, commit: null, live: { ...state.start } }
    }
  }
}

// keyboard bursts and typed steps: coalesced into one step with a quiet period (the write fires when no further change arrived for this long)
export const KEY_QUIET_MS = 800

// ---- the quiet-period coalescer, pure over an injected clock so the test needs no timers
export interface QuietState {
  base: GestureValues | null // the numbers before the first change of the burst
  pending: GestureValues
  lastChangeAt: number
}
export const IDLE_QUIET: QuietState = { base: null, pending: {}, lastChangeAt: 0 }
export function quietChange(state: QuietState, before: GestureValues, patch: GestureValues, now: number): QuietState {
  return { base: state.base ?? { ...before }, pending: { ...state.pending, ...patch }, lastChangeAt: now }
}
export function quietDue(state: QuietState, now: number, quietMs: number = KEY_QUIET_MS): boolean {
  return state.base !== null && now - state.lastChangeAt >= quietMs
}
// the write for a burst: the changed fields against the numbers before it (null = nothing)
export function quietCommit(state: QuietState): GestureValues | null {
  return state.base === null ? null : changedFields(state.base, { ...state.base, ...state.pending })
}
