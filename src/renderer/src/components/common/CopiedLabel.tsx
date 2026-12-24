import { useCallback, useEffect, useRef, useState } from 'react'

// MOT-5 (Prompt 280, spec Rev 328): a `Copy` action confirms on its own button. The label reads `Copied` for 1.5 s, then goes back. The other word is laid in the same
// grid cell, hidden (styles/motion-in-place.css), so the button keeps its width: nothing beside it moves. A toast that only said the same thing is dropped.
export const COPIED_LABEL = 'Copied'
export const COPIED_MS = 1500

export function useCopied(): { copied: boolean; confirm: () => void } {
  const [copied, setCopied] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const confirm = useCallback(() => {
    window.clearTimeout(timer.current)
    setCopied(true)
    timer.current = window.setTimeout(() => setCopied(false), COPIED_MS)
  }, [])
  return { copied, confirm }
}

export function CopiedLabel({ copied, label }: { copied: boolean; label: string }): JSX.Element {
  return (
    <span className="bs-copied-label" data-other={copied ? label : COPIED_LABEL} data-copied={copied ? 'true' : undefined} aria-live="polite">
      <span>{copied ? COPIED_LABEL : label}</span>
    </span>
  )
}
