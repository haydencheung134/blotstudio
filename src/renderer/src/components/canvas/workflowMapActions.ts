import type { WorkflowBox } from '../../../../shared/workflowMap'
import type { ModuleTab } from '../TopBar'
import { requestNavigateToFigure } from '../../state/navigateToFigure'
import { showToast } from '../../state/toast'

// Prompt 189 (WM-1), rebuilt by Prompt 197 (WM-3): where each box of the map goes. It only moves focus and tab; it never changes a library.
export interface WorkflowActionDeps {
  setActiveTab: (tab: ModuleTab) => void
  expandImportStrip: () => void
}

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'

// focus the first control inside an existing zone (the zones are the tutorial's own markers; none is added for the map)
// A zone can appear a moment later (a figure opened from the map takes time to load), so it is looked for again for a few seconds.
function focusZone(marker: string, attempts = 60): void {
  window.requestAnimationFrame(() => {
    const zone = document.querySelector<HTMLElement>(`[data-tutorial="${marker}"]`)
    if (!zone) {
      if (attempts > 0) window.setTimeout(() => focusZone(marker, attempts - 1), 100)
      return
    }
    zone.scrollIntoView({ block: 'nearest' })
    ;(zone.matches(FOCUSABLE) ? zone : zone.querySelector<HTMLElement>(FOCUSABLE))?.focus()
  })
}

// WM-5 (Rev 298): `Review` in My Figures focuses `Finish ▾` (the `export-figure` zone, which holds the Finish menu with `Create review package`).
// With no figure open it opens the most recently modified figure first; with no figure in the library it says so in a toast.
function openReview(deps: WorkflowActionDeps): void {
  const figureOpen = document.querySelector('[data-tutorial="export-figure"]') !== null
  deps.setActiveTab('myFigures')
  if (figureOpen) {
    focusZone('export-figure')
    return
  }
  void window.api.filesystem.list().then((items) => {
    const figures = items.filter((item) => item.type === 'figurePanel' && item.is_archived === 0)
    if (figures.length === 0) {
      showToast('Make a figure first: Review starts from Finish')
      return
    }
    const newest = figures.reduce((a, b) => (b.last_edited_at > a.last_edited_at ? b : a))
    requestNavigateToFigure({ panelId: newest.id, name: newest.name, isTemplate: false })
    focusZone('export-figure')
  })
}

export function goToWorkflowBox(box: WorkflowBox, deps: WorkflowActionDeps): void {
  switch (box.destination) {
    case 'importAndLabel':
      deps.setActiveTab('uploadAndLabel')
      deps.expandImportStrip()
      focusZone('import-strip')
      return
    case 'myFigures':
      deps.setActiveTab('myFigures')
      return
    case 'gallery':
      deps.setActiveTab('gallery')
      return
    case 'review':
      openReview(deps)
      return
    default:
      box.destination satisfies never
  }
}
