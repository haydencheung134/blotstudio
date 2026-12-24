// §7.1.11 (rev 227) - the small `Spill` switch in a browser's header (Upload-and-Label tree and My Figures). A real switch: keyboard-operable, announced
// as on / off.
interface FlatToggleProps {
  flat: boolean
  onChange: (flat: boolean) => void
}

function FlatToggle({ flat, onChange }: FlatToggleProps): JSX.Element {
  return (
    <button type="button" role="switch" aria-checked={flat} className={`bs-btn bs-btn--quiet bs-btn--sm bs-flat-toggle${flat ? ' is-on bs-btn--on' : ''}`} title="Spill: show all items without folders" onClick={() => onChange(!flat)}>
      <span className="bs-flat-toggle__track" aria-hidden="true"><span className="bs-flat-toggle__thumb" /></span>
      <span>Spill</span>
    </button>
  )
}

export default FlatToggle
