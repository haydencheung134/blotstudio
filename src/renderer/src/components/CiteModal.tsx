import CiteStatement, { GitHubLink } from './CiteStatement'
import { LICENCE_LINE, LICENCE_RIGHTS } from '../../../shared/citeStatement'
import './CiteModal.css'

interface CiteModalProps {
  isOpen: boolean
  onClose: () => void
}

// §3.1/§12.3 (FIG-19) — static content, reachable from its own `Cite` top-bar button (NOT nested
// under the still-unbuilt Help/Tutorial). Copy is §12.3's own first-draft citation guidance,
// reproduced verbatim — flagged there as "a genuine first draft the user should review/edit before
// this ships, not settled prose"; not reworded here. The only adaptation from spec's plain-text
// block is mapping its bullet list to real <li> markup and its blank lines to paragraph breaks —
// no wording changed.
function CiteModal({ isOpen, onClose }: CiteModalProps): JSX.Element | null {
  if (!isOpen) return null

  return (
    <div className="bs-modal-overlay" onClick={onClose}>
      <div className="bs-cite-modal" onClick={(e) => e.stopPropagation()}>
        <div className="bs-cite-modal-header">
          <p className="bs-cite-modal-title">Citation &amp; attribution guidance</p>
          <button type="button" className="bs-btn bs-btn--quiet bs-btn--sm bs-btn--icon bs-btn--glyph bs-cite-modal-close" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        <CiteStatement />
        <p data-licence-line>{LICENCE_LINE}</p>
        <p data-licence-rights>{LICENCE_RIGHTS}</p>
        <GitHubLink />
        <p>BlotStudio does not verify or enforce citation practices — this is general guidance, not a requirement.</p>
        <p>When publishing a figure created with BlotStudio, consider noting:</p>
        <ul className="bs-cite-modal-list">
          <li>The source and clone/catalogue number of each primary antibody used, where applicable.</li>
          <li>
            Any image adjustments applied (gamma, contrast, brightness, inversion) that differ from the camera&rsquo;s raw output — check your journal&rsquo;s own
            figure-integrity policy for what it expects disclosed.
          </li>
          <li>The molecular-weight ladder/marker used, if MW values are labelled on the figure.</li>
        </ul>
        <p className="bs-cite-modal-footer">This guidance is informational only and does not gate export or any other action.</p>
      </div>
    </div>
  )
}

export default CiteModal
