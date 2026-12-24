import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import type { ImportOutcome } from '../../state/useImportManager'
import { useSaveStatus } from '../../state/saveStatus'
import { getUploadTargetFolderId } from '../../state/uploadTarget'
import EntrySearchBar from '../filesystem/EntrySearchBar'
import TypeIcon from '../filesystem/TypeIcon'
import { EntryRow } from './EntryRow'
import type { FileNavigatorState } from './useFileNavigator'
import { isPinnedFolder, pinButtonState } from '../../../../shared/pinState'
import { windowedRows } from '../../../../shared/importStripWindow'
import PinIcon from './PinIcon'
import { PickedIcon } from '../pickedIcons'
import './FileNavigator.css'
import './ImportStrip.css'
import { useViewOnly, VIEW_ONLY_TIP } from '../../state/viewOnly'
import { showContextMenu } from '../../state/contextMenu'
import { showToast } from '../../state/toast'
import { userErrorText } from '../../../../shared/userErrorText'
import { refuseFolderDuringTutorial, useTutorialSession } from '../../state/tutorial'
import DelayedLoading from '../common/DelayedLoading' // MOT-8 (Prompt 280): `Loading…` only after 300 ms

// Prompt 198 (TU-8): while the tutorial runs, every control that would change the folder is disabled with this hover title
const NOT_DURING_TUTORIAL = 'Not during the tutorial'

interface ImportStripProps {
  nav: FileNavigatorState
  onImport: (paths: string[], parentId: string | null) => Promise<void>
  onImportFolder: (folderPath: string) => Promise<void>
  lastOutcome: ImportOutcome | null
  onCollapse: () => void
  pathInputRef: RefObject<HTMLInputElement>
}

function basename(path: string): string {
  return path.split(/[/\\]/).filter(Boolean).pop() ?? path
}

// The compact docked presentation of the single shared useFileNavigator state. Its controls call
// the shared navigator state handlers.
function ImportStrip({
  nav,
  onImport,
  onImportFolder,
  lastOutcome,
  onCollapse,
  pathInputRef
}: ImportStripProps): JSX.Element {
  const viewOnly = useViewOnly() // Prompt 167: nothing is imported into a review package
  const tutorialOn = useTutorialSession() !== null // Prompt 198 (TU-8): the strip stays in the sample files folder
  const saveStatus = useSaveStatus()
  const [showPlaces, setShowPlaces] = useState(false)
  const [searchValue, setSearchValue] = useState('')
  const lastSeenOutcomeId = useRef(0)
  // A path too long for the address bar is shown in full, as an overlay above everything (no layout shift), on hover.
  const [pathOverlay, setPathOverlay] = useState<{ left: number; bottom: number; width: number } | null>(null)
  const pathHoverTimer = useRef<number | null>(null)
  const importCount = nav.selectedFolderPath ? 1 : nav.selectedPaths.size
  const isBusy = saveStatus === 'saving'
  const filteredEntries = useMemo(() => {
    const query = searchValue.trim().toLowerCase()
    return nav.visibleEntries
      .map((entry, index) => ({ entry, index }))
      .filter(({ entry }) => query === '' || entry.name.toLowerCase().includes(query))
  }, [nav.visibleEntries, searchValue])

  useEffect(() => {
    if (!lastOutcome || lastOutcome.id === lastSeenOutcomeId.current) return
    lastSeenOutcomeId.current = lastOutcome.id
    if (lastOutcome.choice !== 'cancel') nav.clearSelection()
  }, [lastOutcome, nav])

  useEffect(() => {
    setSearchValue('')
  }, [nav.currentPath])

  // SC-7 (Prompt 156): only the rows in (and just around) the viewport are mounted - a folder of thousands of scans no longer mounts thousands of rows. Rows have ONE fixed height
  // (IMPORT_ROW_HEIGHT), so the scroll position maps to an index range exactly; selection and the Shift / Ctrl clicks work on the full list's indices, unchanged.
  const listingRef = useRef<HTMLDivElement | null>(null)
  const [viewport, setViewport] = useState({ scrollTop: 0, height: 400 })
  const windowed = windowedRows(viewport.scrollTop, viewport.height, filteredEntries.length)
  useEffect(() => {
    const el = listingRef.current
    if (!el) return
    const measure = (): void => setViewport({ scrollTop: el.scrollTop, height: el.clientHeight })
    measure()
    el.addEventListener('scroll', measure, { passive: true })
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => {
      el.removeEventListener('scroll', measure)
      observer.disconnect()
    }
  }, [])
  useEffect(() => {
    // a new folder or a new filter starts at the top (the scroll position of the old list means nothing in the new one)
    if (listingRef.current) listingRef.current.scrollTop = 0
  }, [nav.currentPath, searchValue])

  const handleImport = (): void => {
    if (importCount === 0 || isBusy) return
    if (nav.selectedFolderPath) {
      void onImportFolder(nav.selectedFolderPath)
      return
    }
    void onImport(Array.from(nav.selectedPaths), getUploadTargetFolderId())
  }

  // §8.2.1 (rev 235): the system's own open dialog, starting in the strip's folder. The chosen files go through the SAME path as a drop
  // (handleImport -> rejected toast -> duplicate modal -> commit), into the same upload target.
  const browseNative = async (): Promise<void> => {
    if (isBusy) return
    const result = await window.api.fileNav.browseNative(nav.isDrives ? undefined : nav.currentPath || undefined)
    if (result.canceled || result.paths.length === 0) return
    void onImport(result.paths, getUploadTargetFolderId())
  }

  // the same explorer button's second choice: pick a folder in the system dialog and show it in the strip (the frame); nothing is imported
  const openFolderInStrip = async (): Promise<void> => {
    if (tutorialOn) return
    const result = await window.api.fileNav.browseFolder(nav.isDrives ? undefined : nav.currentPath || undefined)
    if (result.canceled || !result.path) return
    nav.navigateTo(result.path)
  }

  // Prompt 255 (FE-1, FE-2): Show in File Explorer - the strip's folder, a folder row, or a file row (its folder with the file selected); a reason comes back as the usual error toast
  const showInExplorer = async (target: string, kind: 'folder' | 'file'): Promise<void> => {
    if (tutorialOn || !target) return
    const reason = await window.api.fileNav.showInExplorer(target, kind).catch((error: unknown) => userErrorText(error) ?? 'It could not be opened.')
    if (reason) showToast(`Could not show it in File Explorer: ${reason}`, 'error')
  }

  const goHome = async (): Promise<void> => {
    const home = await window.api.fileNav.getHomeDir()
    if (refuseFolderDuringTutorial(home)) return
    nav.navigateTo(home)
    setShowPlaces(false)
  }

  return (
    <div className="bs-import-strip" data-tutorial="import-strip">
      <div className="bs-import-strip-header">
        <strong>Import</strong>
        <div className="bs-import-strip-search">
          <EntrySearchBar
            value={searchValue}
            onChange={setSearchValue}
            onArrowIntoResults={() => undefined}
            onEnter={() => undefined}
            onEsc={() => setSearchValue('')}
          />
        </div>
        <div className="bs-import-strip-header-actions">
          <button type="button" className="bs-btn bs-btn--quiet bs-btn--sm bs-btn--icon bs-filenav-nav-btn bs-import-strip-browse" title={viewOnly ? VIEW_ONLY_TIP : tutorialOn ? NOT_DURING_TUTORIAL : 'Browse files with the system file dialog'} aria-label="Browse files with the system file dialog" disabled={isBusy || viewOnly || tutorialOn} onClick={() => void browseNative()}>
            <TypeIcon type="folder-open" />
          </button>
          {/* A thin divider: the hide-strip triangle is a separate control, not part of the browse icon. */}
          <span className="bs-import-strip-actions-divider" aria-hidden="true" />
          <button type="button" className="bs-btn bs-btn--quiet bs-btn--sm bs-btn--icon bs-filenav-nav-btn" title="Collapse Import" aria-label="Collapse Import" onClick={onCollapse}>▾</button>
        </div>
      </div>

      <div className="bs-filenav-pathbar bs-import-strip-pathbar">
        <div className="bs-import-strip-nav-controls">
          {/* Prompt 287 (K-6, I-2 option 1; Prompt 291 S-4: no outline at rest): full arrows; Up turns a corner (up one level) */}
          <button type="button" className="bs-btn bs-btn--quiet bs-btn--icon bs-import-strip-nav-btn" onClick={nav.goBack} disabled={!nav.canGoBack} title="Back" aria-label="Back"><PickedIcon name="back" /></button>
          <button type="button" className="bs-btn bs-btn--quiet bs-btn--icon bs-import-strip-nav-btn" onClick={nav.goForward} disabled={!nav.canGoForward} title="Forward" aria-label="Forward"><PickedIcon name="forward" /></button>
          <button type="button" className="bs-btn bs-btn--quiet bs-btn--icon bs-import-strip-nav-btn" onClick={nav.goUp} disabled={tutorialOn} title={tutorialOn ? NOT_DURING_TUTORIAL : 'Up one folder'} aria-label="Up one folder"><PickedIcon name="upFolder" /></button>
        </div>
        <div
          className="bs-import-strip-path-input-wrap bs-btn-joined"
          onMouseEnter={(event) => {
            const wrap = event.currentTarget
            if (pathHoverTimer.current !== null) window.clearTimeout(pathHoverTimer.current)
            pathHoverTimer.current = window.setTimeout(() => {
              const input = wrap.querySelector('input')
              if (!input || document.activeElement === input || input.scrollWidth <= input.clientWidth) return // fits, or being edited
              const rect = wrap.getBoundingClientRect()
              setPathOverlay({ left: rect.left, bottom: window.innerHeight - rect.top + 4, width: rect.width })
            }, 300)
          }}
          onMouseLeave={() => {
            if (pathHoverTimer.current !== null) window.clearTimeout(pathHoverTimer.current)
            pathHoverTimer.current = null
            setPathOverlay(null)
          }}
        >
          <input
            ref={pathInputRef}
            className="bs-filenav-path-input"
            value={nav.isDrives ? 'This PC' : nav.pathBarValue}
            disabled={tutorialOn}
            title={tutorialOn ? NOT_DURING_TUTORIAL : undefined}
            onChange={(event) => nav.setPathBarValue(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter') void nav.commitPathBar() }}
          />
          <div className="bs-import-strip-places-wrap">
            <button type="button" className="bs-btn bs-btn--icon bs-import-strip-joined-btn bs-import-strip-places-btn" onClick={() => setShowPlaces((value) => !value)} disabled={tutorialOn} title={tutorialOn ? NOT_DURING_TUTORIAL : 'Places'} aria-label="Open places menu">▾</button>
            {showPlaces && (
              <div className="bs-import-strip-places-menu">
                <button className="bs-btn-bare" type="button" onClick={() => void goHome()}>Home</button>
                {nav.settings?.defaultUploadFolder && (
                  <button className="bs-btn-bare" type="button" onClick={() => { nav.navigateTo(nav.settings!.defaultUploadFolder!); setShowPlaces(false) }}>Default</button>
                )}
                {(nav.settings?.recentFolders ?? []).map((folder) => (
                  <button className="bs-btn-bare" key={folder} type="button" title={folder} onClick={() => { nav.navigateTo(folder); setShowPlaces(false) }}>{basename(folder)}</button>
                ))}
                {/* UI-20 (Prompt 172): dot-folders and OS-hidden / system folders are hidden unless this is on (remembered in app settings) */}
                <span className="bs-import-strip-places-sep" aria-hidden="true" />
                <button className="bs-btn-bare" type="button" role="menuitemcheckbox" aria-checked={nav.showHiddenFolders} onClick={() => { void nav.setShowHiddenFolders(!nav.showHiddenFolders); setShowPlaces(false) }}>
                  <span className="bs-import-strip-places-check" aria-hidden="true">{nav.showHiddenFolders ? '✓' : ''}</span>Show hidden folders
                </button>
              </div>
            )}
          </div>
          {/* Prompt 291 (S-3): the diagonal-arrow button IS `Browse for a folder to show here` (the system folder chooser); the old folder browse button and the Explorer button are gone */}
          <button type="button" className="bs-btn bs-btn--icon bs-btn--join-end bs-import-strip-joined-btn bs-import-strip-open-folder" onClick={() => void openFolderInStrip()} disabled={tutorialOn} title={tutorialOn ? NOT_DURING_TUTORIAL : 'Browse for a folder to show here'} aria-label="Browse for a folder to show here">
            <PickedIcon name="openOutside" />
          </button>
        </div>
        {/* UI-5 (Prompt 155): the old pushpin, drawn: pinned = filled full-colour pin on a shaded (pressed) button, `Unpin folder`; unpinned = the same silhouette as an outline, `Pin folder` */}
        {(() => {
          const pin = pinButtonState(isPinnedFolder(nav.currentPath, nav.settings?.defaultUploadFolder))
          return (
            <button
              type="button"
              className={`bs-btn bs-btn--quiet bs-btn--sm bs-btn--icon bs-filenav-pin-btn bs-import-strip-icon-btn${pin.pressed ? ' bs-filenav-pin-btn--on bs-btn--on' : ''}`}
              onClick={() => void (pin.pressed ? nav.unpinDefault() : nav.pinCurrentAsDefault())}
              disabled={!nav.currentPath || nav.isDrives}
              aria-pressed={pin.pressed}
              title={pin.title}
              aria-label={pin.label}
            >
              <PinIcon pinned={pin.pressed} />
            </button>
          )
        })()}
      </div>
      {nav.pathBarError && <div className="bs-filenav-patherror">{nav.pathBarError}</div>}
      {pathOverlay &&
        createPortal(
          <div className="bs-import-strip-path-overlay" style={{ left: pathOverlay.left, bottom: pathOverlay.bottom, minWidth: pathOverlay.width }}>
            {nav.isDrives ? 'This PC' : nav.pathBarValue}
          </div>,
          document.body
        )}

      <div className="bs-import-strip-listing" ref={listingRef}>
        {nav.loading ? (
          <DelayedLoading><div className="bs-filenav-empty">Loading…</div></DelayedLoading>
        ) : nav.isDrives ? (
          <div className="bs-filenav-grid">
            {nav.drives.map((drive) => (
              <button key={drive} type="button" className="bs-btn-bare bs-filenav-entry" disabled={tutorialOn} title={tutorialOn ? NOT_DURING_TUTORIAL : undefined} onDoubleClick={() => nav.navigateTo(drive)}>
                <span className="bs-filenav-entry-badge" style={{ color: '#94a3b8' }}><TypeIcon type="drive" /></span><span className="bs-filenav-entry-name">{drive}</span>
              </button>
            ))}
          </div>
        ) : nav.listError ? (
          <div className="bs-filenav-empty bs-filenav-error">{nav.listError}</div>
        ) : filteredEntries.length === 0 ? (
          <div className="bs-filenav-empty">{searchValue.trim() === '' ? 'No items here.' : 'No matches.'}</div>
        ) : (
          <div className="bs-filenav-grid" style={{ paddingTop: windowed.top, paddingBottom: windowed.bottom }}>
            {filteredEntries.slice(windowed.start, windowed.end).map(({ entry, index }) => (
              <EntryRow
                key={entry.path}
                entry={entry}
                isSelected={nav.selectedFolderPath === entry.path || nav.selectedPaths.has(entry.path)}
                onClick={(event) => nav.handleEntryClick(index, { shiftKey: event.shiftKey, ctrlKey: event.ctrlKey, metaKey: event.metaKey })}
                onDoubleClick={() => nav.handleEntryDoubleClick(entry)}
                onBadgeClick={() => void nav.resolveBadge(entry)}
                onContextMenu={(event) => {
                  event.preventDefault()
                  showContextMenu(event.clientX, event.clientY, [{ label: 'Show in File Explorer', disabled: tutorialOn, disabledReason: NOT_DURING_TUTORIAL, onClick: () => void showInExplorer(entry.path, entry.type === 'directory' ? 'folder' : 'file') }])
                }}
                onRestoreBinned={() => void nav.restoreBinned(entry)}
                // §8.2.4 — drag onto the library tree: every selected file when this one is selected, else just it.
                instrumentExtensions={nav.instrumentExtensions}
                dragPaths={() => (nav.selectedPaths.has(entry.path) ? Array.from(nav.selectedPaths) : [entry.path])}
              />
            ))}
          </div>
        )}
      </div>

      <div className="bs-filenav-footer bs-import-strip-footer">
        {/* Prompt 287 (I-26 option 1): the same dashed box with a cross as the Gallery's Clear */}
        {importCount > 0 && <button type="button" className="bs-btn bs-btn--icon bs-import-strip-clear" onClick={nav.clearSelection} title="Clear the selection" aria-label="Clear"><PickedIcon name="clearSelection" /></button>}
        <button type="button" className="bs-btn bs-btn--primary bs-filenav-btn bs-filenav-btn--primary" onClick={handleImport} disabled={importCount === 0 || isBusy || viewOnly} title={viewOnly ? VIEW_ONLY_TIP : undefined}>Import {importCount}</button>
      </div>
    </div>
  )
}

export default ImportStrip
