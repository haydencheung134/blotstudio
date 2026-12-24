import './PanelSourcePicker.css'

interface PanelSourcePickerProps {
  title: string
  candidates: Array<{ id: string; name: string }>
  onCancel: () => void
  onPick: (source: { id: string; name: string }) => void
}

// §10.0's "Opens a picker over existing (non-template) panels first" / "over panels where
// is_template = 1" — shown before the creation form for the two source-based paths.
function PanelSourcePicker({ title, candidates, onCancel, onPick }: PanelSourcePickerProps): JSX.Element {
  return (
    <div className="bs-panel-source-picker">
      <div className="bs-panel-source-picker-title">{title}</div>
      {candidates.length === 0 ? (
        <div className="bs-panel-source-picker-empty">Nothing available yet.</div>
      ) : (
        <ul className="bs-panel-source-picker-list">
          {candidates.map((c) => (
            <li key={c.id}>
              <button type="button" className="bs-btn-bare bs-panel-source-picker-item" onClick={() => onPick(c)}>
                {c.name}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="bs-panel-source-picker-actions">
        <button type="button" className="bs-btn bs-new-panel-form-btn" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  )
}

export default PanelSourcePicker
