import type { JSX } from 'react'

// Prompt 318 (AL-1): the winking membrane mascot, drawn locally in the minimal style (a tilted rounded card with lane ticks and a smile). Prompt 317 makes the shared
// mascot component; this file is the one place to swap for it. Colours are tokens only (the card is the brand navy family, the cheeks the band colour).
function AssembleMascot({ size = 72 }: { size?: number }): JSX.Element {
  return (
    <svg className="bs-al-mascot" width={size} height={size} viewBox="0 0 72 72" aria-hidden="true" focusable="false">
      <g transform="rotate(-6 36 36)">
        <rect x="10" y="9" width="52" height="54" rx="9" fill="var(--bs-bg-panel)" stroke="var(--bs-brand-navy)" strokeWidth="3" />
        <g stroke="var(--bs-band-grey-soft)" strokeWidth="2.4" strokeLinecap="round">
          <path d="M16 22h3.5M16 30h3.5M16 38h3.5M16 46h3.5" />
        </g>
        <g fill="var(--bs-brand-navy)">
          <circle cx="33" cy="30" r="2.8" />
        </g>
        <path d="M43 30.5c1.4-3.2 4.6-3.2 6 0" fill="none" stroke="var(--bs-brand-navy)" strokeWidth="2.4" strokeLinecap="round" />
        <circle cx="28" cy="38" r="2.6" fill="var(--bs-band)" opacity="0.35" />
        <circle cx="51" cy="38" r="2.6" fill="var(--bs-band)" opacity="0.35" />
        <path d="M32 41.5c3.5 5 11 5 14.5 0" fill="none" stroke="var(--bs-band)" strokeWidth="3" strokeLinecap="round" />
      </g>
    </svg>
  )
}

export default AssembleMascot
