import { useEffect, useRef, useState } from 'react'
import { CITE_COPIED_LABEL, CITE_COPY_LABEL, CITE_STATEMENT, citeExamples, createdWithLine } from '../../../shared/citeStatement'
import { useAppVersion } from './useAppVersion'
import './CiteStatement.css'

// Wave 326 P329 (FR-4), CL-1 (Prompt 344): copies the `Created in BlotStudio <version>.` sentence, nothing else; shows `Copied` for two seconds.
export function CopyCitationButton(): JSX.Element {
  const version = useAppVersion()
  const [copied, setCopied] = useState(false)
  const timer = useRef<number | null>(null)
  useEffect(() => () => { if (timer.current !== null) window.clearTimeout(timer.current) }, [])
  const copy = (): void => {
    if (!version) return
    void navigator.clipboard.writeText(createdWithLine(version)).then(() => {
      setCopied(true)
      if (timer.current !== null) window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setCopied(false), 2000)
    }, () => undefined)
  }
  return (
    <button type="button" className="bs-btn" onClick={copy} disabled={!version}>
      {copied ? CITE_COPIED_LABEL : CITE_COPY_LABEL}
    </button>
  )
}

// CL-2: the sentence and the two examples of where it can stand; in the Cite window the button stands beside the sentence
export function CitationText({ children }: { children?: JSX.Element }): JSX.Element | null {
  const version = useAppVersion()
  if (!version) return null
  return (
    <div className="bs-cite-text">
      <div className="bs-cite-statement-row">
        <span className="bs-cite-statement-line">{createdWithLine(version)}</span>
        {children}
      </div>
      <dl className="bs-cite-examples">
        {citeExamples(version).map((example) => (
          <div key={example.label}>
            <dt>{example.label}</dt>
            <dd>{example.text}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

// the Cite window's first part
export default function CiteStatement(): JSX.Element {
  return (
    <div className="bs-cite-statement" data-cite-statement>
      <p className="bs-cite-statement-text">{CITE_STATEMENT}</p>
      <CitationText>
        <CopyCitationButton />
      </CitationText>
    </div>
  )
}
