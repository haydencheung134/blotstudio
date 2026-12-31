// Prompt 286 (K-19, IR-16) - Settings > Import `Watch a folder`: a switch (default off); while it is on, `Folder` and `Into` (a library folder; the top of the library by default).
// Stored per library by main (settings.json `watchFolders`); shown only with a library open, never in a review package.
import { useCallback, useEffect, useState } from 'react'
import { WATCH_CHOOSE_LABEL, WATCH_NOTE, WATCH_ROW_LABEL, WATCH_SWITCH_LABEL, WATCH_SWITCH_NOTE, watchErrorText, type WatchFolderState } from '../../../../shared/watchFolder'
import type { FilesystemItemRow } from '../../../../shared/filesystemTypes'
import { SettingsGroup, SettingsNote, SettingsRow, SwitchRow } from '../settings/settingsControls'

interface FolderChoice {
  id: string
  label: string
}

// every library folder as `Parent / Child`, in path order
function folderChoices(items: readonly FilesystemItemRow[]): FolderChoice[] {
  const folders = items.filter((i) => i.type === 'folder' && i.is_archived === 0)
  const byId = new Map(folders.map((f) => [f.id, f]))
  const label = (f: FilesystemItemRow): string => {
    const parts: string[] = []
    let at: FilesystemItemRow | undefined = f
    for (let guard = 0; at && guard < 50; guard++) {
      parts.unshift(at.name)
      at = at.parent_id ? byId.get(at.parent_id) : undefined
    }
    return parts.join(' / ')
  }
  return folders.map((f) => ({ id: f.id, label: label(f) })).sort((a, b) => a.label.localeCompare(b.label))
}

function WatchFolderSettings({ viewOnly }: { viewOnly: boolean }): JSX.Element {
  const [state, setState] = useState<WatchFolderState | null>(null)
  const [folders, setFolders] = useState<FolderChoice[]>([])
  const [message, setMessage] = useState<string | null>(null)
  const load = useCallback((): void => {
    void window.api.library.watchFolderState().then(setState).catch(() => setState(null))
  }, [])
  useEffect(() => {
    if (viewOnly) return
    load()
    void window.api.filesystem.list().then((items) => setFolders(folderChoices(items))).catch(() => setFolders([]))
    return window.api.library.onWatchFolderChanged(load)
  }, [viewOnly, load])

  const unavailable = viewOnly ? 'Watching a folder is not available in a review package.' : !state?.available ? 'Open a library to watch a folder for new scans.' : null
  const choose = (): void => {
    setMessage(null)
    void window.api.library
      .watchFolderChoose()
      .then((r) => {
        setState(r.state)
        if (!r.ok && r.message) setMessage(r.message)
      })
      .catch(() => setMessage('The folder could not be chosen.'))
  }
  const turn = (on: boolean): void => {
    setMessage(null)
    if (on && !state?.folder) return choose()
    void window.api.library.watchFolderSet({ on }).then(setState).catch(() => undefined)
  }
  const into = (id: string): void => void window.api.library.watchFolderSet({ intoId: id === '' ? null : id }).then(setState).catch(() => undefined)
  const on = !unavailable && state?.on === true
  const intoId = state?.intoId ?? ''

  return (
    <SettingsGroup title={WATCH_ROW_LABEL} name="watch-folder">
      <SwitchRow label={WATCH_SWITCH_LABEL} note={unavailable ?? WATCH_SWITCH_NOTE} checked={on} disabled={unavailable !== null} onChange={turn} />
      {on && state && (
        <>
          <SettingsRow sub label="Folder" note={<span data-watch-folder-path="">{state.folder ?? 'No folder chosen'}</span>}>
            <button type="button" className="bs-btn" onClick={choose} data-watch-choose="">
              {WATCH_CHOOSE_LABEL}
            </button>
          </SettingsRow>
          {state.status === 'unreadable' && state.folder && (
            <SettingsNote role="status" data-watch-status="unreadable">
              {watchErrorText(state.folder)}
            </SettingsNote>
          )}
          {state.status === 'polling' && (
            <SettingsNote role="status" data-watch-status="polling">
              This folder does not report new files, so it is checked every 10 seconds.
            </SettingsNote>
          )}
          <SettingsRow sub label="Into" note="The library folder new files are put in.">
            <select aria-label="Into" value={folders.some((f) => f.id === intoId) ? intoId : ''} onChange={(event) => into(event.target.value)} data-watch-into="">
              <option value="">Top of the library</option>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>
          </SettingsRow>
          <SettingsNote>{WATCH_NOTE}</SettingsNote>
        </>
      )}
      {message && (
        <SettingsNote role="alert" data-watch-message="">
          {message}
        </SettingsNote>
      )}
    </SettingsGroup>
  )
}

export default WatchFolderSettings
