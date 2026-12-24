import { useEffect, useState, type ReactNode } from 'react'
import ViewOnlyFieldset from '../common/ViewOnlyFieldset'
import './CropCard.css'

// The collapsible inspector section header + body used by the Crop section (CropCard) and the
// MW-marker section (§8.4.4), so the two read — and are built — as siblings. `headerExtra` is the
// small inline control area on the header row (the Crop section's lock button).
interface InspectorSectionProps {
  title: string
  headerExtra?: ReactNode
  initialOpen?: boolean
  onOpenChange?: (open: boolean) => void
  // Any truthy value that changes (e.g. a request id) opens a collapsed section, so something inside it can be shown / focused.
  openRequest?: unknown
  // Prompt 184 (RP-16): the section's fields (and its header extra, e.g. the lock button) cannot act in a review package: greyed, values showing, `View only`. The header toggle stays live.
  greyInPackage?: boolean
  // Prompt 191 (AB-2): a one-line summary beside the title while the section is collapsed (the Antibody group: `anti-GAPDH · sc-47724 · 1:5000`, or `Add antibody`)
  summary?: string
  children: ReactNode
}

function InspectorSection({ title, headerExtra, initialOpen = true, onOpenChange, openRequest, greyInPackage = false, summary, children }: InspectorSectionProps): JSX.Element {
  const [open, setOpen] = useState(initialOpen)
  useEffect(() => {
    if (openRequest) setOpen(true)
  }, [openRequest])
  return (
    <section className="bs-crop-card-section">
      <div className="bs-crop-card-section-head">
        <button
          type="button"
          className="bs-btn-bare bs-crop-card-section-toggle"
          onClick={() => {
            setOpen(!open)
            onOpenChange?.(!open)
          }}
          aria-expanded={open}
        >
          <span aria-hidden="true">{open ? '▾' : '▸'}</span> {title}
          {summary !== undefined && !open && (
            <span className="bs-crop-card-section-summary" title={summary}>
              {summary}
            </span>
          )}
        </button>
        {greyInPackage && headerExtra ? <ViewOnlyFieldset className="bs-crop-card-section-extra">{headerExtra}</ViewOnlyFieldset> : headerExtra}
      </div>
      {open && <div className="bs-crop-card-section-body">{greyInPackage ? <ViewOnlyFieldset>{children}</ViewOnlyFieldset> : children}</div>}
    </section>
  )
}

export default InspectorSection
