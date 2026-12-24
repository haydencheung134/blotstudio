// rev 232 - the view switcher on the Gallery toolbar: `All` (a miniature of the thumbnail grid) and the four slot layouts (1 / 2 side by side / 3 in a
// row / 2x2), each icon drawing its layout. Same small inline-SVG style as the other icons.
import { VIEW_MODES, viewTooltip, type ViewMode } from '../../../../shared/galleryView'

type Rect = [number, number, number, number]
const RECTS: Record<string, Rect[]> = {
  all: [[1.5, 2, 3.5, 3.5], [6.25, 2, 3.5, 3.5], [11, 2, 3.5, 3.5], [1.5, 6.25, 3.5, 3.5], [6.25, 6.25, 3.5, 3.5], [11, 6.25, 3.5, 3.5], [1.5, 10.5, 3.5, 3.5], [6.25, 10.5, 3.5, 3.5], [11, 10.5, 3.5, 3.5]],
  1: [[2, 3, 12, 10]],
  2: [[1.5, 3, 5.5, 10], [9, 3, 5.5, 10]],
  3: [[1, 3, 4, 10], [6, 3, 4, 10], [11, 3, 4, 10]],
  4: [[2, 1.5, 5.5, 5.5], [8.5, 1.5, 5.5, 5.5], [2, 8.5, 5.5, 5.5], [8.5, 8.5, 5.5, 5.5]]
}

export function ViewGlyph({ mode }: { mode: ViewMode }): JSX.Element {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      {RECTS[String(mode)].map(([x, y, w, h], i) => (
        <rect key={i} x={x} y={y} width={w} height={h} rx="0.8" fill="none" stroke="currentColor" strokeWidth={mode === 'all' ? 1.1 : 1.3} />
      ))}
    </svg>
  )
}

function ViewSwitcher({ mode, onPick }: { mode: ViewMode; onPick: (mode: ViewMode) => void }): JSX.Element {
  return (
    <span className="bs-gallery-glyphs" role="group" aria-label="View">
      {VIEW_MODES.map((m) => (
        <button key={String(m)} type="button" className={`bs-btn-bare${mode === m ? ' is-on' : ''}`} aria-pressed={mode === m} aria-label={viewTooltip(m)} title={viewTooltip(m)} onClick={() => onPick(m)}>
          <ViewGlyph mode={m} />
        </button>
      ))}
    </span>
  )
}

export default ViewSwitcher
