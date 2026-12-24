import TypeIcon from '../filesystem/TypeIcon'
import { useEffect, useRef, useState } from 'react'
import type { FigureUseOfCrop } from '../../../../shared/figurePanelTypes'
import { navigateToFigureUse, subscribeFigureChooser } from '../../state/navigateToFigure'
import './FigureChooserDialog.css'

// §10.0.6 — "Go to figure" when several figures / templates use the crop: a small chooser (name, path, date edited,
// "N cells"). ↑/↓ move, Enter opens the highlighted one, Esc cancels. Figures come before templates, most recently edited
// first (the lookup already sorts them). Mounted once in App; holds no app state beyond its own open list.
function FigureChooserDialog(): JSX.Element | null {
  const [uses, setUses] = useState<FigureUseOfCrop[] | null>(null)
  const [index, setIndex] = useState(0)
  const listRef = useRef<HTMLUListElement>(null)

  useEffect(
    () =>
      subscribeFigureChooser((next) => {
        setUses(next)
        setIndex(0)
      }),
    []
  )

  useEffect(() => {
    if (!uses) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        setUses(null)
      } else if (event.key === 'ArrowDown') {
        event.preventDefault()
        setIndex((current) => Math.min(uses.length - 1, current + 1))
      } else if (event.key === 'ArrowUp') {
        event.preventDefault()
        setIndex((current) => Math.max(0, current - 1))
      } else if (event.key === 'Enter') {
        event.preventDefault()
        event.stopPropagation()
        const chosen = uses[index]
        setUses(null)
        if (chosen) navigateToFigureUse(chosen)
      }
    }
    // Capture phase: the canvas underneath has its own Esc / Enter handling that must not also fire.
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [uses, index])

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [index, uses])

  if (!uses) return null
  return (
    <div className="bs-modal-overlay" onClick={() => setUses(null)}>
      <div className="bs-figure-chooser" role="dialog" aria-modal="true" aria-label="Go to figure" onClick={(event) => event.stopPropagation()}>
        <div className="bs-figure-chooser__title">Go to figure</div>
        <div className="bs-figure-chooser__hint">This crop is used in {uses.length} figures. ↑↓ to choose, Enter to open, Esc to cancel.</div>
        <ul ref={listRef} className="bs-figure-chooser__list" role="listbox">
          {uses.map((use, position) => (
            <li
              key={use.panelId}
              role="option"
              aria-selected={position === index}
              className={`bs-figure-chooser__row${position === index ? ' bs-figure-chooser__row--active' : ''}`}
              onMouseEnter={() => setIndex(position)}
              onClick={() => {
                setUses(null)
                navigateToFigureUse(use)
              }}
            >
              <span className="bs-figure-chooser__name">
                {/* §7.1.9 rev 207 — the same TypeIcon every other place uses: the filled-grid figure glyph, or the dashed
                    blank-form template glyph. */}
                <span className="bs-figure-chooser__icon"><TypeIcon type={use.isTemplate ? 'figurePanelTemplate' : 'figurePanel'} size={16} /></span>
                {use.name}
                {use.isTemplate && <span className="bs-figure-chooser__tag">Template</span>}
              </span>
              <span className="bs-figure-chooser__meta">
                {use.path || '(library root)'} · edited {new Date(use.lastEditedAt).toLocaleString()} · {use.cellCount} {use.cellCount === 1 ? 'cell' : 'cells'}
              </span>
            </li>
          ))}
        </ul>
        <div className="bs-figure-chooser__actions">
          <button type="button" className="bs-btn bs-figure-chooser__cancel" onClick={() => setUses(null)}>Cancel</button>
        </div>
      </div>
    </div>
  )
}

export default FigureChooserDialog
