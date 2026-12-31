import { KEYBOARD_SHORTCUTS, SHORTCUT_PLACES } from '../../../../shared/keyboardShortcuts'
import { Findable, SettingsGroup } from './settingsControls'

// KB-4 (Prompt 203): the keyboard shortcut list, read only, grouped by place (the table is shared/keyboardShortcuts.ts)
function ShortcutSettings(): JSX.Element {
  return (
    <>
      {SHORTCUT_PLACES.map((place) => (
        <SettingsGroup key={place.id} title={place.label}>
          <div className="bs-shortcut-list">
            {KEYBOARD_SHORTCUTS.filter((shortcut) => shortcut.place === place.id).map((shortcut) => (
              <Findable key={`${shortcut.keys} ${shortcut.where ?? ''} ${shortcut.does}`} className="bs-shortcut-row">
                <kbd>{shortcut.keys}</kbd>
                <span>{shortcut.where ? `${shortcut.does} (${shortcut.where})` : shortcut.does}</span>
              </Findable>
            ))}
          </div>
        </SettingsGroup>
      ))}
    </>
  )
}

export default ShortcutSettings
