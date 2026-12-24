import { useEffect, useState } from 'react'

// §8.6B.1 / DP-1 (Prompt 142): the app setting `Show display details` (default OFF) - the clipped-percentage readout and the `Display: ...` disclosure lines. Read from
// settings.json when a panel mounts; the Settings window announces a change through this event so an open panel follows at once.
const EVENT = 'bs-show-display-details'

export function announceShowDisplayDetails(on: boolean): void {
  window.dispatchEvent(new CustomEvent<boolean>(EVENT, { detail: on }))
}

export function useShowDisplayDetails(): boolean {
  const [on, setOn] = useState(false)
  useEffect(() => {
    let cancelled = false
    void window.api.fileNav
      .readSettings()
      .then((settings) => {
        if (!cancelled) setOn(settings.showDisplayDetails === true)
      })
      .catch(() => undefined)
    const listener = (event: Event): void => setOn((event as CustomEvent<boolean>).detail === true)
    window.addEventListener(EVENT, listener)
    return () => {
      cancelled = true
      window.removeEventListener(EVENT, listener)
    }
  }, [])
  return on
}
