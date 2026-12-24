import { useEffect, useState } from 'react'
import { saveAgeTickMs, saveAgeText, saveTooltip } from '../../../shared/saveAge'
import { useSaveStatus, useLastSaveAt } from '../state/saveStatus'
import { useViewOnly } from '../state/viewOnly'
import './SaveIndicator.css'

// §12.1: micro-indicator, not a blocking control — driven by whether a write is in flight, and (Prompt 195, UI-42) how long ago the last
// successful write ended, kept live. There is deliberately no "Save" button anywhere (§12.1: no buffered save step).
// Nothing before the first save of the session, and nothing in a review package (nothing is ever saved there).
function SaveIndicator(): JSX.Element | null {
  const status = useSaveStatus()
  const lastSaveAt = useLastSaveAt()
  const viewOnly = useViewOnly()
  const [now, setNow] = useState(() => Date.now())
  const tick = lastSaveAt === null ? null : saveAgeTickMs(lastSaveAt, now)
  // redraw the wording on its own cadence (1 s under a minute, 15 s under an hour); none once it shows the clock time
  useEffect(() => {
    setNow(Date.now())
    if (tick === null) return undefined
    const timer = window.setInterval(() => setNow(Date.now()), tick)
    return () => window.clearInterval(timer)
  }, [tick, lastSaveAt])
  if (viewOnly) return null
  if (status === 'saving') {
    return <span className="bs-save-indicator bs-save-indicator--saving">Saving…</span>
  }
  if (lastSaveAt === null) return <span className="bs-save-indicator" aria-hidden="true" />
  // K-1 (Prompt 282): on a narrow title bar the words shorten to the time (`2 min ago`) before anything is cut off: the `Saved ` prefix is its own span, hidden there
  const text = saveAgeText(lastSaveAt, now)
  const prefix = text.startsWith('Saved ') ? 'Saved ' : ''
  return (
    <span className="bs-save-indicator" title={saveTooltip(lastSaveAt)}>
      {prefix && <span className="bs-save-indicator-prefix">{prefix}</span>}
      {text.slice(prefix.length)}
    </span>
  )
}

export default SaveIndicator
