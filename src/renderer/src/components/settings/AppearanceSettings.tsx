import { useSyncExternalStore } from 'react'
import { ANIMATION_SPEED_LABELS, FIGURE_EDITOR_BACKGROUND_LABELS, MOTION_SETTING_LABELS, type AnimationSpeed, type FigureEditorBackground, type MotionSetting } from '../../../../shared/appSettingsTypes'
import { THEME_CHOICES, normalizeThemeId, resolveTheme } from '../../../../shared/themes'
import { applyFigureEditorBackground } from '../../state/figureEditorBackground'
import { applyAnimationSpeed, applyMotion, effectiveMotion, subscribeMotion } from '../../state/motion'
import { applyTheme } from '../../state/theme'
import { SegmentedChoice, SettingsGroup, SettingsRow } from './settingsControls'
import { useSettings } from './useAppSettings'

const choices = <T extends string>(values: readonly T[], labels: Record<T, string>): Array<{ value: T; label: string }> => values.map((value) => ({ value, label: labels[value] }))
const MOTIONS = choices<MotionSetting>(['follow', 'reduced', 'off'], MOTION_SETTING_LABELS)
const SPEEDS = choices<AnimationSpeed>(['standard', 'relaxed', 'slow'], ANIMATION_SPEED_LABELS)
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

function AppearanceSettings(): JSX.Element {
  const { settings, write } = useSettings()
  const themeId = normalizeThemeId(settings.theme)
  const motionNow = useSyncExternalStore(subscribeMotion, effectiveMotion)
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
      {/* MOT-3 (Prompt 276) and AS-1 (Prompt 338); one `Speed` choice replaces both in Prompt 344 (ST-6) */}
      <SettingsGroup title="Animation">
        <SettingsRow name="motion" label="Motion" note="Reduced keeps short fades and nothing moves.">
          <SegmentedChoice label="Motion" name="bs-motion" value={settings.motion} options={MOTIONS} onChange={(value) => { applyMotion(value); void write({ motion: value }, () => applyMotion(settings.motion)) }} />
        </SettingsRow>
        <SettingsRow
          name="animation-speed"
          label="Animation speed"
          off={motionNow !== 'full'}
          note={
            <span data-animation-speed-note>
              {motionNow === 'off'
                ? 'Motion is off, so the speed has no effect.'
                : motionNow === 'reduced'
                  ? 'Motion is reduced, so the speed has no effect.'
                  : 'How long movements take. Hover colours, dragging and the image itself never wait.'}
            </span>
          }
        >
          <SegmentedChoice label="Animation speed" name="bs-animation-speed" value={settings.animationSpeed} options={SPEEDS} disabled={motionNow !== 'full'} onChange={(value) => { applyAnimationSpeed(value); void write({ animationSpeed: value }, () => applyAnimationSpeed(settings.animationSpeed)) }} />
        </SettingsRow>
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
