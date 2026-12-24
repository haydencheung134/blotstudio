import { useState } from 'react'
import type { LibraryStatus } from '../../../../shared/libraryTypes'
import { formatTimestampCompact } from '../filesystem/treeFormat'
import CreateLibraryForm from './CreateLibraryForm'
import './LibraryChooserScreen.css'
import { userErrorText } from '../../../../shared/userErrorText'
import { LIBRARY_OPEN_FAILED, libraryOpenMessage } from '../../../../shared/libraryOpenCause'
import { chooserPrimary } from '../../../../shared/libraryChooser'
import ReviewPackageDetails from '../reviewPackage/ReviewPackageDetails'
import { refuseDuringTutorial } from '../../state/tutorial'
import { OPEN_SHARED_FILE_LABEL, SHARE_ADD_NO_LIBRARY_TEXT, SHARE_VIEW_ONLY_TEXT } from '../../../../shared/shareTypes'

interface LibraryChooserScreenProps {
  status: LibraryStatus
  onStatusChange: (status: LibraryStatus) => void
  // Only meaningful when a library is ALREADY open (reached via the top-bar "Library: <name> ▾"
  // indicator, §0.5's "reachable at any time, not just at launch") — lets the user back out and
  // keep using the currently-open library without switching. Omitted at launch-time (isOpen:false
  // — there is nothing to go "back" to yet).
  onClose?: () => void
}

// §0.5's Library Chooser — full-window, shown whenever no library is currently open (the launch
// flow's own fallback), or as a full-screen overlay when reached anytime via the top-bar indicator
// while a library IS already open (onClose provided in that case).
function LibraryChooserScreen({ status, onStatusChange, onClose }: LibraryChooserScreenProps): JSX.Element {
  const [error, setError] = useState<string | null>(null)
  const [openingPath, setOpeningPath] = useState<string | null>(null)
  const [showCreateForm, setShowCreateForm] = useState(false)

  const refreshStatus = async (): Promise<void> => {
    onStatusChange(await window.api.library.getStatus())
  }

  // Prompt 198 (TU-8): switching, creating and opening libraries or packages is refused while the tutorial runs (the one sentence, as a toast)
  const openPath = async (path: string): Promise<void> => {
    if (openingPath || refuseDuringTutorial()) return
    setError(null)
    setOpeningPath(path)
    try {
      const result = await window.api.library.openLibrary(path)
      // Prompt 245 (SD-2): held for the split dialog (App shows it from the status); its Cancel comes back here. Prompt 257 (OC-2): the same for the warning
      if (result.split || result.openElsewhere || result.syncWait) {
        setOpeningPath(null)
        await refreshStatus()
        return
      }
      if (!result.ok) {
        setError(result.cause ? libraryOpenMessage(result.cause, result) : (result.error ?? LIBRARY_OPEN_FAILED)) // UI-9: the cause code -> its sentence
        setOpeningPath(null)
        return
      }
      // If a library was already open, the whole app process is relaunching right about now
      // (library:openLibrary's own already-open branch) — this component may simply never render
      // again. If nothing was open yet (the launch-time chooser case), the library opened
      // in-process and the parent just needs the fresh status to swap the chooser out for the
      // normal UI.
      await refreshStatus()
    } catch {
      setError(LIBRARY_OPEN_FAILED)
      setOpeningPath(null)
    }
  }

  const handleOpenExisting = async (): Promise<void> => {
    if (refuseDuringTutorial()) return
    setError(null)
    const chosen = await window.api.library.chooseFolder()
    if (!chosen) return
    await openPath(chosen)
  }

  // Prompt 167 (RP-5): open a `.blotreview` view-only. With a library open the app relaunches into the package; at launch it opens in-process.
  const handleOpenReviewPackage = async (): Promise<void> => {
    if (openingPath || refuseDuringTutorial()) return
    setError(null)
    setOpeningPath('review package')
    try {
      const result = await window.api.reviewPackage.open()
      if (result === null) {
        setOpeningPath(null)
        return
      }
      if (!result.ok) {
        setError(result.reason)
        setOpeningPath(null)
        return
      }
      await refreshStatus()
    } catch (e) {
      setError(userErrorText(e) ?? 'Could not open that review package.')
      setOpeningPath(null)
    }
  }

  // Prompt 274 (SH-4): `Open shared file` - pick a .blotshare; main keeps it as the pending share. With a library open (not view only) the chooser closes and the
  // shell asks `Add <name> to this library?`; with none, the user opens (or creates) the library to add it to first, and the shell asks once it is open.
  const [shareNote, setShareNote] = useState<string | null>(null)
  const handleOpenSharedFile = async (): Promise<void> => {
    if (openingPath || refuseDuringTutorial()) return
    setError(null)
    if (status.reviewPackage) {
      setError(SHARE_VIEW_ONLY_TEXT)
      return
    }
    const picked = await window.api.share.pickToAdd()
    if (!picked) return
    if (status.isOpen && onClose) {
      onClose()
      void window.api.share.requestAdd(picked)
      return
    }
    setShareNote(SHARE_ADD_NO_LIBRARY_TEXT)
  }

  // Prompt 196 (RP-27): a review package on the recent list opens its `.blotreview` file again (view only); a missing file gives the sentence from main
  const handleOpenRecentPackage = async (path: string): Promise<void> => {
    if (openingPath || refuseDuringTutorial()) return
    setError(null)
    setOpeningPath(path)
    try {
      const result = await window.api.reviewPackage.openPath(path)
      if (!result.ok) {
        setError(result.reason)
        setOpeningPath(null)
        return
      }
      await refreshStatus()
    } catch (e) {
      setError(userErrorText(e) ?? 'Could not open that review package.')
      setOpeningPath(null)
    }
  }

  const handleRemove = async (path: string, e: React.MouseEvent): Promise<void> => {
    e.stopPropagation()
    onStatusChange(await window.api.library.removeRecentLibrary(path))
  }

  const primary = chooserPrimary(status.recentLibraries.length)
  const openExistingButton = (
    <button type="button" className={`bs-btn bs-library-chooser-btn${primary === 'open' ? ' bs-library-chooser-btn--primary bs-btn--primary' : ''}`} onClick={() => void handleOpenExisting()} disabled={openingPath !== null}>
      Open existing library
    </button>
  )
  const createButton = (
    <button type="button" className={`bs-btn bs-library-chooser-btn${primary === 'create' ? ' bs-library-chooser-btn--primary bs-btn--primary' : ''}`} onClick={() => { if (!refuseDuringTutorial()) setShowCreateForm(true) }} disabled={openingPath !== null}>
      Create new library
    </button>
  )

  return (
    <div className="bs-library-chooser">
      <div className="bs-library-chooser-panel">
        <div className="bs-library-chooser-header">
          <p className="bs-library-chooser-title">BlotStudio — Open a library</p>
          {onClose && (
            <button type="button" className="bs-btn bs-btn--quiet bs-btn--sm bs-btn--icon bs-btn--glyph bs-library-chooser-close" onClick={onClose} aria-label="Close">
              ✕
            </button>
          )}
        </div>

        {/* Prompt 196 (RP-26): with a review package open, its details (the unique identifier in full, Copy, Close package); absent otherwise */}
        <ReviewPackageDetails session={status.reviewPackage} />

        {status.recentLibraries.length > 0 && (
          <div className="bs-library-chooser-recent">
            <p className="bs-library-chooser-section-label">Recent libraries</p>
            <ul className="bs-library-chooser-list">
              {status.recentLibraries.map((entry) => (
                <li
                  key={entry.path}
                  className={`bs-library-chooser-row${entry.found ? '' : ' bs-library-chooser-row--missing'}${
                    openingPath === entry.path ? ' bs-library-chooser-row--opening' : ''
                  }`}
                  onClick={() => void (entry.kind === 'reviewPackage' ? handleOpenRecentPackage(entry.path) : openPath(entry.path))}
                >
                  <span className="bs-library-chooser-row-cell">
                    <span className="bs-library-chooser-row-name">{entry.name}</span>
                    {entry.kind === 'reviewPackage' && <span className="bs-library-chooser-row-tag">Review package</span>}
                  </span>
                  <span className="bs-library-chooser-row-path">{entry.found ? entry.path : `${entry.path} — (not found)`}</span>
                  <span className="bs-library-chooser-row-date">{formatTimestampCompact(entry.lastOpenedAt)}</span>
                  <button
                    type="button"
                    className="bs-btn bs-btn--quiet bs-btn--sm bs-btn--icon bs-btn--glyph bs-library-chooser-row-remove"
                    onClick={(e) => void handleRemove(entry.path, e)}
                    aria-label={`Remove ${entry.name} from recent libraries`}
                    title="Remove from recent libraries"
                  >
                    ✕
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {error && <p className="bs-library-chooser-error">{error}</p>}
        {shareNote && !error && <p className="bs-library-chooser-note" data-share-pending="">{shareNote}</p>}

        <div className="bs-library-chooser-actions">
          {/* UI-25 (Prompt 172): the primary is `Open existing library` when recent libraries exist, `Create new library` when there are none.
              D-4 (Prompt 282, BTN-4): the primary sits at the end of the row, as in a dialog footer; the others keep their order. */}
          {primary !== 'open' && openExistingButton}
          {primary !== 'create' && createButton}
          <button type="button" className="bs-btn bs-library-chooser-btn" onClick={() => void handleOpenReviewPackage()} disabled={openingPath !== null} title="Open a .blotreview file to look at, view only">
            Open review package
          </button>
          <button type="button" className="bs-btn bs-library-chooser-btn" onClick={() => void handleOpenSharedFile()} disabled={openingPath !== null} title="Add a shared copy (a .blotshare) to a library">
            {OPEN_SHARED_FILE_LABEL}
          </button>
          {primary === 'open' ? openExistingButton : createButton}
        </div>
      </div>

      {showCreateForm && (
        <CreateLibraryForm
          onCancel={() => setShowCreateForm(false)}
          onCreated={() => {
            setShowCreateForm(false)
            void refreshStatus()
          }}
        />
      )}
    </div>
  )
}

export default LibraryChooserScreen
