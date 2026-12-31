import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { FIRST_SETTINGS_PAGE, SETTINGS_PAGES, nextSettingsPage, settingsPage, settingsTabTarget, type SettingsPageId } from '../../../shared/settingsPages'
import { showSettingsPage, takeSettingsFocus, useSettingsPage } from '../state/settingsPage'
import { PREDICTION_KIND_LABELS } from '../../../shared/textPredictionSettings'
import { THEME_CHOICES, normalizeThemeId } from '../../../shared/themes'
import { applyTheme } from '../state/theme'
import { applyAnimationSpeed, applyMotion, effectiveMotion, subscribeMotion } from '../state/motion'
import { loadWelcomeSettings, setPlayfulGreetings, useWelcomeSettings } from '../state/welcomeSettings'
import { applyFigureEditorBackground } from '../state/figureEditorBackground'
import { CLEANUP_PAUSED_TEXT, FIGURES_FOLDER_LABEL, formatBytes, readableRenameConfirmText, type CacheStatus, type ClearCachesResult, type StorageUsage } from '../../../shared/storageTypes'
import { writeFigureFolder } from './figures/figuresFolder'
import { DEFAULT_RELEASE_IDLE_MINUTES, RELEASE_IDLE_CHOICES, RELEASE_IDLE_LABEL, RELEASE_IDLE_NOTE, normalizeReleaseIdleMinutes } from '../../../shared/autoRelease'
import { normalizeCacheLimitGb } from '../../../shared/cacheBudget'
import { announceShowDisplayDetails } from './adjustments/useShowDisplayDetails'
import { announceDisplaySections } from './adjustments/useDisplaySections'
import { DEFAULT_DISPLAY_SECTIONS, isLastTicked, normalizeDisplaySections, toggleDisplaySection, type DisplaySections } from '../../../shared/displaySections'
import { setMasterPredictionEnabled, setPredictionKindEnabled, useTextPredictionSettings } from '../state/predictionSettings'
import { TUTORIAL_IN_PACKAGE, TUTORIAL_STEPS } from '../../../shared/tutorialSteps'
import { requestTutorialStart } from '../state/tutorial'
import { useViewOnly } from '../state/viewOnly'
import { openVerifyPassport } from '../state/verifyPassport'
import { failureMessage } from '../../../shared/userErrorText'
import { useTutorialSession } from '../state/tutorial'
import { KEYBOARD_SHORTCUTS, SHORTCUT_PLACES } from '../../../shared/keyboardShortcuts'
import { AI_ALLOW_CHOICES, AI_CONNECT_CHATGPT_WEB, AI_CONNECT_CLAUDE_CODE, AI_CONNECT_CODEX, AI_CONNECT_EXAMPLE, AI_CONNECT_STEPS, AI_TARGETS, lastUsedText, prepareProgressText, type AiAddResult, type AiAssistantInfo, type AiCopyWhat, type AiLogLine, type AiTarget } from '../../../shared/aiAssistantTypes'
import { AI_SUGGEST_LABEL } from '../../../shared/aiSuggestionTypes'
import { CONVERT_HELP_TITLE } from '../../../shared/newFigureProposal'
import { requestConvertFigureHelp } from '../state/convertFigureHelp'
import { prepareAllFigures, prepareProgress, stopPreparing, subscribePrepareProgress } from './figures/aiFigurePictures'
import { ANIMATION_SPEED_LABELS, normalizeAnimationSpeed, type AnimationSpeed, FIGURE_EDITOR_BACKGROUND_LABELS, normalizeFigureEditorBackground, type FigureEditorBackground, normalizeAiAllow, MOTION_SETTING_LABELS, normalizeFigureBackground, normalizeMotionSetting, normalizePdfPageSize, PDF_PAGE_SIZE_LABELS, type AiAllow, type FigureBackground, type MotionSetting, type PdfPageSize } from '../../../shared/appSettingsTypes'
import './SettingsModal.css'
import CiteStatement from './CiteStatement'
import { useAppVersion } from './useAppVersion'
import logoUrl from '../assets/logo.svg'
import { CITE_GITHUB_URL, createdByLine, LICENCE_LINE } from '../../../shared/citeStatement'
import WatchFolderSettings from './import/WatchFolderSettings'
import SigningSettings from './settings/SigningSettings'
import LadderSettings from './settings/LadderSettings'
import { restoreSummaryText, type RestoreProgress } from '../../../shared/restoreTypes'
import { notifyStoredFilesRestored } from '../state/storedFiles'

interface SettingsModalProps {
  isOpen: boolean
  onClose: () => void
}

// §3.7 — a titled section of the Settings window. Prompt 250 (SP-1): each section is a page; only the selected one is drawn (its title is the page heading), as the
// tab panel of its list entry. Title and element id come from the one page table (shared/settingsPages.ts).
const PageContext = createContext<SettingsPageId>(FIRST_SETTINGS_PAGE)
function SettingsSection({ page, children }: { page: SettingsPageId; children: ReactNode }): JSX.Element | null {
  const shown = useContext(PageContext)
  if (shown !== page) return null
  const { title, elementId } = settingsPage(page)
  return (
    <section className="bs-settings-section" id={elementId} role="tabpanel" aria-labelledby={`${elementId}-tab`}>
      <h3 className="bs-settings-section-title">{title}</h3>
      {children}
    </section>
  )
}

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'

// §3.7 (rev 209) — the Settings window: modal, Esc / `Close`, NO Save button (every change applies live and is persisted by the
// prediction store itself). The first section is `Text prediction`: a master checkbox, then one checkbox per field kind indented
// under it; with the master off the kinds are greyed but keep their states, which return when the master is ticked again.
function SettingsModal({ isOpen, onClose }: SettingsModalProps): JSX.Element | null {
  const settings = useTextPredictionSettings()
  const appVersion = useAppVersion()
  const welcome = useWelcomeSettings() // Prompt 317: Settings > General
  useEffect(() => {
    if (isOpen) loadWelcomeSettings()
  }, [isOpen])
  // §8.2.6 (rev 240) - Experimental instrument formats: read when the window opens, written at once (like every Settings change).
  const [experimentalFormats, setExperimentalFormats] = useState(false)
  const [tutorialStep, setTutorialStep] = useState(0) // Prompt 181
  // Prompt 191 (AB-4): the antibody catalogue (app-level, a file in the app data folder; works with no library open)
  const [catalogueCount, setCatalogueCount] = useState<number | null>(null)
  const [catalogueMessage, setCatalogueMessage] = useState<string | null>(null)
  const [confirmCatalogueClear, setConfirmCatalogueClear] = useState(false)
  useEffect(() => {
    if (!isOpen) return
    setCatalogueMessage(null)
    setConfirmCatalogueClear(false)
    void window.api.antibodyCatalogue.status().then((s) => setCatalogueCount(s.count)).catch(() => undefined)
  }, [isOpen])
  const importCatalogue = (mode: 'add' | 'replace'): void => {
    setCatalogueMessage(null)
    void window.api.antibodyCatalogue
      .importList(mode)
      .then((result) => {
        setCatalogueCount(result.count)
        if (result.canceled) return
        setCatalogueMessage(result.ok ? `${mode === 'replace' ? 'Replaced with' : 'Imported'} ${result.added ?? result.count} ${result.added === 1 ? 'entry' : 'entries'}.` : (result.message ?? 'The list could not be imported.'))
      })
      .catch(() => setCatalogueMessage('The list could not be imported.'))
  }
  const clearCatalogue = (): void => {
    setConfirmCatalogueClear(false)
    void window.api.antibodyCatalogue.clear().then((s) => {
      setCatalogueCount(s.count)
      setCatalogueMessage('The catalogue is empty.')
    })
  }
  const viewOnly = useViewOnly()
  useEffect(() => {
    if (!isOpen) return
    void window.api.fileNav.readSettings().then((stored) => setExperimentalFormats(stored.experimentalInstrumentFormats === true)).catch(() => undefined)
  }, [isOpen])
  const changeExperimentalFormats = (on: boolean): void => {
    setExperimentalFormats(on)
    void window.api.fileNav.writeSettings({ experimentalInstrumentFormats: on }).catch(() => setExperimentalFormats(!on))
  }
  // §8.6B.1 / DP-1 (Prompt 142) - Display > Show display details (default off), applied at once and announced to any open display panel.
  const [displayDetails, setDisplayDetails] = useState(false)
  useEffect(() => {
    if (!isOpen) return
    void window.api.fileNav.readSettings().then((stored) => setDisplayDetails(stored.showDisplayDetails === true)).catch(() => undefined)
  }, [isOpen])
  const changeDisplayDetails = (on: boolean): void => {
    setDisplayDetails(on)
    announceShowDisplayDetails(on)
    void window.api.fileNav.writeSettings({ showDisplayDetails: on }).catch(() => {
      setDisplayDetails(!on)
      announceShowDisplayDetails(!on)
    })
  }
  // DP-30 (Prompt 157, replaces the DP-14 style radio) - Display > `Histogram` / `Brightness and Contrast` checkboxes, at least one ticked, applied at once to any open panel.
  const [displaySections, setDisplaySections] = useState<DisplaySections>(DEFAULT_DISPLAY_SECTIONS)
  useEffect(() => {
    if (!isOpen) return
    void window.api.fileNav.readSettings().then((stored) => setDisplaySections(normalizeDisplaySections(stored))).catch(() => undefined)
  }, [isOpen])
  const changeDisplaySection = (which: keyof DisplaySections, on: boolean): void => {
    const previous = displaySections
    const next = toggleDisplaySection(previous, which, on)
    if (next === previous) return
    setDisplaySections(next)
    announceDisplaySections(next)
    void window.api.fileNav.writeSettings({ displayShowHistogram: next.histogram, displayShowBrightnessContrast: next.brightnessContrast }).catch(() => {
      setDisplaySections(previous)
      announceDisplaySections(previous)
    })
  }
  // RP-2 amendment rev 269 (Prompt 169) - the two review-package choices beside it, same pattern (written at once; main reads them at every package)
  const [packageOpenReview, setPackageOpenReview] = useState(false)
  // Prompt 243 (IR-11): the result of `Save offline verifier` (null = nothing saved this time the window is open)
  const [verifierSaved, setVerifierSaved] = useState<string | null>(null)
  const saveOfflineVerifier = (): void => {
    void window.api.passport
      .saveOfflineVerifier()
      .then((r) => setVerifierSaved(r === null ? null : r.ok ? `Saved: ${r.filePath}` : failureMessage('save the offline verifier', r.reason)))
      .catch((error: unknown) => setVerifierSaved(failureMessage('save the offline verifier', error)))
  }
  const [packageEveryChannel, setPackageEveryChannel] = useState(true)
  // BG-1 (Prompt 268): `Figure background` (Transparent / White; default Transparent), written at once like every Settings change
  const [figureBackground, setFigureBackground] = useState<FigureBackground>('transparent')
  const changeFigureBackground = (value: FigureBackground): void => {
    const previous = figureBackground
    setFigureBackground(value)
    void window.api.fileNav.writeSettings({ figureBackground: value }).catch(() => setFigureBackground(previous))
  }
  // PDF-2 (Prompt 269): `PDF page size` (Figure size / A4 portrait; default Figure size)
  const [pdfPageSize, setPdfPageSize] = useState<PdfPageSize>('figure')
  const changePdfPageSize = (value: PdfPageSize): void => {
    const previous = pdfPageSize
    setPdfPageSize(value)
    void window.api.fileNav.writeSettings({ pdfPageSize: value }).catch(() => setPdfPageSize(previous))
  }
  useEffect(() => {
    if (!isOpen) return
    void window.api.fileNav
      .readSettings()
      .then((stored) => {
        setFigureBackground(normalizeFigureBackground(stored.figureBackground))
        setPdfPageSize(normalizePdfPageSize(stored.pdfPageSize))
        setPackageOpenReview(stored.reviewPackageOpenReview === true)
        setPackageEveryChannel(stored.reviewPackageEveryChannel !== false)
      })
      .catch(() => undefined)
  }, [isOpen])
  // Prompt 186: a tutorial step that points into this window (Verify passport) has its control in view when the window opens
  const tutorial = useTutorialSession()
  // Prompt 250 (SP-1, SP-3): the page shown (session memory in state/settingsPage.ts); a new page starts at its top
  const page = useSettingsPage()
  const bodyRef = useRef<HTMLDivElement>(null)
  const tabRefs = useRef(new Map<SettingsPageId, HTMLButtonElement>())
  useLayoutEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = 0
  }, [page, isOpen])
  useEffect(() => {
    if (isOpen && tutorial) dialogRef.current?.querySelector('.bs-settings-body [data-tutorial]')?.scrollIntoView({ block: 'nearest' })
  }, [isOpen, tutorial, page])
  // SP-2: Up / Down / Home / End move through the list and show the page (focus follows); Tab leaves the list into the page
  const onTabKey = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    const to = nextSettingsPage(page, event.key)
    if (to === null) return
    event.preventDefault()
    event.stopPropagation()
    showSettingsPage(to)
    tabRefs.current.get(to)?.focus()
  }
  const changePackageOpenReview = (on: boolean): void => {
    setPackageOpenReview(on)
    void window.api.fileNav.writeSettings({ reviewPackageOpenReview: on }).catch(() => setPackageOpenReview(!on))
  }
  const changePackageEveryChannel = (on: boolean): void => {
    setPackageEveryChannel(on)
    void window.api.fileNav.writeSettings({ reviewPackageEveryChannel: on }).catch(() => setPackageEveryChannel(!on))
  }
  // SC-2 (Prompt 148) - Settings > Storage: sizes by category (computed when the window opens, never at start-up) and `Clear caches` (rebuildable files only, after a confirmation
  // that states the size to be freed).
  const [usage, setUsage] = useState<StorageUsage | null>(null)
  const [usageLoading, setUsageLoading] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const [cleared, setCleared] = useState<ClearCachesResult | null>(null)
  // SC-4 (Prompt 156) - Cache size limit: Automatic (shown with its current value) or a typed number of GB; invalid text = Automatic. Eviction is never a data change.
  const [cacheStatus, setCacheStatus] = useState<CacheStatus | null>(null)
  const [limitText, setLimitText] = useState('')
  // Z-1 (Prompt 259): one secondary line while another project*.sqlite copy in the library folder holds the clean-up of old versions back
  const [cleanupPaused, setCleanupPaused] = useState(false)
  useEffect(() => {
    if (!isOpen) return
    void window.api.fileNav.readSettings().then((stored) => setLimitText(stored.cacheLimitGb === null || stored.cacheLimitGb === undefined ? '' : String(stored.cacheLimitGb))).catch(() => undefined)
    void window.api.storage.getCacheStatus().then(setCacheStatus).catch(() => setCacheStatus(null))
    void window.api.storage.cleanupPausedByCopy().then(setCleanupPaused).catch(() => setCleanupPaused(false))
  }, [isOpen])
  const commitLimit = (text: string): void => {
    const parsed = text.trim() === '' ? null : normalizeCacheLimitGb(Number(text))
    setLimitText(parsed === null ? '' : String(parsed))
    void window.api.fileNav
      .writeSettings({ cacheLimitGb: parsed })
      .then(() => window.api.storage.getCacheStatus())
      .then(setCacheStatus)
      .catch(() => undefined)
  }
  // OC-4 (Prompt 258) - `Release the library when idle`: Off / 2 / 5 / 10 / 15 / 30 min (default 5), applied at once (main reads it on its next look at the clock)
  const [releaseIdle, setReleaseIdle] = useState(DEFAULT_RELEASE_IDLE_MINUTES)
  useEffect(() => {
    if (!isOpen) return
    void window.api.fileNav.readSettings().then((stored) => setReleaseIdle(normalizeReleaseIdleMinutes(stored.releaseWhenIdleMinutes))).catch(() => undefined)
  }, [isOpen])
  const changeReleaseIdle = (minutes: number): void => {
    const previous = releaseIdle
    setReleaseIdle(minutes)
    void window.api.fileNav.writeSettings({ releaseWhenIdleMinutes: minutes }).catch(() => setReleaseIdle(previous))
  }
  const loadUsage = (): void => {
    setUsageLoading(true)
    void window.api.storage
      .getUsage()
      .then((next) => setUsage(next))
      .catch(() => setUsage(null))
      .finally(() => setUsageLoading(false))
  }
  useEffect(() => {
    if (!isOpen) return
    setConfirmClear(false)
    setCleared(null)
    loadUsage()
  }, [isOpen])
  // Prompt 256 (RS-3) - `Missing stored files: N` (counted when the window opens, never at library open) and `Restore from a folder`: every file directly in the
  // picked folder whose content matches a missing image puts it back. Progress is polled (as the passport and review-package jobs are); Esc or Cancel stops
  // between files. Not in a review package.
  const [missingCount, setMissingCount] = useState<number | null>(null)
  const [restoringFolder, setRestoringFolder] = useState(false)
  const [restoreProgress, setRestoreProgress] = useState<RestoreProgress | null>(null)
  const [restoreNote, setRestoreNote] = useState<string | null>(null)
  useEffect(() => {
    if (!isOpen) return
    setRestoreNote(null)
    if (viewOnly) {
      setMissingCount(null)
      return
    }
    void window.api.restore.missingCount().then(setMissingCount).catch(() => setMissingCount(null))
  }, [isOpen, viewOnly])
  useEffect(() => {
    if (!restoringFolder) return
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
  }, [restoringFolder])
  const runRestoreFolder = (): void => {
    setRestoreNote(null)
    setRestoringFolder(true)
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
        setMissingCount(result.stillMissing.length)
      })
      .catch(() => setRestoreNote('Could not restore from that folder.'))
      .finally(() => {
        setRestoringFolder(false)
        setRestoreProgress(null)
      })
  }
  // Prompt 272 (FF-1) - `Keep a Figures folder in the library` (default on) and `Write all figures now` (progress, `Cancel` between figures)
  const [keepFiguresFolder, setKeepFiguresFolder] = useState(true)
  const [figuresProgress, setFiguresProgress] = useState<{ done: number; total: number } | null>(null)
  const [figuresNote, setFiguresNote] = useState<string | null>(null)
  const figuresCancelRef = useRef(false)
  useEffect(() => {
    if (!isOpen) return
    setFiguresNote(null)
    void window.api.fileNav.readSettings().then((stored) => setKeepFiguresFolder(stored.keepFiguresFolder !== false)).catch(() => undefined)
  }, [isOpen])
  const changeKeepFiguresFolder = (on: boolean): void => {
    setKeepFiguresFolder(on)
    void window.api.fileNav.writeSettings({ keepFiguresFolder: on }).catch(() => setKeepFiguresFolder(!on))
  }
  const runWriteAllFigures = async (): Promise<void> => {
    setFiguresNote(null)
    const list = await window.api.storage.figuresForFolder()
    if (list.blocked) return setFiguresNote(`Not written now: ${list.blocked}.`)
    figuresCancelRef.current = false
    setFiguresProgress({ done: 0, total: list.figures.length })
    let written = 0
    const failed: string[] = []
    for (const figure of list.figures) {
      if (figuresCancelRef.current) break
      const result = await writeFigureFolder(figure.id)
      if (result.state === 'written') written++
      else if (result.state === 'failed') failed.push(`${figure.name} (${result.reason})`)
      setFiguresProgress({ done: written + failed.length, total: list.figures.length })
    }
    setFiguresProgress(null)
    const stopped = figuresCancelRef.current ? ' (stopped)' : ''
    setFiguresNote(`Wrote ${written} of ${list.figures.length} figures into the Figures folder${stopped}.${failed.length > 0 ? ` Not written: ${failed.join('; ')}.` : ''}`)
  }
  // Prompt 272 (RN-2) - `Give stored files readable names`: how many, a confirmation, then the rename (stops at the first failure)
  const [renameConfirm, setRenameConfirm] = useState<number | null>(null)
  const [renameNote, setRenameNote] = useState<string | null>(null)
  const [renaming, setRenaming] = useState(false)
  useEffect(() => {
    if (!isOpen) return
    setRenameConfirm(null)
    setRenameNote(null)
  }, [isOpen])
  const askRename = (): void => {
    setRenameNote(null)
    void window.api.storage
      .readableRenamePreview()
      .then((preview) => {
        if (!preview) return setRenameNote('Open a library first.')
        if (preview.refusal) return setRenameNote(preview.refusal)
        if (preview.count === 0) return setRenameNote('Every stored file already has a readable name.')
        setRenameConfirm(preview.count)
      })
      .catch(() => setRenameNote('The stored files could not be counted.'))
  }
  const runRename = (): void => {
    setRenameConfirm(null)
    setRenaming(true)
    void window.api.storage
      .readableRename()
      .then((result) => setRenameNote(result.message))
      .catch((error) => setRenameNote(failureMessage(error) ?? 'The stored files could not be renamed.'))
      .finally(() => setRenaming(false))
  }
  const runClear = (): void => {
    setConfirmClear(false)
    setUsageLoading(true)
    void window.api.storage
      .clearCaches()
      .then((result) => {
        setCleared(result)
        loadUsage()
      })
      .catch(() => setUsageLoading(false))
  }
  // TH-2 (Prompt 149) - Settings > Appearance > Theme: a live preview (applied at once) that is persisted as the app setting `theme`.
  const [themeId, setThemeId] = useState('lightModern')
  useEffect(() => {
    if (!isOpen) return
    void window.api.fileNav.readSettings().then((stored) => setThemeId(normalizeThemeId(stored.theme))).catch(() => undefined)
  }, [isOpen])
  const changeTheme = (id: string): void => {
    setThemeId(id)
    applyTheme(id)
    void window.api.fileNav.writeSettings({ theme: id }).catch(() => undefined)
  }
  // MOT-3 (Prompt 276, spec Rev 328): Settings > Appearance > Motion (Follow Windows / Reduced / Off), applied at once like the theme, persisted as `motion`
  const [motion, setMotion] = useState<MotionSetting>('follow')
  useEffect(() => {
    if (!isOpen) return
    void window.api.fileNav.readSettings().then((stored) => setMotion(normalizeMotionSetting(stored.motion))).catch(() => undefined)
  }, [isOpen])
  const changeMotion = (value: MotionSetting): void => {
    setMotion(value)
    applyMotion(value)
    void window.api.fileNav.writeSettings({ motion: value }).catch(() => undefined)
  }
  // AS-1 (Prompt 338, spec Rev 354): Settings > Appearance > Animation speed (Standard / Relaxed / Slow), applied at once, persisted as `animationSpeed`; greyed while Motion
  // is Reduced or Off (also Follow Windows with Windows' animations off), which win
  const [animationSpeed, setAnimationSpeed] = useState<AnimationSpeed>('relaxed')
  useEffect(() => {
    if (!isOpen) return
    void window.api.fileNav.readSettings().then((stored) => setAnimationSpeed(normalizeAnimationSpeed(stored.animationSpeed))).catch(() => undefined)
  }, [isOpen])
  const changeAnimationSpeed = (value: AnimationSpeed): void => {
    setAnimationSpeed(value)
    applyAnimationSpeed(value)
    void window.api.fileNav.writeSettings({ animationSpeed: value }).catch(() => undefined)
  }
  const motionNow = useSyncExternalStore(subscribeMotion, effectiveMotion)
  // K-4 (Prompt 285, spec Rev 330): Settings > Appearance > Figure editor background (White, classic / Grey, themed), applied at once, persisted as `figureEditorBackground`
  const [editorBackground, setEditorBackground] = useState<FigureEditorBackground>('classic')
  useEffect(() => {
    if (!isOpen) return
    void window.api.fileNav.readSettings().then((stored) => setEditorBackground(normalizeFigureEditorBackground(stored.figureEditorBackground))).catch(() => undefined)
  }, [isOpen])
  const changeEditorBackground = (value: FigureEditorBackground): void => {
    setEditorBackground(value)
    applyFigureEditorBackground(value)
    void window.api.fileNav.writeSettings({ figureEditorBackground: value }).catch(() => undefined)
  }
  // Prompt 231 (spec 10D AI-2, AI-12) - Settings > AI assistants: the access switch (an app setting, default off), `Show log` (the server's local call log) and `Connect`.
  const [aiAccess, setAiAccess] = useState(false)
  const [aiInfo, setAiInfo] = useState<AiAssistantInfo | null>(null)
  const [aiLog, setAiLog] = useState<AiLogLine[] | null>(null)
  const [aiTarget, setAiTarget] = useState<AiTarget>('claude') // the app `Add to <app>` sets up
  const [aiConfirmAdd, setAiConfirmAdd] = useState<AiTarget | null>(null) // which `Add to <app>` is waiting for its confirmation
  const [aiMessage, setAiMessage] = useState<AiAddResult | null>(null)
  // Prompt 233 (AI-16, AI-20): what assistants may use besides text (each tick off by default), and the time of the newest logged call
  const [aiAllow, setAiAllow] = useState<AiAllow>(() => normalizeAiAllow(undefined))
  const [aiSuggest, setAiSuggest] = useState(false) // Prompt 266 (SG-1): `Suggest changes`, off by default
  const [aiLastUsed, setAiLastUsed] = useState('Not used yet') // the finished line, worked out when the log is read (not at every draw)
  // Prompt 234 (AI-21): `Prepare all figures now` runs in the figure-picture saver (it goes on if Settings closes); its progress line is read from there
  const aiPrepare = useSyncExternalStore(subscribePrepareProgress, prepareProgress)
  const aiPrepareText = prepareProgressText(aiPrepare)
  const refreshAiLastUsed = (): void => {
    void window.api.aiAssistants.readLog().then((lines) => setAiLastUsed(lastUsedText(lines[0]?.time ?? null, Date.now()))).catch(() => undefined)
  }
  useEffect(() => {
    if (!isOpen) return
    setAiLog(null)
    setAiConfirmAdd(null)
    setAiMessage(null)
    void window.api.fileNav.readSettings().then((stored) => {
      setAiAccess(stored.aiAccessEnabled === true)
      setAiAllow(normalizeAiAllow(stored.aiAllow))
      setAiSuggest(stored.aiSuggestEnabled === true)
    }).catch(() => undefined)
    void window.api.aiAssistants.info().then(setAiInfo).catch(() => setAiInfo(null))
    refreshAiLastUsed()
    // an assistant may be used while this window stays open: look again when the window is focused
    window.addEventListener('focus', refreshAiLastUsed)
    return () => window.removeEventListener('focus', refreshAiLastUsed)
  }, [isOpen])
  const changeAiAccess = (on: boolean): void => {
    setAiAccess(on)
    void window.api.fileNav.writeSettings({ aiAccessEnabled: on }).catch(() => setAiAccess(!on))
  }
  const changeAiSuggest = (on: boolean): void => {
    setAiSuggest(on)
    void window.api.fileNav.writeSettings({ aiSuggestEnabled: on }).catch(() => setAiSuggest(!on))
  }
  const changeAiAllow = (key: keyof AiAllow, on: boolean): void => {
    const next = { ...aiAllow, [key]: on }
    setAiAllow(next)
    // Rev 309 AI-21 (Prompt 240): ticking `Figures and charts` (access is on: the ticks are disabled otherwise) starts `Prepare all figures now` by itself, once the tick is
    // stored (the saver reads it); its progress line shows. Unticking and ticking again prepares again (DEFAULT: no extra stored flag; a picture already current is cheap)
    const startsPrepare = key === 'figures' && on && !aiAllow.figures && aiAccess
    void window.api.fileNav.writeSettings({ aiAllow: next }).then(() => { if (startsPrepare) void prepareAllFigures() }).catch(() => setAiAllow(aiAllow))
  }
  const toggleAiLog = (): void => {
    if (aiLog !== null) {
      setAiLog(null)
      return
    }
    void window.api.aiAssistants.readLog().then((lines) => {
      setAiLog(lines)
      setAiLastUsed(lastUsedText(lines[0]?.time ?? null, Date.now()))
    }).catch(() => setAiLog([]))
  }
  const copyAi = (what: AiCopyWhat): void => {
    void window.api.aiAssistants
      .copy(what)
      .then(() => setAiMessage({ ok: true, message: what === 'configuration' ? 'Copied the configuration.' : 'Copied the command.' }))
      .catch(() => setAiMessage({ ok: false, message: 'Nothing was copied.' }))
  }
  const addToAssistant = (target: AiTarget): void => {
    setAiConfirmAdd(null)
    void window.api.aiAssistants
      .addTo(target)
      .then(setAiMessage)
      .catch(() => setAiMessage({ ok: false, message: 'Nothing was changed. Use Copy configuration instead.' }))
  }
  // the chosen app's name and settings file (for the button and the confirmation)
  const aiTargetName = (t: AiTarget): { label: string; name: string } => AI_TARGETS.find((x) => x.id === t) ?? AI_TARGETS[0]
  const aiTargetInfo = (t: AiTarget) => aiInfo?.targets.find((x) => x.id === t) ?? null
  const aiAddTarget = aiConfirmAdd && aiTargetInfo(aiConfirmAdd) ? { path: aiTargetInfo(aiConfirmAdd)!.path, name: aiTargetName(aiConfirmAdd).name } : null
  const dialogRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef(onClose)
  useEffect(() => {
    closeRef.current = onClose
  })

  // Focus moves into the window on open and returns to whatever had it on close; Tab / Shift+Tab stay inside while open; Esc
  // closes (captured, so the canvas underneath never also sees it).
  useEffect(() => {
    if (!isOpen) return
    const opener = document.activeElement as HTMLElement | null
    const dialog = dialogRef.current
    // Prompt 250 (SP-2): focus starts on the selected list entry (Tab goes on into its page)
    // LC-3 (Prompt 337): or on the control the opener asked for
    const asked = takeSettingsFocus()
    const start = (asked && dialog?.querySelector<HTMLElement>(asked)) || dialog?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]') || dialog?.querySelector<HTMLElement>(FOCUSABLE)
    start?.focus()
    const onKeyDown = (event: KeyboardEvent): void => {
      // Prompt 186: a window opened above this one (`Verify passport`) owns the keys: Escape closes IT, and Tab is not pulled back into Settings
      const overlays = document.querySelectorAll('.bs-modal-overlay')
      if (overlays.length > 0 && overlays[overlays.length - 1] !== dialog?.closest('.bs-modal-overlay')) return
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        closeRef.current()
        return
      }
      if (event.key !== 'Tab' || !dialog) return
      const items = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.tabIndex >= 0) // the list's other entries (tabIndex -1) are reached by arrows
      if (items.length === 0) return
      const first = items[0]
      const last = items[items.length - 1]
      const active = document.activeElement
      if (!dialog.contains(active)) {
        event.preventDefault()
        first.focus()
      } else if (event.shiftKey && active === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && active === last) {
        event.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      opener?.focus?.()
    }
  }, [isOpen])

  if (!isOpen) return null
  return (
    <div className="bs-modal-overlay" onClick={onClose}>
      <div ref={dialogRef} className={`bs-settings-modal${page === 'ladders' ? ' bs-settings-modal--wide' : ''}`} role="dialog" aria-modal="true" aria-label="Settings" onClick={(event) => event.stopPropagation()}>
        <div className="bs-settings-header">
          <h2 className="bs-settings-title">Settings</h2>
        </div>
        <div className="bs-settings-columns">
          {/* Prompt 250 (SP-1, SP-2): the list of pages; the selected entry is the window's one standout */}
          <div className="bs-settings-nav" role="tablist" aria-orientation="vertical" aria-label="Settings pages" onKeyDown={onTabKey}>
            {SETTINGS_PAGES.map((p) => (
              <button
                key={p.id}
                ref={(el) => {
                  if (el) tabRefs.current.set(p.id, el)
                  else tabRefs.current.delete(p.id)
                }}
                type="button"
                role="tab"
                id={`${p.elementId}-tab`}
                aria-selected={page === p.id}
                aria-controls={page === p.id ? p.elementId : undefined}
                tabIndex={page === p.id ? 0 : -1}
                className={`bs-btn-bare bs-settings-nav-item${page === p.id ? ' bs-settings-nav-item--selected' : ''}`}
                data-tutorial={settingsTabTarget(p.id)}
                data-settings-page={p.id}
                onClick={(event) => { showSettingsPage(p.id); event.currentTarget.focus() }}
              >
                {p.title}
              </button>
            ))}
          </div>
        <div className="bs-settings-body" ref={bodyRef}>
          <PageContext.Provider value={page}>
          {/* UI-21 (Prompt 172): sections in order of use - Appearance, Export, Display, then the rest, Text prediction last */}
          {/* Prompt 317 (spec Rev 341 WP-3): the welcome page's greeting. Prompt 322 (spec Rev 343 WN-2): `Show the welcome page at start` is gone (the page is Prepare's canvas
              with no image selected) */}
          <SettingsSection page="general">
            {/* Wave 326 P329 (FR-9): the about block */}
            <div className="bs-about" data-settings-row="about">
              <img className="bs-about-logo" src={logoUrl} width={48} height={48} alt="" />
              <div>
                <p className="bs-about-name">BlotStudio</p>
                <p className="bs-about-meta">{appVersion ? `Version ${appVersion}` : ''}</p>
                <p className="bs-about-meta">{createdByLine()}</p>
                <p className="bs-about-meta" data-licence-line>{LICENCE_LINE}</p>
                <button type="button" className="bs-btn bs-btn--quiet bs-btn--sm bs-about-link" onClick={() => window.open(CITE_GITHUB_URL)}>
                  GitHub
                </button>
              </div>
            </div>
            <CiteStatement />
            <label className="bs-settings-check" data-settings-row="playful-greetings">
              <input type="checkbox" checked={welcome.playful} onChange={(event) => setPlayfulGreetings(event.target.checked)} />
              <span>Playful greetings</span>
            </label>
            <p className="bs-settings-note">A different line on the welcome page at each start. Off: always Welcome to BlotStudio.</p>
            <p className="bs-settings-note">The welcome page shows in Prepare whenever no image is selected. The house button at the left of the title bar brings it back.</p>
          </SettingsSection>
          <SettingsSection page="appearance">
            <div role="radiogroup" aria-label="Theme" className="bs-settings-kinds">
              {THEME_CHOICES.map((choice) => (
                <label key={choice.id} className="bs-settings-check">
                  <input type="radio" name="bs-theme" checked={themeId === choice.id} onChange={() => changeTheme(choice.id)} />
                  <span>{choice.name}</span>
                </label>
              ))}
            </div>
            <p className="bs-settings-note">Changes the colours of the app. Figures, exports and image pixels are never themed. System follows your computer&apos;s light or dark setting.</p>
            <div role="radiogroup" aria-label="Motion" className="bs-settings-kinds" data-settings-row="motion">
              <span className="bs-settings-note">Motion</span>
              {(['follow', 'reduced', 'off'] as const).map((value) => (
                <label key={value} className="bs-settings-check">
                  <input type="radio" name="bs-motion" checked={motion === value} onChange={() => changeMotion(value)} />
                  <span>{MOTION_SETTING_LABELS[value]}</span>
                </label>
              ))}
            </div>
            <p className="bs-settings-note">How much the app animates. Follow Windows uses the Animation effects setting of Windows. Reduced keeps short fades and nothing moves; Off has no animation.</p>
            <div
              role="radiogroup"
              aria-label="Animation speed"
              aria-describedby="bs-animation-speed-note"
              aria-disabled={motionNow !== 'full'}
              className={`bs-settings-kinds${motionNow !== 'full' ? ' bs-settings-kinds--off' : ''}`}
              data-settings-row="animation-speed"
            >
              <span className="bs-settings-note">Animation speed</span>
              {(['standard', 'relaxed', 'slow'] as const).map((value) => (
                <label key={value} className="bs-settings-check">
                  <input type="radio" name="bs-animation-speed" checked={animationSpeed === value} disabled={motionNow !== 'full'} onChange={() => changeAnimationSpeed(value)} />
                  <span>{ANIMATION_SPEED_LABELS[value]}</span>
                </label>
              ))}
            </div>
            <p className="bs-settings-note" id="bs-animation-speed-note" data-animation-speed-note>
              {motionNow === 'off'
                ? 'Motion is off, so the speed has no effect.'
                : motionNow === 'reduced'
                  ? 'Motion is reduced, so the speed has no effect.'
                  : 'How long movements take. Hover colours, dragging and the image itself never wait.'}
            </p>
            <div role="radiogroup" aria-label="Figure editor background" className="bs-settings-kinds" data-settings-row="figure-editor-background">
              <span className="bs-settings-note">Figure editor background</span>
              {(['classic', 'themed'] as const).map((value) => (
                <label key={value} className="bs-settings-check">
                  <input type="radio" name="bs-figure-editor-background" checked={editorBackground === value} onChange={() => changeEditorBackground(value)} />
                  <span>{FIGURE_EDITOR_BACKGROUND_LABELS[value]}</span>
                </label>
              ))}
            </div>
            <p className="bs-settings-note">The area around a figure in Assemble. White, classic is the look before the theme update; Grey, themed uses the theme&apos;s page colour. Figures and exports never change.</p>
          </SettingsSection>
          <SettingsSection page="save">
            <div role="radiogroup" aria-label="Figure background" className="bs-settings-kinds" data-settings-row="figure-background">
              <span className="bs-settings-note">Figure background</span>
              {(['transparent', 'white'] as const).map((value) => (
                <label key={value} className="bs-settings-check">
                  <input type="radio" name="bs-figure-background" checked={figureBackground === value} onChange={() => changeFigureBackground(value)} />
                  <span>{value === 'transparent' ? 'Transparent' : 'White'}</span>
                </label>
              ))}
            </div>
            <p className="bs-settings-note">For copied figures and saved PNG files. TIFF is always white.</p>
            {/* PDF-2 (Prompt 269): the page of a saved PDF (Figure size by default) */}
            <div role="radiogroup" aria-label="PDF page size" className="bs-settings-kinds" data-settings-row="pdf-page-size">
              <span className="bs-settings-note">PDF page size</span>
              {(['figure', 'a4'] as const).map((value) => (
                <label key={value} className="bs-settings-check">
                  <input type="radio" name="bs-pdf-page-size" checked={pdfPageSize === value} onChange={() => changePdfPageSize(value)} />
                  <span>{PDF_PAGE_SIZE_LABELS[value]}</span>
                </label>
              ))}
            </div>
            <p className="bs-settings-note">A4 portrait centres the figure and makes it smaller only when it is wider than 186 mm.</p>
            {/* IR-8 (Prompt 239): the passport switch is gone - every save and copy writes its passport into the library */}
            <p className="bs-settings-note">Every saved or copied figure gets a Figure Passport in the library&apos;s passports folder: the facts behind every panel and the legend text. A saved PNG, SVG or TIFF also carries a copy of those facts inside the file. Finish ▾ &gt; Get Figure Passport writes the full passport with the source files to a folder you choose.</p>
            {/* GA-3 (Prompt 186): `Verify passport` moved here from the Gallery toolbar; the window is mounted at the top of the app (VerifyPassportHost), so it outlives this one */}
            <div className="bs-settings-tutorial">
              <button type="button" className="bs-btn bs-settings-close" data-tutorial="verify-passport" onClick={openVerifyPassport} title="Check a saved figure and its passport against the files and this library (read-only)">
                Verify passport
              </button>
            </div>
            {/* Prompt 243 (IR-11): the offline verifier page for editors and reviewers (a file the user sends; the app never puts it inside a package or a passport folder) */}
            <div className="bs-settings-tutorial" data-settings-row="offline-verifier">
              <button type="button" className="bs-btn bs-settings-close" onClick={saveOfflineVerifier}>
                Save offline verifier
              </button>
            </div>
            <p className="bs-settings-note">A page for editors and reviewers: checks passports and review packages in any browser, without BlotStudio.</p>
            {verifierSaved !== null && <p className="bs-settings-note" data-verifier-saved>{verifierSaved}</p>}
            <label className="bs-settings-check">
              {/* Prompt 237 (IR-6): replaces `strip folder paths`; off by default (a package is private unless the author opts in) */}
              <input type="checkbox" checked={packageOpenReview} onChange={(event) => changePackageOpenReview(event.target.checked)} />
              <span>Include names, comments and file paths (open review)</span>
            </label>
            <label className="bs-settings-check">
              <input type="checkbox" checked={packageEveryChannel} onChange={(event) => changePackageEveryChannel(event.target.checked)} />
              <span>Review packages: include every channel of a used image set</span>
            </label>
            <p className="bs-settings-note">A review package leaves out the folders of each file name, the scanner user name, scan comments and raw instrument metadata, so it suits a blinded review; tick the first choice to include them. The second packs every channel of an image set a figure uses; off, only the channels the figures need (and those their labels, charts and loading controls need). Your library is never changed.</p>
          </SettingsSection>
          {/* Wave 296 OB-S3 (Prompt 298): the signing key and `Sign everything I export` */}
          <SettingsSection page="signing">
            <SigningSettings />
          </SettingsSection>
          <SettingsSection page="display">
            <div role="group" aria-label="Display panel" className="bs-settings-kinds">
              {(
                [
                  ['histogram', 'Histogram'],
                  ['brightnessContrast', 'Brightness and Contrast']
                ] as const
              ).map(([which, name]) => {
                const last = isLastTicked(displaySections, which)
                return (
                  <label key={which} className="bs-settings-check" title={last ? 'At least one is needed' : undefined}>
                    <input type="checkbox" checked={displaySections[which]} disabled={last} onChange={(event) => changeDisplaySection(which, event.target.checked)} />
                    <span>{name}</span>
                  </label>
                )
              })}
            </div>
            <p className="bs-settings-note">Histogram: the graph with draggable Min, Gamma and Max handles and their fields. Brightness and Contrast: Gamma, Brightness and Contrast sliders. Both: the graph with the sliders under it.</p>
            <label className="bs-settings-check bs-settings-check--master">
              <input type="checkbox" checked={displayDetails} onChange={(event) => changeDisplayDetails(event.target.checked)} />
              <span>Show display details</span>
            </label>
            <p className="bs-settings-note">Adds the share of pixels shown black and white, and the line that states the display range and gamma, under the histogram. Off: the panel shows only the controls.</p>
          </SettingsSection>
          <SettingsSection page="storage">
            {usage === null ? (
              <p className="bs-settings-note">{usageLoading ? 'Measuring the library…' : 'Open a library to see its storage.'}</p>
            ) : (
              <table className="bs-settings-storage" aria-label="Library storage by category">
                <tbody>
                  <tr><td>Original files</td><td>{formatBytes(usage.originals)}</td><td className="bs-settings-storage-note">kept; never deleted here</td></tr>
                  <tr><td>Database</td><td>{formatBytes(usage.database)}</td><td className="bs-settings-storage-note">kept</td></tr>
                  {usage.backups > 0 && <tr><td>Backups</td><td>{formatBytes(usage.backups)}</td><td className="bs-settings-storage-note">kept</td></tr>}
                  <tr><td>Caches</td><td>{formatBytes(usage.rebuildable)}</td><td className="bs-settings-storage-note">rebuilt when needed</td></tr>
                  <tr className="bs-settings-storage-sub"><td>- decoded scans</td><td>{formatBytes(usage.decoded)}</td><td /></tr>
                  <tr className="bs-settings-storage-sub"><td>- previews and thumbnails</td><td>{formatBytes(usage.renditions + usage.working)}</td><td /></tr>
                  <tr className="bs-settings-storage-sub"><td>- gallery pictures</td><td>{formatBytes(usage.gallery)}</td><td /></tr>
                </tbody>
              </table>
            )}
            <div className="bs-settings-cache-limit">
              <label className="bs-settings-note" htmlFor="bs-cache-limit">
                Cache size limit (GB){' '}
              </label>
              <input id="bs-cache-limit" type="text" inputMode="decimal" className="bs-settings-limit-input" value={limitText} placeholder={cacheStatus ? `Automatic (${(cacheStatus.limitBytes / 1073741824).toFixed(1)} GB)` : 'Automatic'} onChange={(event) => setLimitText(event.target.value)} onBlur={(event) => commitLimit(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && (event.target as HTMLInputElement).blur()} aria-label="Cache size limit in GB; leave empty for Automatic" />
              {cacheStatus && (
                <p className="bs-settings-note">
                  {cacheStatus.automatic ? 'Automatic: ' : 'Limit: '}
                  {formatBytes(cacheStatus.limitBytes)}. Cache now: {formatBytes(cacheStatus.cacheBytes)}.{' '}
                  {cacheStatus.lastEviction ? `Last cleanup ${new Date(cacheStatus.lastEviction.at).toLocaleString()}: freed ${formatBytes(cacheStatus.lastEviction.freedBytes)} (${cacheStatus.lastEviction.evictedFiles} files).` : 'No cleanup yet.'} When the cache goes over the limit the least recently used previews and decoded scans are removed; they are rebuilt when needed. Originals, the database and backups are never touched.
                </p>
              )}
            </div>
            {cleanupPaused && (
              <p className="bs-settings-note" data-cleanup-paused="">
                {CLEANUP_PAUSED_TEXT}
              </p>
            )}
            {/* OC-4 (Prompt 258): auto-release (an app setting, so it is shown in a review package too) */}
            <div className="bs-settings-tutorial" data-settings-row="release-idle">
              <label>
                {RELEASE_IDLE_LABEL}{' '}
                <select value={releaseIdle} onChange={(event) => changeReleaseIdle(Number(event.target.value))}>
                  {RELEASE_IDLE_CHOICES.map((choice) => (
                    <option key={choice.minutes} value={choice.minutes}>
                      {choice.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p className="bs-settings-note">{RELEASE_IDLE_NOTE}</p>
            {!viewOnly && ((missingCount ?? 0) > 0 || restoreNote !== null) && (
              <div className="bs-settings-restore" data-restore-missing="">
                {(missingCount ?? 0) > 0 && <p className="bs-settings-note">Missing stored files: {missingCount}</p>}
                {(missingCount ?? 0) > 0 && !restoringFolder && (
                  <button type="button" className="bs-btn bs-settings-close" onClick={runRestoreFolder} title="Pick a folder that holds the original files: every file directly in it that matches a missing image puts it back">
                    Restore from a folder
                  </button>
                )}
                {restoringFolder && (
                  <p className="bs-settings-note" role="status">
                    {restoreProgress && restoreProgress.total > 0 ? `Checking file ${Math.min(restoreProgress.done + 1, restoreProgress.total)} of ${restoreProgress.total}…` : 'Choose a folder'}{' '}
                    <button type="button" className="bs-btn bs-settings-close" onClick={() => void window.api.restore.cancelFolder()}>
                      Cancel
                    </button>
                  </p>
                )}
                {restoreNote && <p className="bs-settings-note" role="status">{restoreNote}</p>}
              </div>
            )}
            {!viewOnly && (
              <div className="bs-settings-figures-folder" data-settings-row="figures-folder">
                <label className="bs-settings-check">
                  <input type="checkbox" checked={keepFiguresFolder} onChange={(event) => changeKeepFiguresFolder(event.target.checked)} />
                  <span>{FIGURES_FOLDER_LABEL}</span>
                </label>{' '}
                {figuresProgress ? (
                  <span className="bs-settings-note" role="status" data-figures-progress="">
                    Writing figure {Math.min(figuresProgress.done + 1, figuresProgress.total)} of {figuresProgress.total}…{' '}
                    <button type="button" className="bs-btn bs-settings-close" onClick={() => (figuresCancelRef.current = true)}>
                      Cancel
                    </button>
                  </span>
                ) : (
                  <button type="button" className="bs-btn bs-settings-close" disabled={!keepFiguresFolder} onClick={() => void runWriteAllFigures()} title="Write every figure as PDF and PNG into the library's Figures folder">
                    Write all figures now
                  </button>
                )}
                <p className="bs-settings-note">Each Save to library also writes the figure as PDF and PNG into the library's Figures folder, in the same folders as in Assemble, so File Explorer shows every figure. Off: nothing more is written; what is there stays.</p>
                {figuresNote && <p className="bs-settings-note" role="status" data-figures-note="">{figuresNote}</p>}
              </div>
            )}
            {!viewOnly && (
              <div className="bs-settings-readable-names" data-settings-row="readable-names">
                {renameConfirm !== null ? (
                  <div className="bs-settings-confirm" role="alertdialog" aria-label="Give stored files readable names">
                    <p className="bs-settings-note">{readableRenameConfirmText(renameConfirm)}</p>
                    <button type="button" className="bs-btn bs-settings-close" onClick={runRename}>Rename</button>{' '}
                    <button type="button" className="bs-btn bs-settings-close" onClick={() => setRenameConfirm(null)}>Cancel</button>
                  </div>
                ) : (
                  <button type="button" className="bs-btn bs-settings-close" disabled={renaming} onClick={askRename} title="Rename the stored original files to their scanner file names (the image id stays in each name)">
                    {renaming ? 'Renaming…' : 'Give stored files readable names'}
                  </button>
                )}
                {renameNote && <p className="bs-settings-note" role="status" data-rename-note="">{renameNote}</p>}
              </div>
            )}
            {cleared && <p className="bs-settings-note">Freed {formatBytes(cleared.freedBytes)} ({cleared.deletedFiles} files){cleared.skippedFiles > 0 ? `; ${cleared.skippedFiles} in use were left` : ''}.</p>}
            {confirmClear && usage ? (
              <div className="bs-settings-confirm" role="alertdialog" aria-label="Clear caches">
                <p className="bs-settings-note">This deletes {formatBytes(usage.rebuildable)} of previews, decoded scans and gallery pictures. Your original files, database and backups are not touched. Everything is rebuilt when needed, so images open more slowly once.</p>
                <button type="button" className="bs-btn bs-settings-close" onClick={runClear}>Delete {formatBytes(usage.rebuildable)}</button>{' '}
                <button type="button" className="bs-btn bs-settings-close" onClick={() => setConfirmClear(false)}>Cancel</button>
              </div>
            ) : (
              <button type="button" className="bs-btn bs-settings-close" disabled={usageLoading || usage === null || usage.rebuildable === 0} onClick={() => setConfirmClear(true)}>
                Clear caches
              </button>
            )}
          </SettingsSection>
          <SettingsSection page="import">
            <WatchFolderSettings isOpen={isOpen} viewOnly={viewOnly} />
          </SettingsSection>
          <SettingsSection page="formats">
            <label className="bs-settings-check bs-settings-check--master">
              <input type="checkbox" checked={experimentalFormats} onChange={(event) => changeExperimentalFormats(event.target.checked)} />
              <span>Experimental instrument formats</span>
            </label>
            <p className="bs-settings-note">Read scanner files (such as a Typhoon .gel) that have not yet been checked against the instrument&apos;s own export. Imported images are marked as an unconfirmed format. Off: these files import exactly as before.</p>
          </SettingsSection>
          {/* Prompt 191 (AB-4): one of "the rest" (UI-21), before the tutorial and Text prediction */}
          <SettingsSection page="antibodies">
            <p className="bs-settings-note">
              {catalogueCount === null ? 'Reading the catalogue…' : catalogueCount === 0 ? 'No catalogue yet.' : `${catalogueCount} ${catalogueCount === 1 ? 'entry' : 'entries'}.`} Your own list of antibodies, kept on this computer and shared by every library. Its entries are offered when you type in a crop&apos;s Antibody group; nothing is sent anywhere.
            </p>
            <div className="bs-settings-tutorial">
              <button type="button" className="bs-btn bs-settings-close" onClick={() => importCatalogue('add')} title="A CSV file with a header row: antibody (or name, target), product code (or catalogue number, cat no, cat#, sku), supplier (or vendor, company)">
                Import list (CSV)
              </button>{' '}
              <button type="button" className="bs-btn bs-settings-close" disabled={!catalogueCount} onClick={() => importCatalogue('replace')} title="Load a CSV file in place of everything in the catalogue">
                Replace
              </button>{' '}
              {confirmCatalogueClear ? (
                <>
                  <button type="button" className="bs-btn bs-settings-close" onClick={clearCatalogue}>
                    Clear {catalogueCount} {catalogueCount === 1 ? 'entry' : 'entries'}
                  </button>{' '}
                  <button type="button" className="bs-btn bs-settings-close" onClick={() => setConfirmCatalogueClear(false)}>
                    Cancel
                  </button>
                </>
              ) : (
                <button type="button" className="bs-btn bs-settings-close" disabled={!catalogueCount} onClick={() => setConfirmCatalogueClear(true)}>
                  Clear
                </button>
              )}
            </div>
            {catalogueMessage && (
              <p className="bs-settings-note" role="status">
                {catalogueMessage}
              </p>
            )}
          </SettingsSection>
          {/* Prompt 231 (AI-12): AI assistants, one of "the rest" (UI-21), before the tutorial */}
          <SettingsSection page="ladders">
            <LadderSettings />
          </SettingsSection>
          <SettingsSection page="ai">
            <label className="bs-settings-check bs-settings-check--master">
              <input type="checkbox" checked={aiAccess} onChange={(event) => changeAiAccess(event.target.checked)} />
              <span>Allow AI assistants to read my libraries</span>
            </label>
            <p className="bs-settings-note">Read only. Assistants can never change images, display settings or measurements.</p>
            <h4 className="bs-shortcut-group-title bs-ai-connect-title">What assistants can use</h4>
            <div className={`bs-settings-kinds${aiAccess ? '' : ' bs-settings-kinds--off'}`} role="group" aria-label="What assistants can use">
              <p className="bs-settings-note bs-ai-always">Always: names, notes, tags and numbers.</p>
              {AI_ALLOW_CHOICES.map((choice) => (
                <label key={choice.key} className="bs-settings-check">
                  <input type="checkbox" checked={aiAllow[choice.key]} disabled={!aiAccess} onChange={(event) => changeAiAllow(choice.key, event.target.checked)} />
                  <span>{choice.label}</span>
                </label>
              ))}
              {/* Prompt 234 (AI-21): saves a picture of every figure of the open library now (one at a time, when the app is idle) */}
              <div className="bs-settings-tutorial bs-ai-prepare">
                <button type="button" className="bs-btn bs-settings-close" disabled={!aiAccess || !aiAllow.figures || aiPrepare?.running === true} onClick={() => void prepareAllFigures()}>
                  Prepare all figures now
                </button>
                {aiPrepare?.running === true && (
                  <button type="button" className="bs-btn bs-settings-close" onClick={stopPreparing}>
                    Stop
                  </button>
                )}
              </div>
              {aiPrepareText && (
                <p className="bs-settings-note bs-ai-prepare-progress" role="status">
                  {aiPrepareText}
                </p>
              )}
              <p className="bs-settings-note bs-ai-sent">Pictures are sent to the AI app you connect.</p>
            </div>
            {/* Prompt 266 (SG-1): after the picture ticks; suggestions wait in the title bar's `Suggestions` until the user accepts or rejects each one */}
            <div className={`bs-settings-kinds${aiAccess ? '' : ' bs-settings-kinds--off'}`} role="group" aria-label="Suggested changes">
              <label className="bs-settings-check">
                <input type="checkbox" checked={aiSuggest} disabled={!aiAccess} onChange={(event) => changeAiSuggest(event.target.checked)} />
                <span>{AI_SUGGEST_LABEL}</span>
              </label>
              <p className="bs-settings-note bs-ai-suggest-note">Nothing changes until you accept it.</p>
              {/* Prompt 306 (AF-3): the help page for converting an old figure picture */}
              <button type="button" className="bs-btn-bare bs-convert-help-link bs-ai-convert-help" onClick={() => requestConvertFigureHelp()}>
                {CONVERT_HELP_TITLE}
              </button>
            </div>
            <h4 className="bs-shortcut-group-title bs-ai-connect-title">How to connect</h4>
            <ol className="bs-ai-steps" aria-label="How to connect">
              {AI_CONNECT_STEPS.map((step, i) => (
                <li key={step} className="bs-ai-step">
                  <span className="bs-ai-step-text">{step}</span>
                  {i === 1 && (
                    <span className="bs-ai-step-buttons">
                      <select className="bs-ai-target" aria-label="AI app" value={aiTarget} onChange={(event) => { setAiTarget(event.target.value as AiTarget); setAiConfirmAdd(null) }}>
                        {AI_TARGETS.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.label}
                          </option>
                        ))}
                      </select>
                      <button type="button" className="bs-btn bs-settings-close" disabled={!aiTargetInfo(aiTarget)?.addEnabled} title={aiTargetInfo(aiTarget)?.addEnabled === false ? 'Available in the installed app.' : undefined} onClick={() => setAiConfirmAdd(aiTarget)}>
                        Add to {aiTargetName(aiTarget).label}
                      </button>
                      <button type="button" className="bs-btn bs-settings-close" onClick={() => copyAi('configuration')}>
                        Copy configuration
                      </button>
                    </span>
                  )}
                </li>
              ))}
            </ol>
            {aiConfirmAdd && aiAddTarget && (
              <div className="bs-settings-confirm" role="alertdialog" aria-label={`Add to ${aiTargetName(aiConfirmAdd).label}`}>
                <p className="bs-settings-note">
                  This adds BlotStudio to the settings file of {aiAddTarget.name}, <span className="bs-ai-path">{aiAddTarget.path}</span>. Nothing else in the file is changed, and a copy of the file is kept first as {aiAddTarget.path.split(/[\\/]/).pop()}.blotstudio-backup.
                </p>
                <div className="bs-settings-tutorial">
                  <button type="button" className="bs-btn bs-settings-close" onClick={() => addToAssistant(aiConfirmAdd)}>
                    Add
                  </button>
                  <button type="button" className="bs-btn bs-settings-close" onClick={() => setAiConfirmAdd(null)}>
                    Cancel
                  </button>
                </div>
              </div>
            )}
            {/* Rev 309 AI-20 / AI-22 (Prompt 240): ONE line under the steps, following the app picked; Claude Code's `Copy command` stays as one muted line */}
            {aiTarget === 'claude' && <p className="bs-settings-note bs-ai-example">Then ask the assistant: &quot;{AI_CONNECT_EXAMPLE}&quot;</p>}
            {aiTarget === 'codex' && (
              <p className="bs-settings-note bs-ai-code bs-ai-follow">
                <span>{AI_CONNECT_CODEX}</span>{' '}
                <button type="button" className="bs-btn bs-settings-close" onClick={() => copyAi('codexCommand')}>
                  Copy Codex command
                </button>{' '}
                <span>{AI_CONNECT_CHATGPT_WEB}</span>
              </p>
            )}
            {/* Rev 315 AI-23 (Prompt 249): the Claude Code line only under Claude Desktop */}
            {aiTarget === 'claude' && (
              <p className="bs-settings-note bs-ai-code">
                <span>{AI_CONNECT_CLAUDE_CODE}</span>{' '}
                <button type="button" className="bs-btn bs-settings-close" onClick={() => copyAi('command')}>
                  Copy command
                </button>
              </p>
            )}
            {aiMessage && (
              <p className="bs-settings-note" role="status">
                {aiMessage.message}
              </p>
            )}
            <p className="bs-settings-note">The AI apps are separate programs you choose. They start BlotStudio&apos;s reader on this computer; BlotStudio itself sends nothing anywhere.</p>
            <p className="bs-settings-note bs-ai-last-used" role="status">
              {aiLastUsed}
            </p>
            <div className="bs-settings-tutorial bs-settings-ai-row">
              <button type="button" className="bs-btn bs-settings-close" aria-expanded={aiLog !== null} onClick={toggleAiLog}>
                {aiLog === null ? 'Show log' : 'Hide log'}
              </button>
              {aiLog !== null && (
                <button type="button" className="bs-btn bs-settings-close" onClick={() => void window.api.aiAssistants.openLogFolder()}>
                  Open folder
                </button>
              )}
            </div>
            {aiLog !== null &&
              (aiLog.length === 0 ? (
                <p className="bs-settings-note">No calls yet.</p>
              ) : (
                <ol className="bs-ai-log" aria-label="Assistant calls, newest first">
                  {aiLog.map((line, i) => (
                    <li key={i} className="bs-ai-log-row">
                      <span className="bs-ai-log-time">{line.time.replace('T', ' ').replace(/\.\d+Z$/, ' UTC')}</span> <span className="bs-ai-log-tool">{line.tool}</span> {line.outcome === 'ok' ? 'ok' : `error: ${line.outcome}`}, {formatBytes(line.bytes)}, {line.library}
                    </li>
                  ))}
                </ol>
              ))}
          </SettingsSection>
          {/* Prompt 181 (TU-3): the tutorial, from Settings (one of "the rest", before Text prediction, UI-21) */}
          <SettingsSection page="tutorial">
            <p className="bs-settings-note">Guided tours on a sample library of made-up blots: import, crop, label, figure, quantify, mark a ladder, save with a passport, verify. The sample opens in this window; your library opens again, unchanged, when you exit.</p>
            <div className="bs-settings-tutorial">
              <label>
                Start at{' '}
                <select value={tutorialStep} onChange={(event) => setTutorialStep(Number(event.target.value))} disabled={viewOnly}>
                  {TUTORIAL_STEPS.map((step, i) => (
                    <option key={step.id} value={i}>
                      {i + 1}. {step.title}
                    </option>
                  ))}
                </select>
              </label>{' '}
              <button
                type="button"
                className="bs-btn bs-settings-close"
                disabled={viewOnly}
                title={viewOnly ? TUTORIAL_IN_PACKAGE : undefined}
                onClick={() => {
                  onClose()
                  requestTutorialStart(tutorialStep)
                }}
              >
                Start tutorial
              </button>
            </div>
          </SettingsSection>
          {/* KB-4 (Prompt 203): the keyboard shortcut list, read only, grouped by place (the table is shared/keyboardShortcuts.ts) */}
          <SettingsSection page="shortcuts">
            <p className="bs-settings-note">Read only. The ? button in the top bar starts the tutorial.</p>
            {SHORTCUT_PLACES.map((place) => (
              <div key={place.id} className="bs-shortcut-group">
                <h4 className="bs-shortcut-group-title">{place.label}</h4>
                <dl className="bs-shortcut-list">
                  {KEYBOARD_SHORTCUTS.filter((shortcut) => shortcut.place === place.id).map((shortcut) => (
                    <div key={`${shortcut.keys} ${shortcut.where ?? ''} ${shortcut.does}`} className="bs-shortcut-row">
                      <dt>
                        <kbd>{shortcut.keys}</kbd>
                      </dt>
                      <dd>{shortcut.where ? `${shortcut.does} (${shortcut.where})` : shortcut.does}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            ))}
          </SettingsSection>
          <SettingsSection page="prediction">
            <label className="bs-settings-check bs-settings-check--master">
              <input type="checkbox" checked={settings.enabled} onChange={(event) => setMasterPredictionEnabled(event.target.checked)} />
              <span>Enable text prediction</span>
            </label>
            <div className={`bs-settings-kinds${settings.enabled ? '' : ' bs-settings-kinds--off'}`} role="group" aria-label="Text prediction fields">
              {PREDICTION_KIND_LABELS.map(({ kind, label }) => (
                <label key={kind} className="bs-settings-check">
                  <input
                    type="checkbox"
                    checked={settings.kinds[kind]}
                    disabled={!settings.enabled}
                    onChange={(event) => setPredictionKindEnabled(kind, event.target.checked)}
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </SettingsSection>
          </PageContext.Provider>
        </div>
        </div>
        <div className="bs-settings-footer">
          <button type="button" className="bs-btn bs-settings-close" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  )
}

export default SettingsModal
