import type { ReactNode } from 'react'
import CollapsibleResizablePane from './common/CollapsibleResizablePane'
import './ThreePaneLayout.css'

interface ThreePaneLayoutProps {
  navigator: ReactNode
  canvas: ReactNode
  inspector: ReactNode
  // Prompt 322 (WN-1): the Inspector (adjustments strip) is collapsed while the welcome page shows and comes back in its previous state
  inspectorHidden?: boolean
}

// §3.2 three-pane pattern: NAVIGATOR | CANVAS | INSPECTOR. Both side panes use the same shared
// collapse/resize mechanism; My Figures will reuse that component for its own navigator panes.
function ThreePaneLayout({ navigator, canvas, inspector, inspectorHidden = false }: ThreePaneLayoutProps): JSX.Element {
  return (
    <div className="bs-three-pane">
      <CollapsibleResizablePane
        side="left"
        initialWidth={300}
        minWidth={180}
        maxWidth={500}
        label="navigator"
        paneClassName="bs-pane--navigator"
      >
        {navigator}
      </CollapsibleResizablePane>

      <div className="bs-pane bs-pane--canvas">{canvas}</div>

      <CollapsibleResizablePane
        side="right"
        initialWidth={230}
        minWidth={180}
        maxWidth={500}
        label="Inspector"
        paneClassName="bs-pane--inspector"
        forceCollapsed={inspectorHidden}
      >
        {inspector}
      </CollapsibleResizablePane>
    </div>
  )
}

export default ThreePaneLayout
