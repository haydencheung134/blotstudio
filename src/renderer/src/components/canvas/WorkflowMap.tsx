import { useEffect, useState } from 'react'
import { WORKFLOW_BOXES, WORKFLOW_PRIMARY_LABEL, WORKFLOW_REVIEW, WORKFLOW_SECONDARY_LABEL, type WorkflowBox } from '../../../../shared/workflowMap'
import '../common/EmptyStateAction.css'
import './WorkflowMap.css'

interface WorkflowMapProps {
  onStep: (box: WorkflowBox) => void
  onStartTutorial: () => void
  onImport: () => void
}

// The arrows are original inline SVG drawn with the map's one stroke weight. Two of each: one pointing right (the row), one pointing down (the stacked narrow layout); CSS shows one.
function FlowArrow({ muted = false }: { muted?: boolean }): JSX.Element {
  const cls = `bs-workflow-map__arrow${muted ? ' bs-workflow-map__arrow--muted' : ''}`
  return (
    <>
      <svg className={`${cls} bs-workflow-map__arrow--right`} viewBox="0 0 24 16" width={24} height={16} aria-hidden="true" focusable="false">
        <path d="M1 8H21M16 3L21 8L16 13" />
      </svg>
      <svg className={`${cls} bs-workflow-map__arrow--down`} viewBox="0 0 16 24" width={16} height={24} aria-hidden="true" focusable="false">
        <path d="M8 1V21M3 16L8 21L13 16" />
      </svg>
    </>
  )
}

// Prompt 189 (WM-1), rebuilt by Prompt 197 (WM-3, WM-4): the workflow map on the empty canvas. Three boxes, one per tab, joined by arrows; an arrow out of the row to a lighter
// `Review` box (the next step). Each box is a button that opens its place. Original flat markup (no image file), app tokens only (it follows the theme), no animation, no hide.
function WorkflowMap({ onStep, onStartTutorial, onImport }: WorkflowMapProps): JSX.Element {
  // WM-6 (Prompt 215): the app name and version under the map (one read-only IPC; nothing is shown until it answers)
  const [version, setVersion] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    void window.api.appInfo.version().then((v) => { if (alive) setVersion(v) }).catch(() => undefined)
    return () => { alive = false }
  }, [])
  return (
    <div className="bs-workflow-map-frame">
      <div className="bs-workflow-map" data-workflow-map>
        <h2 className="bs-workflow-map__title">From image to checked figure</h2>
        <div className="bs-workflow-map__flow">
          {WORKFLOW_BOXES.map((box, index) => (
            <div key={box.id} className="bs-workflow-map__cell">
              {index > 0 && <FlowArrow />}
              <button type="button" className="bs-btn-bare bs-workflow-map__box" onClick={() => onStep(box)} aria-label={`${box.name}. ${box.line}`} data-workflow-step={box.id}>
                <span className="bs-workflow-map__name">{box.name}</span>
                <span className="bs-workflow-map__line">{box.line}</span>
              </button>
            </div>
          ))}
          <div className="bs-workflow-map__cell">
            <FlowArrow muted />
            <button type="button" className="bs-btn-bare bs-workflow-map__box bs-workflow-map__box--next" onClick={() => onStep(WORKFLOW_REVIEW)} aria-label={`${WORKFLOW_REVIEW.name}. ${WORKFLOW_REVIEW.line}`} data-workflow-step={WORKFLOW_REVIEW.id}>
              <span className="bs-workflow-map__name">{WORKFLOW_REVIEW.name}</span>
              <span className="bs-workflow-map__line">{WORKFLOW_REVIEW.line}</span>
            </button>
          </div>
        </div>
        <div className="bs-workflow-map__actions">
          <button type="button" className="bs-btn bs-btn--primary bs-empty-action" onClick={onStartTutorial}>
            {WORKFLOW_PRIMARY_LABEL}
          </button>
          <button type="button" className="bs-btn bs-empty-action bs-empty-action--secondary" onClick={onImport}>
            {WORKFLOW_SECONDARY_LABEL}
          </button>
        </div>
        <p className="bs-workflow-map__version" data-workflow-version>
          BlotStudio{version ? ` · Version ${version}` : ''}
        </p>
      </div>
    </div>
  )
}

export default WorkflowMap
