import { CHANNEL_COLOR_SWATCHES, HEATMAP_TINT, isHeatmapTint } from '../../../../shared/channelColors'
import { tintPairLabel } from '../../../../shared/channelBlend'
import { tintSwatchStyle } from './tintSwatch'
import './ChannelsPanel.css'

// §8.7 / CH-5: the tint row - `Original`, the colour swatches and the Heatmap scale. ONE control, used by a set's channel cards and (user request 2026-12-05) by a lone image's
// Adjustments panel; both write the same two columns (channel_color, channel_tint_off) of that image. Swatches are two-tone and follow the image's own Invert.
interface TintPickerProps {
  colorHex: string | null
  tintOff: boolean
  inverted: boolean
  label: string // the aria-label of the row
  disabled?: boolean
  // Prompt 178 (LK-2): `Used in locked figure "Fig 2"` - every swatch disabled, with this as its tooltip (main refuses the write too)
  lockedTip?: string | null
  onColor: (hex: string) => void
  onOriginal: () => void
}

function TintPicker({ colorHex, tintOff, inverted, label, disabled: disabledProp = false, lockedTip = null, onColor, onOriginal }: TintPickerProps): JSX.Element {
  const originalActive = tintOff
  const disabled = disabledProp || lockedTip !== null
  return (
    <div className="bs-channel-tints" onClick={(event) => event.stopPropagation()} aria-label={label}>
      <button type="button" className={`bs-btn-bare bs-channel-tint bs-channel-tint--original${originalActive ? ' bs-channel-tint--active' : ''}`} aria-label="Original" title={lockedTip ?? 'Original'} disabled={disabled} onClick={onOriginal}>O</button>
      {CHANNEL_COLOR_SWATCHES.map((swatch) => {
        const active = !originalActive && colorHex?.toLowerCase() === swatch.hex
        return <button key={swatch.hex} type="button" className={`bs-btn-bare bs-channel-tint${active ? ' bs-channel-tint--active' : ''}`} style={tintSwatchStyle(swatch.hex, inverted)} aria-label={swatch.name} title={lockedTip ?? tintPairLabel(swatch.name, swatch.hex, inverted)} disabled={disabled} onClick={() => onColor(swatch.hex)} />
      })}
      {/* the Heatmap tint (user request 2026-12-05): a colour scale, dark blue at low signal to red at high; reversed with Invert */}
      <button type="button" className={`bs-btn-bare bs-channel-tint${!originalActive && isHeatmapTint(colorHex) ? ' bs-channel-tint--active' : ''}`} style={tintSwatchStyle(HEATMAP_TINT, inverted)} aria-label="Heatmap" title={lockedTip ?? tintPairLabel('heatmap', HEATMAP_TINT, inverted)} disabled={disabled} onClick={() => onColor(HEATMAP_TINT)} />
    </div>
  )
}

export default TintPicker
