// §10.0.7 (rev 203) — the My Figures right-click menu icons, in ONE module. Monochrome (`currentColor`), 16 px, designed to
// read at that size: a 3x3 grid is the base; INSERT = a highlighted new band (row/column) with a plus; DELETE = a struck
// band (cross-out); MERGE/SPLIT = cells joined/divided with arrows. They inherit the item's colour, so a disabled item's
// icon greys out with its label.
import type { JSX } from 'react'
import { PickedIcon } from '../pickedIcons'
import { bracketIconGeometry, type BracketEdge } from '../../../../shared/bracketIcon'

const S = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round', strokeLinejoin: 'round' } as const

function Svg({ children }: { children: React.ReactNode }): JSX.Element {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      {children}
    </svg>
  )
}

// A 3x3 grid; `omit` hides inner lines (for merge).
function Grid({ opacity = 1 }: { opacity?: number }): JSX.Element {
  return (
    <g {...S} opacity={opacity}>
      <rect x="1.5" y="2.5" width="13" height="11" rx="1" />
      <path d="M5.83 2.5v11M10.17 2.5v11M1.5 6.17h13M1.5 9.83h13" />
    </g>
  )
}

const BAND = { fill: 'currentColor', opacity: 0.32, stroke: 'none' } as const
const PLUS = (x: number, y: number): JSX.Element => <path d={`M${x - 1.6} ${y}h3.2M${x} ${y - 1.6}v3.2`} {...S} strokeWidth={1.4} />
const CROSS = (x: number, y: number): JSX.Element => <path d={`M${x - 1.6} ${y - 1.6}l3.2 3.2M${x + 1.6} ${y - 1.6}l-3.2 3.2`} {...S} strokeWidth={1.5} />

const ICONS = {
  // --- structure -------------------------------------------------------------------------------------------------------------
  // Prompt 287 (K-20): the picked icons (I-13 split, I-14..I-17 add row / column, I-18 merge) from the one icon module, so the menu and the toolbar draw the same picture
  insertRowAbove: () => <PickedIcon name="insertRowAbove" />,
  insertRowBelow: () => <PickedIcon name="insertRowBelow" />,
  insertColumnLeft: () => <PickedIcon name="insertColumnLeft" />,
  insertColumnRight: () => <PickedIcon name="insertColumnRight" />,
  deleteRow: () => (<Svg><Grid opacity={0.7} /><rect x="1.5" y="6.17" width="13" height="3.66" {...BAND} />{CROSS(8, 8)}</Svg>),
  deleteColumn: () => (<Svg><Grid opacity={0.7} /><rect x="5.83" y="2.5" width="4.34" height="11" {...BAND} />{CROSS(8, 8)}</Svg>),
  merge: () => <PickedIcon name="merge" />,
  split: () => <PickedIcon name="split" />,
  rowSpacing: () => <PickedIcon name="rowSpacing" />,
  // --- cell content ------------------------------------------------------------------------------------------------------------
  setImage: () => (<Svg><g {...S}><rect x="1.5" y="2.5" width="13" height="11" rx="1.4" /><circle cx="5.4" cy="6" r="1.2" /><path d="M2 12.6l3.6-3.4 2.4 2.2 2.4-2.6 3.6 3.8" /></g></Svg>),
  insertLabel: () => (<Svg><g {...S}><path d="M1.8 3.5h8l3.4 4.5-3.4 4.5h-8z" /></g>{PLUS(6, 8)}</Svg>),
  swapSide: () => (<Svg><g {...S}><path d="M2 5.2h10.5M10.2 2.9l2.3 2.3-2.3 2.3M14 10.8H3.5M5.8 8.5l-2.3 2.3 2.3 2.3" /></g></Svg>),
  resetFormat: () => (<Svg><g {...S}><path d="M3 8a5 5 0 1 0 1.6-3.7" /><path d="M2.6 2v3.4h3.4" /></g></Svg>),
  borderLength: () => (<Svg><g {...S}><path d="M1.8 8h12.4M1.8 5.2v5.6M14.2 5.2v5.6" /></g></Svg>),
  // Prompt 324 (spec Rev 343 BD-1): Borders `Width %` / `Height %` - a horizontal and a vertical double arrow
  borderWidth: () => (<Svg><g {...S}><path d="M2 8h12M4.6 5.4 2 8l2.6 2.6M11.4 5.4 14 8l-2.6 2.6" /></g></Svg>),
  borderHeight: () => (<Svg><g {...S}><path d="M8 2v12M5.4 4.6 8 2l2.6 2.6M5.4 11.4 8 14l2.6-2.6" /></g></Svg>),
  removeShape: () => (<Svg><g {...S} opacity={0.7}><path d="M2.5 13 8 3l5.5 10z" /></g>{CROSS(8, 9.6)}</Svg>),
  // Spec Rev 338 FE-6 (Prompt 309): a two-column key table, the code column shaded
  sampleKey: () => (<Svg><g {...S}><rect x="1.5" y="2.5" width="13" height="11" rx="1" /><path d="M5.5 2.5v11M1.5 6h13M7.5 8.6h5M7.5 11h3.6" /></g><rect x="1.5" y="6" width="4" height="7.5" {...BAND} /></Svg>),
  goToSource: () => (<Svg><g {...S}><path d="M7 3H3.2a.7.7 0 0 0-.7.7v9.1c0 .4.3.7.7.7h9.1c.4 0 .7-.3.7-.7V9" /><path d="M9.6 2.5h3.9v3.9M13.5 2.5 7.4 8.6" /></g></Svg>),
  // --- clipboard (for menus that offer them) -----------------------------------------------------------------------------------
  cut: () => (<Svg><g {...S}><circle cx="4.4" cy="11.8" r="1.9" /><circle cx="11.6" cy="11.8" r="1.9" /><path d="M5.6 10.3 11.8 2.5M10.4 10.3 4.2 2.5" /></g></Svg>),
  copy: () => (<Svg><g {...S}><rect x="5.5" y="5.5" width="8" height="8.5" rx="1" /><path d="M10.5 3.5v-.3a.7.7 0 0 0-.7-.7H3.2a.7.7 0 0 0-.7.7v7.1a.7.7 0 0 0 .7.7h.3" /></g></Svg>),
  paste: () => (<Svg><g {...S}><rect x="2.5" y="3" width="9" height="10.5" rx="1" /><path d="M5 3V2h4v1M5 6.5h4M5 9h4M8.5 11.5h5.2M11.6 9.4l2.1 2.1-2.1 2.1" /></g></Svg>),
  clear: () => (<Svg><g {...S}><rect x="2.5" y="2.5" width="11" height="11" rx="1.2" />{null}<path d="M5.7 5.7l4.6 4.6M10.3 5.7l-4.6 4.6" /></g></Svg>)
} as const

export type FigureMenuIconName = keyof typeof ICONS

export function FigureMenuIcon({ name }: { name: FigureMenuIconName }): JSX.Element {
  return ICONS[name]()
}

// Spec Rev 338 FE-1 (Prompt 308): a bracket entry's 16 px icon - the cell faint, its painted edge(s) bold with the bracket ticks, from bracketIconGeometry
// (the figure's own bracket geometry), so it reads like the border presets and shows the side and the direction the bracket will have.
export function BracketIcon({ edges, value }: { edges: readonly BracketEdge[]; value: number }): JSX.Element {
  const g = bracketIconGeometry(edges, value)
  return (
    <svg width={g.size} height={g.size} viewBox={`0 0 ${g.size} ${g.size}`} aria-hidden="true" focusable="false" data-bracket-icon={edges.join(',')} data-bracket-sign={value < 0 ? 'out' : 'in'}>
      <rect x={g.cell.x} y={g.cell.y} width={g.cell.width} height={g.cell.height} fill="none" stroke="currentColor" strokeWidth={1} strokeDasharray="1.5,1.5" opacity={0.35} />
      {[...g.lines, ...g.ticks].map((l, i) => (
        <line key={i} x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} stroke="currentColor" strokeWidth={1.2} strokeLinecap="round" />
      ))}
    </svg>
  )
}
