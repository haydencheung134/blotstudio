import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AppSettings } from '../../../../shared/appSettingsTypes'
import { withRecentFolder } from '../../../../shared/appSettingsTypes'
import type { FileNavEntry } from '../../../../shared/fileNavTypes'
import { withoutHiddenFolders } from '../../../../shared/hiddenFolders'
import { isImageExtension, isImportableExtension, isZipExtension } from './imageExtensions'
import { isTutorialNow, noteTutorialRefusal, refuseDuringTutorial, refuseFolderDuringTutorial, tutorialShowsAllFiles, useTutorialSession } from '../../state/tutorial'
import { showToast } from '../../state/toast'

// at most this many archives per listing are peeked (a folder of hundreds of zips lists instantly and never stalls)
const ZIP_HINT_ROWS = 40

export interface EnrichedEntry extends FileNavEntry {
  possibleDuplicate: boolean
  // Set once the user clicks directly on a Stage-1 badge (§8.2.2 point 2): resolves it to an
  // authoritative confirm/clear via the same import:analyze the Import button uses.
  dupResolved: 'duplicate' | 'clear' | null
  existingDuplicateName?: string
  // IM-4 (Prompt 154): the same bytes are held only by the Recycle Bin - the file imports as new; `hiderId` is the entry `Restore` brings back instead
  inRecycleBin?: { hiderId: string; hiderName: string }
  // Prompt 136: the muted "what is inside" hint of a .zip (central directory only); absent until peeked / when unreadable
  hint?: string | null
}

const DRIVES_SENTINEL = '__blotstudio_drives__'

export function isDrivesView(path: string | null): boolean {
  return path === DRIVES_SENTINEL
}

function isWindowsDriveRoot(p: string): boolean {
  return /^[A-Za-z]:\\?$/.test(p)
}

type ParentResult = { kind: 'path'; path: string } | { kind: 'drives' } | { kind: 'none' }

// Up: "on Windows, navigating up from a drive root shows the drive list instead of erroring; on
// macOS, '/' has no further up." Derived purely from the path string's shape, so the renderer
// doesn't need a separate "what platform am I on" signal.
function parentOf(p: string): ParentResult {
  if (p === '/') return { kind: 'none' }
  if (isWindowsDriveRoot(p)) return { kind: 'drives' }

  const sep = p.includes('\\') ? '\\' : '/'
  let trimmed = p
  if (trimmed.length > 1 && trimmed.endsWith(sep)) trimmed = trimmed.slice(0, -1)
  const idx = trimmed.lastIndexOf(sep)
  if (idx < 0) return { kind: 'none' }
  if (idx === 0) return { kind: 'path', path: sep }

  const parent = trimmed.slice(0, idx)
  if (/^[A-Za-z]:$/.test(parent)) return { kind: 'path', path: `${parent}\\` }
  return { kind: 'path', path: parent }
}

async function pathExists(p: string | null): Promise<boolean> {
  if (!p) return false
  const results = await window.api.fileNav.statBatch([p])
  return results.length > 0
}

// §8.2.1 exact precedence.
async function resolveInitialFolder(settings: AppSettings): Promise<string> {
  if (
    settings.alwaysUseDefaultFolder &&
    settings.defaultUploadFolder &&
    (await pathExists(settings.defaultUploadFolder))
  ) {
    return settings.defaultUploadFolder
  }
  if (settings.lastAccessedFolder && (await pathExists(settings.lastAccessedFolder))) {
    return settings.lastAccessedFolder
  }
  if (settings.defaultUploadFolder && (await pathExists(settings.defaultUploadFolder))) {
    return settings.defaultUploadFolder
  }
  return window.api.fileNav.getHomeDir()
}

export interface FileNavigatorState {
  settings: AppSettings | null
  currentPath: string | null
  isDrives: boolean
  entries: EnrichedEntry[]
  visibleEntries: EnrichedEntry[]
  drives: string[]
  loading: boolean
  listError: string | null
  canGoBack: boolean
  canGoForward: boolean
  navigateTo: (path: string) => void
  // Prompt 181: go to `path`, or, while the first folder is still being worked out, go there instead of it
  navigateWhenReady: (path: string) => void
  goBack: () => void
  goForward: () => void
  goUp: () => void
  pathBarValue: string
  setPathBarValue: (v: string) => void
  pathBarError: string | null
  commitPathBar: () => Promise<void>
  // Prompt 136: the offered registered-instrument extensions (registry-fed) and the zip hints
  instrumentExtensions: readonly string[]
  imagesOnly: boolean
  setImagesOnly: (v: boolean) => void
  selectedPaths: Set<string>
  selectedFolderPath: string | null
  clearSelection: () => void
  handleEntryClick: (visibleIndex: number, e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) => void
  handleEntryDoubleClick: (entry: EnrichedEntry) => void
  resolveBadge: (entry: EnrichedEntry) => Promise<void>
  restoreBinned: (entry: EnrichedEntry) => Promise<void>
  pinCurrentAsDefault: () => Promise<void>
  // UI-2: clears the default (pinned) folder
  unpinDefault: () => Promise<void>
  setAlwaysUseDefaultFolder: (v: boolean) => Promise<void>
  showHiddenFolders: boolean
  setShowHiddenFolders: (v: boolean) => Promise<void>
}

export function useFileNavigator(isOpen: boolean): FileNavigatorState {
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [navHistory, setNavHistory] = useState<string[]>([])
  const [navIndex, setNavIndex] = useState(-1)
  const [entries, setEntries] = useState<EnrichedEntry[]>([])
  const [drives, setDrives] = useState<string[]>([])
  const [loading, setLoading] = useState(false)
  const [listError, setListError] = useState<string | null>(null)
  const [imagesOnly, setImagesOnly] = useState(true)
  const [instrumentExtensions, setInstrumentExtensions] = useState<readonly string[]>([])
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set())
  const [selectedFolderPath, setSelectedFolderPath] = useState<string | null>(null)
  const [pathBarValue, setPathBarValue] = useState('')
  const [pathBarError, setPathBarError] = useState<string | null>(null)
  const lastClickedIndexRef = useRef<number | null>(null)
  const initializedRef = useRef(false)
  const initialDoneRef = useRef(false) // Prompt 181: the first folder has been gone to
  const pendingNavigateRef = useRef<string | null>(null)
  const loadTokenRef = useRef(0)

  const currentPath = navIndex >= 0 ? navHistory[navIndex] : null
  const isDrives = isDrivesView(currentPath)

  // "Images only" filter: folders always shown; non-image files hidden entirely when checked
  // (default), shown greyed/unselectable when unchecked. This is also the index space shift-click
  // ranging operates on, matching what's actually rendered.
  // UI-20 (Prompt 172): hidden / system folders are left out too unless `Show hidden folders` is on - filtered HERE, so range selection sees the same rows.
  const showHiddenFolders = settings?.importShowHiddenFolders === true
  // Prompt 212 (spec Rev 300 B-4): `Images only` is ignored only during the `Files and folders` tour (it teaches the greyed files); every other tour and the app keep it
  const tutorial = useTutorialSession()
  const showAll = tutorialShowsAllFiles(tutorial)
  const visibleEntries = useMemo(
    () => withoutHiddenFolders(imagesOnly && !showAll ? entries.filter((e) => e.type === 'directory' || isImportableExtension(e.name, instrumentExtensions)) : entries, showHiddenFolders),
    [entries, imagesOnly, instrumentExtensions, showHiddenFolders, showAll]
  )

  const loadDirectory = useCallback(async (path: string) => {
    const token = ++loadTokenRef.current
    setLoading(true)
    setListError(null)

    if (isDrivesView(path)) {
      const d = await window.api.fileNav.getDrives()
      if (token !== loadTokenRef.current) return
      setDrives(d)
      setEntries([])
      setLoading(false)
      return
    }

    const result = await window.api.fileNav.listDirectory(path)
    if (token !== loadTokenRef.current) return

    if (result.error) {
      setEntries([])
      setListError(result.error)
      setLoading(false)
      return
    }

    // the offered instrument extensions come from the registry (and change with the `Experimental instrument formats` setting): refetched with every listing
    void window.api.fileNav.importExtensions().then((ext) => {
      if (token === loadTokenRef.current) setInstrumentExtensions(ext.instrument)
    }, () => undefined)
    setEntries(result.entries.map((e) => ({ ...e, possibleDuplicate: false, dupResolved: null })))
    setLoading(false)

    // Prompt 136: the lazy zip hints. Central directory only (main process, cached by path + size + mtime), at most ZIP_HINT_ROWS archives, two at a time, abandoned the moment
    // the folder changes (the load token). A zip that cannot be read simply gets no hint.
    void (async () => {
      const zips = result.entries.filter((e) => e.type === 'file' && isZipExtension(e.name)).slice(0, ZIP_HINT_ROWS)
      let next = 0
      const worker = async (): Promise<void> => {
        while (next < zips.length && token === loadTokenRef.current) {
          const zip = zips[next++]
          const peek = await window.api.fileNav.peekZip(zip.path).catch(() => ({ text: null }))
          if (token !== loadTokenRef.current) return
          if (peek.text) setEntries((prev) => prev.map((e) => (e.path === zip.path ? { ...e, hint: peek.text } : e)))
        }
      }
      await Promise.all([worker(), worker()])
    })()

    // §8.2.2 Stage 1: badge every visible image-type file, non-blocking.
    const imagePaths = result.entries.filter((e) => e.type === 'file' && isImageExtension(e.name)).map((e) => e.path)
    if (imagePaths.length === 0) return
    const stats = await window.api.fileNav.statBatch(imagePaths)
    if (token !== loadTokenRef.current) return
    const dupByPath = new Map(stats.map((s) => [s.path, s.possibleDuplicate]))
    setEntries((prev) => prev.map((e) => (dupByPath.has(e.path) ? { ...e, possibleDuplicate: dupByPath.get(e.path)! } : e)))
  }, [])

  const navigateTo = useCallback(
    (path: string) => {
      setNavHistory((prev) => [...prev.slice(0, navIndex + 1), path])
      setNavIndex((prev) => prev + 1)
      setSelectedPaths(new Set())
      setSelectedFolderPath(null)
      lastClickedIndexRef.current = null
      setPathBarError(null)
      void loadDirectory(path)

      if (!isDrivesView(path)) {
        setSettings((prev) => {
          if (!prev) return prev
          const updated = withRecentFolder({ ...prev, lastAccessedFolder: path }, path)
          void window.api.fileNav.writeSettings({ lastAccessedFolder: path, recentFolders: updated.recentFolders })
          return updated
        })
      }
    },
    [navIndex, loadDirectory]
  )

  // Initial-folder resolution — once per time the navigator is opened. Delegates to navigateTo
  // (navIndex is still -1 at this point, so it correctly becomes the first history entry) rather
  // than duplicating its history-push/settings-update logic here.
  useEffect(() => {
    if (!isOpen) {
      initializedRef.current = false
      initialDoneRef.current = false
      return
    }
    if (initializedRef.current) return
    initializedRef.current = true

    void (async () => {
      const s = await window.api.fileNav.readSettings()
      setSettings(s)
      const initial = await resolveInitialFolder(s)
      const requested = pendingNavigateRef.current
      pendingNavigateRef.current = null
      navigateTo(requested ?? initial)
      initialDoneRef.current = true
    })()
  }, [isOpen, navigateTo])

  useEffect(() => {
    if (currentPath !== null) setPathBarValue(currentPath)
  }, [currentPath])

  const navigateWhenReady = useCallback(
    (path: string) => {
      if (initialDoneRef.current) navigateTo(path)
      else pendingNavigateRef.current = path
    },
    [navigateTo]
  )

  // Prompt 198 (TU-8): every user route to another folder (Back, Forward, Up, a typed path, a double click) is refused during the tutorial outside its sample folder
  const goBack = useCallback(() => {
    if (navIndex <= 0) return
    if (refuseFolderDuringTutorial(navHistory[navIndex - 1])) return
    setNavIndex((i) => i - 1)
    setSelectedPaths(new Set())
    setSelectedFolderPath(null)
    void loadDirectory(navHistory[navIndex - 1])
  }, [navIndex, navHistory, loadDirectory])

  const goForward = useCallback(() => {
    if (navIndex >= navHistory.length - 1) return
    if (refuseFolderDuringTutorial(navHistory[navIndex + 1])) return
    setNavIndex((i) => i + 1)
    setSelectedPaths(new Set())
    setSelectedFolderPath(null)
    void loadDirectory(navHistory[navIndex + 1])
  }, [navIndex, navHistory, loadDirectory])

  const goUp = useCallback(() => {
    if (!currentPath || isDrivesView(currentPath)) return
    const result = parentOf(currentPath)
    if (result.kind === 'drives') {
      if (!refuseFolderDuringTutorial(null)) navigateTo(DRIVES_SENTINEL)
    } else if (result.kind === 'path') {
      if (!refuseFolderDuringTutorial(result.path)) navigateTo(result.path)
    }
  }, [currentPath, navigateTo])

  const commitPathBar = useCallback(async () => {
    const typed = pathBarValue.trim()
    if (!typed) return
    if (refuseFolderDuringTutorial(typed)) return
    const result = await window.api.fileNav.listDirectory(typed)
    if (result.error) {
      setPathBarError(result.error)
      return
    }
    navigateTo(typed)
  }, [pathBarValue, navigateTo])

  const clearSelection = useCallback(() => {
    setSelectedPaths(new Set())
    setSelectedFolderPath(null)
    lastClickedIndexRef.current = null
  }, [])

  // Folder imports are deliberately exclusive: a folder represents a recursive batch with its own
  // library-root destination, while ordinary image selections use the current library destination.
  // Image range selection operates on the image-only visible list, matching what is rendered.
  const handleEntryClick = useCallback(
    (visibleIndex: number, e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) => {
      const entry = visibleEntries[visibleIndex]
      if (!entry) return
      if (entry.type === 'directory') {
        setSelectedPaths(new Set())
        setSelectedFolderPath(entry.path)
        lastClickedIndexRef.current = null
        return
      }
      if (!isImportableExtension(entry.name, instrumentExtensions)) {
        // Prompt 212 (spec Rev 300 A-1, TU-36): during a tour a press on a greyed file is refused like any wrong press: nothing is imported, NO toast; the tutorial card
        // shows its hint and turns its border orange (TU-30)
        if (isTutorialNow()) {
          noteTutorialRefusal()
        } else {
          // FT-3 (Prompt 208): outside a tutorial a click on a greyed file says why nothing happened (the same toast, error style); nothing is selected or imported
          showToast(`Unsupported file type: ${entry.name}`, 'error')
        }
        return
      }

      setSelectedFolderPath(null)

      if (e.shiftKey && lastClickedIndexRef.current !== null) {
        const [lo, hi] = [lastClickedIndexRef.current, visibleIndex].sort((a, b) => a - b)
        const range = visibleEntries.slice(lo, hi + 1).filter((en) => en.type === 'file' && isImportableExtension(en.name, instrumentExtensions))
        setSelectedPaths(new Set(range.map((en) => en.path)))
      } else if (e.ctrlKey || e.metaKey) {
        setSelectedPaths((prev) => {
          const next = new Set(prev)
          if (next.has(entry.path)) next.delete(entry.path)
          else next.add(entry.path)
          return next
        })
        lastClickedIndexRef.current = visibleIndex
      } else {
        setSelectedPaths(new Set([entry.path]))
        lastClickedIndexRef.current = visibleIndex
      }
    },
    [visibleEntries, instrumentExtensions]
  )

  const handleEntryDoubleClick = useCallback(
    (entry: EnrichedEntry) => {
      if (entry.type === 'directory' && !refuseFolderDuringTutorial(entry.path)) navigateTo(entry.path)
    },
    [navigateTo]
  )

  // §8.2.2 Stage 2, on-demand: click a badge to resolve immediately. Reuses import:analyze (the
  // SAME pipeline the Import button and drag-and-drop use) rather than a second hash-then-compare
  // implementation — analyze() already does the streamed hash + DB lookup atomically.
  const resolveBadge = useCallback(async (entry: EnrichedEntry) => {
    const [result] = await window.api.import.analyze([entry.path])
    setEntries((prev) =>
      prev.map((e) => {
        if (e.path !== entry.path) return e
        if (result.status === 'duplicate') {
          return { ...e, dupResolved: 'duplicate' as const, existingDuplicateName: result.existingName }
        }
        return { ...e, dupResolved: 'clear' as const, possibleDuplicate: false, ...(result.status === 'ready' && result.inRecycleBin ? { inRecycleBin: { hiderId: result.inRecycleBin.hiderId, hiderName: result.inRecycleBin.hiderName } } : {}) }
      })
    )
  }, [])

  // IM-4: `Restore` instead of importing a second copy - brings back the Recycle Bin entry that hides the old one (one undo step), then the row is a normal duplicate of it
  const restoreBinned = useCallback(async (entry: EnrichedEntry) => {
    if (!entry.inRecycleBin) return
    await window.api.filesystem.restore(entry.inRecycleBin.hiderId)
    setEntries((prev) => prev.map((e) => (e.path === entry.path ? { ...e, inRecycleBin: undefined, dupResolved: 'duplicate' as const, existingDuplicateName: entry.inRecycleBin?.hiderName } : e)))
  }, [])

  const pinCurrentAsDefault = useCallback(async () => {
    // Prompt 219 (TU-50): the files tour points at the pin; during a tutorial a press is refused (the sample folder must never become the user's pinned folder)
    if (refuseDuringTutorial()) return
    if (!currentPath || isDrivesView(currentPath)) return
    const updated = await window.api.fileNav.writeSettings({ defaultUploadFolder: currentPath })
    setSettings(updated)
  }, [currentPath])

  const unpinDefault = useCallback(async () => {
    if (refuseDuringTutorial()) return
    const updated = await window.api.fileNav.writeSettings({ defaultUploadFolder: null })
    setSettings(updated)
  }, [])

  const setShowHiddenFolders = useCallback(async (v: boolean) => {
    const updated = await window.api.fileNav.writeSettings({ importShowHiddenFolders: v })
    setSettings(updated)
  }, [])

  const setAlwaysUseDefaultFolder = useCallback(async (v: boolean) => {
    const updated = await window.api.fileNav.writeSettings({ alwaysUseDefaultFolder: v })
    setSettings(updated)
  }, [])

  return {
    settings,
    currentPath,
    isDrives,
    entries,
    visibleEntries,
    drives,
    loading,
    listError,
    canGoBack: navIndex > 0,
    canGoForward: navIndex < navHistory.length - 1,
    navigateTo,
    navigateWhenReady,
    goBack,
    goForward,
    goUp,
    pathBarValue,
    setPathBarValue,
    pathBarError,
    commitPathBar,
    instrumentExtensions,
    imagesOnly,
    setImagesOnly,
    selectedPaths,
    selectedFolderPath,
    clearSelection,
    handleEntryClick,
    handleEntryDoubleClick,
    resolveBadge,
    restoreBinned,
    pinCurrentAsDefault,
    unpinDefault,
    setAlwaysUseDefaultFolder,
    showHiddenFolders,
    setShowHiddenFolders
  }
}
