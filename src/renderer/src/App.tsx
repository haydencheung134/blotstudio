import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import TopBar, { type ModuleTab } from './components/TopBar'
import ThreePaneLayout from './components/ThreePaneLayout'
import CollapsibleResizablePane from './components/common/CollapsibleResizablePane'
import UploadAndLabelNavigator, { type UploadAndLabelNavigatorHandle } from './components/fileNav/UploadAndLabelNavigator'
import TrashModal from './components/filesystem/TrashModal'
import CiteModal from './components/CiteModal'
import SettingsModal from './components/SettingsModal'
import { showSettingsPage } from './state/settingsPage'
import ClipboardWindow from './components/ClipboardWindow'
import { activateCropClipboard, type CropClipboardEntry } from './state/cropClipboard'
import { publishClipboardContext, registerClipboardPaster } from './state/clipboardHistoryStore'
import { loadPredictionSettings } from './state/predictionSettings'
import DuplicateResolutionModal from './components/import/DuplicateResolutionModal'
import { CopyOfLine } from './components/share/CopyOfLine'
import OpenFilesQuestionModal from './components/import/OpenFilesQuestionModal'
import { useOpenFromWindows } from './components/import/useOpenFromWindows'
import AcquisitionPreviewModal from './components/import/AcquisitionPreviewModal'
import AcquisitionSection from './components/canvas/AcquisitionSection'
import { useFileNavigator } from './components/fileNav/useFileNavigator'
import ImageCanvas from './components/canvas/ImageCanvas'
import { useOpenImage } from './components/canvas/useOpenImage'
import { usePresentedCanvas } from './components/canvas/usePresentedCanvas'
import { useMwMarks } from './components/canvas/useMwMarks'
import MwMarkerSection from './components/canvas/MwMarkerSection'
import { useAnnotations } from './components/canvas/useAnnotations'
import CropCard from './components/canvas/CropCard'
import UpgradeNotice from './components/common/UpgradeNotice'
import AdjustmentsPanel from './components/adjustments/AdjustmentsPanel'
import { useRegionDetectorClipped } from './components/adjustments/useDetectorClipping'
import ResolutionModal from './components/resolution/ResolutionModal'
import ChannelsPanel from './components/channels/ChannelsPanel'
import { useChannelComposite } from './components/channels/useChannelComposite'
import { formatChannelLabel } from './components/channels/channelLabel'
import { useQuantificationRegions } from './components/canvas/useQuantificationRegions'
import QuantificationTable from './components/quantification/QuantificationTable'
import { sourceNoteText } from '../../shared/sourceKind'
import QuantificationInspector, { type QuantChannelInfo } from './components/quantification/QuantificationInspector'
import MyFiguresView from './components/figures/MyFiguresView'
import GalleryView from './components/gallery/GalleryView'
import ToastHost from './components/ToastHost'
import { useWatchFolderCard } from './state/useWatchFolderCard'
import ContextMenu from './components/ContextMenu'
import LibraryChooserScreen from './components/library/LibraryChooserScreen'
import { useImportManager } from './state/useImportManager'
import { getUploadTargetFolderId } from './state/uploadTarget'
import './components/common/EmptyStateAction.css'
import WorkflowMap from './components/canvas/WorkflowMap'
import { goToWorkflowBox } from './components/canvas/workflowMapActions'
import { emptyCanvasView } from '../../shared/workflowMap'
import { isOsFileDrag, pathsFromDrop } from './state/dragUtils'
import type { LibraryStatus } from '../../shared/libraryTypes'
import type { ImageRow } from '../../shared/imageTypes'
import { withLastOpenedImage } from '../../shared/appSettingsTypes'
import { setOpenImageId, useOpenSetHeadline } from './state/openImage'
import { requestNavigateToImage, subscribeNavigateToImage } from './state/navigateToImage'
import QuantChannelPager from './components/quantification/QuantChannelPager'
import { pagerChannels, showAllLayerRegions, showPager, showUseAsControl } from '../../shared/quantLayers'
import { subscribeNavigateToFigure } from './state/navigateToFigure'
import { DEFAULT_TUTORIAL_FLOW, nextTutorialFlow, tutorialFlowOpensPackage } from '../../shared/tutorialSteps'
import LibrarySearchOverlay from './components/search/LibrarySearchOverlay'
import FigureChooserDialog from './components/figures/FigureChooserDialog'
import SendChartDialog from './components/figures/SendChartDialog'
import TransferEditsSection from './components/transfer/TransferEditsSection'
import { subscribeDataChanged, notifyDataChanged } from './state/dataInvalidation'
import { startAiFigurePictures } from './components/figures/aiFigurePictures'
import { runMutation } from './state/mutationRunner'
import { showToast } from './state/toast'
import { getPickerMemory } from './state/toolPickerMemory'
import { isOrientationConfirmOpen } from './state/orientationConfirm'
import { isViewOnlyError, setReviewSession, useViewOnly } from './state/viewOnly'
import ReviewPackageBar from './components/reviewPackage/ReviewPackageBar'
import LibrarySplitDialog from './components/library/LibrarySplitDialog'
import LibrarySplitBanner from './components/library/LibrarySplitBanner'
import LibraryOpenElsewhereDialog from './components/library/LibraryOpenElsewhereDialog'
import LibraryOpenElsewhereBanner from './components/library/LibraryOpenElsewhereBanner'
import LibrarySyncWaitDialog from './components/library/LibrarySyncWaitDialog'
import LibraryPausedOverlay, { RELOADED_FLAG, RELOADED_TAB } from './components/library/LibraryPausedOverlay'
import { RELOADED_TOAST } from '../../shared/autoRelease'
import { exploreQuantControl, exploreQuantInverted, exploredControlOf, exploredQuantInvertedOf, useExploreQuantVersion } from './state/exploreQuant'
import { tintInvertedOf } from './state/tintPolarity'
import { replaceTargetOf } from '../../shared/replaceRecord'
import TutorialOverlay from './components/tutorial/TutorialOverlay'
import VerifyPassportHost from './components/passport/VerifyPassportHost'
import { RedrawCompareHost } from './components/reviewPackage/RedrawCompareDialog'
import { ShareHost } from './components/share/ShareDialog'
import { ShareAddHost } from './components/share/ShareAddDialog'
import { SharedFromLine } from './components/share/SharedFromLine'
import TutorialStartModal from './components/tutorial/TutorialStartModal'
import { subscribeLibrarySwitch, switchLibraryInPlace } from './state/librarySwitch'
import { closeTutorialStartRequest, noteTutorialQuantOn, refuseDuringTutorial, requestTutorialStart, revealTutorialCard, setTutorialSession, subscribeTutorialQuantify, subscribeTutorialShell, takeTutorialQuantifyRequest, tutorialAllowsQuantKeys, tutorialSession, useTutorialSession, useTutorialStartRequest } from './state/tutorial'
import './App.css'
import { userErrorText } from '../../shared/userErrorText'
import StoredFileMissing from './components/canvas/StoredFileMissing'
import WelcomePage, { type WelcomeActions } from './components/welcome/WelcomePage'
import { loadWelcomeSettings } from './state/welcomeSettings'
import { requestNewFigure } from './state/newFigureRequest'
import { SHARE_VIEW_ONLY_TEXT } from '../../shared/shareTypes'

// §0.5 (rev 61) — the top-level library gate, replacing the old unconditional render of the main
// shell below. Every *other* hook in this file (useOpenImage, useAnnotations, useImportManager,
// useChannelComposite, ...) assumes a project is already open the instant it mounts (they fire
// IPC calls straight through to getProjectDb()/getProjectRoot(), which throw otherwise) — so
// MainAppShell (the entire old App component body, unchanged below) must not even MOUNT until
// library:getStatus confirms one actually is. Kept as a second component in this same file (not a
// conditional early-return inside one component) specifically so neither this gate NOR
// MainAppShell ever calls hooks conditionally — each has its own single, consistent hook-call
// shape across every one of its own renders, satisfying the rules of hooks by construction rather
// than by care.
function App(): JSX.Element | null {
  const [status, setStatus] = useState<LibraryStatus | null>(null)
  const [startupError, setStartupError] = useState<string | null>(null)
  // True only while the chooser is reached via the top-bar indicator WHILE a library is already
  // open (§0.5: "reachable at any time, not just at launch") — distinct from status.isOpen itself,
  // which is what gates the launch-time case (no fallback to close back to).
  const [chooserOverrideOpen, setChooserOverrideOpen] = useState(false)
  // Prompt 224 (TU-53): the tutorial is opening or closing in this window (the shell is down for that moment; the page then loads again)
  const [switching, setSwitching] = useState<string | null>(null)
  useEffect(() => subscribeLibrarySwitch(setSwitching), [])

  // Prompt 167: the review session is set BEFORE the shell mounts, so every hook reads view-only from its first render
  const applyStatus = useCallback((next: LibraryStatus): void => {
    setReviewSession(next.reviewPackage ?? null)
    setTutorialSession(next.tutorial ?? null) // Prompt 181
    setStatus(next)
  }, [])

  // Prompt 234 (AI-21): the background saver of figure pictures for the AI assistant (idle unless access is on and `Figures and charts` is ticked)
  useEffect(() => startAiFigurePictures(), [])
  // IS-1 (wave 305): main skipped set members of a different size in a set-wide action: one note, at most 3 lines then `and <n> more`
  useEffect(() => window.api.imageSet.onSizeNotes((text) => showToast(text)), [])

  // Prompt 167: a write refused because a control was not hidden (`ViewOnlyError`) is not an uncaught error; Prompt 184 (RP-22): and it says nothing (the control should have been greyed)
  useEffect(() => {
    const onRejection = (event: PromiseRejectionEvent): void => {
      if (!isViewOnlyError(event.reason)) return
      event.preventDefault()
    }
    window.addEventListener('unhandledrejection', onRejection)
    return () => window.removeEventListener('unhandledrejection', onRejection)
  }, [])

  const loadLibraryStatus = useCallback((): void => {
    setStartupError(null)
    void window.api.library.getStatus().then(applyStatus).catch((error: unknown) => {
      console.error('Could not read library status during startup:', error)
      setStartupError(userErrorText(error) ?? String(error))
    })
  }, [applyStatus])

  useEffect(() => {
    loadLibraryStatus()
  }, [loadLibraryStatus])

  if (startupError) {
    return (
      <main className="bs-library-chooser-screen">
        <section className="bs-library-chooser-card" role="alert">
          <h1>BlotStudio could not open the library</h1>
          <p>{startupError}</p>
          <button className="bs-btn" type="button" onClick={loadLibraryStatus}>Retry</button>
        </section>
      </main>
    )
  }

  if (!status || switching !== null) {
    return (
      <main className="bs-library-chooser-screen">
        <section className="bs-library-chooser-card"><p>{switching ?? 'Opening library…'}</p></section>
      </main>
    )
  }

  // Prompt 245 (SD-2): a sync conflict copy beside project.sqlite - the library is held, not open, until the split dialog is answered (Cancel: the chooser)
  if (!status.isOpen && status.split) {
    return (
      <main className="bs-library-chooser-screen">
        <LibrarySplitDialog report={status.split} onDone={(next) => (next ? applyStatus(next) : loadLibraryStatus())} />
      </main>
    )
  }

  // Prompt 257 (OC-2): another computer's open-note is fresh - the library is held, not open, until the warning is answered (Cancel: the chooser)
  if (!status.isOpen && status.openElsewhere) {
    return (
      <main className="bs-library-chooser-screen">
        <LibraryOpenElsewhereDialog report={status.openElsewhere} onDone={(next) => (next ? applyStatus(next) : loadLibraryStatus())} />
      </main>
    )
  }

  // Prompt 258 (OC-7): another computer saved a newer version that is not here yet - the library is held until it arrives (or `Open this copy anyway`; Cancel: the chooser)
  if (!status.isOpen && status.syncWait) {
    return (
      <main className="bs-library-chooser-screen">
        <LibrarySyncWaitDialog report={status.syncWait} onDone={(next) => (next ? applyStatus(next) : loadLibraryStatus())} />
      </main>
    )
  }

  if (!status.isOpen || chooserOverrideOpen) {
    return (
      <LibraryChooserScreen
        status={status}
        onStatusChange={(next) => {
          applyStatus(next)
          if (next.isOpen) setChooserOverrideOpen(false)
        }}
        onClose={status.isOpen ? () => setChooserOverrideOpen(false) : undefined}
      />
    )
  }

  return <MainAppShell libraryName={status.currentName ?? ''} libraryPath={status.currentPath!} onOpenLibraryChooser={() => { if (!refuseDuringTutorial()) setChooserOverrideOpen(true) }} />
}

// Prompt 317 (HM-2): main answers `show the welcome page?` once per launch; the page asks once per load (a remount of the shell gets the same answer, already used)
let welcomeStartAsk: Promise<{ showAtStart: boolean }> | null = null
let welcomeStartUsed = false
function askWelcomeStart(): Promise<{ showAtStart: boolean }> {
  welcomeStartAsk ??= window.api.welcome.start().catch(() => ({ showAtStart: false }))
  return welcomeStartAsk
}

interface MainAppShellProps {
  libraryName: string
  libraryPath: string
  onOpenLibraryChooser: () => void
}

// §3.1/§3.2 shell. Upload-and-Label's own three-pane layout (navigator/canvas/inspector) and My
// Figures' four-region layout (§10.0, MyFiguresView) are structurally different enough that they
// don't share a layout component — only the pieces that ARE generic (CollapsibleResizablePane,
// MagnificationControl, ContextMenu, mutate()/tag-autocomplete, etc.) are reused between them.
// Upload-and-Label's own state (openImage/anno) lives here in App, not inside ThreePaneLayout, so
// switching tabs away and back doesn't lose the currently-open image.
function MainAppShell({ libraryName, libraryPath, onOpenLibraryChooser }: MainAppShellProps): JSX.Element {
  // Prompt 258 (OC-8): after the reload of a library changed on another computer, the same tab again, and the toast
  // Prompt 317 (HM-1, HM-2): the welcome page shows in place of the tab content (no tab selected); a reload restores `home` as the last view
  const [reloadedView] = useState<string | null>(() => {
    const tab = window.sessionStorage.getItem(RELOADED_TAB)
    window.sessionStorage.removeItem(RELOADED_TAB)
    return tab
  })
  const [activeTab, setActiveTabOnly] = useState<ModuleTab>(() => (reloadedView === 'myFigures' || reloadedView === 'gallery' || reloadedView === 'uploadAndLabel' ? reloadedView : 'uploadAndLabel'))
  const [homeOpen, setHomeOpen] = useState(() => reloadedView === 'home' && tutorialSession() === null)
  // every way to a tab (the tabs, Go to source, a tour step, the workflow map, the welcome page's own buttons) leaves the welcome page
  const setActiveTab = useCallback((tab: ModuleTab): void => {
    setHomeOpen(false)
    setActiveTabOnly(tab)
  }, [])
  // HM-2: at start (the first ask of a launch; main says no for a remount after the tutorial), with no view restored and Settings > General `Show the welcome page at start` on
  useEffect(() => {
    loadWelcomeSettings()
    let alive = true
    void askWelcomeStart()
      .then((r) => {
        if (!alive || welcomeStartUsed) return
        welcomeStartUsed = true
        if (r.showAtStart && reloadedView === null && tutorialSession() === null) setHomeOpen(true)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [reloadedView])
  // a tutorial starting while the page shows (or Home disabled during it): back to the tab view
  const inTutorialNow = useTutorialSession() !== null
  useEffect(() => {
    if (inTutorialNow) setHomeOpen(false)
  }, [inTutorialNow])
  useEffect(() => {
    if (window.sessionStorage.getItem(RELOADED_FLAG) === null) return
    window.sessionStorage.removeItem(RELOADED_FLAG)
    showToast(RELOADED_TOAST)
  }, [])
  // §10.0.5 — "Go to source image": only the tab switch lives here; the tree and canvas apply the rest.
  useEffect(() => subscribeNavigateToImage(() => setActiveTab('uploadAndLabel')), [setActiveTab])
  // §7.1.10 — a global-search result for a figure/template switches to My Figures the same way.
  useEffect(() => subscribeNavigateToFigure(() => setActiveTab('myFigures')), [setActiveTab])
  const tutorial = useTutorialSession()
  const tutorialStart = useTutorialStartRequest()
  // TU-3: the title bar's `?` (K-3, Prompt 282: the one tutorial button; the text `Tutorial` button is gone) asks before starting; during the tutorial it shows the card again. Nothing opens it by itself.
  const openTutorial = useCallback(() => (tutorial ? revealTutorialCard() : requestTutorialStart(0)), [tutorial])
  const tutorialStartStep = tutorialStart ? tutorialStart.step : null
  // Prompt 204 (TU-19): `allTours` is `Start all` (every tour in the picker's order, one after another)
  const startTutorial = useCallback(async (step: number, flow: string, allTours = false) => {
    closeTutorialStartRequest()
    // Prompt 224 (TU-53): the sample library opens in this window at once (no relaunch; the window keeps its size and place)
    await switchLibraryInPlace('Opening the tutorial…', async () => {
      const result = await window.api.tutorial.start(step, flow, allTours)
      return result.ok ? null : result.reason
    })
  }, [])
  // Prompt 217 (spec Rev 301 TU-41, TU-44): a tour link on the card, or a row of the picker opened inside a tour: the same sample goes on with that tour (no relaunch).
  // `tutorialRun` remounts the card, so choosing the tour that is on screen starts it again from its first step.
  const [tutorialRun, setTutorialRun] = useState(0)
  const switchTutorialTour = useCallback(async (flow: string, step = 0, allTours = false) => {
    closeTutorialStartRequest()
    // Prompt 311 (spec Rev 338 TU-R1): the review tour runs in its own sample package, so a switch into or out of it starts that tour afresh (another library opens here)
    if (tutorialFlowOpensPackage(flow) || tutorialFlowOpensPackage(tutorialSession()?.flow)) {
      await startTutorial(step, flow, allTours)
      return
    }
    const result = await window.api.tutorial.switchTour(flow, step, allTours)
    if (result.ok) {
      setTutorialRun((n) => n + 1)
      setTutorialSession(result.session)
    } else showToast(result.reason, 'error')
  }, [startTutorial])
  // Prompt 204 (TU-19): the finished card's `Next tour`: the same sample goes on with the next tour (no restart)
  const nextTutorialTour = useCallback(async () => {
    const current = tutorialSession()
    const next = current ? nextTutorialFlow(current.flow ?? DEFAULT_TUTORIAL_FLOW) : null
    if (next && (tutorialFlowOpensPackage(next.id) || tutorialFlowOpensPackage(current?.flow))) {
      await startTutorial(0, next.id, current?.allTours === true) // Prompt 311 (TU-R1): into the review tour's own package
      return
    }
    const result = await window.api.tutorial.nextTour()
    if (result.ok) setTutorialSession(result.session)
    else showToast(result.reason, 'error')
  }, [startTutorial])
  const [isSearchOpen, setIsSearchOpen] = useState(false)
  // §7.1.10 / §3.4 — Ctrl/Cmd+Shift+F opens the global search from any tab (nothing else binds it).
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        setIsSearchOpen(true)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])
  const [lastOpenedImageId, setLastOpenedImageId] = useState<string | null>(null)
  const [liveImageIds, setLiveImageIds] = useState<Set<string>>(new Set())
  const [isCanvasFileDragOver, setIsCanvasFileDragOver] = useState(false)
  const [isTrashOpen, setIsTrashOpen] = useState(false)
  const [isCiteOpen, setIsCiteOpen] = useState(false)
  const [isSettingsOpen, setIsSettingsOpen] = useState(false)
  // Prompt 181 (TU-2): a tutorial step that needs another tab (the Import strip, the Gallery)
  useEffect(
    () =>
      subscribeTutorialShell((request) => {
        if (request.kind === 'tab') setActiveTab(request.tab)
        else if (request.kind === 'settings') {
          // Prompt 186: the Verify step lives in Settings > Save; Prompt 250 (SP-3): a request that names a page opens Settings at it
          if (request.open && request.page) showSettingsPage(request.page)
          setIsSettingsOpen(request.open)
        }
      }),
    [setActiveTab]
  )
  const [isClipboardOpen, setIsClipboardOpen] = useState(false)
  // §3.7 — the saved text-prediction choices are read once at start-up, so every field starts with the right switches.
  useEffect(() => loadPredictionSettings(), [])
  const [resolutionModalTarget, setResolutionModalTarget] = useState<{ id: string; name: string } | null>(null)
  const [importStripHeight, setImportStripHeight] = useState<number | null>(null)
  const [isImportStripCollapsed, setIsImportStripCollapsed] = useState(false)
  const navigatorRef = useRef<UploadAndLabelNavigatorHandle>(null)
  const { duplicateState, handleImport, handleFolderImport, resolveDuplicates, acquisitionState, confirmAcquisition, cancelAcquisition, lastOutcome } = useImportManager()
  const openedFromWindows = useOpenFromWindows() // FA-3 / FA-4 (Prompt 175): files opened from Explorer, asked about once
  useWatchFolderCard() // Prompt 286 (K-19): the watch folder's `Imported N new files` card
  // Prompt 307 (FP-3): a refused `blotstudio://show` link (from the Library index) says so; one refused at a cold start is waiting for the window
  useEffect(() => {
    void window.api.showLink.takeRefusals().then((list) => list.forEach((m) => showToast(m, 'error')))
    return window.api.showLink.onRefused((m) => showToast(m, 'error'))
  }, [])
  const fileNavigator = useFileNavigator(true)
  const openImage = useOpenImage()
  const viewOnly = useViewOnly() // Prompt 167: a review package hides the controls that change the library
  // §8.6B.6 (Prompt 135): the clipping overlay is SESSION-ONLY and off by default - never stored, never exported
  const [showClipping, setShowClipping] = useState(false)
  // Item 1 (2026-08-26 feedback): the composite — previously only rendered in ChannelsPanel's own
  // small preview — now takes over the main workspace canvas instead of the lone starred image.
  // Computed once here (not duplicated inside ChannelsPanel) via the shared hook.
  // A set member can be opened two ways: via its image set's own headline row (combined composite,
  // the Channels panel — `imageSetId` below) or via its own layer row under the set, which opens it
  // as a single layer edited like a lone image (Adjustments panel, own display bitmap) while
  // keeping the set-aware crop options (`memberSetId`: apply a crop / MW mark to other channels).
  const setHeadline = useOpenSetHeadline()
  const memberSetId = openImage.image?.image_set_id ?? null
  const imageSetId = memberSetId !== null && setHeadline ? memberSetId : null
  const composite = useChannelComposite(imageSetId, showClipping)
  // A draw uses the lowest selected channel as its carrier and applies the same new region to
  // every selected channel. With no selection, useAnnotations keeps the open C1/lead image.
  const selectedChannelImageIds = composite.members
    .filter((member) => composite.selectedChannelIds.has(member.id))
    .sort((a, b) => Number(a.channel_slot?.slice(1)) - Number(b.channel_slot?.slice(1)) || a.id.localeCompare(b.id))
    .map((member) => member.id)
  // Single-layer view of a set member: that layer is the (only) crop target, as a selected chip would be.
  const layerTargetImageIds = memberSetId !== null && !imageSetId && openImage.imageId ? [openImage.imageId] : selectedChannelImageIds
  const anno = useAnnotations(openImage.imageId, openImage.image, layerTargetImageIds)

  // §3.7 — the Clipboard window. A crop card makes its payload the ACTIVE crop clipboard (so Ctrl/Cmd+V repeats it) and then runs the
  // same cascade paste the keyboard runs, onto the open image. The pasters / context below are all the window needs from here.
  const annoRef = useRef(anno)
  useEffect(() => {
    annoRef.current = anno
  })
  useEffect(() => {
    registerClipboardPaster('crop', (entry) => {
      activateCropClipboard(entry.data as Omit<CropClipboardEntry, 'pasteCount'>)
      void annoRef.current.pasteCascade()
    })
    return () => registerClipboardPaster('crop', null)
  }, [])
  useEffect(() => {
    publishClipboardContext({
      tab: activeTab,
      imageTarget: openImage.image === null ? null : imageSetId ? 'set' : 'image',
      quantifyActive: anno.activeTool === 'quantify'
    })
  }, [activeTab, openImage.image, imageSetId, anno.activeTool])

  // §8.9 Quantify mode. A region belongs to exactly one image (channel) and is never fanned out
  // (§8.9.5), so — unlike useAnnotations above — this hook is bound to a SINGLE image at a time.
  // For an open set, "which channel" reuses the composite's own existing selection concept
  // (primarySelectedMember/leadMember, already driven by ChannelsPanel's channel rows) rather than
  // introducing a second, parallel notion of "the selected channel."
  const quantImageId = imageSetId ? composite.primarySelectedMember?.id ?? composite.leadMember?.id ?? null : openImage.imageId
  // RI-4 (Prompt 162): Replace image acts on exactly ONE image - a lone image, or the one channel the set's target resolves to (`All` with several channels = none)
  const replaceTarget: { imageId: string | null; refusal: string | null } = imageSetId
    ? replaceTargetOf({ kind: 'set', target: composite.selectedChannelIds, members: composite.members })
    : { imageId: openImage.imageId, refusal: null }
  // §8.9.13 — the set's channels for the pager / the all-layers display: the composite's members in the combined view, the
  // open layer's siblings in a single-layer view of a set member, none for a non-set image.
  const setChannelRows = imageSetId ? composite.members : memberSetId !== null ? anno.channelMembers : []
  const pagerList = pagerChannels(
    setChannelRows.map((member) => ({ id: member.id, slot: member.channel_slot, title: member.channel_title, color: member.channel_color, inverted: tintInvertedOf(member, member.inverted === 1) })) // UI-27: the chip follows the tint polarity
  )
  const showAllLayers = showAllLayerRegions(imageSetId !== null, pagerList)
  // ONE shared active-channel state: choosing a channel (pager, Inspector chip, a region click on another layer) lands here.
  // Combined view: the engaged layer changes and the view stays combined. Single-layer view: exactly like selecting that
  // layer's row — the open layer switches.
  const engageLayer = (id: string): void => {
    if (id === quantImageId) return
    if (imageSetId) composite.focusChannel(id)
    else requestNavigateToImage({ imageId: id })
  }
  const quant = useQuantificationRegions(quantImageId, {
    layerImageIds: showAllLayers ? pagerList.map((channel) => channel.id) : [],
    onEngageLayer: engageLayer
  })
  // Prompt 301 (DC-5): the regions' full-resolution detector-clipped pixels (the table's warning glyph and its Copy table column), only while Quantify is on
  const quantDetectorClipped = useRegionDetectorClipped(anno.activeTool === 'quantify' ? quantImageId : null, quant.results)

  // Prompt 195 (KB-2, user 2026-12-09): Alt+1 brings up Quantify on the open image and makes the Region tool ready to draw. Anywhere in the
  // main window (a text field too: Alt+1 types nothing), but not while a modal is open. Pressed again it stays on and re-arms the tool; it never
  // turns off. The button's own calls, except that the Region tool is armed with the last Region shape (the picker's memory), not Rectangle.
  // In a review package it does what the button does there (Explore measurement). The ref keeps the latest state for the window listener.
  const quantifyKeyRef = useRef<(() => void) | null>(null)
  const quantifyOffRef = useRef<(() => void) | null>(null)
  useEffect(() => {
    // Prompt 201 (TU-16): a tutorial step decides whether Alt+1 / Alt+2 pass (tutorialAllowsQuantKeys, checked in the key handler below)
    quantifyOffRef.current = (): void => {
      if (anno.activeTool === 'quantify') anno.setActiveTool(null)
    }
    quantifyKeyRef.current = (): void => {
      if (document.querySelector('[aria-modal="true"]') || isOrientationConfirmOpen()) return
      if (quantImageId === null) {
        showToast('Open an image first: Alt+1 starts Quantify on it')
        return
      }
      setActiveTab('uploadAndLabel') // Prompt 317: also leaves the welcome page
      if (anno.activeTool !== 'quantify') {
        quant.setDrawRole('signal') // the button's own defaults when Quantify turns on: Signal ...
        anno.setActiveTool('quantify')
      }
      quant.setDrawShapeTool(getPickerMemory().quantShape) // ... and the last Region shape, armed
    }
  })
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.code !== 'Digit1') return
      e.preventDefault() // never the menu bar, never a typed character
      if (!e.repeat && tutorialAllowsQuantKeys()) quantifyKeyRef.current?.()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])
  // Prompt 201 (TU-16): a tutorial step turns Quantify on (once its image is open, as Alt+1 does) or off. Turning it on counts for the step's done rule.
  const quantImageIdRef = useRef(quantImageId)
  useEffect(() => {
    quantImageIdRef.current = quantImageId
  })
  useEffect(() => {
    const run = (): void => {
      const request = takeTutorialQuantifyRequest(quantImageIdRef.current !== null)
      if (request?.on) quantifyKeyRef.current?.()
      else if (request) quantifyOffRef.current?.()
    }
    run()
    return subscribeTutorialQuantify(run)
  }, [quantImageId])
  useEffect(() => {
    if (anno.activeTool === 'quantify') noteTutorialQuantOn()
  }, [anno.activeTool])
  // Prompt 168 (RP-13): in a review package the absorbance / loading-control chips show the EXPLORED choice (the stored one otherwise)
  useExploreQuantVersion()
  const quantInvertedShown = (member: { id: string; quant_inverted: number }): boolean => exploredQuantInvertedOf(member.id) ?? member.quant_inverted === 1
  const isControlShown = (member: { id: string; image_set_id: string | null; quant_is_control: number }): boolean => {
    const explored = member.image_set_id ? exploredControlOf(member.image_set_id) : undefined
    return explored ? explored.controlId === member.id : member.quant_is_control === 1
  }
  const singleLayerSiblings = !imageSetId && memberSetId !== null ? anno.channelMembers.filter((member) => member.channel_slot !== null) : []
  const quantChannels: QuantChannelInfo[] = imageSetId || singleLayerSiblings.some((member) => member.id === openImage.imageId)
    ? (imageSetId ? composite.members : singleLayerSiblings)
        .filter((member) => member.channel_slot !== null)
        .map((member) => ({ id: member.id, label: formatChannelLabel(member), quantInverted: quantInvertedShown(member), isSetMember: true, isControl: isControlShown(member), isFloat: member.pixel_format === 'float' }))
    : openImage.image
      ? [{
          id: openImage.image.id,
          label: openImage.image.image_set_id !== null ? formatChannelLabel(openImage.image) : 'Channel',
          quantInverted: quantInvertedShown(openImage.image),
          isSetMember: openImage.image.image_set_id !== null,
          isControl: isControlShown(openImage.image),
          isFloat: openImage.image.pixel_format === 'float'
        }]
      : []
  // Prompt 168: the set's channel rows; their absorbance / loading-control flags are the stored (author's) ones (Explore display only overrides display fields)
  const storedChannelRows = useMemo<ImageRow[]>(
    () => (imageSetId ? composite.members : memberSetId !== null ? anno.channelMembers : openImage.authorImage ? [openImage.authorImage] : []),
    [imageSetId, composite.members, memberSetId, anno.channelMembers, openImage.authorImage]
  )
  const handleToggleQuantInverted = useCallback((imageId: string, next: boolean) => {
    if (viewOnly) {
      const stored = storedChannelRows.find((m) => m.id === imageId) ?? (openImage.authorImage?.id === imageId ? openImage.authorImage : null)
      if (stored) exploreQuantInverted(imageId, stored.quant_inverted === 1, next) // RP-13: in memory only
      return
    }
    // 'images' refreshes the checkbox itself (openImage.image); 'quantification_regions' is what
    // useQuantificationRegions actually subscribes to (its own TABLE_NAME) — without this second
    // notify, the results table keeps showing pre-invert numbers until some unrelated
    // quantification action happens to trigger a refresh (R2-PANELS Task 1).
    void runMutation(() => window.api.images.setQuantInverted(imageId, next)).then(() => {
      notifyDataChanged('images')
      notifyDataChanged('quantification_regions')
    })
  }, [viewOnly, storedChannelRows, openImage.authorImage])

  // rev 194, §8.9.12 — one loading control per set. The toast comes from the write's own result, and both
  // tables are notified: 'images' refreshes the checkbox / channel chips, 'quantification_regions' is what
  // useQuantificationRegions subscribes to, so Control value / Normalised recompute straight away.
  const handleToggleQuantControl = (imageId: string, next: boolean): void => {
    if (viewOnly) {
      const stored = storedChannelRows.find((m) => m.id === imageId)
      if (!stored?.image_set_id) return showToast('Only a channel of an image set can be the loading control.', 'error')
      const authorControl = storedChannelRows.find((m) => m.image_set_id === stored.image_set_id && m.quant_is_control === 1)?.id ?? null
      const current = exploredControlOf(stored.image_set_id)?.controlId ?? authorControl
      exploreQuantControl(stored.image_set_id, authorControl, next ? imageId : current === imageId ? null : current) // RP-13: in memory only
      return
    }
    void runMutation(() => window.api.images.setQuantControl(imageId, next)).then((result) => {
      notifyDataChanged('images')
      notifyDataChanged('quantification_regions')
      if (!result.ok) showToast(result.error, 'error')
      else if (next && result.changed) {
        const slot = quantChannels.find((channel) => channel.id === imageId)?.label.split(':')[0] ?? 'this channel'
        showToast(`Loading control is now ${slot}`)
      }
    })
  }

  // R4-PANELS Task 2 — bulk delete for a >1 row selection, one deleteMany/one undo step. Calls
  // window.api.quantification.deleteMany directly (R4-DATA's pinned contract) rather than through
  // useQuantificationRegions.ts, which doesn't expose it yet — same "call the pinned contract
  // directly, expect the hook to catch up" convention this batch has used since the first wave.
  // Explicitly clears the selection afterward rather than relying on it emptying out indirectly
  // once the deleted ids drop out of a refreshed `results` — leaves no stale ids sitting in the
  // hook's own selectedIds Set in the meantime. Plain function, not useCallback, matching this
  // file's own convention for every other quant.* prop handler below (e.g. onDeleteRegion) — none
  // of them are memoized either, so this doesn't introduce a new pattern.
  const handleDeleteManyRegions = (ids: string[]): void => {
    if (viewOnly) {
      void quant.deleteMany(ids) // RP-13: the explored set
      quant.select(null)
      return
    }
    void runMutation(() => window.api.quantification.deleteMany(ids)).then(() => {
      notifyDataChanged('quantification_regions')
      quant.select(null)
    })
  }

  // §8.2.1: Ctrl/Cmd+O expands and focuses the docked Import strip.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      if (activeTab !== 'uploadAndLabel' || homeOpen) return
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') {
        e.preventDefault()
        requestAnimationFrame(() => navigatorRef.current?.focusImport())
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [activeTab, homeOpen])

  // While a set is open, the canvas shows the composite (already tone-mapped per member through the display transfer at native depth,
  // §8.7) rather than the starred member's own solo display; a lone image brings its native-depth buffer and the canvas applies the transfer itself (Prompt 133).
  const canvasDisplayUrl = imageSetId ? composite.compositeDataUrl : null
  const hasOpenImage = openImage.image !== null && (imageSetId ? canvasDisplayUrl !== null : openImage.native !== null)
  // What the canvas actually shows: it holds the previous picture until the next one is decoded
  // (no blank frame / placeholder flash between images, sets and layers).
  const presentedCanvas = usePresentedCanvas({
    imageId: openImage.imageId,
    image: openImage.image,
    displayDataUrl: canvasDisplayUrl,
    native: openImage.native,
    composite: imageSetId !== null,
    display: openImage.display
  })
  const emptyView = emptyCanvasView({ hasImage: presentedCanvas !== null, viewOnly }) // Prompt 189 (WM-4: always the map in a library)
  // Prompt 256 (RS-2): a lone image whose stored original is missing shows `Stored file missing` in the canvas place (not the previous picture, not the map)
  const storedMissingImage = !imageSetId && openImage.storedMissing && openImage.image ? openImage.image : null

  // §8.4.4 — the ONE MW-mark hook, shared by the canvas (marks, selection, drags) and the right-
  // strip MW-marker section. Bound to the image the canvas is actually showing. No channel selection
  // shows merged crop regions from every channel; supplying those crop owners lets useMwMarks combine
  // the linked per-channel mark rows and keep every visible-channel attachment. The strip additionally
  // needs EVERY channel of the set (marks + crops), hence `allChannelImageIds`.
  const presentedImageId = presentedCanvas?.imageId ?? null
  const markVisibleImageIds = useMemo(() => {
    const ids = [...new Set(anno.annotations.map((annotation) => annotation.image_id))]
    return ids.length > 0 ? ids : presentedImageId ? [presentedImageId] : []
  }, [anno.annotations, presentedImageId])
  const allChannelImageIds = useMemo(
    () => anno.channelMembers.filter((member) => member.channel_slot !== null).map((member) => member.id),
    [anno.channelMembers]
  )
  const mw = useMwMarks(presentedImageId, markVisibleImageIds, allChannelImageIds)
  const mwMarkerSection =
    mw.selectedIds.size > 0 ? <MwMarkerSection mw={mw} image={openImage.image} channelMembers={anno.channelMembers} /> : null
  const visibleTabStyle = { flex: 1, minHeight: 0, display: 'flex' }

  useEffect(() => {
    let cancelled = false
    const refresh = async (): Promise<void> => {
      const [settings, items] = await Promise.all([window.api.fileNav.readSettings(), window.api.filesystem.list()])
      if (cancelled) return
      setLastOpenedImageId(settings.lastOpenedImageId?.[libraryPath] ?? null)
      setLiveImageIds(new Set(items.filter((item) => item.type === 'image').map((item) => item.id)))
    }
    void refresh()
    const unsubscribe = subscribeDataChanged('filesystem_items', () => void refresh())
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [libraryPath])

  useEffect(() => {
    if (!openImage.image) return
    const imageId = openImage.image.id
    setLastOpenedImageId(imageId)
    void window.api.fileNav.readSettings().then((settings) => {
      const next = withLastOpenedImage(settings, libraryPath, imageId)
      return window.api.fileNav.writeSettings({ lastOpenedImageId: next.lastOpenedImageId })
    })
  }, [libraryPath, openImage.image])

  // Prompt 317 (WP-1, WP-2): what the welcome page's buttons do - the app's existing actions, each going to its place
  const welcomeActions: WelcomeActions = {
    onStartTutorial: openTutorial, // the tour picker, as the `?` button
    onImport: () => {
      setActiveTab('uploadAndLabel')
      setIsImportStripCollapsed(false)
      void window.api.fileNav.browseNative(undefined).then((result) => {
        if (!result.canceled && result.paths.length > 0) void handleImport(result.paths, getUploadTargetFolderId())
      })
    },
    onNewFigure: () => {
      setActiveTab('myFigures')
      requestNewFigure()
    },
    onOpenGallery: () => setActiveTab('gallery'),
    onSearch: () => setIsSearchOpen(true),
    onOpenSharedFile: () => {
      // the library chooser's `Open shared file` with a library open: pick a share, then `Add <name> to this library?`
      if (refuseDuringTutorial()) return
      if (viewOnly) {
        showToast(SHARE_VIEW_ONLY_TEXT)
        return
      }
      void window.api.share.pickToAdd().then((picked) => {
        if (picked) void window.api.share.requestAdd(picked)
      })
    },
    onConnectAi: () => {
      showSettingsPage('ai')
      setIsSettingsOpen(true)
    }
  }

  return (
    <div className="bs-app">
      <UpgradeNotice />
      <ReviewPackageBar />
      <LibrarySplitBanner />
      <LibraryOpenElsewhereBanner />
      <LibraryPausedOverlay activeTab={homeOpen ? 'home' : activeTab} />
      <TopBar
        activeTab={activeTab}
        onTabChange={setActiveTab}
        homeOpen={homeOpen}
        onHome={() => { if (tutorialSession() === null) setHomeOpen(true) }}
        onHelp={openTutorial}
        onTrash={() => setIsTrashOpen(true)}
        onCite={() => setIsCiteOpen(true)}
        onSearch={() => setIsSearchOpen(true)}
        onSettings={() => setIsSettingsOpen(true)}
        isClipboardOpen={isClipboardOpen}
        onToggleClipboard={() => setIsClipboardOpen((open) => !open)}
        libraryName={libraryName}
        onOpenLibraryChooser={onOpenLibraryChooser}
      />
      {/* Prompt 317 (HM-1, WP): the welcome page in place of the tab content; the tabs stay mounted underneath (an open image, figure or Gallery search is kept) */}
      {homeOpen && (
        <div style={visibleTabStyle}>
          <WelcomePage viewOnly={viewOnly} actions={welcomeActions} />
        </div>
      )}
      <div style={!homeOpen && activeTab === 'uploadAndLabel' ? visibleTabStyle : { display: 'none' }}>
        <ThreePaneLayout
          navigator={
            <UploadAndLabelNavigator
              ref={navigatorRef}
              nav={fileNavigator}
              onImport={handleImport}
              onImportFolder={handleFolderImport}
              lastOutcome={lastOutcome}
              onOpenResolutionModal={(id, name) => setResolutionModalTarget({ id, name })}
              activeImageSetComposite={imageSetId ? { setId: imageSetId, dataUrl: composite.compositeDataUrl } : null}
              stripHeight={importStripHeight}
              onStripHeightChange={setImportStripHeight}
              collapsed={isImportStripCollapsed}
              onCollapsedChange={setIsImportStripCollapsed}
            />
          }
          canvas={
            <div className="bs-canvas-area">
              <div
                className={`bs-canvas-dropzone${isCanvasFileDragOver ? ' bs-canvas-dropzone--active' : ''}${
                  presentedCanvas ? '' : ' bs-placeholder-pane'
                }`}
                onDragOver={(e) => {
                  if (!isOsFileDrag(e)) return
                  e.preventDefault()
                  setIsCanvasFileDragOver(true)
                }}
                onDragLeave={() => setIsCanvasFileDragOver(false)}
                onDrop={(e) => {
                  if (!isOsFileDrag(e)) return
                  e.preventDefault()
                  setIsCanvasFileDragOver(false)
                  void handleImport(pathsFromDrop(e), getUploadTargetFolderId())
                }}
              >
                {storedMissingImage && <StoredFileMissing key={storedMissingImage.id} imageId={storedMissingImage.id} imageName={storedMissingImage.original_filename} viewOnly={viewOnly} />}
                {presentedCanvas && !storedMissingImage && (
                  <ImageCanvas
                    key={presentedCanvas.imageId}
                    image={presentedCanvas.image}
                    native={presentedCanvas.native}
                    display={presentedCanvas.display}
                    showClipping={showClipping}
                    stats={presentedCanvas.composite ? null : openImage.stats}
                    setClipLegend={presentedCanvas.composite ? composite.clipLegend : null}
                    dragging={openImage.gesturing || composite.gesturing}
                    liveSource={presentedCanvas.composite ? composite.liveSource : null}
                    displayDataUrl={presentedCanvas.displayDataUrl}
                    preloaded={presentedCanvas.decoded}
                    anno={anno}
                    quant={quant}
                    mw={mw}
                    quantImageId={quantImageId}
                    quantLayerView={showAllLayers ? { layers: pagerList, engagedId: quantImageId } : null}
                    useAsControl={
                      openImage.image && showUseAsControl({ isSetMember: openImage.image.image_set_id !== null, combined: imageSetId !== null })
                        ? {
                            on: openImage.image.quant_is_control === 1,
                            label: openImage.image.channel_slot ?? 'this channel',
                            onToggle: () => handleToggleQuantControl(openImage.image!.id, openImage.image!.quant_is_control !== 1)
                          }
                        : null
                    }
                  />
                )}
                {/* Prompt 189 (WM-1), 197 (WM-3, WM-4): no image open in a library - the workflow map (it cannot be hidden); a review package keeps the plain message. */}
                {!presentedCanvas && !storedMissingImage && emptyView === 'map' && (
                  <div style={{ height: '100%', width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 0 }}>
                    <WorkflowMap
                      onStep={(box) => goToWorkflowBox(box, { setActiveTab, expandImportStrip: () => setIsImportStripCollapsed(false) })}
                      onStartTutorial={() => void startTutorial(0, DEFAULT_TUTORIAL_FLOW)} // WM-5: The basics starts at once, no picker
                      onImport={() => {
                        void window.api.fileNav.browseNative(undefined).then((result) => {
                          if (!result.canceled && result.paths.length > 0) void handleImport(result.paths, getUploadTargetFolderId())
                        })
                      }}
                    />
                  </div>
                )}
                {!presentedCanvas && !storedMissingImage && emptyView === 'plain' && (
                  <div
                    style={{
                      height: '100%',
                      width: '100%',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: 'var(--bs-fg-muted)',
                      fontSize: 'var(--bs-control-font-size)'
                    }}
                  >
                    <div>Select an image on the left or import one.</div>
                    {/* UI-19 (Prompt 172): the empty centre acts - the same OS open dialog as the Import strip's Browse (section 8.2.1). Prompt 174 (RP-14): not in a review package */}
                    {!viewOnly && (
                      <button
                        type="button"
                        className="bs-btn bs-btn--primary bs-empty-action"
                        onClick={() => {
                          void window.api.fileNav.browseNative(undefined).then((result) => {
                            if (!result.canceled && result.paths.length > 0) void handleImport(result.paths, getUploadTargetFolderId())
                          })
                        }}
                      >
                        Import images
                      </button>
                    )}
                    {lastOpenedImageId !== null && liveImageIds.has(lastOpenedImageId) && (
                      <a
                        href="#"
                        onClick={(event) => {
                          event.preventDefault()
                          setOpenImageId(lastOpenedImageId)
                        }}
                      >
                        Open last opened image
                      </a>
                    )}
                  </div>
                )}
              </div>
              {/* §8.9.7 rev 169 — the results strip. Only visible while the mode is active;
                  re-entering repopulates from storage (quant.results), so nothing here is
                  actually discarded on hide. Height is user-resizable and does NOT vary with row
                  count (R3-PANELS Task 1b) — CollapsibleResizablePane is App.tsx's own documented
                  "one generic collapse/resize mechanism," reused here with side="bottom" rather
                  than a second hand-rolled resizer; QuantificationTable.css's own rows scroll
                  inside whatever height this pane is given. */}
              {/* §8.9.6 rev 201 — the strip OVERLAYS the bottom of the canvas (absolute, outside the layout flow), so
                  entering or leaving Quantify mode never changes the canvas viewport: the image does not move, resize
                  or re-zoom. */}
              {hasOpenImage && anno.activeTool === 'quantify' && (
                <div className="bs-quant-strip-overlay">
                <CollapsibleResizablePane side="bottom" initialWidth={220} minWidth={120} maxWidth={480} label="Results" paneClassName="bs-pane--quant-strip">
                  <QuantificationTable
                    results={quant.results}
                    sourceNote={openImage.image ? sourceNoteText({ mimeType: openImage.image.mime_type, originalFileName: openImage.image.original_filename }) : null}
                    selectedIds={quant.selectedIds}
                    onSelectRegion={quant.select}
                    onSelectRange={quant.selectMany}
                    onDeleteRegion={(id) => void quant.deleteRegion(id)}
                    onDeleteMany={handleDeleteManyRegions}
                    onRequestDelete={quant.requestDelete}
                    onReorder={(ids) => void quant.reorder(ids)}
                    onCopyRegions={(ids) => quant.copySelected(ids)}
                    explore={quant.exploring ? { authorResults: quant.authorResults, editedIds: quant.editedIds } : undefined}
                    detectorClipped={quantDetectorClipped}
                    imageId={quantImageId}
                    headerExtra={
                      showPager(pagerList) ? <QuantChannelPager channels={pagerList} activeId={quantImageId} onSelect={engageLayer} /> : undefined
                    }
                  />
                </CollapsibleResizablePane>
                </div>
              )}
            </div>
          }
          inspector={
            <div className="bs-inspector-stack" data-tutorial="inspector">
              {anno.activeTool === 'quantify' ? (
                <QuantificationInspector
                  channels={quantChannels}
                  selectedChannelId={quantImageId}
                  onSelectChannel={engageLayer}
                  onToggleQuantInverted={handleToggleQuantInverted}
                  onToggleQuantControl={handleToggleQuantControl}
                  regions={quant.regions}
                  results={quant.results}
                  selectedIds={quant.selectedIds}
                  onSelectRegion={quant.select}
                  imageId={quantImageId}
                  draftGeometry={quant.draftGeometry}
                  exploreQuantInverted={viewOnly && quantImageId ? (quantChannels.find((c) => c.id === quantImageId)?.quantInverted ?? null) : null}
                  authorResultsForExport={quant.exploring ? quant.authorResults : null}
                />
              ) : imageSetId ? (
                <ChannelsPanel composite={composite} showClipping={showClipping} onShowClipping={setShowClipping} cropToolActive={anno.activeTool === 'twoLineRect' || anno.activeTool === 'lineCrop' || anno.activeTool === 'rectangle'} showCropSection={anno.annotations.length > 0 || anno.selectedId !== null || anno.orphanedRegions.length > 0} cropContent={<CropCard anno={anno} image={openImage.image} />} mwMarkerContent={mwMarkerSection} />
              ) : !hasOpenImage ? (
                // UI-15 (Prompt 172): with no image open, one muted line instead of disabled rotate / flip / Reset controls
                <div className="bs-adjustments">
                  <div className="bs-adjustments-heading">Adjustments</div>
                  <p className="bs-adjustments-empty">Open an image to adjust it.</p>
                </div>
              ) : (
                <AdjustmentsPanel
                  image={openImage.image}
                  display={openImage.display}
                  stats={openImage.stats}
                  imageId={openImage.imageId}
                  disabled={!hasOpenImage}
                  onDisplayChange={openImage.setDisplay}
                  onGestureBegin={openImage.beginGesture}
                  onGestureEnd={openImage.endGesture}
                  onToggleInvert={openImage.toggleInvert}
                  onApplyRange={openImage.applyRange}
                  onReset={openImage.resetDisplay}
                  showClipping={showClipping}
                  onShowClipping={setShowClipping}
                  canTint={openImage.native !== null}
                  authorImage={openImage.authorImage}
                  native={openImage.native}
                />
              )}
              {!imageSetId && anno.activeTool !== 'quantify' && (
                <>
                  {mwMarkerSection}
                  <CropCard anno={anno} image={openImage.image} />
                </>
              )}
              {/* §8.2.5 (Prompt 120) — instrument acquisition details; renders nothing for an image that did not come from an acquisition. */}
              {hasOpenImage && openImage.imageId && anno.activeTool !== 'quantify' && <AcquisitionSection imageId={openImage.imageId} />}
              {/* Prompt 274 (SH-6): `Shared from <library> on <date>` for an image (or image set) added from a share; nothing otherwise */}
              {hasOpenImage && openImage.imageId && <SharedFromLine itemId={imageSetId ?? openImage.imageId} />}
              {/* Prompt 302 (DU-3): `Copy of "<original name>"` for a lone image made by Duplicate image / Import as a copy (a copy is never a set member) */}
              {hasOpenImage && openImage.imageId && !imageSetId && <CopyOfLine imageId={openImage.imageId} />}
              {/* §8.3.4.1 — image-level Copy all edits / Paste all edits, for the open image or set. */}
              {hasOpenImage && openImage.imageId && !viewOnly && (
                <TransferEditsSection
                  target={imageSetId ? { kind: 'set', id: imageSetId } : { kind: 'image', id: openImage.imageId }}
                  replaceImageId={replaceTarget.imageId}
                  replaceRefusal={replaceTarget.refusal}
                  hidden={anno.activeTool === 'quantify'}
                />
              )}
            </div>
          }
        />
      </div>
      <div style={!homeOpen && activeTab === 'myFigures' ? visibleTabStyle : { display: 'none' }}>
        <MyFiguresView libraryPath={libraryPath} />
      </div>
      <div style={!homeOpen && activeTab === 'gallery' ? visibleTabStyle : { display: 'none' }}>
        <GalleryView active={!homeOpen && activeTab === 'gallery'} />
      </div>
      {openedFromWindows.files.length > 0 && (
        <OpenFilesQuestionModal
          files={openedFromWindows.files}
          libraryName={libraryName}
          onCancel={openedFromWindows.dismiss}
          onImport={() => {
            const files = openedFromWindows.files
            openedFromWindows.dismiss()
            setActiveTab('uploadAndLabel')
            void handleImport(files, getUploadTargetFolderId()) // the ordinary import: duplicates, formats, instrument routing, zips
          }}
        />
      )}
      {duplicateState && (
        <DuplicateResolutionModal
          duplicates={duplicateState.duplicates}
          totalSelected={duplicateState.duplicates.length + duplicateState.readyResults.length}
          onSkip={(copies) => void resolveDuplicates('skip', copies)}
          onImportAll={(copies) => void resolveDuplicates('importAll', copies)}
          onCancel={() => void resolveDuplicates('cancel')}
        />
      )}
      {acquisitionState && acquisitionState.queue[0] && (
        <AcquisitionPreviewModal
          key={acquisitionState.queue[0].preview.sourcePath}
          preview={acquisitionState.queue[0].preview}
          busy={acquisitionState.busy}
          onImport={(choices) => void confirmAcquisition(choices)}
          onCancel={cancelAcquisition}
        />
      )}
      {resolutionModalTarget && (
        <ResolutionModal
          imageId={resolutionModalTarget.id}
          imageName={resolutionModalTarget.name}
          onClose={() => setResolutionModalTarget(null)}
        />
      )}
      <TrashModal isOpen={isTrashOpen} onClose={() => setIsTrashOpen(false)} />
      <CiteModal isOpen={isCiteOpen} onClose={() => setIsCiteOpen(false)} />
      <SettingsModal isOpen={isSettingsOpen} onClose={() => setIsSettingsOpen(false)} />
      <VerifyPassportHost />
      {/* Prompt 236 (IR-2): the `Re-draw and compare` window of an open review package (started from the review pill or Finish ▾) */}
      <RedrawCompareHost />
      <ShareHost />
      <ShareAddHost />
      {tutorialStartStep !== null && (
        <TutorialStartModal
          step={tutorialStartStep}
          flow={tutorialStart!.flow}
          restarting={tutorial !== null}
          onCancel={closeTutorialStartRequest}
          onStart={(flow, allTours) => void (tutorial !== null ? switchTutorialTour(flow, tutorialStartStep, allTours) : startTutorial(tutorialStartStep, flow, allTours))}
        />
      )}
      {tutorial && (
        <TutorialOverlay
          key={`${tutorial.panelId}:${tutorial.flow ?? ''}:${tutorialRun}`}
          session={tutorial}
          onExit={() => void switchLibraryInPlace('Opening your library…', async () => {
            await window.api.tutorial.exit()
            return null
          })}
          onChooseTour={() => requestTutorialStart(0, tutorial.flow ?? DEFAULT_TUTORIAL_FLOW)}
          onStartTour={(flow) => void switchTutorialTour(flow)}
          onNextTour={() => void nextTutorialTour()}
        />
      )}
      <ClipboardWindow isOpen={isClipboardOpen} />
      <LibrarySearchOverlay isOpen={isSearchOpen} onClose={() => setIsSearchOpen(false)} />
      <FigureChooserDialog />
      <SendChartDialog />
      <ToastHost />
      <ContextMenu />
    </div>
  )
}

export default App
