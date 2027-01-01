// Prompt 181 (spec Rev 277 TU-1 / TU-3) - the one question before the tutorial starts (from the title bar's `?` or Settings): starting closes this
// library and restarts BlotStudio in a fresh sample library. App-styled (UI-32: no native dialogs), the confirmation-box look, Enter / Escape.
// Prompt 198 (TU-10): the tour list is shown only when more than one tour exists (with one tour the modal looks as it did).
// Prompt 200 (TU-12): the tours are rows - title, one line, step count, `optional` for the optional one; a row starts that tour. A second start while the first is on its way
// is ignored (the app relaunches once).
// Prompt 204 (TU-19): the footer's one primary button is `Start all`: every tour in the picker's order, one after another (Enter starts it too).
// R-1 (Prompt 347): asked by a tour's `Start` in Settings (`oneTour`): the primary button is `Start` and it and Enter start that tour; `Start all` is an ordinary button,
// left of `Cancel` (BTN-4: Cancel just before the main action).
import { useEffect, useRef } from 'react'
import { TUTORIAL_FLOWS, TUTORIAL_START_ALL, tutorialFlowFor, tutorialStepCountLabel } from '../../../../shared/tutorialSteps'
import { CONVERT_HELP_TITLE } from '../../../../shared/newFigureProposal'
import { requestConvertFigureHelp } from '../../state/convertFigureHelp'
import '../canvas/DeleteCropConfirmModal.css'
import '../import/OpenFilesQuestionModal.css'
import './TutorialOverlay.css'

interface TutorialStartModalProps {
  step: number
  flow: string // the tour preselected (its id): with `oneTour`, Enter and `Start` start it
  restarting: boolean // a tutorial is already running: Start makes a fresh sample
  oneTour: boolean // opened by a tour's own `Start` (Settings), no tour running
  onCancel: () => void
  onStart: (flow: string, allTours: boolean) => void // starts the tour with this id; `allTours` = `Start all` (the first tour, then every next one)
}

function TutorialStartModal({ step, flow, restarting, oneTour, onCancel, onStart }: TutorialStartModalProps): JSX.Element {
  const chosen = tutorialFlowFor(flow)
  const stepTitle = chosen.steps[Math.min(step, chosen.steps.length - 1)]?.title ?? ''
  const startedRef = useRef(false)
  useEffect(() => {
    function startOnce(id: string, allTours: boolean): void {
      if (startedRef.current) return
      startedRef.current = true
      onStart(id, allTours)
    }
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Enter') {
        event.preventDefault()
        if (oneTour) startOnce(chosen.id, false)
        else startOnce(TUTORIAL_FLOWS[0].id, true)
      } else if (event.key === 'Escape') {
        event.preventDefault()
        onCancel()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onCancel, onStart, chosen.id, oneTour])

  const startRow = (id: string): void => {
    if (startedRef.current) return
    startedRef.current = true
    onStart(id, false)
  }
  const startAll = (): void => {
    if (startedRef.current) return
    startedRef.current = true
    onStart(TUTORIAL_FLOWS[0].id, true)
  }
  const title = step > 0 ? `Start the tutorial at step ${step + 1}, ${stepTitle.toLowerCase()}?` : 'Start the tutorial?'
  return (
    // Prompt 217 (spec Rev 301 TU-44): opened from inside a tour, the picker sits above the tutorial's layer (the tour's input gate is off while it is open)
    <div className={`bs-modal-overlay${restarting ? ' bs-tutorial-picker-overlay' : ''}`} onClick={onCancel}>
      <div className="bs-delete-crop-modal" role="dialog" aria-modal="true" aria-label={title} onClick={(event) => event.stopPropagation()}>
        <p className="bs-delete-crop-modal-title">{title}</p>
        {TUTORIAL_FLOWS.length > 1 && (
          <ul className="bs-tutorial-flow-list" aria-label="Tours">
            {TUTORIAL_FLOWS.map((f) => (
              <li key={f.id}>
                <button className="bs-btn-bare" type="button" aria-pressed={f.id === chosen.id} onClick={() => startRow(f.id)}>
                  <strong>{f.title}</strong>
                  {f.optional && <span className="bs-tutorial-flow-optional"> optional</span>}
                  <span className="bs-tutorial-flow-summary">{f.summary}</span>
                  <span className="bs-tutorial-flow-count">{tutorialStepCountLabel(f)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="bs-open-files-names">
          {restarting
            ? 'The tour you choose starts here, in this sample library. Your own library opens again when you exit the tutorial.'
            : 'A sample library of made-up blots opens in this window. Your library closes and opens again, unchanged, when you exit the tutorial.'}
        </p>
        {/* Prompt 306 (AF-3): the help page, from the `?` window */}
        <button
          type="button"
          className="bs-btn-bare bs-convert-help-link bs-tutorial-convert-help"
          onClick={() => {
            onCancel()
            requestConvertFigureHelp()
          }}
        >
          {CONVERT_HELP_TITLE}
        </button>
        <div className="bs-delete-crop-modal-actions">
          {oneTour && (
            <button type="button" className="bs-btn bs-delete-crop-modal-btn" onClick={startAll}>
              {TUTORIAL_START_ALL}
            </button>
          )}
          <button type="button" className="bs-btn bs-delete-crop-modal-btn" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="bs-btn bs-btn--primary bs-delete-crop-modal-btn bs-open-files-import" onClick={oneTour ? () => startRow(chosen.id) : startAll}>
            {oneTour ? 'Start' : TUTORIAL_START_ALL}
          </button>
        </div>
      </div>
    </div>
  )
}

export default TutorialStartModal
