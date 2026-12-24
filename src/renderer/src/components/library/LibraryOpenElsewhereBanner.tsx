// Prompt 257 (spec Rev 319 OC-2) - while a library is open and another computer's open-note is fresh, the SD-6 warning-style banner (amber, never the orange
// `temporary`) says `Also open on <COMPUTER>`. Checked when the shell shows, then on window focus at most once a minute (main keeps the limit); it goes when the
// note is no longer fresh. × hides it for that computer for this session.
import { useEffect, useRef, useState } from 'react'
import { alsoOpenOnText } from '../../../../shared/libraryOpenNote'
import './LibrarySplitDialog.css'

function LibraryOpenElsewhereBanner(): JSX.Element | null {
  const [computer, setComputer] = useState<string | null>(null)
  const closed = useRef(new Set<string>())

  useEffect(() => {
    let alive = true
    const check = (force: boolean): void => {
      void window.api.library
        .checkOpenElsewhereOnFocus(force)
        .then((result) => {
          if (!alive || !result.checked) return
          setComputer(result.computer && !closed.current.has(result.computer) ? result.computer : null)
        })
        .catch(() => undefined)
    }
    check(true)
    const onFocus = (): void => check(false)
    window.addEventListener('focus', onFocus)
    return () => {
      alive = false
      window.removeEventListener('focus', onFocus)
    }
  }, [])

  if (!computer) return null
  return (
    <div className="bs-split-banner bs-open-elsewhere-banner" role="status">
      <span className="bs-split-banner-text">{alsoOpenOnText(computer)}</span>
      <button
        type="button"
        className="bs-btn bs-btn--quiet bs-btn--sm bs-btn--icon bs-btn--glyph bs-split-banner-close"
        aria-label="Close"
        title="Close"
        onClick={() => {
          closed.current.add(computer)
          setComputer(null)
        }}
      >
        ×
      </button>
    </div>
  )
}

export default LibraryOpenElsewhereBanner
