import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { LADDERS, LADDER_UNITS, type LadderDefinition } from '../../data/ladderDefinitions'
import { LADDER_GROUPS, ladderMaker, ladderRange, ladderShortName } from '../../data/ladderText'
import { sameMwFamily, type MwUnit } from '../../../../shared/mwUnits'
import { openSettingsAt } from '../../state/settingsPage'
import { LADDER_SEARCH_ID, useShownLadders } from '../../state/shownLadders'
import { useTutorialSession } from '../../state/tutorial'
import { SAMPLE_LADDER_NAME } from '../../../../shared/tutorialSample'
import DraggableFloatingPanel, { type FloatingPanelPoint } from '../common/DraggableFloatingPanel'
import LadderColumn, { LadderLanePicture } from './LadderColumn'
import { LADDER_HEIGHT, SIZE_LABEL_PITCH } from './ladderLayout'
import { LADDER_CHOOSER_WIDTH } from './ladderPanelPlacement'
import './MwLadderPanel.css'

interface MwLadderPanelProps {
  ladder: LadderDefinition
  pickerOpen: boolean
  placedValues: ReadonlySet<number>
  freshValues: ReadonlySet<number> // sizes placed by a click just now (LW-8)
  activeIndex: number // the size the next click places; -1 once every size is placed
  defaultPosition: FloatingPanelPoint
  maxHeight: number // of the whole window
  listWidth?: number // Prompt 212 (TU-17 amended): the ladder list's width where it opens (narrowed to fit left of the image); absent = its CSS width
  imageUnit: MwUnit | null // Prompt 333 (LD-7): the unit of the image's marks (null = none yet): ladders of another unit cannot be chosen
  rememberPosition?: boolean // Prompt 212: false during a tutorial (the tour's panel always opens left of the image; a moved place is not stored)
  onTogglePicker: () => void
  onSelectLadder: (ladder: LadderDefinition) => void
  onSelectValue: (index: number) => void
  onDone: () => void
}

const HEAD_HEIGHT = 55 // the title bar and the window's border
const FOOT_HEIGHT = 84 // the count and Done, and the window's border
const COLUMN_EXTRA = 56 // the unit heading and the space round the column
const MIN_COLUMN_VIEW = 120
export const MW_LADDER_PANEL_HEIGHT = HEAD_HEIGHT + COLUMN_EXTRA + LADDER_HEIGHT + FOOT_HEIGHT
export const MW_LADDER_PANEL_MIN_HEIGHT = HEAD_HEIGHT + MIN_COLUMN_VIEW + FOOT_HEIGHT

// Prompt 212 (TU-35): `data-tutorial-hole` - the list reaches outside the panel's own box, so the tutorial's dim leaves it clear too (never shaded or greyed)
// LC-2, LC-3 (Prompt 337): the ladders ticked in Settings > Ladders, the one in use also when it is not ticked, and the way to the others. During a tour the ladder the tour
// asks for is there too (the user's ticks stay as they are) and the way out of the tour is not.
interface LadderPickerProps {
  current?: string
  onSelect: (ladder: LadderDefinition) => void
  onClose: () => void // before Settings opens
  imageUnit: MwUnit | null
  width?: number
  maxHeight?: number
}
function LadderPicker({ current, onSelect, onClose, imageUnit, width, maxHeight }: LadderPickerProps): JSX.Element {
  const shown = useShownLadders()
  const inTour = useTutorialSession() !== null
  const listed = LADDERS.filter((entry) => shown.has(entry.id) || entry.id === current || (inTour && ladderShortName(entry) === SAMPLE_LADDER_NAME))
  return (
    <div className="bs-ladder-picker" role="menu" aria-label="Choose a ladder" data-tutorial-hole="true" style={{ width, maxHeight }}>
      {LADDER_GROUPS.filter(({ category }) => listed.some((entry) => entry.category === category)).map(({ category, label }) => {
        const otherUnit = imageUnit !== null && !sameMwFamily(LADDER_UNITS[category], imageUnit) // LD-7, UN-3: kDa, nt and the kb / bp family never mix on one image
        return (
          <section key={category} aria-label={label}>
            <div className="bs-ladder-picker-category-label">{label}</div>
            {otherUnit && <div className="bs-ladder-picker-note">{`This image has ${imageUnit} marks`}</div>}
            {listed.filter((entry) => entry.category === category).map((entry) => (
              <button
                key={entry.id}
                type="button"
                role="menuitem"
                className="bs-btn-bare bs-ladder-picker-row"
                aria-current={entry.id === current ? 'true' : undefined}
                disabled={otherUnit}
                title={otherUnit ? `This image has ${imageUnit} marks` : undefined}
                onClick={() => onSelect(entry)}
              >
                <LadderLanePicture ladder={entry} />
                <span className="bs-ladder-picker-row__name">
                  {ladderShortName(entry)}
                  <small>{ladderMaker(entry)}</small>
                </span>
                <small>{ladderRange(entry)}</small>
              </button>
            ))}
          </section>
        )
      })}
      {shown.size === 0 && <div className="bs-ladder-picker-none">No ladders chosen</div>}
      {!inTour && (
        <button
          type="button"
          role="menuitem"
          className="bs-btn-bare bs-ladder-picker-settings"
          onClick={() => {
            onClose()
            openSettingsAt('ladders', `#${LADDER_SEARCH_ID}`)
          }}
        >
          Choose ladders in Settings
          <small>{`${listed.length} of ${LADDERS.length} shown`}</small>
        </button>
      )}
    </div>
  )
}

// The ladder OPTIONS MENU on its own (no window): shown first when the Ladder tool is engaged and no ladder has
// been chosen yet. Once a ladder is chosen the menu goes away and the ladder window appears.
export function MwLadderChooser({ position, width, imageUnit, onSelect, onClose }: { position: FloatingPanelPoint; width?: number; imageUnit: MwUnit | null; onSelect: (ladder: LadderDefinition) => void; onClose: () => void }): JSX.Element {
  return (
    <div className="bs-ladder-chooser" style={{ left: position.x, top: position.y }} data-tutorial="ladder-panel">
      <LadderPicker onSelect={onSelect} onClose={onClose} imageUnit={imageUnit} width={width} />
    </div>
  )
}

// Prompt 220 (spec Rev 301 TU-52, C-42): the panel's title list is drawn in a TOP layer of its own (a portal under <body>, above the tutorial layer), at the place it always had:
// under the panel's title bar, its left edge on the panel's. Inside the panel it was a child of the panel's box, so the tutorial's frame round the panel ran through the part that
// reaches past the panel, and the dim covered it. The layer keeps the panel's tutorial zone (`ladder-panel`, and `data-tutorial-ring-part`, so the tutorial's frame goes round the
// panel AND the list) and stays inside the window. Its place follows the panel (moved, scrolled) on every frame while it is open.
const LIST_TOP_OFFSET = 58 // px below the panel's top: under its title bar
const LIST_MAX_HEIGHT = 440
const LIST_EDGE = 8
function PanelLadderList({ anchorRef, current, width, imageUnit, onSelect, onClose }: { anchorRef: React.RefObject<HTMLElement>; current: string; width?: number; imageUnit: MwUnit | null; onSelect: (ladder: LadderDefinition) => void; onClose: () => void }): JSX.Element | null {
  const [place, setPlace] = useState<{ left: number; top: number; maxHeight: number } | null>(null)
  useLayoutEffect(() => {
    let raf = 0
    const measure = (): void => {
      const panel = anchorRef.current?.closest('.bs-mw-ladder-panel')
      if (panel) {
        const r = panel.getBoundingClientRect()
        const w = width ?? Math.min(LADDER_CHOOSER_WIDTH, window.innerWidth - 16)
        const left = Math.max(LIST_EDGE, Math.min(r.left, window.innerWidth - LIST_EDGE - w))
        const top = Math.max(LIST_EDGE, Math.min(r.top + LIST_TOP_OFFSET, window.innerHeight - LIST_EDGE - 120))
        const next = { left, top, maxHeight: Math.max(120, Math.min(LIST_MAX_HEIGHT, window.innerHeight - LIST_EDGE - top)) }
        setPlace((old) => (old && old.left === next.left && old.top === next.top && old.maxHeight === next.maxHeight ? old : next))
      }
      raf = window.requestAnimationFrame(measure)
    }
    measure()
    return () => window.cancelAnimationFrame(raf)
  }, [anchorRef, width])
  if (!place) return null
  return createPortal(
    <div className="bs-ladder-picker-layer" data-tutorial="ladder-panel" data-tutorial-ring-part="ladder-panel" style={{ left: place.left, top: place.top }}>
      <LadderPicker current={current} onSelect={onSelect} onClose={onClose} imageUnit={imageUnit} width={width} maxHeight={place.maxHeight} />
    </div>,
    document.body
  )
}

// LW-1 (Prompt 336, spec Rev 354, mock-up 4): the ladder window. The title bar is the button that opens the ladder list, and still moves the window.
function MwLadderPanel({
  ladder,
  pickerOpen,
  placedValues,
  freshValues,
  activeIndex,
  defaultPosition,
  maxHeight,
  listWidth,
  imageUnit,
  rememberPosition = true,
  onTogglePicker,
  onSelectLadder,
  onSelectValue,
  onDone
}: MwLadderPanelProps): JSX.Element {
  const headRef = useRef<HTMLButtonElement>(null)
  const viewRef = useRef<HTMLDivElement>(null)
  // On a low screen the lane gets smaller, down to what its labels need; then the column scrolls. The title, the count and Done are always there.
  const viewHeight = Math.max(MIN_COLUMN_VIEW, maxHeight - HEAD_HEIGHT - FOOT_HEIGHT)
  const height = Math.max(ladder.values.length * SIZE_LABEL_PITCH, Math.min(LADDER_HEIGHT, viewHeight - COLUMN_EXTRA))

  // a scrolled column brings the next size into view
  useEffect(() => {
    const view = viewRef.current
    const label = view?.querySelector('.bs-ladder-value--active')
    if (!view || !label || view.scrollHeight <= view.clientHeight) return
    const v = view.getBoundingClientRect()
    const l = label.getBoundingClientRect()
    if (l.top < v.top) view.scrollTop -= v.top - l.top + SIZE_LABEL_PITCH
    else if (l.bottom > v.bottom) view.scrollTop += l.bottom - v.bottom + SIZE_LABEL_PITCH
  }, [activeIndex, ladder.id, viewHeight])

  // the focus is on the title when Settings opens, so it comes back there
  const closeList = (): void => {
    headRef.current?.focus()
    onTogglePicker()
  }

  const total = ladder.values.length
  const placedCount = ladder.values.filter((entry) => placedValues.has(entry.value)).length

  return (
    <DraggableFloatingPanel
      title={
        <button
          type="button"
          ref={headRef}
          className="bs-btn-bare bs-ladder-title-picker"
          aria-label={`${ladder.name}: ${pickerOpen ? 'close ladder list' : 'choose another ladder'}`}
          aria-haspopup="menu"
          aria-expanded={pickerOpen}
          onClick={onTogglePicker}
        >
          <span className="bs-ladder-title-label">
            <small>{ladderMaker(ladder)}</small>
            <b>{ladderShortName(ladder)}</b>
          </span>
          <svg className="bs-ladder-chevron" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 4l4 4 4-4" /></svg>
        </button>
      }
      defaultPosition={defaultPosition}
      positionStorageKey={rememberPosition ? 'scilezgo.mwLadderPanelPosition' : undefined}
      ariaLabel="Molecular weight ladder"
      className="bs-mw-ladder-panel"
      tutorialName="ladder-panel"
    >
      <div ref={viewRef} className="bs-ladder-view" style={{ maxHeight: viewHeight }}>
        <LadderColumn key={ladder.id} ladder={ladder} height={height} placed={placedValues} fresh={freshValues} next={activeIndex} onPick={onSelectValue} />
      </div>
      <div className="bs-ladder-count" role="status" aria-live="polite">{placedCount === total ? `All ${total} placed` : `${placedCount} of ${total} placed`}</div>
      <div className="bs-ladder-footer">
        <button type="button" className="bs-btn bs-btn--primary bs-ladder-done" onClick={onDone}>Done</button>
      </div>
      {pickerOpen && <PanelLadderList anchorRef={headRef} current={ladder.id} width={listWidth} imageUnit={imageUnit} onSelect={onSelectLadder} onClose={closeList} />}
    </DraggableFloatingPanel>
  )
}

export default MwLadderPanel
