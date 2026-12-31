import { isLastTicked, normalizeDisplaySections, toggleDisplaySection, type DisplaySections } from '../../../../shared/displaySections'
import { announceDisplaySections } from '../adjustments/useDisplaySections'
import { announceShowDisplayDetails } from '../adjustments/useShowDisplayDetails'
import { SettingsGroup, SwitchRow } from './settingsControls'
import { useSettings } from './useAppSettings'

const CONTROLS = [
  ['histogram', 'Histogram', 'The graph with Min, Gamma and Max handles.'],
  ['brightnessContrast', 'Brightness and Contrast', 'Gamma, Brightness and Contrast sliders.']
] as const

// DP-30 (Prompt 157) and DP-1 (Prompt 142): applied at once to any open display panel
function DisplaySettings(): JSX.Element {
  const { settings, write } = useSettings()
  const sections = normalizeDisplaySections(settings)
  const changeSection = (which: keyof DisplaySections, on: boolean): void => {
    const next = toggleDisplaySection(sections, which, on)
    if (next === sections) return
    announceDisplaySections(next)
    void write({ displayShowHistogram: next.histogram, displayShowBrightnessContrast: next.brightnessContrast }, () => announceDisplaySections(sections))
  }
  const changeDetails = (on: boolean): void => {
    announceShowDisplayDetails(on)
    void write({ showDisplayDetails: on }, () => announceShowDisplayDetails(!on))
  }
  return (
    <SettingsGroup title="Controls in the Display panel">
      {CONTROLS.map(([which, label, note]) => {
        const last = isLastTicked(sections, which)
        return (
          <SwitchRow key={which} label={label} note={last ? `${note} At least one control stays on.` : note} title={last ? 'At least one is needed' : undefined} checked={sections[which]} disabled={last} onChange={(on) => changeSection(which, on)} />
        )
      })}
      <SwitchRow name="display-details" label="Details under the histogram" note="The share of black and white pixels, the display range and gamma." checked={settings.showDisplayDetails === true} onChange={changeDetails} />
    </SettingsGroup>
  )
}

export default DisplaySettings
