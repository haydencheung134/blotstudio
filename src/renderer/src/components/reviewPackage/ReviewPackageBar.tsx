// Prompt 167 (spec 10C RP-6 / RP-7) - the red banner under the title bar while a review package is open AND its files differ from the package's manifest (expandable
// list). Prompt 183 (RP-18): the rest of the old strip (name, SHA-256 + Copy, Close package, the compare line) moved into the title-bar chip and its popover
// (Prompt 196: the pill and the Library window block); this banner stays as its own prominent alert, only when files differ. Renders nothing otherwise (and nothing in an ordinary library).
import { useState } from 'react'
import { useReviewSession } from '../../state/viewOnly'
import './ReviewPackageBar.css'

// Prompt 238 (IR-1): damage, not proof of tampering (the manifest sits inside the package: it detects damage and simple changes). The count follows the sentence.
export const ALTERED_MESSAGE = (n: number): string => `This package's files do not match its manifest: it was damaged or changed after it was made. (${n} file${n === 1 ? '' : 's'})`
export const COMPARE_HASH_LINE = "Compare this with the identifier the journal's submission system shows for your upload." // Prompt 169; wording Prompt 238 (IR-1)

function ReviewPackageBar(): JSX.Element | null {
  const session = useReviewSession()
  const [showAltered, setShowAltered] = useState(false)
  if (!session || session.altered.length === 0) return null
  return (
    <div className="bs-review-bar">
      <div className="bs-review-bar__altered" role="alert">
        <button type="button" className="bs-btn bs-btn--quiet bs-btn--sm bs-review-bar__toggle" aria-expanded={showAltered} onClick={() => setShowAltered((v) => !v)}>
          {showAltered ? '▾' : '▸'} {ALTERED_MESSAGE(session.altered.length)}
        </button>
        {showAltered && (
          <ul>
            {session.altered.map((f) => <li key={f}>{f}</li>)}
          </ul>
        )}
      </div>
    </div>
  )
}

export default ReviewPackageBar
