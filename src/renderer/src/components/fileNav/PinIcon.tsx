// UI-5 (Prompt 155), redrawn by Prompt 215 (UI-44): a THUMBTACK seen at 45 degrees, drawn as ONE svg so the unpinned state can be an OUTLINE of the same silhouette.
// The tack is drawn upright (flat cap, tapering barrel, a wider flat collar, a straight needle) and turned 45 degrees about the middle: cap at the upper right, needle point at the lower left.
// No round head and no handle, so it cannot be read as a magnifying glass.
//   pinned   = filled, fixed colours (red cap and barrel, darker red collar, grey needle), readable on the shaded button in every theme
//   unpinned = the same silhouette as a line trace in the current text colour (the muted text token), stroke 1.1, no fill
// Same size and position in both states: a 16 x 16 box.
const CAP = 'M5.4 0.9H10.6V2.9H5.4Z'
const BARREL = 'M6.2 2.9H9.8L10.5 7H5.5Z'
const COLLAR = 'M3.4 7H12.6V8.7H3.4Z'
const NEEDLE = 'M8 8.7V15.2'

function PinIcon({ pinned }: { pinned: boolean }): JSX.Element {
  return pinned ? (
    <svg className="bs-pin-icon bs-pin-icon--filled" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
      <g transform="rotate(45 8 8)" strokeLinejoin="round" strokeLinecap="round">
        <path d={NEEDLE} fill="none" stroke="#8b95a1" strokeWidth="1.3" />
        <path d={COLLAR} fill="#991b1b" stroke="#7f1d1d" strokeWidth="0.6" />
        <path d={BARREL} fill="#dc2626" stroke="#991b1b" strokeWidth="0.6" />
        <path d={CAP} fill="#ef4444" stroke="#991b1b" strokeWidth="0.6" />
      </g>
    </svg>
  ) : (
    <svg className="bs-pin-icon bs-pin-icon--outline" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round">
      <g transform="rotate(45 8 8)">
        <path d={CAP} />
        <path d={BARREL} />
        <path d={COLLAR} />
        <path d={NEEDLE} />
      </g>
    </svg>
  )
}

export default PinIcon
