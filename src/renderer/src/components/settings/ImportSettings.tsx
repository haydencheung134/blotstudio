import WatchFolderSettings from '../import/WatchFolderSettings'
import { SettingsGroup, SwitchRow } from './settingsControls'
import { useSettings } from './useAppSettings'

function ImportSettings({ viewOnly }: { viewOnly: boolean }): JSX.Element {
  const { settings, write } = useSettings()
  return (
    <>
      <WatchFolderSettings viewOnly={viewOnly} />
      {/* §8.2.6 (rev 240): formats whose reader has not been confirmed against the instrument's own export */}
      <SettingsGroup title="Instrument files">
        <SwitchRow
          name="experimental-formats"
          label="Experimental formats"
          note="Also read scanner files not yet checked against the instrument’s own export. They are marked as unconfirmed."
          checked={settings.experimentalInstrumentFormats}
          onChange={(on) => void write({ experimentalInstrumentFormats: on })}
        />
      </SettingsGroup>
    </>
  )
}

export default ImportSettings
