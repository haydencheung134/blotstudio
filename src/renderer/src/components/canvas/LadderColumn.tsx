import { useState } from 'react'
import type { LadderDefinition } from '../../data/ladderDefinitions'
import { mwNumberText } from '../../../../shared/mwUnits'
import { columnLayout, laneRange, laneWidth, SIZE_DOT, SIZE_LABEL_HEIGHT, SIZE_LABEL_SIDES, textWidth } from './ladderLayout'
import './SizeLabel.css'
import './LadderColumn.css'

// every lane has the same width, so the drawing is stretched to its box
const stretched = (ladder: LadderDefinition): string => `${ladder.referenceImage}#svgView(preserveAspectRatio(none))`

// a ladder's lane at the size of a list row
export function LadderLanePicture({ ladder }: { ladder: LadderDefinition }): JSX.Element {
  return (
    <span className="bs-ladder-lane bs-ladder-lane--small" aria-hidden="true">
      <img src={stretched(ladder)} alt="" draggable={false} />
    </span>
  )
}

interface LadderColumnProps {
  ladder: LadderDefinition
  height: number // of the lane
  placed?: ReadonlySet<number> // sizes with a mark; absent = every size looks placed (a preview)
  fresh?: ReadonlySet<number> // sizes placed just now: their dot closes in (LW-8)
  next?: number // the index placed by the next click, -1 = none
  onPick?: (index: number) => void // the labels are buttons
}

// LW-1..LW-4 (Prompt 336): one column of size labels joined to its lane, in the ladder window and (Prompt 337) in the preview in Settings. Its elements stay in place between
// updates, so a new state is a change of class. Use key={ladder.id}: another ladder is another column.
function LadderColumn({ ladder, height, placed, fresh, next = -1, onPick }: LadderColumnProps): JSX.Element {
  const { bands, labels, gap, bend } = columnLayout(ladder, height)
  const texts = ladder.values.map((entry) => mwNumberText(entry.value, ladder.unit))
  const labelsWidth = Math.max(20, ...texts.map((text) => textWidth(text))) + SIZE_LABEL_SIDES
  const width = labelsWidth + gap
  const { from, to } = laneRange(ladder)
  const [at, setAt] = useState(Math.max(0, next)) // where the marker is; it stays there and fades out once every size is placed
  if (next >= 0 && next !== at) setAt(next)
  const Label = onPick ? 'button' : 'div'

  return (
    <div className="bs-ladder-column" style={{ '--bs-ladder-gap': `${gap}px` } as React.CSSProperties}>
      <div className="bs-ladder-column__unit"><span className="bs-size-unit">{ladder.unit}</span></div>
      <div className="bs-ladder-column__labels" style={{ width, height }}>
        <svg className="bs-ladder-column__lines" aria-hidden="true">
          {labels.map((top, index) => (
            <path key={index} className="bs-size-line" d={`M${labelsWidth} ${top}L${labelsWidth + bend} ${top}L${width - SIZE_DOT + 1} ${bands[index]}`} />
          ))}
        </svg>
        {onPick && (
          <div
            key={height}
            className={`bs-ladder-marker${next < 0 ? ' bs-ladder-marker--none' : ''}`}
            aria-hidden="true"
            style={{ width: textWidth(texts[at]) + SIZE_LABEL_SIDES, '--bs-ladder-marker-y': `${labels[at] - SIZE_LABEL_HEIGHT / 2}px` } as React.CSSProperties}
          >
            <div className="bs-ladder-marker__numbers">
              {texts.map((text, index) => <b key={index} style={{ top: labels[index] - SIZE_LABEL_HEIGHT / 2 }}>{text}</b>)}
            </div>
          </div>
        )}
        {ladder.values.map((entry, index) => {
          // LW-9: next or placed, never both
          const isNext = index === next
          const isPlaced = !isNext && (placed?.has(entry.value) ?? true)
          return (
            <Label
              key={index}
              {...(onPick ? { type: 'button' as const, onClick: () => onPick(index), 'aria-label': `${texts[index]} ${ladder.unit}${isNext ? ', next' : isPlaced ? ', placed' : ''}` } : {})}
              className={`${onPick ? 'bs-btn-bare ' : ''}bs-size-label bs-ladder-value${isNext ? ' bs-ladder-value--active' : ''}${isPlaced ? ' bs-size-label--placed bs-ladder-value--placed' : ''}`}
              style={{ top: labels[index] - SIZE_LABEL_HEIGHT / 2 }}
            >
              {texts[index]}
            </Label>
          )
        })}
        {ladder.values.map((entry, index) => {
          const state = index === next ? ' bs-size-dot--next' : (placed?.has(entry.value) ?? true) ? ` bs-size-dot--placed${fresh?.has(entry.value) ? ' bs-size-dot--new' : ''}` : ''
          return <i key={index} className={`bs-size-dot${state}`} style={{ top: bands[index] - SIZE_DOT / 2 }} aria-hidden="true" />
        })}
      </div>
      <div className="bs-ladder-lane" style={{ width: laneWidth(ladder), height }}>
        <img src={stretched(ladder)} alt="" draggable={false} style={{ height: height / (to - from), top: (-from * height) / (to - from) - 1 }} />
      </div>
    </div>
  )
}

export default LadderColumn
