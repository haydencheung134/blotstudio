// Prompt 322 (spec Rev 343 WN-4): the small pager both pages carry, bottom centre above the footer: `‹` `1` `2` `›`, the current page marked (pressed look, aria-current).
// Page 1 = the welcome page (what Home does: Prepare with the image selection cleared); page 2 = the Assemble landing page (Assemble with no figure open).
// Ordinary buttons: Tab-reachable, Enter / Space; no global shortcut. During a tutorial the pages are not offered (Home is disabled there), so the buttons are disabled too.
import { requestAssembleLanding, requestHome, WELCOME_PAGES, type WelcomePageNumber } from '../../state/welcomePages'
import { useTutorialSession } from '../../state/tutorial'
import './PagePager.css'

export const PAGER_PREVIOUS_LABEL = 'Previous page'
export const PAGER_NEXT_LABEL = 'Next page'

function goTo(page: WelcomePageNumber): void {
  if (page === 1) requestHome()
  else requestAssembleLanding()
}

export function PagePager({ current }: { current: WelcomePageNumber }): JSX.Element {
  const inTutorial = useTutorialSession() !== null
  const tip = inTutorial ? 'Not during the tutorial' : undefined
  return (
    <nav className="bs-page-pager" aria-label="Pages" data-testid="page-pager" data-current-page={current}>
      <button type="button" className="bs-btn bs-btn--quiet bs-btn--sm bs-page-pager-btn" aria-label={PAGER_PREVIOUS_LABEL} title={tip ?? PAGER_PREVIOUS_LABEL} disabled={inTutorial || current === 1} data-page-step="previous" onClick={() => goTo(1)}>
        <span className="bs-page-pager-glyph" aria-hidden="true">‹</span>
      </button>
      {WELCOME_PAGES.map(({ page, label }) => (
        <button
          key={page}
          type="button"
          className={`bs-btn bs-btn--quiet bs-btn--sm bs-page-pager-btn${page === current ? ' bs-btn--on' : ''}`}
          aria-label={label}
          title={tip ?? label}
          aria-current={page === current ? 'page' : undefined}
          disabled={inTutorial}
          data-page={page}
          onClick={() => { if (page !== current) goTo(page) }}
        >
          {page}
        </button>
      ))}
      <button type="button" className="bs-btn bs-btn--quiet bs-btn--sm bs-page-pager-btn" aria-label={PAGER_NEXT_LABEL} title={tip ?? PAGER_NEXT_LABEL} disabled={inTutorial || current === 2} data-page-step="next" onClick={() => goTo(2)}>
        <span className="bs-page-pager-glyph" aria-hidden="true">›</span>
      </button>
    </nav>
  )
}
