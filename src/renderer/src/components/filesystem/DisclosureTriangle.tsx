interface DisclosureTriangleProps {
  // false = this row cannot expand: NO triangle is drawn, only an empty spacer of the same width so icons stay aligned.
  expandable: boolean
  expanded: boolean
  // What the row is, for the accessible name ('folder', 'image set').
  noun: string
  onToggle: (modifiers: { shiftKey: boolean; ctrlKey: boolean }) => void
}

// §7.1.9 (rev 205) — the ONE disclosure affordance, used by every row that can expand in both library trees (folders in
// Upload-and-Label and My Figures; image sets with layers in Upload-and-Label). Same size and position, rotates when open
// (the rotation is a CSS transition that is off under prefers-reduced-motion), and the same click target: a click toggles
// the row's expansion and never selects it. It is a real <button className="bs-btn-bare">, so Tab / Enter / Space work.
function DisclosureTriangle({ expandable, expanded, noun, onToggle }: DisclosureTriangleProps): JSX.Element {
  if (!expandable) return <span className="bs-tree-disclosure-spacer" aria-hidden="true" />
  return (
    <button
      type="button"
      className={`bs-btn-bare bs-tree-disclosure${expanded ? ' bs-tree-disclosure--open' : ''}`}
      aria-label={`${expanded ? 'Collapse' : 'Expand'} ${noun}`}
      aria-expanded={expanded}
      onClick={(e) => {
        e.stopPropagation()
        onToggle({ shiftKey: e.shiftKey, ctrlKey: e.ctrlKey || e.metaKey })
      }}
      onDoubleClick={(e) => e.stopPropagation()}
      draggable={false}
    >
      <svg width="8" height="8" viewBox="0 0 8 8" fill="currentColor" aria-hidden="true">
        <path d="M2 0.8v6.4l4.4-3.2Z" />
      </svg>
    </button>
  )
}

export default DisclosureTriangle
