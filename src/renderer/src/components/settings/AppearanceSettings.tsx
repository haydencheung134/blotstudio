import { useState, useSyncExternalStore } from 'react'
import { FIGURE_EDITOR_BACKGROUND_LABELS, SPEED_CHOICE_LABELS, speedChoice, withSpeedChoice, type AppSettings, type FigureEditorBackground, type SpeedChoice } from '../../../../shared/appSettingsTypes'
import { THEME_CHOICES, normalizeThemeId, resolveTheme } from '../../../../shared/themes'
import { applyFigureEditorBackground } from '../../state/figureEditorBackground'
import { applyAnimationSpeed, applyMotion, effectiveMotion, subscribeMotion } from '../../state/motion'
import { applyTheme } from '../../state/theme'
import { SegmentedChoice, SettingsGroup, SettingsRow, SwitchRow } from './settingsControls'
import { useSettings } from './useAppSettings'

const choices = <T extends string>(values: readonly T[], labels: Record<T, string>): Array<{ value: T; label: string }> => values.map((value) => ({ value, label: labels[value] }))
const SPEEDS = choices<SpeedChoice>(['off', 'fades', 'standard', 'relaxed', 'slow'], SPEED_CHOICE_LABELS)
const BACKGROUNDS = choices<FigureEditorBackground>(['classic', 'themed'], FIGURE_EDITOR_BACKGROUND_LABELS)

// a theme as a small picture of the window; `System` shows its light and its dark half
function ThemeTile({ id }: { id: string }): JSX.Element {
  const light = resolveTheme(id, false).tokens
  const dark = resolveTheme(id, true).tokens
  const halves = (token: 'bg-panel' | 'accent' | 'fg-muted'): string => (light[token] === dark[token] ? (light[token] ?? '') : `linear-gradient(90deg, ${light[token]} 50%, ${dark[token]} 50%)`)
  return (
    <span className="bs-theme-tile" aria-hidden="true" style={{ borderColor: light['border-strong'] }}>
      <span style={{ background: light['bg-app'], borderColor: light.border }} />
      <span style={{ background: halves('bg-panel') }}>
        <span style={{ background: light.accent }} />
        <span style={{ background: halves('fg-muted') }} />
      </span>
    </span>
  )
}

type Movement = Pick<AppSettings, 'motion' | 'animationSpeed'>
const applyMovement = ({ motion, animationSpeed }: Movement): void => {
  applyAnimationSpeed(animationSpeed)
  applyMotion(motion)
}

function AppearanceSettings(): JSX.Element {
  const { settings, write } = useSettings()
  const themeId = normalizeThemeId(settings.theme)
  const speed = speedChoice(settings)
  const moves = speed !== 'off' && speed !== 'fades'
  const motionNow = useSyncExternalStore(subscribeMotion, effectiveMotion)
  const [played, setPlayed] = useState(0) // how often a speed was chosen: each choice plays the preview once
  const setMovement = (next: Movement): void => {
    const { motion, animationSpeed } = settings
    applyMovement(next)
    void write(next, () => applyMovement({ motion, animationSpeed }))
  }
  return (
    <>
      <SettingsGroup title="Theme">
        <SettingsRow note="Figures, exports and image pixels never follow the theme." wide>
          <div role="radiogroup" aria-label="Theme" className="bs-theme-tiles">
            {THEME_CHOICES.map((choice) => (
              <label key={choice.id}>
                <input type="radio" name="bs-theme" checked={themeId === choice.id} onChange={() => { applyTheme(choice.id); void write({ theme: choice.id }, () => applyTheme(themeId)) }} />
                <ThemeTile id={choice.id} />
                <span>{choice.name}</span>
              </label>
            ))}
          </div>
        </SettingsRow>
      </SettingsGroup>
      {/* ST-6 (Prompt 344, spec Rev 358): one choice for MOT-3 (Prompt 276) and AS-1 (Prompt 338) */}
      <SettingsGroup title="Animation">
        <SettingsRow
          name="speed"
          label="Speed"
          note="Dragging, typing and the image itself never wait."
          words="motion reduced"
          below={
            <span className="bs-speed-preview" aria-hidden="true">
              <span key={played} className={`bs-speed-preview__way${played > 0 ? ' bs-speed-preview__way--played' : ''}`} />
            </span>
          }
        >
          <SegmentedChoice label="Animation speed" name="bs-animation-speed" value={speed} options={SPEEDS} onChange={(value) => { setMovement(withSpeedChoice(settings, value)); setPlayed((n) => n + 1) }} />
        </SettingsRow>
        <SwitchRow
          name="follow-windows"
          label="Follow Windows"
          note={`Only fades when Animation effects are turned off in Windows.${settings.motion === 'follow' && motionNow === 'reduced' ? ' They are turned off now.' : ''}`}
          checked={settings.motion !== 'full'}
          disabled={!moves}
          onChange={(on) => setMovement({ motion: on ? 'follow' : 'full', animationSpeed: settings.animationSpeed })}
        />
      </SettingsGroup>
      <SettingsGroup title="Figures">
        <SettingsRow name="figure-editor-background" label="Editor background" note="The area around a figure in Assemble.">
          <SegmentedChoice label="Editor background" name="bs-figure-editor-background" value={settings.figureEditorBackground} options={BACKGROUNDS} onChange={(value) => { applyFigureEditorBackground(value); void write({ figureEditorBackground: value }, () => applyFigureEditorBackground(settings.figureEditorBackground)) }} />
        </SettingsRow>
      </SettingsGroup>
    </>
  )
}

export default AppearanceSettings
