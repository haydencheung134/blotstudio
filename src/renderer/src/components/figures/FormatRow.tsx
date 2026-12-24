// Prompt 284 (K-12): the format row at the top of My Figures `Finish ▾` and of the Gallery figure right-click menu: `PNG  SVG  TIFF  PDF` as one small segmented
// control, right-aligned, showing the remembered format (state/figureSaveFormat.ts). A click changes the remembered format and does NOT close the menu; Left / Right
// move along the row and choose (as a radio group does), Up / Down are left to the menu.
import { useRef, type KeyboardEvent } from 'react'
import { FIGURE_SAVE_FORMATS, formatName } from './finishMenu'
import { setFigureSaveFormat, useFigureSaveFormat } from '../../state/figureSaveFormat'
import './FormatRow.css'

interface Props {
  className?: string // extra class on the row (Finish keeps its own name for its tests and styles)
  onClassName?: string // extra class on the chosen format
}

function FormatRow({ className, onClassName }: Props): JSX.Element {
  const format = useFigureSaveFormat()
  const rowRef = useRef<HTMLDivElement>(null)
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
    <div ref={rowRef} className={`bs-format-row${className ? ` ${className}` : ''}`} role="group" aria-label="File format" data-format-row="true" onKeyDown={onKeyDown}>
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

export default FormatRow
