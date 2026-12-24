import { useRef, useState } from 'react'
import { BAND_CHOICES, BAND_HELPER, BAND_LABEL, bandFromQuantInverted, bandKeyAction, bandTooltip, floatWhiteLine, selectBand } from './bandColour'

interface BandColourControlProps {
  quantInverted: boolean
  isFloat: boolean
  // a float image's data maximum (image_stats.data_max) - the reference of its Dark bands; null until the statistics arrive
  dataMax?: number | null
  // The card element: the plots above/below size their width from it (§8.9.8), so it is forwarded, not wrapped.
  cardRef: React.RefObject<HTMLDivElement>
  onToggle: (next: boolean) => void
  // Prompt 178 (LK-2, user decision "Refuse all three"): `Used in locked figure "Fig 2"` when a locked figure charts this image - both choices disabled
  lockedTip?: string | null
}

// §8.9.3 (rev 235): `Bands are: Bright | Dark` + one muted helper line, in the same neutral card the checkbox used.
function BandColourControl({ quantInverted, isFloat, dataMax = null, cardRef, onToggle, lockedTip = null }: BandColourControlProps): JSX.Element {
  const current = bandFromQuantInverted(quantInverted)
  const buttons = useRef<Array<HTMLButtonElement | null>>([])
  const [focusIndex, setFocusIndex] = useState<number | null>(null)
  const activeIndex = BAND_CHOICES.indexOf(current)

  return (
    // Prompt 220 (spec Rev 301 TU-51): the Quantification tour's Invert step points here (`quant-invert`; its `Dark` segment is Quantify's Invert)
    <div ref={cardRef} className="bs-quant-invert-toggle bs-band-colour" title={lockedTip ?? bandTooltip(isFloat, dataMax)} data-tutorial="quant-invert">
      <div className="bs-band-colour__row">
        <span className="bs-quant-invert-toggle__label" id="bs-band-colour-label">Bands are:</span>
        <div className="bs-band-colour__segments" role="radiogroup" aria-labelledby="bs-band-colour-label">
          {BAND_CHOICES.map((choice, index) => (
            <button
              key={choice}
              ref={(el) => { buttons.current[index] = el }}
              type="button"
              role="radio"
              data-band={choice}
              aria-checked={choice === current}
              disabled={lockedTip !== null}
              tabIndex={(focusIndex ?? activeIndex) === index ? 0 : -1}
              className={`bs-btn-bare bs-band-colour__segment${choice === current ? ' bs-band-colour__segment--active' : ''}`}
              onFocus={() => setFocusIndex(index)}
              onBlur={() => setFocusIndex(null)}
              onClick={() => selectBand(current, choice, onToggle)}
              onKeyDown={(event) => {
                const action = bandKeyAction(event.key, index)
                if (!action) return
                event.preventDefault()
                if (action.focus !== undefined) buttons.current[action.focus]?.focus()
                if (action.select !== undefined) selectBand(current, BAND_CHOICES[action.select], onToggle)
              }}
            >
              {BAND_LABEL[choice]}
            </button>
          ))}
        </div>
      </div>
      <div className="bs-band-colour__helper">{BAND_HELPER}</div>
      {isFloat && <div className="bs-band-colour__helper">{floatWhiteLine(dataMax)}</div>}
    </div>
  )
}

export default BandColourControl
