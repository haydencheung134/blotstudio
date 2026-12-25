// Prompt 174 (spec 10C RP-15), look from Prompt 183 (RP-17), moved into the title bar by Prompt 196 (RP-23) - the one pill of an open review package. It sits right
// after the three tabs, so it shows in every tab (it replaces the three floating pills and the title-bar chip). Resting: an orange outline `View only`. Exploring
// (display or measurement changed): an orange fill `View only · Exploring` + `Restore author's settings` (restores the author's display AND measurement at once).
// Renders nothing in an ordinary library. Its details live in the Library window (ReviewPackageDetails, RP-26); its hover title says so.
import { useReviewSession } from '../../state/viewOnly'
import { clearExplore, isExploring, useExploreVersion } from '../../state/exploreDisplay'
import { clearExploreQuant, isExploringQuant, useExploreQuantVersion } from '../../state/exploreQuant'
import { RESTORE_AUTHOR_SETTINGS, reviewPillLabel, reviewPillTitle } from './reviewPillRules'
import { startRedrawCompare } from '../../state/redrawCompare'
import { REDRAW_COMPARE_LABEL } from '../../../../shared/redrawCompare'
import './ReviewPill.css'

function ReviewPill(): JSX.Element | null {
  const session = useReviewSession()
  useExploreVersion()
  useExploreQuantVersion()
  if (!session) return null
  const exploring = isExploring() || isExploringQuant()
  return (
    <div className={`bs-review-pill${exploring ? ' bs-review-pill--exploring' : ''}`} role="status" title={reviewPillTitle(session.name)} data-tutorial="review-pill">
      <span>
        {/* below 1100 px the words shorten (the title bar container query in this file) */}
        {exploring ? (
          <>
            <span className="bs-review-pill__lead">View only · </span>
            Exploring
          </>
        ) : (
          reviewPillLabel(exploring)
        )}
      </span>
      {exploring && (
        <button className="bs-btn bs-btn--quiet bs-btn--sm"
          type="button"
          title={RESTORE_AUTHOR_SETTINGS}
          aria-label={RESTORE_AUTHOR_SETTINGS}
          onClick={() => {
            clearExplore()
            clearExploreQuant()
          }}
        >
          {/* below 1100 px the words shorten (the title bar container query); the accessible name stays whole */}
          <span className="bs-review-pill__full">{RESTORE_AUTHOR_SETTINGS}</span>
          <span className="bs-review-pill__short">Restore</span>
        </button>
      )}
      {/* Prompt 236 (IR-2): every figure drawn again from the package's library and compared with its PNG in the package; below 1100 px the word shortens to `Re-draw` */}
      <button
        type="button"
        className="bs-btn bs-btn--sm bs-review-pill__redraw"
        data-redraw-start="pill"
        title="Draw every figure again from the package's library and compare it with the PNG in the package (nothing is saved)"
        aria-label={REDRAW_COMPARE_LABEL}
        onClick={() => void startRedrawCompare()}
      >
        <span className="bs-review-pill__full">{REDRAW_COMPARE_LABEL}</span>
        <span className="bs-review-pill__short">Re-draw</span>
      </button>
    </div>
  )
}

export default ReviewPill
