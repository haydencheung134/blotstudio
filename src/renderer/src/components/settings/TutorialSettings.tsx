import { useState } from 'react'
import { DEFAULT_TUTORIAL_FLOW, TUTORIAL_FLOWS, TUTORIAL_IN_PACKAGE, TUTORIAL_STEPS } from '../../../../shared/tutorialSteps'
import { requestTutorialStart } from '../../state/tutorial'
import { SettingsGroup, SettingsNote, SettingsRow } from './settingsControls'

// ST-7 (Prompt 343): one row per tour. `Start` closes Settings and asks first (starting closes this library), as the title bar's `?` does.
function TutorialSettings({ viewOnly, onClose }: { viewOnly: boolean; onClose: () => void }): JSX.Element {
  const [startAt, setStartAt] = useState(0)
  return (
    <SettingsGroup>
      <div className="bs-settings-lead">
        <SettingsNote>Guided tours on a sample library of made-up blots. Your own library opens again, unchanged, when you exit.</SettingsNote>
        {viewOnly && <SettingsNote role="status">{`${TUTORIAL_IN_PACKAGE}.`}</SettingsNote>}
      </div>
      {TUTORIAL_FLOWS.map((flow) => {
        const basics = flow.id === DEFAULT_TUTORIAL_FLOW
        return (
          <SettingsRow key={flow.id} name={`tour-${flow.id}`} label={flow.title} note={flow.summary} off={viewOnly} words="tutorial tour">
            {basics && (
              <select aria-label="Start at" value={startAt} disabled={viewOnly} onChange={(event) => setStartAt(Number(event.target.value))}>
                {TUTORIAL_STEPS.map((step, i) => (
                  <option key={step.id} value={i}>
                    {i + 1}. {step.title}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              className="bs-btn"
              aria-label={`Start ${flow.title}`}
              disabled={viewOnly}
              title={viewOnly ? TUTORIAL_IN_PACKAGE : undefined}
              onClick={() => {
                onClose()
                requestTutorialStart(basics ? startAt : 0, flow.id, true)
              }}
            >
              Start
            </button>
          </SettingsRow>
        )
      })}
    </SettingsGroup>
  )
}

export default TutorialSettings
