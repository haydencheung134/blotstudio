import './CropCard.css'

// The crop card's channel bubble (`bs-crop-channel-bubble`), extracted so the Crop section and the
// MW-marker section (§8.4.4) share ONE control instead of two copies. `partial` is the multi-
// selection mixed state: the applied colour as a dashed outline ring, never filled.
export type BubbleState = 'applied' | 'partial' | 'none'

interface ChannelBubbleProps {
  label: string
  state: BubbleState
  title: string
  onClick: () => void
  disabled?: boolean
  // Longer labels (`Automatic`, `Entry · Protein`): same bubble, just allowed to be wider.
  wide?: boolean
}

function ChannelBubble({ label, state, title, onClick, disabled = false, wide = false }: ChannelBubbleProps): JSX.Element {
  return (
    <button
      type="button"
      className={`bs-btn-bare bs-crop-channel-bubble${state === 'applied' ? ' bs-crop-channel-bubble--applied' : ''}${
        state === 'partial' ? ' bs-crop-channel-bubble--partial' : ''
      }${wide ? ' bs-crop-channel-bubble--wide' : ''}`}
      aria-pressed={state === 'partial' ? 'mixed' : state === 'applied'}
      title={title}
      disabled={disabled}
      onClick={onClick}
    >
      {label}
    </button>
  )
}

export default ChannelBubble
