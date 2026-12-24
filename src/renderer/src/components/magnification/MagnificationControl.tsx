import Stepper from '../common/Stepper'
import { ZOOM_MIN, ZOOM_MAX, ZOOM_STEP } from './useMagnification'
import './MagnificationControl.css'

interface MagnificationControlProps {
  zoomLevel: number
  onSetZoomLevel: (v: number) => void
  onResetToFit: () => void
}

// §3.5 [🔍][−][100%][+] — the magnifying-glass reset icon is replaced with a plain "Fit" text
// label (consistent with this app's no-pictographic-icon convention used everywhere else, e.g.
// the file navigator's plain-text Quick Access items instead of 🏠/⭐/🕐). Same layout,
// behaviour, and zoom math either way. Genuinely reusable: no image/canvas-specific knowledge —
// the My Figures grid canvas (later prompt) uses this exact component.
//
// The [−][100%][+] cluster itself is the shared Stepper (§8.6) — also used by AdjustmentsPanel
// and the per-channel preview controls (§8.7). Its own +/- buttons (step=ZOOM_STEP, decimals=0,
// clamped to [ZOOM_MIN, ZOOM_MAX]) already reproduce the old dedicated zoomIn/zoomOut handlers
// exactly via onSetZoomLevel, so this control no longer needs separate onZoomIn/onZoomOut props —
// the Ctrl/Cmd+ +/- keyboard shortcuts still call the hook's zoomIn/zoomOut directly (ImageCanvas),
// bypassing this component entirely, so that behaviour is unaffected.
function MagnificationControl({ zoomLevel, onSetZoomLevel, onResetToFit }: MagnificationControlProps): JSX.Element {
  return (
    <div className="bs-magnification" data-tutorial="view-controls">
      <button type="button" className="bs-btn-bare bs-stepper-btn" onClick={onResetToFit} title="Reset to fit-to-pane (Ctrl/Cmd+0)">
        Fit
      </button>
      <Stepper
        value={zoomLevel}
        min={ZOOM_MIN}
        max={ZOOM_MAX}
        step={ZOOM_STEP}
        decimals={0}
        suffix="%"
        onChange={onSetZoomLevel}
        ariaLabel="Zoom level"
      />
    </div>
  )
}

export default MagnificationControl
