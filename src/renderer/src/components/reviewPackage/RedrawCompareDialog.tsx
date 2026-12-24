// Prompt 236 (spec Rev 310 IR-2) - the `Re-draw and compare` window of an open review package. Rendered once at the top of the app (RedrawCompareHost in App.tsx); the run
// lives in state/redrawCompare.ts. While drawing: `Re-drawing figure 3 of 8` and `Stop`. Then one line per figure: `Matches` (quiet) or a `Differs` line (the one standout),
// with `Show differences` (the figure drawn again, dimmed, differing pixels in magenta) and `Save report` (a short text file). The dialog shell is the paste dialog's.
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { closeRedrawCompare, stopRedrawCompare, useRedrawState } from '../../state/redrawCompare'
import { showToast } from '../../state/toast'
import { compareResultDetail, outcomeText, redrawReportText, redrawSummary, REDRAW_COMPARE_INTRO, REDRAW_COMPARE_LABEL, REDRAW_COMPARE_LIMIT, type RedrawFigureOutcome } from '../../../../shared/redrawCompare'
import { userErrorText } from '../../../../shared/userErrorText'
import '../transfer/PasteEditsDialog.css'
import './RedrawCompareDialog.css'

function FigureLine({ outcome, picture }: { outcome: RedrawFigureOutcome; picture: string | undefined }): JSX.Element {
  const [shown, setShown] = useState(false)
  const differs = !(outcome.kind === 'compared' && outcome.result.verdict === 'matches')
  return (
    <li className={`bs-redraw-row${differs ? ' bs-redraw-row--differs' : ''}`} data-redraw-figure={outcome.name} data-redraw-verdict={differs ? 'differs' : 'matches'}>
      <span className="bs-redraw-row-name">{outcome.name}</span>
      <span className="bs-redraw-row-status">{outcomeText(outcome)}</span>
      {outcome.kind === 'compared' && <span className="bs-redraw-row-detail">{compareResultDetail(outcome.result)}</span>}
      {differs && picture && (
        <>
          <button type="button" className="bs-btn bs-paste-edits-btn bs-redraw-show" aria-expanded={shown} onClick={() => setShown((s) => !s)}>
            {shown ? 'Hide differences' : 'Show differences'}
          </button>
          {shown && (
            <figure className="bs-redraw-picture">
              <img src={picture} alt={`Differences in ${outcome.name}: the figure drawn again, dimmed, with the differing pixels in magenta`} />
              <figcaption>The figure drawn again, dimmed; pixels that differ from the PNG in the package are magenta.</figcaption>
            </figure>
          )}
        </>
      )}
    </li>
  )
}

function RedrawCompareDialog(): JSX.Element {
  const s = useRedrawState()
  const dialogRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    dialogRef.current?.focus()
  }, [])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      closeRedrawCompare()
    }
  }

  const saveReport = async (): Promise<void> => {
    if (!s.facts) return
    try {
      const saved = await window.api.reviewPackage.saveRedrawReport(redrawReportText(s.facts, s.outcomes), `${s.facts.packageName} - re-draw and compare`)
      if (saved === null) return
      if (saved.ok) showToast('Report saved')
      else showToast(saved.reason, 'error')
    } catch (e) {
      showToast(userErrorText(e) ?? 'Could not save the report.', 'error')
    }
  }

  const progress = s.running ? (s.total > 0 && s.current > 0 ? `Re-drawing figure ${s.current} of ${s.total}` : 'Reading the package…') : null
  return (
    <div className="bs-modal-overlay" data-redraw-compare="true" onMouseDown={(event) => event.target === event.currentTarget && !s.running && closeRedrawCompare()}>
      <div className="bs-paste-edits bs-redraw" role="dialog" aria-modal="true" aria-labelledby="bs-redraw-title" ref={dialogRef} tabIndex={-1} onKeyDown={onKeyDown}>
        <h2 id="bs-redraw-title" className="bs-paste-edits-title">
          {REDRAW_COMPARE_LABEL}
        </h2>
        <p className="bs-paste-edits-note bs-redraw-intro">{REDRAW_COMPARE_INTRO}</p>
        {progress && (
          <p className="bs-redraw-progress" role="status" data-redraw-progress="true">
            {progress}
          </p>
        )}
        {s.error && (
          <p className="bs-paste-edits-note bs-paste-edits-note--warn" role="alert">
            {s.error}
          </p>
        )}
        {!s.running && !s.error && (
          <p className="bs-redraw-summary" role="status" data-redraw-summary="true">
            {redrawSummary(s.outcomes, s.total, s.stopped)}
          </p>
        )}
        {s.outcomes.length > 0 && (
          <ul className="bs-redraw-rows">
            {s.outcomes.map((o) => (
              <FigureLine key={o.panelId} outcome={o} picture={s.differences[o.panelId]} />
            ))}
          </ul>
        )}
        {!s.running && !s.error && s.outcomes.length > 0 && (
          <p className="bs-paste-edits-note bs-redraw-limit" data-redraw-limit="true">
            {REDRAW_COMPARE_LIMIT}
          </p>
        )}
        <div className="bs-paste-edits-actions">
          {s.running ? (
            <button type="button" className="bs-btn bs-paste-edits-btn" onClick={stopRedrawCompare} disabled={s.stopRequested}>
              {s.stopRequested ? 'Stopping…' : 'Stop'}
            </button>
          ) : (
            <button type="button" className="bs-btn bs-paste-edits-btn" onClick={() => void saveReport()} disabled={!s.facts || s.outcomes.length === 0}>
              Save report
            </button>
          )}
          <button type="button" className="bs-btn bs-paste-edits-btn" onClick={closeRedrawCompare}>
            Close
          </button>
        </div>
      </div>
    </div>
  )
}

// the ONE place the window is rendered (App.tsx), so it outlives the pill or the menu that started it
export function RedrawCompareHost(): JSX.Element | null {
  const s = useRedrawState()
  return s.open ? <RedrawCompareDialog /> : null
}

export default RedrawCompareDialog
