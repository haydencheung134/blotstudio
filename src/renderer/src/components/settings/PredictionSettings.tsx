import { PREDICTION_KIND_LABELS } from '../../../../shared/textPredictionSettings'
import { setMasterPredictionEnabled, setPredictionKindEnabled, useTextPredictionSettings } from '../../state/predictionSettings'
import { SettingsGroup, SwitchRow } from './settingsControls'

// §3.7 (rev 209): one switch per field kind under the main one; with the main one off they are greyed but keep their states
function PredictionSettings(): JSX.Element {
  const prediction = useTextPredictionSettings()
  return (
    <SettingsGroup>
      <SwitchRow label="Suggest text while I type" note="From words already in this library." checked={prediction.enabled} onChange={setMasterPredictionEnabled} />
      {PREDICTION_KIND_LABELS.map(({ kind, label }) => (
        <SwitchRow key={kind} sub label={label} checked={prediction.kinds[kind]} disabled={!prediction.enabled} onChange={(on) => setPredictionKindEnabled(kind, on)} />
      ))}
    </SettingsGroup>
  )
}

export default PredictionSettings
