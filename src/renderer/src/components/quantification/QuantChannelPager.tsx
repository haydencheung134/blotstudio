import { pagerStep, pagerText, type QuantLayerInfo } from '../../../../shared/quantLayers'
import { tintSwatchStyle } from '../channels/tintSwatch'
import './QuantChannelPager.css'

interface QuantChannelPagerProps {
  channels: QuantLayerInfo[]
  activeId: string | null
  onSelect: (imageId: string) => void
}

// §8.9.13 — one button per channel of the set (`C1`, `C2`, …), the active one pressed. The caller decides what choosing a channel
// does (single-layer view: switch the open layer; combined view: set the engaged layer) — this control only reads and writes
// the ONE shared active-channel state it is given. The full "C1 · Title" is each button's hover text; Left/Right on a focused
// button also moves to the previous / next channel.
function QuantChannelPager({ channels, activeId, onSelect }: QuantChannelPagerProps): JSX.Element | null {
  const current = channels.find((c) => c.id === activeId) ?? null
  if (!current) return null
  return (
    <div className="bs-quant-pager" role="group" aria-label="Active channel">
      {channels.map((channel) => {
        const label = pagerText(channel)
        const active = channel.id === current.id
        return (
          <button
            key={channel.id}
            type="button"
            className={`bs-btn-bare bs-quant-pager__button${active ? ' bs-quant-pager__button--active' : ''}`}
            title={label.title}
            aria-pressed={active}
            onClick={() => onSelect(channel.id)}
            onKeyDown={(event) => {
              if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
              event.preventDefault()
              const next = pagerStep(channels, channel.id, event.key === 'ArrowLeft' ? -1 : 1)
              if (next !== null) onSelect(next)
            }}
          >
            <span className="bs-quant-pager__swatch" style={tintSwatchStyle(channel.color ?? '#ffffff', channel.inverted === true)} aria-hidden="true" />
            {channel.slot ?? 'Ch'}
          </button>
        )
      })}
    </div>
  )
}

export default QuantChannelPager
