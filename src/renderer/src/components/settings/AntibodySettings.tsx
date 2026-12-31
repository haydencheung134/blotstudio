import { useEffect, useState } from 'react'
import { SettingsGroup, SettingsNote, SettingsRow } from './settingsControls'

const entries = (n: number): string => `${n} ${n === 1 ? 'entry' : 'entries'}`

// AB-4 (Prompt 191): the antibody catalogue (app-level, a file in the app data folder; works with no library open)
function AntibodySettings(): JSX.Element {
  const [count, setCount] = useState<number | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)
  useEffect(() => {
    void window.api.antibodyCatalogue.status().then((s) => setCount(s.count)).catch(() => undefined)
  }, [])
  const importList = (mode: 'add' | 'replace'): void => {
    setMessage(null)
    void window.api.antibodyCatalogue
      .importList(mode)
      .then((result) => {
        setCount(result.count)
        if (result.canceled) return
        setMessage(result.ok ? `${mode === 'replace' ? 'Replaced with' : 'Imported'} ${entries(result.added ?? result.count)}.` : (result.message ?? 'The list could not be imported.'))
      })
      .catch(() => setMessage('The list could not be imported.'))
  }
  const clear = (): void => {
    setAsking(false)
    void window.api.antibodyCatalogue.clear().then((s) => {
      setCount(s.count)
      setMessage('The catalogue is empty.')
    })
  }
  const kept = 'kept on this computer and offered when you type an antibody.'
  return (
    <SettingsGroup>
      <SettingsRow label="Your catalogue" note={count === null ? 'Reading the catalogue…' : count === 0 ? `No entries yet. Your own list, ${kept}` : `${entries(count)}, ${kept}`}>
        <button type="button" className="bs-btn" onClick={() => importList('add')} title="A CSV file with a header row: antibody (or name, target), product code (or catalogue number, cat no, cat#, sku), supplier (or vendor, company)">
          Import list (CSV)
        </button>
      </SettingsRow>
      <SettingsRow label="Replace the catalogue" note="Load a CSV file in place of everything in it." off={!count}>
        <button type="button" className="bs-btn" disabled={!count} onClick={() => importList('replace')}>
          Replace
        </button>
      </SettingsRow>
      <SettingsRow label={asking ? 'Clear the catalogue?' : 'Clear the catalogue'} note={count ? `Removes ${count === 1 ? 'the 1 entry' : `all ${entries(count)}`} from this computer.` : 'There is nothing to clear.'} off={!count}>
        {asking && count ? (
          <>
            <button type="button" className="bs-btn" onClick={() => setAsking(false)}>
              Cancel
            </button>
            <button type="button" className="bs-btn bs-btn--danger" onClick={clear}>
              Clear {entries(count)}
            </button>
          </>
        ) : (
          <button type="button" className="bs-btn" disabled={!count} onClick={() => setAsking(true)}>
            Clear
          </button>
        )}
      </SettingsRow>
      {message && <SettingsNote role="status">{message}</SettingsNote>}
    </SettingsGroup>
  )
}

export default AntibodySettings
