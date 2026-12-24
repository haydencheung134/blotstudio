// Prompt 286 (K-19, IR-16) - Settings > Import `Watch a folder`: Off (default) / On, `Choose folder` and `Into` (a library folder; the top of the library by default).
// Stored per library by main (settings.json `watchFolders`); shown only with a library open, never in a review package.
import { useCallback, useEffect, useState } from 'react'
import { WATCH_CHOOSE_LABEL, WATCH_NOTE, WATCH_ROW_LABEL, watchErrorText, type WatchFolderState } from '../../../../shared/watchFolder'
import type { FilesystemItemRow } from '../../../../shared/filesystemTypes'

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

function WatchFolderSettings({ isOpen, viewOnly }: { isOpen: boolean; viewOnly: boolean }): JSX.Element {
  const [state, setState] = useState<WatchFolderState | null>(null)
  const [folders, setFolders] = useState<FolderChoice[]>([])
  const [message, setMessage] = useState<string | null>(null)
  const load = useCallback((): void => {
    void window.api.library.watchFolderState().then(setState).catch(() => setState(null))
  }, [])
  useEffect(() => {
    if (!isOpen || viewOnly) return
    setMessage(null)
    load()
    void window.api.filesystem.list().then((items) => setFolders(folderChoices(items))).catch(() => setFolders([]))
    return window.api.library.onWatchFolderChanged(load)
  }, [isOpen, viewOnly, load])

  if (viewOnly) return <p className="bs-settings-note">Watching a folder is not available in a review package.</p>
  if (!state || !state.available) return <p className="bs-settings-note">Open a library to watch a folder for new scans.</p>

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
    if (on && !state.folder) {
      choose()
      return
    }
    void window.api.library.watchFolderSet({ on }).then(setState).catch(() => undefined)
  }
  const into = (id: string): void => void window.api.library.watchFolderSet({ intoId: id === '' ? null : id }).then(setState).catch(() => undefined)
  const intoKnown = state.intoId === null || folders.some((f) => f.id === state.intoId)

  return (
    <div className="bs-settings-watch" data-settings-row="watch-folder">
      <div role="radiogroup" aria-label={WATCH_ROW_LABEL} className="bs-settings-kinds">
        <span className="bs-settings-note">{WATCH_ROW_LABEL}</span>
        {([false, true] as const).map((on) => (
          <label key={String(on)} className="bs-settings-check">
            <input type="radio" name="bs-watch-folder" checked={state.on === on} onChange={() => turn(on)} />
            <span>{on ? 'On' : 'Off'}</span>
          </label>
        ))}
      </div>
      <div className="bs-settings-watch-row">
        <span className="bs-settings-watch-path" title={state.folder ?? undefined} data-watch-folder-path="">
          {state.folder ?? 'No folder chosen'}
        </span>{' '}
        <button type="button" className="bs-btn bs-settings-close" onClick={choose} data-watch-choose="">
          {WATCH_CHOOSE_LABEL}
        </button>
      </div>
      <div className="bs-settings-watch-row">
        <label>
          Into{' '}
          <select value={intoKnown ? (state.intoId ?? '') : ''} onChange={(event) => into(event.target.value)} data-watch-into="">
            <option value="">Top of the library</option>
            {folders.map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      {state.on && state.status === 'unreadable' && state.folder && (
        <p className="bs-settings-note" role="status" data-watch-status="unreadable">
          {watchErrorText(state.folder)}
        </p>
      )}
      {state.on && state.status === 'polling' && (
        <p className="bs-settings-note" role="status" data-watch-status="polling">
          This folder does not report new files, so it is checked every 10 seconds.
        </p>
      )}
      {message && (
        <p className="bs-settings-note" role="alert" data-watch-message="">
          {message}
        </p>
      )}
      <p className="bs-settings-note">{WATCH_NOTE}</p>
    </div>
  )
}

export default WatchFolderSettings
