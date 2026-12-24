import OrientationControls from '../orientation/OrientationControls'
import DisplayControls from './DisplayControls'
import type { DisplayParams } from '../../../../shared/displayModel'
import type { PixelFormat } from '../../../../shared/floatWindow'
import type { ImageRow, ImageStatsDto } from '../../../../shared/imageTypes'
import { notifyDataChanged } from '../../state/dataInvalidation'
import { runMutation } from '../../state/mutationRunner'
import TintPicker from '../channels/TintPicker'
import { tintInvertedOf } from '../../state/tintPolarity'
import { useExploreQuantVersion } from '../../state/exploreQuant'
import { useViewOnly } from '../../state/viewOnly'
import ViewOnlyFieldset from '../common/ViewOnlyFieldset'
import { exploreImage, exploredFields, useExploreVersion, type ExploreField } from '../../state/exploreDisplay'
import { useImageLocks } from '../locks/useImageLocks'
import { useFileMaxSaturation } from './useFileMaxSaturation'
import { useDetectorClipping } from './useDetectorClipping'
import type { NativeDisplayBuffer } from '../../../../shared/imageTypes'
import './AdjustmentsPanel.css'

interface AdjustmentsPanelProps {
  image: ImageRow | null
  display: DisplayParams | null
  stats: ImageStatsDto | null
  // §8.7.1 — open image id for the orientation row; null disables it. Reset never touches it.
  imageId: string | null
  disabled: boolean
  onDisplayChange: (partial: Partial<DisplayParams>) => void
  onGestureBegin: () => void
  onGestureEnd: (cancel: boolean) => void
  onToggleInvert: () => void
  onApplyRange: (range: { min: number; max: number }) => void
  onReset: () => void
  // §8.6B.6: the session-only clipping overlay
  showClipping: boolean
  onShowClipping: (on: boolean) => void
  // user request 2026-12-05: a lone image can be tinted like a set channel (any picture: an RGB one is tinted by its luminance)
  canTint: boolean
  // Prompt 167 (RP-11): the stored row; in a review package a tint pick is explored against it (never written)
  authorImage?: ImageRow | null
  // K-7 (Prompt 285): the open image's decoded picture (native depth), for the count at the file's maximum value
  native?: NativeDisplayBuffer | null
}

const EXPLORED_LABEL: Record<ExploreField, string> = { display_min: 'Min', display_max: 'Max', display_gamma: 'Gamma', inverted: 'Invert', channel_color: 'Tint', channel_tint_off: 'Tint' }
// the muted line naming what differs from the author's display (empty = nothing explored)
export function exploredSummary(imageId: string | null | undefined): string {
  const labels = [...new Set(exploredFields(imageId).map((f) => EXPLORED_LABEL[f]))]
  return labels.length === 0 ? '' : `Explored: ${labels.join(', ')}`
}

// the sample format a row is shown in (NULL = a file whose depth is not recorded: its 8-bit working picture)
export function formatOfRow(row: Pick<ImageRow, 'pixel_format' | 'nominal_max'> | null): PixelFormat {
  if (row?.pixel_format === 'float' || row?.pixel_format === 'ushort' || row?.pixel_format === 'uchar') return row.pixel_format
  return row?.nominal_max === 65535 ? 'ushort' : 'uchar'
}

// §8.6B (Prompt 133): Min / Max / Gamma / Invert / Auto / Reset + the disclosure line replace the old -10..+10 sliders and the Black / White fields. The orientation row stays
// directly under the heading, untouched.
function AdjustmentsPanel({ image, display, stats, imageId, disabled, onDisplayChange, onGestureBegin, onGestureEnd, onToggleInvert, onApplyRange, onReset, showClipping, onShowClipping, canTint, authorImage, native = null }: AdjustmentsPanelProps): JSX.Element {
  const viewOnly = useViewOnly()
  const fileMaxSaturation = useFileMaxSaturation(image, native)
  const detectorClipping = useDetectorClipping(image) // Prompt 301 (DC-1): counted on the full-resolution samples in main
  useExploreVersion()
  useExploreQuantVersion() // UI-27: the Tint swatches follow an explored Bands value
  const explored = viewOnly ? exploredSummary(image?.id) : ''
  // Prompt 178 (LK-2): an image a locked figure shows keeps its display, tint and orientation (main refuses too). Not in a review package: Explore stays free (LK-5).
  const locks = useImageLocks(viewOnly ? null : imageId)
  const lockedTip = viewOnly ? null : locks.display
  // Prompt 167 (RP-11): in a review package a tint pick is explored against the author's row instead of written
  const explore = (patch: { channel_color?: string; channel_tint_off: 0 | 1 }): boolean => {
    if (!viewOnly || !image) return false
    exploreImage(authorImage ?? image, patch)
    return true
  }
  return (
    <div className="bs-adjustments">
      <div className="bs-adjustments-heading">Adjustments</div>
      {explored && <div className="bs-adjustments-explored">{explored}</div>}
      {lockedTip && (
        <div className="bs-adjustments-explored" role="note" title={lockedTip}>
          {lockedTip}: display, tint and orientation are locked.
        </div>
      )}
      {/* Prompt 184 (RP-16): rotate / flip write the image; greyed in a review package (Explore display is the tint, range and gamma below) */}
      <ViewOnlyFieldset>
        <OrientationControls targetIds={imageId ? [imageId] : []} lockedTip={lockedTip} />
      </ViewOnlyFieldset>
      {/* the image's tint (user request 2026-12-05): the same control and the same two columns as a set channel; one write = one undo step; drawn on the canvas only. Placed under the
          rotation / flip row, above the display controls (user feedback, same day) */}
      {display && image && canTint && (
        <div className="bs-adjustments-tint">
          <span className="bs-adjustments-tint__label">Tint</span>
          <TintPicker
            colorHex={image.channel_color}
            tintOff={image.channel_tint_off === 1 || !image.channel_color}
            inverted={tintInvertedOf(image, display.inverted)}
            label="Image tint"
            disabled={disabled || (imageId !== null && image.id !== imageId)}
            lockedTip={lockedTip}
            onColor={(hex) => explore({ channel_color: hex, channel_tint_off: 0 }) || void runMutation(() => window.api.imageSet.updateChannelColor(image.id, hex)).then(() => notifyDataChanged('images'))}
            onOriginal={() => explore({ channel_tint_off: 1 }) || void runMutation(() => window.api.imageSet.updateChannelTintOff(image.id, true)).then(() => notifyDataChanged('images'))}
          />
        </div>
      )}
      {image && image.display_migrated === 2 && imageId && !viewOnly && (
        <div className="bs-display-notice" role="status">
          <span>Display updated to the new display-range model; this image may look slightly different. Your figure pixels and measurements are unchanged.</span>
          <button
            type="button"
            className="bs-btn bs-btn--sm bs-adjustments-reset"
            onClick={() => void window.api.images.dismissMigrationNotice(imageId).then(() => notifyDataChanged('images'))}
          >
            Dismiss
          </button>
        </div>
      )}
      {display && (
        <DisplayControls
          format={formatOfRow(image)}
          params={display}
          stats={stats}
          nominalMax={image?.nominal_max ?? null}
          saturationValue={image?.saturation_value ?? null}
          fileMaxSaturation={fileMaxSaturation}
          detectorClipping={detectorClipping}
          disabled={disabled || lockedTip !== null}
          onChange={onDisplayChange}
          onGestureBegin={onGestureBegin}
          onGestureEnd={onGestureEnd}
          onToggleInvert={onToggleInvert}
          onApplyRange={onApplyRange}
          onReset={onReset}
          instrument={{ min: image?.instrument_min ?? null, max: image?.instrument_max ?? null }}
          showClipping={showClipping}
          onShowClipping={onShowClipping}
          fileName={image?.original_filename ?? ''}
          // DP-28: between choosing another image and its row / statistics arriving, the panel still shows the previous image - nothing may act on it
          stale={image !== null && imageId !== null && image.id !== imageId}
        />
      )}
    </div>
  )
}

export default AdjustmentsPanel
