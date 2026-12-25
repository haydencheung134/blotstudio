// Prompt 284 (K-12): the format row of My Figures `Finish ▾` and of the Gallery figure right-click menu: `PNG  SVG  TIFF  PDF` as one small segmented
// control, right-aligned, showing the remembered format (state/figureSaveFormat.ts). A click changes the remembered format and does NOT close the menu; Left / Right
// move along the row and choose (as a radio group does), Up / Down are left to the menu.
// Prompt 324 (FM-1, FM-2): the row is the LAST row of both menus again, with a small header `File format` at its left; FormatHint is the format an entry shows at its
// right edge (it follows the row live, so a choice made with the menu open shows at once).
import { useId, useRef, type KeyboardEvent } from 'react'
import { FIGURE_SAVE_FORMATS, FORMAT_ROW_HEADER, formatName } from './finishMenu'
import { setFigureSaveFormat, useFigureSaveFormat } from '../../state/figureSaveFormat'
import './FormatRow.css'

interface Props {
  className?: string // extra class on the row (Finish keeps its own name for its tests and styles)
  onClassName?: string // extra class on the chosen format
}

function FormatRow({ className, onClassName }: Props): JSX.Element {
  const format = useFigureSaveFormat()
  const rowRef = useRef<HTMLDivElement>(null)
  const headerId = useId()
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    event.stopPropagation()
    const at = FIGURE_SAVE_FORMATS.indexOf(format)
    const next = FIGURE_SAVE_FORMATS[(at + (event.key === 'ArrowRight' ? 1 : FIGURE_SAVE_FORMATS.length - 1)) % FIGURE_SAVE_FORMATS.length]
    setFigureSaveFormat(next)
    rowRef.current?.querySelector<HTMLButtonElement>(`[data-format="${next}"]`)?.focus()
  }
  return (
    <div ref={rowRef} className={`bs-format-row${className ? ` ${className}` : ''}`} role="group" aria-labelledby={headerId} data-format-row="true" onKeyDown={onKeyDown}>
      <span className="bs-format-row-header" id={headerId}>
        {FORMAT_ROW_HEADER}
      </span>
      <span className="bs-format-row-seg">
        {FIGURE_SAVE_FORMATS.map((f) => (
          <button
            key={f}
            type="button"
            role="menuitemradio"
            aria-checked={f === format}
            data-format={f}
            className={`bs-btn-bare bs-format-row-btn${f === format ? ` is-on${onClassName ? ` ${onClassName}` : ''}` : ''}`}
            title={`${formatName(f)} format`}
            onClick={(e) => {
              e.stopPropagation()
              setFigureSaveFormat(f)
            }}
          >
            {formatName(f)}
          </button>
        ))}
      </span>
    </div>
  )
}

// Prompt 324 (FM-1): the remembered format at the right edge of an entry that follows it. The word is drawn by CSS (::after, attr), so the entry's text and
// accessible name stay its label (`Copy`): the tours, the tests and a screen reader find it as before; the entry's tooltip names the format.
export function FormatHint(): JSX.Element {
  const format = useFigureSaveFormat()
  return <span className="bs-format-hint" aria-hidden="true" data-format-hint={formatName(format)} />
}

export default FormatRow
