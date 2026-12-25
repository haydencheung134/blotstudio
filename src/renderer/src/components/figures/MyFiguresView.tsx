import { useCallback, useEffect, useState } from 'react'
import CollapsibleResizablePane from '../common/CollapsibleResizablePane'
import PanelList from './PanelList'
import CropBrowser from './CropBrowser'
import NewPanelForm, { type NewPanelFormMode } from './NewPanelForm'
import PanelSourcePicker from './PanelSourcePicker'
import { FigureGridErrorBoundary } from './FigureGridErrorBoundary'
import FigureGridCanvas from './FigureGridCanvas'
import FigureDetailsStrip from './FigureDetailsStrip'
import { subscribeNavigateToFigure } from '../../state/navigateToFigure'
import { subscribeNewFigureRequest } from '../../state/newFigureRequest'
import { subscribeAssembleLanding } from '../../state/welcomePages'
import { TrendShapesBridgeProvider } from './TrendShapesBridge'
import { useFigurePanel } from './useFigurePanel'
import { usePanelList } from './usePanelList'
import { withLastOpenedFigure } from '../../../../shared/appSettingsTypes'
import { useViewOnly } from '../../state/viewOnly'
import { tutorialSession } from '../../state/tutorial'
import { FIGURE_LIST_PANE_DEFAULT_WIDTH } from '../filesystem/treeColumnLayout'
import AssembleLanding from './AssembleLanding'
import '../common/EmptyStateAction.css'
import './MyFiguresView.css'

type CreationFlow =
  | { stage: 'none' }
  | { stage: 'picking'; kind: 'basedOnPrevious' | 'fromTemplate' }
  | { stage: 'form'; mode: NewPanelFormMode }

// §10.0's four-region layout: panel list | crop browser | formatting-toolbar-shaped placeholder +
// scrollable grid canvas. Both left panes independently collapsible via the same
// CollapsibleResizablePane ThreePaneLayout already uses — this view builds its own composition
// rather than reusing ThreePaneLayout itself, since that component is fixed to exactly three named
// slots (navigator/canvas/inspector) and has no inspector-equivalent region here.
function MyFiguresView({ libraryPath }: { libraryPath: string }): JSX.Element {
  const [openPanelId, setOpenPanelId] = useState<string | null>(null)
  const [openPanelName, setOpenPanelName] = useState<string | null>(null)
  const [lastOpenedFigureId, setLastOpenedFigureId] = useState<string | null>(null)
  const [flow, setFlow] = useState<CreationFlow>({ stage: 'none' })
  // The list the user is looking at owns its own Figures/Templates mode; it reports it here
  // (listForCandidates below is a separate, always-'figures' instance, so it can't be used).
  const [panelListMode, setPanelListMode] = useState<'figures' | 'templates'>('figures')
  // §10.4 — lifted out of CropBrowser so FigureGridCanvas can read which crop is currently
  // selected to drive click-to-insert.
  const [selectedCropId, setSelectedCropId] = useState<string | null>(null)
  // 2026-08-26 feedback — separate from selectedCropId (which means "armed for insertion", §10.4):
  // this is purely "the crop browser should point at this card" because the user clicked a cell
  // that already holds it, with no insertion-mode side effect.
  const [highlightedCropId, setHighlightedCropId] = useState<string | null>(null)

  // A second, unfiltered instance purely to resolve source candidates for the picker/right-click
  // clone actions (regardless of which mode — Figures/Templates — the visible list is currently
  // showing) and this list's own current parent-folder-scoping for where a new panel lands.
  const listForCandidates = usePanelList()
  const panel = useFigurePanel(openPanelId)

  const nonTemplatePanels = listForCandidates.allItems.filter((i) => i.type === 'figurePanel').map((i) => ({ id: i.id, name: i.name }))
  const templatePanels = listForCandidates.allItems.filter((i) => i.type === 'figurePanelTemplate').map((i) => ({ id: i.id, name: i.name }))

  useEffect(() => {
    let cancelled = false
    void window.api.fileNav.readSettings().then((settings) => {
      if (!cancelled) setLastOpenedFigureId(settings.lastOpenedFigureId?.[libraryPath] ?? null)
    })
    return () => {
      cancelled = true
    }
  }, [libraryPath])

  const openPanel = useCallback((id: string, name: string): void => {
    setOpenPanelId(id)
    setOpenPanelName(name)
    setFlow({ stage: 'none' })
    setLastOpenedFigureId(id)
    void window.api.fileNav.readSettings().then((settings) => {
      const next = withLastOpenedFigure(settings, libraryPath, id)
      return window.api.fileNav.writeSettings({ lastOpenedFigureId: next.lastOpenedFigureId })
    })
  }, [libraryPath])

  // §7.1.10 — a global-search result for a figure/template: open it (App has switched the tab).
  useEffect(() => subscribeNavigateToFigure(({ panelId, name }) => openPanel(panelId, name)), [openPanel])
  // Prompt 317 (WP-2): the welcome page's `New figure` - the same blank-figure form as the landing's `New figure` (a figure, not a template)
  const viewOnlyNow = useViewOnly()
  useEffect(() => subscribeNewFigureRequest(() => { if (!viewOnlyNow) setFlow({ stage: 'form', mode: { kind: 'blank', asTemplate: false } }) }), [viewOnlyNow])
  // Prompt 322 (WN-4): page 2 of the pager = Assemble with no figure open (the landing page); the figure stays in the library and `Open last opened figure` brings it back.
  // App refuses the request during a tutorial before switching the tab; the same check here keeps a tour's open figure.
  useEffect(() => subscribeAssembleLanding(() => {
    if (tutorialSession() !== null) return
    setOpenPanelId(null)
    setOpenPanelName(null)
    setFlow({ stage: 'none' })
  }), [])

  const startFromSource =(source: { id: string; name: string }, asTemplate: boolean, stripImages: boolean): void => {
    setFlow({ stage: 'form', mode: { kind: 'fromSource', sourceId: source.id, sourceName: source.name, asTemplate, stripImages } })
  }

  const isTemplatesMode = panelListMode === 'templates'
  const viewOnly = useViewOnly() // a review package: nothing new can be created
  const openItem = openPanelId ? listForCandidates.allItems.find((i) => i.id === openPanelId) : undefined

  const renderCanvasArea = (): JSX.Element => {
    if (flow.stage === 'picking') {
      const candidates = flow.kind === 'basedOnPrevious' ? nonTemplatePanels : templatePanels
      return (
        <PanelSourcePicker
          title={flow.kind === 'basedOnPrevious' ? 'Based on previous figure' : 'From template'}
          candidates={candidates}
          onCancel={() => setFlow({ stage: 'none' })}
          onPick={(source) => startFromSource(source, isTemplatesMode, false)}
        />
      )
    }
    if (flow.stage === 'form') {
      return <NewPanelFormWithDefault mode={flow.mode} parentId={null} onCancel={() => setFlow({ stage: 'none' })} onCreated={openPanel} />
    }
    if (!openPanelId) {
      const lastOpenedPanel = lastOpenedFigureId === null
        ? undefined
        : listForCandidates.allItems.find((item) => item.id === lastOpenedFigureId && (item.type === 'figurePanel' || item.type === 'figurePanelTemplate'))
      return (
        <AssembleLanding
          viewOnly={viewOnly}
          asTemplate={isTemplatesMode}
          onFromTemplate={() => setFlow({ stage: 'picking', kind: 'fromTemplate' })}
          onNewFigure={() => setFlow({ stage: 'form', mode: { kind: 'blank', asTemplate: isTemplatesMode } })}
          lastOpened={lastOpenedPanel ? { id: lastOpenedPanel.id, name: lastOpenedPanel.name } : undefined}
          onOpenLast={() => { if (lastOpenedPanel) openPanel(lastOpenedPanel.id, lastOpenedPanel.name) }}
        />
      )
    }
    return (
      <FigureGridErrorBoundary resetKey={panel.contents}>
      <FigureGridCanvas
        panel={panel}
        panelName={openPanelName}
        // Read-only display next to the title; the filesystem_items row (bumped by every
        // touchFigureIds mutation) is the authority. usePanelList refreshes on 'filesystem_items'.
        lastEditedAt={listForCandidates.allItems.find((i) => i.id === openPanelId)?.last_edited_at ?? null}
        onRenamed={setOpenPanelName}
        selectedCropAnnotationId={selectedCropId}
        onExitCropInsertion={() => setSelectedCropId(null)}
        onCropCellClicked={setHighlightedCropId}
      />
      </FigureGridErrorBoundary>
    )
  }

  return (
    <TrendShapesBridgeProvider>
      <div className="bs-myfigures">
      <CollapsibleResizablePane side="left" initialWidth={FIGURE_LIST_PANE_DEFAULT_WIDTH} minWidth={160} maxWidth={400} label="figure list" paneClassName="bs-pane--panel-list">
        <PanelList
          openPanelId={openPanelId}
          onOpenPanel={openPanel}
          onModeChange={setPanelListMode}
          onNewBlank={() => setFlow({ stage: 'form', mode: { kind: 'blank', asTemplate: isTemplatesMode } })}
          onNewBasedOnPrevious={() => setFlow({ stage: 'picking', kind: 'basedOnPrevious' })}
          onNewFromTemplate={() => setFlow({ stage: 'picking', kind: 'fromTemplate' })}
          onDuplicate={(source) => startFromSource(source, false, false)}
          onNewTemplateFromPanel={(source) => startFromSource(source, true, true)}
          onDuplicateWithoutImages={(source) => startFromSource(source, false, true)}
        />
      </CollapsibleResizablePane>

      {/* Prompt 174 (RP-14): the crop and Shapes strip is removed in a review package (nothing can be placed in a figure) */}
      {!viewOnly && (
        <CollapsibleResizablePane side="left" initialWidth={220} minWidth={160} maxWidth={400} label="crop browser" paneClassName="bs-pane--crop-browser">
          <CropBrowser selectedId={selectedCropId} onSelect={setSelectedCropId} highlightedId={highlightedCropId} />
        </CollapsibleResizablePane>
      )}

      <div className="bs-pane bs-myfigures-canvas-area">
        {renderCanvasArea()}
      </div>

      {/* §10.0.4 — right-hand Details strip: same pane mechanism as the left panes, expanded by default. FR-10: forced closed while no figure / item is open (the start page); the user's own toggle state is kept. */}
      <CollapsibleResizablePane side="right" initialWidth={260} minWidth={200} maxWidth={420} label="details" paneClassName="bs-pane--details" forceCollapsed={!openPanelId}>
        <FigureDetailsStrip
          panelId={openPanelId}
          savedNotes={panel.contents?.panel.id === openPanelId ? panel.contents.panel.notes : null}
          createdAt={openItem?.created_at ?? null}
          lastEditedAt={openItem?.last_edited_at ?? null}
        />
      </CollapsibleResizablePane>
      </div>
    </TrendShapesBridgeProvider>
  )
}

// Small wrapper purely so NewPanelForm's default title (needing an async IPC round trip) is
// resolved before the form mounts, without making NewPanelForm itself async-aware.
function NewPanelFormWithDefault({
  mode,
  parentId,
  onCancel,
  onCreated
}: {
  mode: NewPanelFormMode
  parentId: string | null
  onCancel: () => void
  onCreated: (id: string, name: string) => void
}): JSX.Element | null {
  const [defaultTitle, setDefaultTitle] = useState<string | null>(null)
  useEffect(() => {
    let cancelled = false
    void window.api.figurePanels.nextUntitledName().then((name) => {
      if (!cancelled) setDefaultTitle(name)
    })
    return () => {
      cancelled = true
    }
  }, [])
  if (defaultTitle === null) return null
  return <NewPanelForm mode={mode} parentId={parentId} defaultTitle={defaultTitle} onCancel={onCancel} onCreated={onCreated} />
}

export default MyFiguresView
