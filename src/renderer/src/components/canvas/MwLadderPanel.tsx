import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { LADDERS, LADDER_UNITS, type LadderCategory, type LadderDefinition } from '../../data/ladderDefinitions'
import { formatMwValue, sameMwFamily, type MwUnit } from '../../../../shared/mwUnits'
import DraggableFloatingPanel, { type FloatingPanelPoint } from '../common/DraggableFloatingPanel'
import './MwLadderPanel.css'

interface MwLadderPanelProps {
  ladder: LadderDefinition | null
  pickerOpen: boolean
  placedValues: ReadonlySet<number>
  activeIndex: number
  defaultPosition: FloatingPanelPoint
  maxContentHeight: number
  listWidth?: number // Prompt 212 (TU-17 amended): the ladder list's width where it opens (narrowed to fit left of the image); absent = its CSS width
  imageUnit: MwUnit | null // Prompt 333 (LD-7): the unit of the image's marks (null = none yet): ladders of another unit cannot be chosen
  rememberPosition?: boolean // Prompt 212: false during a tutorial (the tour's panel always opens left of the image; a moved place is not stored)
  onTogglePicker: () => void
  onSelectLadder: (ladder: LadderDefinition) => void
  onSelectValue: (index: number) => void
  onDone: () => void
}

export const MW_LADDER_PANEL_CONTENT_SIZE = { width: 150, height: 620 }
export const MW_LADDER_PANEL_CHROME_HEIGHT = 50
const MIN_PANEL_CONTENT_SIZE = { width: 130, height: 300 }
const MAX_PANEL_CONTENT_SIZE = { width: 500, height: 700 }
const VALUE_COLUMN_WIDTH = 43
const VALUE_COLUMN_WIDTH_WITH_UNIT = 68 // Prompt 333: `1.25 kb` and `6000 nt` are written out
const VALUE_PILL_HEIGHT = 20 // `.bs-ladder-value` in the CSS

// Where each size's pill sits: at its band, except that bands closer than a pill's height share out the room around their middle so every row stays readable (kept inside the
// stage). The pill's connector tick still points at the band.
function pillTops(bandTops: number[], stageHeight: number): number[] {
  const clusters: Array<{ sum: number; count: number; top: number }> = []
  for (const bandTop of bandTops) {
    let cluster = { sum: bandTop, count: 1, top: bandTop }
    let previous = clusters[clusters.length - 1]
    while (previous && previous.top + previous.count * VALUE_PILL_HEIGHT > cluster.top) {
      clusters.pop()
      const sum = previous.sum + cluster.sum - previous.count * VALUE_PILL_HEIGHT * cluster.count
      const count = previous.count + cluster.count
      const lowest = VALUE_PILL_HEIGHT / 2
      const highest = Math.max(lowest, stageHeight - VALUE_PILL_HEIGHT / 2 - (count - 1) * VALUE_PILL_HEIGHT)
      cluster = { sum, count, top: Math.min(highest, Math.max(lowest, sum / count)) }
      previous = clusters[clusters.length - 1]
    }
    clusters.push(cluster)
  }
  return clusters.flatMap((c) => Array.from({ length: c.count }, (_, i) => c.top + i * VALUE_PILL_HEIGHT))
}

const CATEGORY_LABELS: Record<LadderCategory, string> = {
  protein: 'Protein ladders',
  dna: 'DNA ladders',
  rna: 'RNA ladders'
}

// Prompt 212 (TU-35): `data-tutorial-hole` - the list reaches outside the panel's own box, so the tutorial's dim leaves it clear too (never shaded or greyed)
function LadderPicker({ onSelect, imageUnit, width, maxHeight }: { onSelect: (ladder: LadderDefinition) => void; imageUnit: MwUnit | null; width?: number; maxHeight?: number }): JSX.Element {
  const style = width !== undefined || maxHeight !== undefined ? { ...(width !== undefined ? { width } : {}), ...(maxHeight !== undefined ? { maxHeight } : {}) } : undefined
  return (
    <div className="bs-ladder-picker" role="menu" aria-label="Choose a ladder" data-tutorial-hole="true" style={style}>
      {(['protein', 'dna', 'rna'] as const).map((category) => {
        const entries = LADDERS.filter((entry) => entry.category === category)
        const otherUnit = imageUnit !== null && !sameMwFamily(LADDER_UNITS[category], imageUnit) // LD-7, UN-3: kDa, nt and the kb / bp family never mix on one image
        return (
          <section key={category} className="bs-ladder-picker-category">
            <div className="bs-ladder-picker-category-label">{CATEGORY_LABELS[category]}</div>
            {otherUnit && entries.length > 0 && <div className="bs-ladder-picker-note">{`This image has ${imageUnit} marks`}</div>}
            {entries.map((entry) => (
              <button
                key={entry.id}
                type="button"
                role="menuitem"
                className="bs-btn-bare bs-ladder-picker-row"
                disabled={otherUnit}
                onClick={() => onSelect(entry)}
              >
                {entry.name}
              </button>
            ))}
            {entries.length === 0 && <div className="bs-ladder-picker-empty">Coming soon</div>}
          </section>
        )
      })}
    </div>
  )
}

// The ladder OPTIONS MENU on its own (no window): shown first when the Ladder tool is engaged and no ladder has
// been chosen yet. Once a ladder is chosen the menu goes away and the ladder window appears.
export function MwLadderChooser({ position, width, imageUnit, onSelect }: { position: FloatingPanelPoint; width?: number; imageUnit: MwUnit | null; onSelect: (ladder: LadderDefinition) => void }): JSX.Element {
  return (
    <div className="bs-ladder-chooser" style={{ left: position.x, top: position.y }} data-tutorial="ladder-panel">
      <LadderPicker onSelect={onSelect} imageUnit={imageUnit} width={width} />
    </div>
  )
}

// Prompt 220 (spec Rev 301 TU-52, C-42): the panel's title list is drawn in a TOP layer of its own (a portal under <body>, above the tutorial layer), at the place it always had:
// under the panel's title bar, its left edge on the panel's. Inside the panel it was a child of the panel's box, so the tutorial's frame round the panel ran through the part that
// reaches past the panel, and the dim covered it. The layer keeps the panel's tutorial zone (`ladder-panel`, and `data-tutorial-ring-part`, so the tutorial's frame goes round the
// panel AND the list) and stays inside the window. Its place follows the panel (moved, resized, scrolled) on every frame while it is open.
const LIST_TOP_OFFSET = 47 // px below the panel's top: under its title bar (the list's place before Prompt 220)
const LIST_MAX_HEIGHT = 430
const LIST_EDGE = 8
function PanelLadderList({ anchorRef, width, imageUnit, onSelect }: { anchorRef: React.RefObject<HTMLElement>; width?: number; imageUnit: MwUnit | null; onSelect: (ladder: LadderDefinition) => void }): JSX.Element | null {
  const [place, setPlace] = useState<{ left: number; top: number; maxHeight: number } | null>(null)
  useLayoutEffect(() => {
    let raf = 0
    const measure = (): void => {
      const panel = anchorRef.current?.closest('.bs-mw-ladder-panel')
      if (panel) {
        const r = panel.getBoundingClientRect()
        const w = width ?? Math.min(360, window.innerWidth - 16)
        const left = Math.max(LIST_EDGE, Math.min(r.left - 1, window.innerWidth - LIST_EDGE - w))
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
      <LadderPicker onSelect={onSelect} imageUnit={imageUnit} width={width} maxHeight={place.maxHeight} />
    </div>,
    document.body
  )
}

function MwLadderPanel({
  ladder,
  pickerOpen,
  placedValues,
  activeIndex,
  defaultPosition,
  maxContentHeight,
  listWidth,
  imageUnit,
  rememberPosition = true,
  onTogglePicker,
  onSelectLadder,
  onSelectValue,
  onDone
}: MwLadderPanelProps): JSX.Element {
  const viewportRef = useRef<HTMLDivElement>(null)
  const titlePickerRef = useRef<HTMLButtonElement>(null)
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 })

  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return
    const measure = (): void => setViewportSize({ width: viewport.clientWidth, height: viewport.clientHeight })
    const observer = new ResizeObserver(measure)
    observer.observe(viewport)
    measure()
    return () => observer.disconnect()
  }, [ladder?.id])

  const crop = ladder?.referenceCrop
  const valueColumnWidth = ladder && ladder.unit !== 'kDa' ? VALUE_COLUMN_WIDTH_WITH_UNIT : VALUE_COLUMN_WIDTH
  const scale = crop ? Math.max(0.01, Math.min(
    viewportSize.height / crop.height || 0.58,
    (viewportSize.width - valueColumnWidth) / crop.width || 0.58
  )) : 1
  const imageHeight = crop ? crop.height * scale : 0
  const croppedImageWidth = crop ? crop.width * scale : 0
  const stageWidth = valueColumnWidth + croppedImageWidth
  const bandTops = ladder ? ladder.values.map((value) => imageHeight * value.labelYFrac) : []
  const tops = pillTops(bandTops, imageHeight)

  const title = (
    <>
      <span className="bs-ladder-title-label" title={ladder?.name}>{ladder?.name ?? 'Select a ladder'}</span>
      <button
        type="button"
        ref={titlePickerRef}
        className="bs-btn-bare bs-ladder-title-picker"
        data-floating-panel-no-drag
        aria-label={pickerOpen ? 'Close ladder list' : 'Choose another ladder'}
        aria-expanded={pickerOpen}
        onClick={onTogglePicker}
      >
        ▾
      </button>
    </>
  )

  return (
    <DraggableFloatingPanel
      title={title}
      contentSize={{ ...MW_LADDER_PANEL_CONTENT_SIZE, height: Math.min(MW_LADDER_PANEL_CONTENT_SIZE.height, maxContentHeight) }}
      defaultPosition={defaultPosition}
      positionStorageKey={rememberPosition ? 'scilezgo.mwLadderPanelPosition' : undefined}
      sizeStorageKey="scilezgo.mwLadderPanelSize"
      ariaLabel="Molecular weight ladder"
      className="bs-mw-ladder-panel"
      tutorialName="ladder-panel"
      resizable
      minContentSize={{ ...MIN_PANEL_CONTENT_SIZE, height: Math.min(MIN_PANEL_CONTENT_SIZE.height, maxContentHeight) }}
      maxContentSize={{ ...MAX_PANEL_CONTENT_SIZE, height: maxContentHeight }}
    >
      <div className="bs-ladder-content">
        <div ref={viewportRef} className="bs-ladder-reference-viewport" aria-label={ladder ? `${ladder.name} reference image and values` : 'No ladder selected'}>
          {ladder && crop ? (
            <div className="bs-ladder-reference-stage" style={{ width: stageWidth, height: imageHeight }}>
              <div
                className="bs-ladder-reference-crop"
                style={{ left: valueColumnWidth, width: croppedImageWidth, height: imageHeight }}
              >
                <img
                  className="bs-ladder-reference-image"
                  src={ladder.referenceImage}
                  alt=""
                  draggable={false}
                  style={{
                    left: -crop.left * scale,
                    top: -crop.top * scale,
                    width: crop.sourceWidth * scale,
                    height: crop.sourceHeight * scale
                  }}
                />
              </div>
              {ladder.values.map((value, index) => {
                const placed = placedValues.has(value.value)
                const active = index === activeIndex
                return (
                  <button
                    key={value.value}
                    type="button"
                    className={`bs-btn-bare bs-ladder-value${active ? ' bs-ladder-value--active' : ''}${placed ? ' bs-ladder-value--placed' : ''}`}
                    style={{ left: 0, top: tops[index], '--bs-ladder-tick': `${bandTops[index] - tops[index]}px` } as React.CSSProperties}
                    onClick={() => onSelectValue(index)}
                    aria-pressed={active}
                    aria-label={`${formatMwValue(value.value, ladder.unit)}${placed ? ', placed' : ''}${active ? ', active' : ''}`}
                  >
                    <span className="bs-ladder-value-check" aria-hidden="true">{placed ? '✓' : '○'}</span>
                    <span>{formatMwValue(value.value, ladder.unit, { bareKda: true })}</span>
                  </button>
                )
              })}
            </div>
          ) : (
            <button type="button" className="bs-btn bs-btn--sm bs-ladder-empty-action" onClick={onTogglePicker}>
              Choose a ladder
            </button>
          )}
        </div>
        <div className="bs-ladder-footer">
          <button type="button" className="bs-btn bs-btn--primary bs-btn--sm bs-ladder-done" onClick={onDone}>Done</button>
        </div>
      </div>
      {pickerOpen && <PanelLadderList anchorRef={titlePickerRef} width={listWidth} imageUnit={imageUnit} onSelect={onSelectLadder} />}
    </DraggableFloatingPanel>
  )
}

export default MwLadderPanel
