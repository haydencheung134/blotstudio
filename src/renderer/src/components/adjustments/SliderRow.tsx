import Stepper, { useHoverArrowStep } from '../common/Stepper'
import './SliderRow.css'

export interface SliderRowProps {
  label: string
  min: number
  max: number
  step: number
  decimals: number
  value: number
  disabled: boolean
  onChange: (value: number) => void
  numberClassName?: string
}

// Shared by the main Adjustments panel and Assign Channels. Hover arrow-key handling covers
// both the first-line label/Stepper cluster and the full-width second-line native range input.
function SliderRow({ label, min, max, step, decimals, value, disabled, onChange, numberClassName }: SliderRowProps): JSX.Element {
  const hover = useHoverArrowStep({ enabled: !disabled, min, max, step, decimals, value, onChange })

  return (
    <div className="bs-slider-row" onMouseEnter={hover.onMouseEnter} onMouseLeave={hover.onMouseLeave}>
      <div className="bs-slider-row-header">
        <span>{label}</span>
        <Stepper
          value={value}
          min={min}
          max={max}
          step={step}
          decimals={decimals}
          disabled={disabled}
          onChange={onChange}
          numberClassName={numberClassName}
          ariaLabel={label}
        />
      </div>
      <div className="bs-slider-row-controls">
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          onChange={(event) => onChange(parseFloat(event.target.value))}
        />
      </div>
    </div>
  )
}

export default SliderRow
