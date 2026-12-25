import { useEffect, useRef, useState } from 'react'
import { CITE_COPIED_LABEL, CITE_COPY_LABEL, CITE_STATEMENT, createdWithLine } from '../../../shared/citeStatement'
import { useAppVersion } from './useAppVersion'
import './CiteStatement.css'

// Wave 326 P329 (FR-4): the statement, the `Created with BlotStudio <version>` line and a Copy button (shows `Copied` for two seconds).
export default function CiteStatement(): JSX.Element {
  const version = useAppVersion()
  const [copied, setCopied] = useState(false)
  const timer = useRef<number | null>(null)
  useEffect(() => () => { if (timer.current !== null) window.clearTimeout(timer.current) }, [])
  const line = version ? createdWithLine(version) : ''
  const copy = (): void => {
    if (!line) return
    void navigator.clipboard.writeText(line).then(() => {
      setCopied(true)
      if (timer.current !== null) window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setCopied(false), 2000)
    }, () => undefined)
  }
  return (
    <div className="bs-cite-statement" data-cite-statement>
      <p className="bs-cite-statement-text">{CITE_STATEMENT}</p>
      <div className="bs-cite-statement-row">
        <span className="bs-cite-statement-line">{line}</span>
        <button type="button" className="bs-btn bs-btn--sm" onClick={copy} disabled={!line}>
          {copied ? CITE_COPIED_LABEL : CITE_COPY_LABEL}
        </button>
      </div>
    </div>
  )
}
