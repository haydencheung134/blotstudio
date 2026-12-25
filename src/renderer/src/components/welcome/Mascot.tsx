// Prompt 317 (spec Rev 341 WP-1, DEFAULT): THE membrane mascot - a tilted rounded card with lane ticks and a face, in the minimal style of the welcome mock-up. One component
// for the welcome page (`smile`) and the Assemble landing (`wink`, Prompt 318). Tokens only: the card edge and eyes are the brand navy family (the theme's strong text in
// dark themes), the cheeks and smile the band magenta, the lane ticks the soft band grey.
import './Mascot.css'

export type MascotVariant = 'smile' | 'wink'

export interface MascotProps {
  size?: number
  variant?: MascotVariant
  className?: string
}

export function Mascot({ size = 80, variant = 'smile', className }: MascotProps): JSX.Element {
  return (
    <svg
      className={`bs-mascot bs-mascot--${variant}${className ? ` ${className}` : ''}`}
      width={size}
      height={size}
      viewBox="0 0 72 72"
      aria-hidden="true"
      focusable="false"
      data-mascot={variant}
    >
      <g transform="rotate(-6 36 36)">
        <rect className="bs-mascot__card" x="10" y="9" width="52" height="54" rx="9" strokeWidth="3" />
        <path className="bs-mascot__ticks" d="M16 22h3.5M16 30h3.5M16 38h3.5M16 46h3.5" strokeWidth="2.4" strokeLinecap="round" />
        <circle className="bs-mascot__eye" cx="33" cy="30" r="2.8" />
        {variant === 'wink' ? (
          <path className="bs-mascot__wink" d="M43 30.5c1.4-3.2 4.6-3.2 6 0" fill="none" strokeWidth="2.4" strokeLinecap="round" />
        ) : (
          <circle className="bs-mascot__eye" cx="46" cy="30" r="2.8" />
        )}
        <circle className="bs-mascot__cheek" cx="28" cy="38" r="2.6" />
        <circle className="bs-mascot__cheek" cx="51" cy="38" r="2.6" />
        <path className="bs-mascot__smile" d="M32 41.5c3.5 5 11 5 14.5 0" fill="none" strokeWidth="3" strokeLinecap="round" />
      </g>
    </svg>
  )
}

export default Mascot
