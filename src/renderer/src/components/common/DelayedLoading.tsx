import { useEffect, useState, type ReactNode } from 'react'

// MOT-8 (Prompt 280, spec Rev 328): a loading indicator appears only after 300 ms, so quick work shows none (the same wait as the library search's spinner).
// The wait does not follow the Motion setting: it is about not flashing a word, not about movement.
export const LOADING_DELAY_MS = 300

function DelayedLoading({ children }: { children: ReactNode }): JSX.Element | null {
  const [shown, setShown] = useState(false)
  useEffect(() => {
    const timer = window.setTimeout(() => setShown(true), LOADING_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [])
  return shown ? <>{children}</> : null
}

export default DelayedLoading
