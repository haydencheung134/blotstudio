import { useEffect, useState } from 'react'
import { RELEASE_IDLE_CHOICES, RELEASE_IDLE_LABEL, RELEASE_IDLE_NOTE, normalizeReleaseIdleMinutes } from '../../../../shared/autoRelease'
import { normalizeCacheLimitGb } from '../../../../shared/cacheBudget'
import { restoreSummaryText, type RestoreProgress } from '../../../../shared/restoreTypes'
import { CLEANUP_PAUSED_TEXT, formatBytes, readableRenameConfirmText, type CacheStatus, type ClearCachesResult, type StorageUsage } from '../../../../shared/storageTypes'
import { failureMessage } from '../../../../shared/userErrorText'
import { notifyStoredFilesRestored } from '../../state/storedFiles'
import { Findable, SegmentedChoice, SettingsGroup, SettingsNote, SettingsRow } from './settingsControls'
import { useSettings } from './useAppSettings'

const BYTES_PER_GB = 1073741824

export interface StorageModel {
  usage: StorageUsage | null
  loading: boolean
  cleared: ClearCachesResult | null
  clear: () => void
  cache: CacheStatus | null
  readCache: () => void
  cleanupPaused: boolean
  restore: { missing: number; running: boolean; progress: RestoreProgress | null; note: string | null; run: () => void }
  rename: { count: number | null; running: boolean; note: string | null; ask: () => void; run: () => void; cancel: () => void }
}

// Held by the window, not the page: the library is measured once each time Settings opens (never at start-up), and a restore or a rename goes on when another page is shown.
export function useStorageModel(isOpen: boolean, viewOnly: boolean): StorageModel {
  // SC-2 (Prompt 148): sizes by category, and `Clear caches` (rebuildable files only)
  const [usage, setUsage] = useState<StorageUsage | null>(null)
  const [loading, setLoading] = useState(false)
  const [cleared, setCleared] = useState<ClearCachesResult | null>(null)
  // SC-4 (Prompt 156): the cache's limit and what it holds now
  const [cache, setCache] = useState<CacheStatus | null>(null)
  // Z-1 (Prompt 259): another project*.sqlite copy in the library folder holds the clean-up of old versions back
  const [cleanupPaused, setCleanupPaused] = useState(false)
  // RS-3 (Prompt 256): counted when the window opens, never at library open. Not in a review package.
  const [missing, setMissing] = useState<number | null>(null)
  const [restoring, setRestoring] = useState(false)
  const [restoreProgress, setRestoreProgress] = useState<RestoreProgress | null>(null)
  const [restoreNote, setRestoreNote] = useState<string | null>(null)
  // RN-2 (Prompt 272): how many, a question, then the rename (stops at the first failure)
  const [renameCount, setRenameCount] = useState<number | null>(null)
  const [renaming, setRenaming] = useState(false)
  const [renameNote, setRenameNote] = useState<string | null>(null)

  const readCache = (): void => void window.api.storage.getCacheStatus().then(setCache).catch(() => setCache(null))
  const measure = (): void => {
    setLoading(true)
    void window.api.storage
      .getUsage()
      .then((next) => setUsage(next))
      .catch(() => setUsage(null))
      .finally(() => setLoading(false))
  }
  useEffect(() => {
    if (!isOpen) return
    setCleared(null)
    setRenameCount(null)
    setRenameNote(null)
    measure()
    readCache()
    void window.api.storage.cleanupPausedByCopy().then(setCleanupPaused).catch(() => setCleanupPaused(false))
  }, [isOpen])
  useEffect(() => {
    if (!isOpen) return
    setRestoreNote(null)
    if (viewOnly) setMissing(null)
    else void window.api.restore.missingCount().then(setMissing).catch(() => setMissing(null))
  }, [isOpen, viewOnly])
  // progress is polled (as the passport and review-package jobs are); Esc or `Cancel` stops between files
  useEffect(() => {
    if (!restoring) return
    const timer = window.setInterval(() => void window.api.restore.progress().then(setRestoreProgress).catch(() => undefined), 250)
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      void window.api.restore.cancelFolder()
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [restoring])

  const clear = (): void => {
    setLoading(true)
    void window.api.storage
      .clearCaches()
      .then((result) => {
        setCleared(result)
        measure()
        readCache()
      })
      .catch(() => setLoading(false))
  }
  const runRestore = (): void => {
    setRestoreNote(null)
    setRestoring(true)
    setRestoreProgress(null)
    void window.api.restore
      .pickAndRestoreFolder()
      .then((result) => {
        if (!result) return
        if (!result.ok) setRestoreNote(result.reason ?? 'That folder could not be read.')
        else {
          setRestoreNote(`${restoreSummaryText(result)}${result.cancelled ? ' (stopped)' : ''}`)
          if (result.restored > 0) notifyStoredFilesRestored()
        }
        setMissing(result.stillMissing.length)
      })
      .catch(() => setRestoreNote('Could not restore from that folder.'))
      .finally(() => {
        setRestoring(false)
        setRestoreProgress(null)
      })
  }
  const askRename = (): void => {
    setRenameNote(null)
    void window.api.storage
      .readableRenamePreview()
      .then((preview) => {
        if (!preview) return setRenameNote('Open a library first.')
        if (preview.refusal) return setRenameNote(preview.refusal)
        if (preview.count === 0) return setRenameNote('Every stored file already has a readable name.')
        setRenameCount(preview.count)
      })
      .catch(() => setRenameNote('The stored files could not be counted.'))
  }
  const runRename = (): void => {
    setRenameCount(null)
    setRenaming(true)
    void window.api.storage
      .readableRename()
      .then((result) => setRenameNote(result.message))
      .catch((error) => setRenameNote(failureMessage(error) ?? 'The stored files could not be renamed.'))
      .finally(() => setRenaming(false))
  }
  return {
    usage,
    loading,
    cleared,
    clear,
    cache,
    readCache,
    cleanupPaused,
    restore: { missing: missing ?? 0, running: restoring, progress: restoreProgress, note: restoreNote, run: runRestore },
    rename: { count: renameCount, running: renaming, note: renameNote, ask: askRename, run: runRename, cancel: () => setRenameCount(null) }
  }
}

// the sizes as one bar and its key, the parts of a kind in its muted text
function LibrarySizes({ usage }: { usage: StorageUsage }): JSX.Element {
  const kinds = [
    { id: 'originals', name: 'Original files', about: 'never deleted', bytes: usage.originals },
    {
      id: 'caches',
      name: 'Caches',
      about: `rebuilt when needed: decoded scans ${formatBytes(usage.decoded)}, previews and thumbnails ${formatBytes(usage.renditions + usage.working)}, gallery pictures ${formatBytes(usage.gallery)}`,
      bytes: usage.rebuildable
    },
    usage.backups > 0
      ? { id: 'database', name: 'Database and backups', about: `kept: database ${formatBytes(usage.database)}, backups ${formatBytes(usage.backups)}`, bytes: usage.database + usage.backups }
      : { id: 'database', name: 'Database', about: 'kept', bytes: usage.database }
  ]
  return (
    <>
      <div className="bs-settings-sizes-bar" aria-hidden="true">
        {kinds.map((kind) => kind.bytes > 0 && <span key={kind.id} data-size={kind.id} style={{ flexGrow: kind.bytes }} />)}
      </div>
      <ul className="bs-settings-sizes" aria-label="Library storage by category">
        {kinds.map((kind) => (
          <li key={kind.id}>
            <span className="bs-settings-sizes-swatch" data-size={kind.id} aria-hidden="true" />
            <span>
              {kind.name} <span className="bs-settings-value">{kind.about}</span>
            </span>
            <span className="bs-settings-sizes-bytes">{formatBytes(kind.bytes)}</span>
          </li>
        ))}
      </ul>
    </>
  )
}

// SC-4: Automatic, or a typed number of GB; a text that is not a size means Automatic
function CacheLimit({ cache, readCache }: Pick<StorageModel, 'cache' | 'readCache'>): JSX.Element {
  const { settings, write } = useSettings()
  const limit = settings.cacheLimitGb
  const [text, setText] = useState('')
  useEffect(() => setText(limit === null ? '' : String(limit)), [limit])
  const commit = (gb: number | null): void => {
    setText(gb === null ? '' : String(gb))
    if (gb !== limit) void write({ cacheLimitGb: gb }).then(readCache)
  }
  const now = cache
    ? `Cache now: ${formatBytes(cache.cacheBytes)}. ${cache.lastEviction ? `Last cleanup ${new Date(cache.lastEviction.at).toLocaleString()}: freed ${formatBytes(cache.lastEviction.freedBytes)} (${cache.lastEviction.evictedFiles} files).` : 'No cleanup yet.'}`
    : ''
  return (
    <SettingsRow name="cache-limit" label="Size limit" note={<>The least used previews go first. Originals are never touched.{now && <span className="bs-settings-row-more">{now}</span>}</>}>
      <SegmentedChoice
        label="Cache size limit"
        name="bs-cache-limit-kind"
        value={limit === null ? 'automatic' : 'set'}
        options={[{ value: 'automatic', label: 'Automatic' }, { value: 'set', label: 'Set a limit' }]}
        onChange={(kind) => commit(kind === 'automatic' ? null : (normalizeCacheLimitGb((cache?.limitBytes ?? 0) / BYTES_PER_GB) ?? 4))}
      />
      {limit === null ? (
        cache && <span className="bs-settings-value">{formatBytes(cache.limitBytes)}</span>
      ) : (
        <>
          <input
            id="bs-cache-limit"
            type="text"
            inputMode="decimal"
            className="bs-settings-input bs-settings-input--short"
            value={text}
            onChange={(event) => setText(event.target.value)}
            onBlur={() => commit(text.trim() === '' ? null : normalizeCacheLimitGb(Number(text)))}
            onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
            aria-label="Limit in GB; leave empty for Automatic"
          />
          <span>GB</span>
        </>
      )}
    </SettingsRow>
  )
}

function StorageSettings({ model, viewOnly }: { model: StorageModel; viewOnly: boolean }): JSX.Element {
  const { settings, write } = useSettings()
  const { usage, loading, cleared, restore, rename } = model
  const [asking, setAsking] = useState(false)
  const total = usage ? usage.originals + usage.database + usage.backups + usage.rebuildable : 0
  const freeable = usage ? formatBytes(usage.rebuildable) : ''
  const nothingToClear = loading || usage === null || usage.rebuildable === 0
  return (
    <>
      <SettingsGroup title={usage ? `This library: ${formatBytes(total)}` : 'This library'}>
        <Findable words="size disk space">{usage ? <LibrarySizes usage={usage} /> : <SettingsNote>{loading ? 'Measuring the library…' : 'Open a library to see its storage.'}</SettingsNote>}</Findable>
      </SettingsGroup>
      <SettingsGroup title="Caches">
        <CacheLimit cache={model.cache} readCache={model.readCache} />
        {model.cleanupPaused && <SettingsNote data-cleanup-paused="">{CLEANUP_PAUSED_TEXT}</SettingsNote>}
        <SettingsRow name="clear-caches" label={asking ? 'Clear caches?' : 'Clear caches'} note="Images open more slowly once. Originals, database and backups stay." off={nothingToClear}>
          {asking && usage ? (
            <>
              <button type="button" className="bs-btn" onClick={() => setAsking(false)}>
                Cancel
              </button>
              <button type="button" className="bs-btn bs-btn--danger" onClick={() => { setAsking(false); model.clear() }}>
                Delete {freeable}
              </button>
            </>
          ) : (
            <button type="button" className="bs-btn" disabled={nothingToClear} onClick={() => setAsking(true)}>
              Clear{usage && usage.rebuildable > 0 ? ` ${freeable}` : ''}
            </button>
          )}
        </SettingsRow>
        {cleared && <SettingsNote role="status">{`Freed ${formatBytes(cleared.freedBytes)} (${cleared.deletedFiles} files)${cleared.skippedFiles > 0 ? `; ${cleared.skippedFiles} in use were left` : ''}.`}</SettingsNote>}
      </SettingsGroup>
      <SettingsGroup title="Library">
        {/* OC-4 (Prompt 258): an app setting, so it is shown in a review package too */}
        <SettingsRow name="release-idle" label={RELEASE_IDLE_LABEL} note={RELEASE_IDLE_NOTE}>
          <select aria-label={RELEASE_IDLE_LABEL} value={normalizeReleaseIdleMinutes(settings.releaseWhenIdleMinutes)} onChange={(event) => void write({ releaseWhenIdleMinutes: Number(event.target.value) })}>
            {RELEASE_IDLE_CHOICES.map((choice) => (
              <option key={choice.minutes} value={choice.minutes}>
                {choice.label}
              </option>
            ))}
          </select>
        </SettingsRow>
        {!viewOnly && (restore.missing > 0 || restore.running) && (
          <SettingsRow name="restore-missing" label={`Missing stored files: ${restore.missing}`} note="Pick a folder that holds the original files: every file directly in it that matches a missing image puts it back.">
            {restore.running ? (
              <>
                <span className="bs-settings-value" role="status">
                  {restore.progress && restore.progress.total > 0 ? `Checking file ${Math.min(restore.progress.done + 1, restore.progress.total)} of ${restore.progress.total}…` : 'Choose a folder'}
                </span>
                <button type="button" className="bs-btn" onClick={() => void window.api.restore.cancelFolder()}>
                  Cancel
                </button>
              </>
            ) : (
              <button type="button" className="bs-btn" onClick={restore.run}>
                Restore from a folder
              </button>
            )}
          </SettingsRow>
        )}
        {!viewOnly && restore.note && <SettingsNote role="status" data-restore-note="">{restore.note}</SettingsNote>}
        {!viewOnly && (
          <SettingsRow name="readable-names" label={rename.count !== null ? 'Rename the stored files?' : 'Readable file names'} note={rename.count !== null ? readableRenameConfirmText(rename.count) : 'Renames stored originals to their scanner file names.'}>
            {rename.count !== null ? (
              <>
                <button type="button" className="bs-btn" onClick={rename.cancel}>
                  Cancel
                </button>
                <button type="button" className="bs-btn" onClick={rename.run}>
                  Rename
                </button>
              </>
            ) : (
              <button type="button" className="bs-btn" disabled={rename.running} onClick={rename.ask}>
                {rename.running ? 'Renaming…' : 'Rename files'}
              </button>
            )}
          </SettingsRow>
        )}
        {!viewOnly && rename.note && <SettingsNote role="status" data-rename-note="">{rename.note}</SettingsNote>}
      </SettingsGroup>
    </>
  )
}

export default StorageSettings
