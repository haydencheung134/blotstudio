import * as React from 'react'

export type TypeIconType = 'folder' | 'folderOpen' | 'folder-open' | 'folder-arrow' | 'image' | 'imageSet' | 'imageSetOpen' | 'figurePanel' | 'figurePanelTemplate' | 'file' | 'archive' | 'drive'

// §7.1.9 (rev 207) — the accent of the figure-TEMPLATE glyph. Distinct from every other row type's colour (folder slate, image
// blue, image set violet, figure green) and legible on the row hover (#f0f0f0) and selected backgrounds. The glyph sets it
// itself, so it is the same in every place a template icon appears (trees, My Figures list, search results, the Go to figure
// chooser, the Trash badge) regardless of the surrounding text colour.
export const TEMPLATE_ACCENT = '#d97706'

interface TypeIconProps {
  type: TypeIconType
  size?: number
  className?: string
}

function TypeIcon({ type, size = 16, className }: TypeIconProps): JSX.Element {
  const uid = React.useId()

  if (type === 'folder') {
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" fill="currentColor" className={className}>
        <path d="M2 4.6h4l1.4 1.5H14v7.3H2z" />
      </svg>
    )
  }

  // OPEN folder (§7.1.9): far more distinct from the closed glyph. The back panel stands tall behind a front lid that
  // is thrown WIDE open (a flat parallelogram spanning the whole width, slanted hard), with a clear gap between them.
  // Same 16x16 box, so the row height and layout never change.
  if (type === 'folderOpen') {
    const maskId = `folder-open-${uid}`
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" fill="currentColor" className={className}>
        <mask id={maskId}>
          <rect width="16" height="16" fill="#fff" />
          <path d="M-1 7.1h18" stroke="#000" strokeWidth="1.4" />
        </mask>
        <g mask={`url(#${maskId})`}>
          <path d="M2.4 1.8h3.6l1.4 1.5H13.6V8H2.4z" />
          <path d="M0.4 7.5h15.2l-3.1 6.4H3.5z" />
        </g>
      </svg>
    )
  }

  // §8.2.1 (rev 235): the Browse button glyph — a yellow-amber folder with an open front flap, in the spirit of a file-manager folder
  // (own drawing, no OS artwork). Fixed colours, so it reads on the light and dark themes alike.
  if (type === 'folder-open') {
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" className={className}>
        <path d="M1.5 12.6V3.4h4.2l1.3 1.5h6.5v2.2" fill="#e8a317" stroke="#b27608" strokeWidth=".6" strokeLinejoin="round" />
        <path d="M3.6 7.2h12l-2.4 5.4H1.2z" fill="#ffd45e" stroke="#b27608" strokeWidth=".6" strokeLinejoin="round" />
      </svg>
    )
  }

  // Prompt 270 (B-14): the path-bar "Browse for a folder to show here" glyph - the same amber folder with an arrow going into it,
  // so it differs from the header's file button (folder-open).
  if (type === 'folder-arrow') {
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" className={className}>
        <path d="M1.5 13V3.4h4.2l1.3 1.5h7.5V13z" fill="#e8a317" stroke="#b27608" strokeWidth=".6" strokeLinejoin="round" />
        <path d="M3.6 8.6h5.2M6.6 6.4l2.4 2.2-2.4 2.2" fill="none" stroke="#5a3a00" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    )
  }

  if (type === 'image') {
    const maskId = `img-${uid}`
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" fill="currentColor" className={className}>
        <mask id={maskId}>
          <rect x="2" y="3.2" width="12" height="9.6" rx="1.4" fill="#fff" />
          <circle cx="5.7" cy="6.4" r="1.35" fill="#000" />
          <path d="M1.4 13.6 6 9l2 2 2.7-2.7 3.9 4.2v1.1z" fill="#000" />
        </mask>
        <rect x="2" y="3.2" width="12" height="9.6" rx="1.4" mask={`url(#${maskId})`} />
      </svg>
    )
  }

  if (type === 'imageSet') {
    const maskId = `set-${uid}`
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" fill="currentColor" className={className}>
        <mask id={maskId}>
          <rect x="2" y="5" width="10" height="8" rx="1.1" fill="#fff" />
          <circle cx="4.6" cy="7.5" r="1.1" fill="#000" />
          <path d="M1.6 13.3 5 9.9l1.7 1.7L8.7 9.6l3.3 3.4v.3z" fill="#000" />
        </mask>
        <rect x="4" y="3" width="10" height="8" rx="1.1" opacity=".42" />
        <rect x="2" y="5" width="10" height="8" rx="1.1" mask={`url(#${maskId})`} />
      </svg>
    )
  }

  // Expanded image set (§7.1.9 rev 179): the SAME two layers pulled apart along the 45 degree
  // diagonal — back layer toward the top-right, front layer toward the bottom-left, a small gap and
  // no overlap — each at ~74% scale so the pair balances inside 16x16. The front layer keeps its
  // sun-and-ridge cut-out (the closed glyph's mask, scaled and moved with it) and the back layer
  // keeps its reduced opacity.
  if (type === 'imageSetOpen') {
    const maskId = `set-open-${uid}`
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" fill="currentColor" className={className}>
        <mask id={maskId}>
          <rect x="1.4" y="8.5" width="7.4" height="5.9" rx="0.8" fill="#fff" />
          <circle cx="3.32" cy="10.35" r="0.81" fill="#000" />
          <path d="M1.1 14.64L3.62 12.13L4.88 13.38L6.36 11.9L8.8 14.42V14.64Z" fill="#000" />
        </mask>
        <rect x="7.2" y="1.6" width="7.4" height="5.9" rx="0.8" opacity=".42" />
        <rect x="1.4" y="8.5" width="7.4" height="5.9" rx="0.8" mask={`url(#${maskId})`} />
      </svg>
    )
  }

  // Prompt 136: a scan archive (.zip) - a box with a zipper band, deliberately NOT the image glyph.
  if (type === 'archive') {
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" className={className}>
        <path d="M2.2 4.2h11.6v9.1H2.2z" />
        <path d="M2.2 4.2 3.6 2.2h8.8l1.4 2" />
        <path d="M8 4.4v5.6" strokeDasharray="1.3 1.1" />
        <rect x="6.5" y="9.6" width="3" height="2.4" rx=".5" fill="currentColor" stroke="none" />
      </svg>
    )
  }

  if (type === 'file') {
    const maskId = `file-${uid}`
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" fill="currentColor" className={className}>
        <mask id={maskId}>
          <path d="M3 1.6h6.2L13 5.4V13a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V2.6a1 1 0 0 1 1-1z" fill="#fff" />
          <path d="M9.1 1.8v3.4h3.4z" fill="#000" />
        </mask>
        <path d="M3 1.6h6.2L13 5.4V13a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V2.6a1 1 0 0 1 1-1z" mask={`url(#${maskId})`} />
      </svg>
    )
  }

  if (type === 'drive') {
    const maskId = `drive-${uid}`
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" fill="currentColor" className={className}>
        <mask id={maskId}>
          <rect x="1.5" y="6" width="13" height="5.6" rx="1.4" fill="#fff" />
          <circle cx="12" cy="8.8" r="0.9" fill="#000" />
        </mask>
        <rect x="1.5" y="6" width="13" height="5.6" rx="1.4" mask={`url(#${maskId})`} />
      </svg>
    )
  }

  // §7.1.9 (rev 207) — a TEMPLATE is the figure glyph's SAME grid, but empty: a solid outline with the cell dividers dashed
  // (blank cells), in the accent colour — a "blank form" next to the figure's filled grid. Same 16x16 box as every row icon.
  if (type === 'figurePanelTemplate') {
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.1" className={className} style={{ color: TEMPLATE_ACCENT }}>
        <rect x="2.5" y="3.5" width="11" height="9" rx="1.1" />
        <g strokeDasharray="1.3 1" strokeWidth="0.9">
          <path d="M5.2 3.6v8.8M2.6 6.1h10.8M7.9 6.2v6.2M10.5 6.2v6.2" />
        </g>
      </svg>
    )
  }

  const maskId = `fig-${uid}`
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" fill="currentColor" className={className}>
      <mask id={maskId}>
        <rect x="2" y="3" width="12" height="10" rx="1.1" fill="#fff" />
        <rect x="4.6" y="3" width="1.2" height="10" fill="#000" />
        <rect x="2" y="5.5" width="12" height="1.2" fill="#000" />
        <rect x="7.4" y="6.7" width="1" height="6.3" fill="#000" />
        <rect x="9.8" y="6.7" width="1" height="6.3" fill="#000" />
        <rect x="12.2" y="6.7" width="1" height="6.3" fill="#000" />
      </mask>
      <rect x="2" y="3" width="12" height="10" rx="1.1" mask={`url(#${maskId})`} />
    </svg>
  )
}

// §8.2.4 (rev 207) — the glyph of the drop cue shown on an IMAGE row while dragging import-strip files over it: the `Combine as
// set` group glyph for a plain drop, which becomes the `Replace` glyph (swap / exchange arrows) the moment Alt is held. Lives
// here, the app's one shared icon module. 14px, currentColor.
export function DropCueIcon({ kind, size = 14 }: { kind: 'combine' | 'replace'; size?: number }): JSX.Element {
  if (kind === 'combine') return <TypeIcon type="imageSet" size={size} />
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2.5 5.2h10.2M10.2 2.7l2.5 2.5-2.5 2.5" />
      <path d="M13.5 10.8H3.3M5.8 8.3l-2.5 2.5 2.5 2.5" />
    </svg>
  )
}

export default TypeIcon
