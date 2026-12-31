// Prompt 317 (spec Rev 341 WP-2, WP-4): the four card illustrations of the welcome page, in the mock-up's minimal model (bands as rounded bars, crop corners, small grids).
// Tokens only (welcome.css): `--bs-band` magenta for the demonstration bands, `--bs-band-soft` / `--bs-band-pale` periwinkle, `--bs-band-grey*` grey bands. The parts that move
// carry `bs-wp-move bs-illustration-loop` (Prompt 322 MO-1: they loop only while the pointer moves inside the card; welcome.css, pointerMotion.css). The Finish card lists the
// REAL Finish menu entries (finishMenu.ts). Prompt 322 (WN-6): the magenta demonstration bands have DIFFERENT THICKNESSES, in the proportions of the user's `Welcome page.svg`.

import { PickedIcon } from '../pickedIcons'
import { FINISH_ENTRIES, type FinishEntryId } from '../figures/finishMenu'
import { MOCK_BAND_RATIOS, bandThicknesses as thick } from './welcomeBands'

// a row of bands centred on y; `h` is one thickness for all, or one per band (WN-6)
function Bars({ x, y, n, w, gap, h, cls }: { x: number; y: number; n: number; w: number; gap: number; h: number | readonly number[]; cls: string }): JSX.Element {
  return (
    <>
      {Array.from({ length: n }, (_, i) => {
        const hi = typeof h === 'number' ? h : h[i % h.length]
        return <rect key={i} className={cls} x={x + i * (w + gap)} y={y - hi / 2} width={w} height={hi} rx={hi / 2} data-band-thickness={hi} />
      })}
    </>
  )
}

// 1 Prepare: a membrane with a kDa ladder, the crop box on a row of bands, quantification regions, and the Quantify peaks
export function PrepareIllustration(): JSX.Element {
  const kda: Array<[string, number]> = [['75', 24], ['50', 44], ['37', 60], ['25', 84], ['20', 98], ['15', 116]]
  return (
    <svg className="bs-wp-ill-svg" viewBox="0 0 260 140" role="img" aria-label="A scan with a kDa ladder, a crop box around a row of bands and the Quantify peaks">
      {kda.map(([label, y]) => (
        <text key={label} className="bs-wp-ill-num" x="2" y={y + 4}>{label}</text>
      ))}
      {/* SF-3 (Prompt 339): the blot and everything on it turn together, so ticks, bands, crop box and regions stay on the paper (the moving parts move inside this group) */}
      <g className="bs-wp-blot" transform="rotate(-2 99 70)">
        <rect className="bs-wp-ill-paper" x="24" y="8" width="150" height="124" rx="6" />
        {kda.map(([label, y]) => (
          <path key={label} className="bs-wp-ill-tick" d={`M32 ${y}h10`} />
        ))}
        <Bars x={60} y={60} n={4} w={22} gap={6} h={7} cls="bs-wp-fill-grey" />
        <g className="bs-wp-move bs-illustration-loop bs-wp-crop">
          <rect className="bs-wp-ill-crop" x="53" y="50" width="118" height="20" rx="1.5" />
          {[[53, 50], [171, 50], [53, 70], [171, 70]].map(([cx, cy]) => (
            <rect key={`${cx}-${cy}`} className="bs-wp-ill-handle" x={cx - 2.75} y={cy - 2.75} width="5.5" height="5.5" />
          ))}
        </g>
        {thick(MOCK_BAND_RATIOS.prepare, 18).map((h, i) => (
          <g key={i}>
            <rect className="bs-wp-ill-region" x={57 + i * 28} y="85" width="26" height="18" rx="2" />
            <rect className="bs-wp-fill-band" x={61 + i * 28} y={94 - h / 2} width="18" height={h} rx={h / 2} data-band-thickness={h} />
          </g>
        ))}
      </g>
      <path className="bs-wp-ill-arrow" d="M178 94h12M186 90l4 4-4 4" />
      <text className="bs-wp-ill-label" x="227" y="30" textAnchor="middle">Quantify</text>
      <rect className="bs-wp-ill-paper" x="196" y="38" width="62" height="84" rx="4" />
      <g className="bs-wp-move bs-illustration-loop bs-wp-peaks">
        <path className="bs-wp-ill-peak bs-wp-ill-peak--soft" d="M202 112c10 0 12-44 25-44s15 44 25 44" />
        <path className="bs-wp-ill-peak bs-wp-ill-peak--grey" d="M202 112c10 0 13-34 25-34s15 34 25 34" />
        <path className="bs-wp-ill-peak bs-wp-ill-peak--band" d="M202 112c10 0 14-24 25-24s15 24 25 24" />
      </g>
      <path className="bs-wp-ill-axis" d="M200 112h54" />
    </svg>
  )
}

// 2 Assemble: a two-row figure with lane signs, MW labels and protein names, and a bar chart under it
export function AssembleIllustration(): JSX.Element {
  return (
    <svg className="bs-wp-ill-svg" viewBox="0 0 260 140" role="img" aria-label="A figure of two rows of bands with labels, and a bar chart">
      <rect className="bs-wp-ill-paper" x="22" y="4" width="234" height="132" rx="6" />
      {['\u2212', '+', '\u2212', '+'].map((s, i) => (
        <text key={i} className="bs-wp-ill-label" x={80 + i * 28} y="22" textAnchor="middle">{s}</text>
      ))}
      <text className="bs-wp-ill-num" x="30" y="49">20</text>
      <path className="bs-wp-ill-tick" d="M50 45h8" />
      <rect className="bs-wp-ill-cell" x="60" y="34" width="116" height="22" rx="2" />
      <g className="bs-wp-move bs-illustration-loop bs-wp-drop bs-wp-drop--1">
        <Bars x={66} y={45} n={4} w={20} gap={8} h={thick(MOCK_BAND_RATIOS.assemble, 20)} cls="bs-wp-fill-band" />
      </g>
      <text className="bs-wp-ill-label" x="182" y="50">HRAS</text>
      <text className="bs-wp-ill-num" x="30" y="81">37</text>
      <path className="bs-wp-ill-tick" d="M50 77h8" />
      <rect className="bs-wp-ill-cell" x="60" y="66" width="116" height="22" rx="2" />
      <g className="bs-wp-move bs-illustration-loop bs-wp-drop bs-wp-drop--2">
        <Bars x={66} y={77} n={4} w={20} gap={8} h={8} cls="bs-wp-fill-greydark" />
      </g>
      <text className="bs-wp-ill-label" x="182" y="82">GAPDH</text>
      <g className="bs-wp-move bs-illustration-loop bs-wp-bars">
        {[10, 24, 15, 30].map((h, i) => (
          <rect key={i} className="bs-wp-fill-soft" x={70 + i * 28} y={126 - h} width="16" height={h} />
        ))}
      </g>
      <path className="bs-wp-ill-axis" d="M62 126h116" />
    </svg>
  )
}

// 3 Gallery: a search field over a grid of finished figure cards, one starred
export function GalleryIllustration(): JSX.Element {
  const cards = [0, 1, 2, 3, 4, 5]
  return (
    <svg className="bs-wp-ill-svg" viewBox="0 0 260 140" role="img" aria-label="A search for HRAS over a grid of figure cards, one starred">
      <rect className="bs-wp-ill-paper" x="8" y="4" width="244" height="26" rx="13" />
      <circle className="bs-wp-ill-lens" cx="25" cy="16" r="5.5" />
      <path className="bs-wp-ill-lens" d="M29 20l4.5 4.5" />
      <text className="bs-wp-ill-text" x="42" y="21.5">HRAS</text>
      {cards.map((i) => {
        const x = 8 + (i % 3) * 83
        const y = 40 + Math.floor(i / 3) * 50
        const starred = i === 1
        const card = (
          <>
            <rect className={starred ? 'bs-wp-ill-card bs-wp-ill-card--on' : 'bs-wp-ill-card'} x={x} y={y} width="78" height="44" rx="5" />
            <Bars x={x + 12} y={y + 16} n={3} w={15} gap={5} h={6} cls={starred ? 'bs-wp-fill-band' : 'bs-wp-fill-greydark'} />
            <Bars x={x + 12} y={y + 29} n={3} w={15} gap={5} h={6} cls="bs-wp-fill-grey" />
          </>
        )
        return starred ? (
          <g key={i} className="bs-wp-move bs-illustration-loop bs-wp-lift">
            {card}
            <path className="bs-wp-ill-star" d="M169 33.5l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z" />
          </g>
        ) : (
          <g key={i}>{card}</g>
        )
      })}
    </svg>
  )
}

// the Finish entries the card shows, in menu order; the labels come from finishMenu.ts (so they are always the menu's words)
export const WELCOME_FINISH_IDS: readonly FinishEntryId[] = ['saveLibrary', 'copyImage', 'share', 'createPackage', 'exportInteractive']

// the menu has words only; the app's own icons where it has them (Save tray and Copy, from the Gallery bar), and three small ones in the same 16 px line style for the rest
function FinishIcon({ id }: { id: FinishEntryId }): JSX.Element {
  if (id === 'saveLibrary') return <PickedIcon name="saveTray" />
  if (id === 'copyImage') return <PickedIcon name="copy" />
  const path =
    id === 'share' ? (
      <>
        <circle cx="4" cy="8" r="1.8" />
        <circle cx="12" cy="3.8" r="1.8" />
        <circle cx="12" cy="12.2" r="1.8" />
        <path d="M5.6 7.1l4.8-2.4M5.6 8.9l4.8 2.4" />
      </>
    ) : id === 'createPackage' ? (
      <>
        <path d="M2.5 5l5.5-2.5L13.5 5v6.2L8 13.7 2.5 11.2z" />
        <path d="M2.5 5L8 7.5 13.5 5M8 7.5v6.2" />
      </>
    ) : (
      <path d="M4 2.5l8.5 5.2-3.6.9 2.2 4.3-1.6.8-2.2-4.3L4.5 12z" />
    )
  return (
    <svg className="bs-picked-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round">
      {path}
    </svg>
  )
}

// 4 Finish: a small figure and the real Finish actions with their icons; on hover the icons pop out from the figure
export function FinishIllustration(): JSX.Element {
  const entries = WELCOME_FINISH_IDS.map((id) => FINISH_ENTRIES.find((e) => e.id === id)!).filter(Boolean)
  return (
    <div className="bs-wp-finish-ill" role="img" aria-label={`The Finish menu: ${entries.map((e) => e.label).join(', ')}`}>
      <svg className="bs-wp-finish-figure" viewBox="0 0 76 56" aria-hidden="true">
        <rect className="bs-wp-ill-paper" x="1" y="1" width="74" height="54" rx="4" />
        <rect className="bs-wp-ill-cell" x="7" y="9" width="62" height="16" rx="2" />
        <Bars x={11} y={17} n={4} w={12} gap={3} h={thick(MOCK_BAND_RATIOS.finish, 12)} cls="bs-wp-fill-band" />
        <rect className="bs-wp-ill-cell" x="7" y="31" width="62" height="16" rx="2" />
        <Bars x={11} y={39} n={4} w={12} gap={3} h={6} cls="bs-wp-fill-greydark" />
      </svg>
      {/* the rows use `data-welcome-finish-entry`, not `data-finish-entry`: that hook means a real Finish ▾ option (tutorial step rules, tests), and this page stays mounted in Prepare */}
      <ul className="bs-wp-finish-list">
        {entries.map((e) => (
          <li key={e.id} data-welcome-finish-entry={e.id}>
            <span className="bs-wp-move bs-illustration-loop bs-wp-finish-icon">
              <FinishIcon id={e.id} />
            </span>
            <span>{e.label}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
