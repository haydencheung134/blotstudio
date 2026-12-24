import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { polygonCornersFor, rotate, toRectangleShape } from '../../../../shared/cropGeometry'
import { sourceToLocal } from '../../../../shared/coordinates'
import type { AnnotationGeometry, AnnotationWithTags, RectangleGeometry, RectilinearCropGeometry } from '../../../../shared/annotationTypes'
import type { UseAnnotationsResult } from './useAnnotations'
import { formatChannelLabel } from '../channels/channelLabel'
import SuggestInput from '../common/SuggestInput'
import './CropNameBubble.css'

const NAME_BUBBLE_GAP_PX = 6 // §8.3.9 [design decision], screen-space fixed regardless of zoom
const PLACEHOLDER = 'Unlabelled target'

interface CropNameBubbleProps {
  anno: UseAnnotationsResult
  annotation: AnnotationWithTags
  geometry: AnnotationGeometry // the live-resolved geometry ImageCanvas's draw effect already uses
  renderScale: number
  // Lowest allowed TOP edge of the bubble (image-stack local px) at a given local x. Keeps the bubble inside the
  // pane and clear of the toolbar: a full-image crop's name bubble would otherwise open above the image's top edge,
  // cut off under the toolbar.
  minTopAt?: (localX: number) => number
}
const NAME_BUBBLE_HEIGHT_PX = 30

// §8.3.9: floating on-canvas name bubble, a second view onto the same entry_name value the crop
// card's own field also edits (switched from protein_name 2026-08-26 per feedback: the field a
// freshly-drawn crop auto-focuses into should be entry_name, the crop's own primary identifier —
// protein_name remains separately editable, crop-card only, no on-canvas view). A real DOM
// <input> (not Canvas-drawn, unlike the resize handles) — genuine text entry needs real
// focus/caret/IME support Canvas 2D can't provide.
function CropNameBubble({ anno, annotation, geometry, renderScale, minTopAt }: CropNameBubbleProps): JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null)
  const measureRef = useRef<HTMLSpanElement>(null)
  const [measuredWidth, setMeasuredWidth] = useState<number | null>(null)

  // Auto-focus the instant this crop was just created by a drawing commit (§8.3.0) — not on a
  // plain re-selection of an existing crop, which is what justCreatedId (vs. just selectedId)
  // distinguishes.
  useEffect(() => {
    if (anno.justCreatedId === annotation.id) {
      inputRef.current?.focus()
      anno.acknowledgeCreated()
    }
  }, [anno, annotation.id])

  // Auto-width to content: measure a hidden span carrying the same text/font, before paint, so
  // the input never visibly flashes at the wrong width.
  useLayoutEffect(() => {
    if (measureRef.current) setMeasuredWidth(measureRef.current.offsetWidth)
  }, [anno.entryNameDraft])

  const corners = polygonCornersFor(annotation.tool, geometry)
  const topLeft = corners[0]
  const angleDeg =
    annotation.tool === 'rectangle'
      ? (geometry as RectangleGeometry).rotationDeg
      : toRectangleShape(geometry as RectilinearCropGeometry).rotationDeg
  const rad = (angleDeg * Math.PI) / 180

  const local = sourceToLocal(topLeft, renderScale)
  // "Up" relative to the crop's own current angle, not true screen-up — the crop's local -Y axis
  // (§5.1's convention: topLeft is the top edge), rotated into world space.
  const up = rotate({ x: 0, y: -1 }, rad)
  const anchor = { x: local.x + up.x * NAME_BUBBLE_GAP_PX, y: local.y + up.y * NAME_BUBBLE_GAP_PX }
  // The bubble extends upward from the anchor: if its top would leave the visible area, drop it inside the crop.
  if (minTopAt) anchor.y = Math.max(anchor.y, minTopAt(anchor.x) + NAME_BUBBLE_HEIGHT_PX)

  const displayText = anno.entryNameDraft
  // §8.3.9 rev-158: membership belongs to the region, not merely this annotation row. The
  // repository returns regionChannels in channel_slot order; retain that ordering here and use
  // channelMembers only to obtain the optional hover title.
  const channelChips = anno.regionChannels
    .filter((channel) => channel.annotationId !== null)
    .map((channel) => ({ channel, member: anno.channelMembers.find((member) => member.id === channel.imageId) }))
    .filter((entry): entry is { channel: (typeof anno.regionChannels)[number]; member: NonNullable<typeof entry.member> } => entry.member !== undefined)

  return (
    // Zero-size pivot at the anchor point, rotated around itself (its own only point) — sidesteps
    // any ambiguity in composing translate+rotate for an arbitrary-point CSS rotation: the actual
    // bubble is then positioned trivially (left:0; bottom:0) relative to this single point.
    <div className="bs-crop-name-bubble-pivot" style={{ left: anchor.x, top: anchor.y, transform: `rotate(${angleDeg}deg)` }}>
      <SuggestInput
        ref={inputRef}
        kind="entryName"
        overflowGhost
        wrapperClassName="bs-crop-name-bubble-wrap"
        className="bs-crop-name-bubble"
        style={measuredWidth !== null ? { width: measuredWidth } : undefined}
        value={displayText}
        placeholder={PLACEHOLDER}
        onValueChange={anno.setEntryNameDraft}
        onBlur={anno.commitEntryNameDraft}
        onKeyDown={(e) => {
          // §8.3.9: Enter/Esc both COMMIT (blur), never discard — and must not also reach the
          // canvas's own window-level Esc handler (cancels drawing/deselects). isEditableTarget
          // already guards that handler, but stop propagation too for robustness against that
          // guard's implementation ever changing. (§8.3.10: SuggestInput consumes the FIRST Escape
          // while a ghost/list is showing; only an Escape with nothing showing reaches this handler.)
          if (e.key === 'Enter' || e.key === 'Escape') {
            e.stopPropagation()
            e.currentTarget.blur()
          }
        }}
      />
      <span ref={measureRef} className="bs-crop-name-bubble-measure" aria-hidden="true">
        {displayText || PLACEHOLDER}
      </span>
      {channelChips.length > 0 && (
        <span
          className="bs-crop-name-bubble-channel-chips"
          style={{ left: (measuredWidth ?? 0) + 4 }}
          aria-label={`Applied channels: ${channelChips.map(({ member }) => formatChannelLabel(member)).join(', ')}`}
        >
          {channelChips.map(({ channel, member }) => (
            <span key={channel.imageId} className="bs-crop-name-bubble-channel-chip" title={formatChannelLabel(member)}>
              {formatChannelLabel(member)}
            </span>
          ))}
        </span>
      )}
    </div>
  )
}

export default CropNameBubble
