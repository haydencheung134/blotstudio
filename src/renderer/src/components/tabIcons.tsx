import { useId } from 'react'
import type { TabId } from '../../../shared/tabLabels'
import './tabIcons.css'

// Prompt 316 (spec Rev 341 TB-2, TB-3): the three tab icons from the user's `Tabs individual logos.svg`, drawn here as inline SVG in ONE module so the title bar (16-18 px),
// the welcome page (P317) and the Assemble landing (P318) draw the same marks at any size:
//   - Prepare = option 1A: four crop corners around a row of bands;
//   - Assemble = option 2C: a label column beside two rows of bands;
//   - Gallery = option 3H: a finished figure card over an earlier one.
// Lines are `currentColor` (they follow the text colour of the place they sit in). The bands are `currentColor` too, except in an OPEN icon (`open`: the open tab, or a
// big illustration that stands for a tab) where they are `--bs-band` magenta and the Gallery's back card is `--bs-band-soft`. Three bands from 33 px up (the mock: three at
// 48 px and above), two at 32 px and below. The hover motion lives in tabIcons.css: only the parts marked `bs-tab-icon__move` move, by transform only, so the label beside
// the icon and the tab's width never change; Motion Reduced / Off draw none.

export const TAB_ICON_SMALL_MAX = 32 // two bands at this size and below

export interface TabIconProps {
  tab: TabId
  size?: number
  open?: boolean
  className?: string
}

// one band: a rounded bar (the minimal model of the welcome mock)
function Band({ x, y, w, h }: { x: number; y: number; w: number; h: number }): JSX.Element {
  return <rect className="bs-tab-icon__band" x={x} y={y - h / 2} width={w} height={h} rx={h / 2} />
}

// a row of bands centred on (cx, cy): two (small) or three (large)
function BandRow({ cx, cy, small, span, thin = false }: { cx: number; cy: number; small: boolean; span: number; thin?: boolean }): JSX.Element {
  const count = small ? 2 : 3
  const gap = small ? span * 0.22 : span * 0.1 // a clear gap at tab size, so two bands never merge into one dash
  const w = (span - gap * (count - 1)) / count
  const h = thin ? 2.2 : small ? 2.6 : 2.4
  const left = cx - span / 2
  return (
    <>
      {Array.from({ length: count }, (_, i) => (
        <Band key={i} x={left + i * (w + gap)} y={cy} w={w} h={h} />
      ))}
    </>
  )
}

function PrepareMarks({ small }: { small: boolean }): JSX.Element {
  return (
    <>
      <path className="bs-tab-icon__move bs-tab-icon__corner bs-tab-icon__corner--tl" d="M3 8V3h5" />
      <path className="bs-tab-icon__move bs-tab-icon__corner bs-tab-icon__corner--tr" d="M16 3h5v5" />
      <path className="bs-tab-icon__move bs-tab-icon__corner bs-tab-icon__corner--bl" d="M3 16v5h5" />
      <path className="bs-tab-icon__move bs-tab-icon__corner bs-tab-icon__corner--br" d="M21 16v5h-5" />
      <BandRow cx={12} cy={12} small={small} span={small ? 11 : 12.8} />
    </>
  )
}

// TB2-5 (Prompt 320): each band of the Assemble grid is its own CELL piece, so on hover the pieces fly in from scattered places (offset, turned, smaller) and snap into the
// grid one after another (`bs-tab-icon__cell--<n>` sets each piece's start and its turn in the stagger, tabIcons.css). At rest every piece sits exactly where BandRow puts it.
function CellRow({ cx, cy, small, span, first }: { cx: number; cy: number; small: boolean; span: number; first: number }): JSX.Element {
  const count = small ? 2 : 3
  const gap = small ? span * 0.22 : span * 0.1
  const w = (span - gap * (count - 1)) / count
  const h = small ? 2.2 : 2.4
  const left = cx - span / 2
  return (
    <>
      {Array.from({ length: count }, (_, i) => (
        <g key={i} className={`bs-tab-icon__move bs-tab-icon__cell bs-tab-icon__cell--${first + i}`}>
          <Band x={left + i * (w + gap)} y={cy} w={w} h={h} />
        </g>
      ))}
    </>
  )
}

function AssembleMarks({ small }: { small: boolean }): JSX.Element {
  const count = small ? 2 : 3
  return (
    <>
      <rect x="2.5" y="3.5" width="19" height="17" rx="1.5" />
      <path d="M8.5 3.5v17M2.5 12h19" />
      <CellRow cx={15} cy={7.75} small={small} span={small ? 9.6 : 10.6} first={1} />
      <CellRow cx={15} cy={16.25} small={small} span={small ? 9.6 : 10.6} first={1 + count} />
    </>
  )
}

function GalleryMarks({ small, clipId }: { small: boolean; clipId: string }): JSX.Element {
  return (
    <>
      <defs>
        {/* everything except the front card and a thin gap around it: the back card is hidden behind the front one without painting a background */}
        <clipPath id={clipId}>
          <path clipRule="evenodd" d="M-4 -4H28V28H-4Z M1.2 7.7H17.8V21.3H1.2Z" />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clipId})`}>
        <g className="bs-tab-icon__move bs-tab-icon__fan">
          <rect className="bs-tab-icon__back" x="7" y="2.5" width="14.5" height="11" rx="2" transform="rotate(9 14.25 8)" />
        </g>
      </g>
      {/* TB2-5 (Prompt 320): on hover the front card lifts a little while the back card fans out */}
      <g className="bs-tab-icon__move bs-tab-icon__lift">
        <rect x="2.5" y="9" width="14" height="11" rx="2" />
        <BandRow cx={9.5} cy={14.5} small={small} span={small ? 8.6 : 9.4} />
      </g>
    </>
  )
}

export function TabIcon({ tab, size = 18, open = false, className }: TabIconProps): JSX.Element {
  const small = size <= TAB_ICON_SMALL_MAX
  const clipId = `bs-tab-icon-clip-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  return (
    <svg
      className={`bs-tab-icon bs-tab-icon--${tab}${open ? ' bs-tab-icon--open' : ''}${className ? ` ${className}` : ''}`}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      strokeWidth={small ? (tab === 'myFigures' ? 1.5 : 1.8) : 2} // the small Assemble grid has the most lines: thinner, so its cells stay open
      strokeLinecap="round"
      strokeLinejoin="round"
      data-tab-icon={tab}
      data-bands={small ? 2 : 3}
    >
      {tab === 'uploadAndLabel' && <PrepareMarks small={small} />}
      {tab === 'myFigures' && <AssembleMarks small={small} />}
      {tab === 'gallery' && <GalleryMarks small={small} clipId={clipId} />}
    </svg>
  )
}

export function PrepareIcon(props: Omit<TabIconProps, 'tab'>): JSX.Element {
  return <TabIcon tab="uploadAndLabel" {...props} />
}

export function AssembleIcon(props: Omit<TabIconProps, 'tab'>): JSX.Element {
  return <TabIcon tab="myFigures" {...props} />
}

export function GalleryIcon(props: Omit<TabIconProps, 'tab'>): JSX.Element {
  return <TabIcon tab="gallery" {...props} />
}
