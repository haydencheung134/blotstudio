// Prompt 287 (wave 281, K-5, K-6, K-11, K-13..K-16, K-18, K-20): the icons the user picked on wave-281/icon-options.html (wave-281/ICON_DECISIONS.md `## Choices`), in ONE
// module. The app's icon style: viewBox 0 0 16 16, no fill, `currentColor` stroke 1.2 (the top bar's Cite 1.1), round caps and joins; a filled part is currentColor with no
// stroke. Each icon is decorative (aria-hidden): the button that holds it carries the words as its accessible name and native `title` tooltip (D-6).
// Where the user's note on an item differs from the drawn option, the note wins (the comment on that icon says what changed).
import type { JSX, ReactNode } from 'react'

const S = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round', strokeLinejoin: 'round' } as const
const F = { fill: 'currentColor', stroke: 'none' } as const

function Svg({ children, size = 16, strokeWidth = 1.2 }: { children: ReactNode; size?: number; strokeWidth?: number }): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" focusable="false" className="bs-picked-icon">
      <g {...S} strokeWidth={strokeWidth}>{children}</g>
    </svg>
  )
}

const STAR = 'M8 2.3L9.59 6.32 13.9 6.58 10.57 9.33 11.64 13.52 8 11.2 4.36 13.52 5.43 9.33 2.1 6.58 6.41 6.32Z'
const BIN = 'M2.2 3.5h11.6M6.1 3.5V2.1h3.8v1.4M3.3 3.5l.85 9.8c.05.5.45.9.95.9h5.8c.5 0 .9-.4.95-.9l.85-9.8'
const DASHED_BOX_X = (
  <>
    <rect x="2.5" y="2.5" width="11" height="11" rx="1.2" strokeDasharray="2 1.7" />
    <path d="M6 6l4 4M10 6l-4 4" />
  </>
)

// I-14..I-17, I-19, I-20 (the user's note): the filled bar is exactly as long as the grid's OUTER edge, line width included (the grid's rect + its 1.2 stroke), and lined up
// with it (the drawn options had the bar shorter and shifted). 3 columns x 2 rows for rows, 2 columns x 3 rows for columns.
const SW = 1.2
const gridRows = (x: number, y: number, w: number, h: number): JSX.Element => (
  <>
    <rect x={x} y={y} width={w} height={h} rx=".6" />
    <path d={`M${x + w / 3} ${y}v${h}M${x + (2 * w) / 3} ${y}v${h}M${x} ${y + h / 2}h${w}`} />
  </>
)
const gridCols = (x: number, y: number, w: number, h: number): JSX.Element => (
  <>
    <rect x={x} y={y} width={w} height={h} rx=".6" />
    <path d={`M${x} ${y + h / 3}h${w}M${x} ${y + (2 * h) / 3}h${w}M${x + w / 2} ${y}v${h}`} />
  </>
)
// a bar along the grid's outer edge: horizontal (rows) from x - SW/2 for w + SW, or vertical (columns) from y - SW/2 for h + SW
const rowBar = (x: number, w: number, y: number): JSX.Element => <rect x={x - SW / 2} y={y} width={w + SW} height="2" rx=".4" {...F} />
const colBar = (y: number, h: number, x: number): JSX.Element => <rect x={x} y={y - SW / 2} width="2" height={h + SW} rx=".4" {...F} />

const LOCK_BODY = (
  <>
    <rect x="2.5" y="7.5" width="8.5" height="6.5" rx="1.2" />
    <path d="M6.75 9.9v1.8" />
  </>
)

const ICONS = {
  // I-1 option 1: a square with an arrow out (open outside the app)
  openOutside: () => <Svg><path d="M7 3H3.2a.7.7 0 0 0-.7.7v9.1c0 .4.3.7.7.7h9.1c.4 0 .7-.3.7-.7V9" /><path d="M9.6 2.5h3.9v3.9M13.5 2.5 7.4 8.6" /></Svg>,
  // I-2 option 1: full arrows; the up arrow turns a corner (up one level)
  back: () => <Svg><path d="M13 8H3.5M7.5 4 3.5 8l4 4" /></Svg>,
  forward: () => <Svg><path d="M3 8h9.5M8.5 4l4 4-4 4" /></Svg>,
  upFolder: () => <Svg><path d="M13 13.5H8.2a2 2 0 0 1-2-2V3.6M2.9 6.9 6.2 3.6l3.3 3.3" /></Svg>,
  // I-3 option 1: outline star (not starred: Star) / filled star (starred: Unstar)
  star: () => <Svg><path d={STAR} /></Svg>,
  starFilled: () => <Svg><path d={STAR} fill="currentColor" /></Svg>,
  // I-4 and I-26 option 1: a dashed selection box with a cross (clear the selection)
  clearSelection: () => <Svg>{DASHED_BOX_X}</Svg>,
  // I-5 option 1: the app's bin, plain (two slats)
  bin: () => <Svg><path d={BIN} /><path d="M6.5 6.4v5.2M9.5 6.4v5.2" /></Svg>,
  // I-6 option 1: an A with a turning arrow (one button with a list of angles)
  // Prompt 289 (R-3): a capital A turned 45 degrees anticlockwise with its underline turned with it, like a word written on a slope (was an A and a curved arrow).
  rotateText: () => (
    <Svg>
      <g transform="translate(-1.5 -1.5) rotate(-45 8 8)">
        <path d="M5 10.4 8 3 11 10.4M6.2 8h3.6" />
        <path d="M4 13.4h8" />
      </g>
    </Svg>
  ),
  // I-7 option 2 (tick into the cell) with the user's note: a thinner grey outline, a shorter tick, `Aa` above the tick
  tickMarks: () => (
    <Svg>
      <rect x="2" y="3" width="12" height="10.5" rx=".8" strokeWidth={0.8} opacity={0.55} />
      <text x="8" y="8.6" textAnchor="middle" fontSize="5.4" fontWeight="600" fontFamily="Segoe UI, system-ui, sans-serif" {...F}>Aa</text>
      <path d="M8 13.5V11" strokeWidth={1.6} />
    </Svg>
  ),
  // I-8 option 1: solid outline, dotted inside
  borders: () => <Svg><rect x="2.5" y="2.5" width="11" height="11" rx=".6" /><path d="M8 2.5v11M2.5 8h11" strokeDasharray=".1 2" opacity={0.75} /></Svg>,
  // I-9 option 1: a cell with size lines
  cellSize: () => <Svg><rect x="5.5" y="5.5" width="8.5" height="8.5" rx=".6" /><path d="M5.5 2.5h8.5M5.5 1.6v1.8M14 1.6v1.8M2.5 5.5v8.5M1.6 5.5h1.8M1.6 14h1.8" /></Svg>,
  // I-10 option 1: three lines, thin to thick
  thickness: () => <Svg><path d="M2.5 3.8h11" strokeWidth={0.8} /><path d="M2.5 7.6h11" strokeWidth={1.6} /><path d="M2.5 12h11" strokeWidth={2.6} strokeLinecap="butt" /></Svg>,
  // I-11 option 2, redrawn in Prompt 291 (S-1) from the user's drawing (wave-281/request-images/spacing-icons.png): a wide short cell with a horizontal double arrow under it,
  // as long as the cell (Column width); a tall narrow cell with a vertical double arrow at its right, as tall as the cell (Row height)
  columnWidth: () => <Svg><rect x="2" y="2.5" width="12" height="5.5" rx=".6" /><path d="M2 12.2h12M4.3 10l-2.3 2.2 2.3 2.2M11.7 10l2.3 2.2-2.3 2.2" /></Svg>,
  rowHeight: () => <Svg><rect x="2.5" y="2" width="5.5" height="12" rx=".6" /><path d="M12.2 2v12M10 4.3l2.2-2.3 2.2 2.3M10 11.7l2.2 2.3 2.2-2.3" /></Svg>,
  // S-1: Row spacing = two cells open on the left (the shape ⊐), one above the other, a vertical double arrow between them at the right;
  // Column spacing = ⊐ on the left and ⊏ on the right, a horizontal double arrow between them
  rowSpacing: () => <Svg><path d="M2 1.8h8v4H2M2 10.2h8v4H2" /><path d="M13 5.9v4.2M11.8 7.2 13 5.9l1.2 1.3M11.8 8.8 13 10.1l1.2-1.3" /></Svg>,
  columnSpacing: () => <Svg><path d="M1.5 4.5h4.2v7H1.5M14.5 4.5h-4.2v7h4.2" /><path d="M6.6 8h2.8M7.7 6.8 6.5 8l1.2 1.2M8.3 6.8 9.5 8 8.3 9.2" /></Svg>,
  // I-12 option 1: bars and an arrow, both states
  sortAscending: () => <Svg><path d="M2.5 4h3.5M2.5 8h5.5M2.5 12h8" /><path d="M13 12.5V3.5M11 5.5l2-2 2 2" /></Svg>,
  sortDescending: () => <Svg><path d="M2.5 4h8M2.5 8h5.5M2.5 12h3.5" /><path d="M13 3.5v9M11 10.5l2 2 2-2" /></Svg>,
  // I-13 option 1 (the user's sketch): two cells pushed apart across a dash-dot line, a solid arrow in each pointing out
  split: () => (
    <Svg>
      <path d="M8 1.2v13.6" strokeWidth={1} strokeDasharray="2.2 1.1 .3 1.1" />
      <rect x="1.2" y="4.2" width="5" height="7.6" rx=".6" />
      <rect x="9.8" y="4.2" width="5" height="7.6" rx=".6" />
      <path d="M5.2 8H3.9M10.8 8h1.3" />
      <path d="M2.4 8l1.7-1.5v3z" {...F} />
      <path d="M13.6 8l-1.7-1.5v3z" {...F} />
    </Svg>
  ),
  // I-14 option 1 + note: a bar above a 3 x 2 grid, as long as the grid
  insertRowAbove: () => <Svg>{gridRows(2.5, 5.5, 11, 8)}{rowBar(2.5, 11, 1.6)}</Svg>,
  // I-15 option 1 + note (also I-19 option 3, the toolbar `+ Row`): a bar below
  insertRowBelow: () => <Svg>{gridRows(2.5, 2.5, 11, 8)}{rowBar(2.5, 11, 12.4)}</Svg>,
  // I-16 option 1 + note: a bar left of a 2 x 3 grid
  insertColumnLeft: () => <Svg>{gridCols(5.5, 2.5, 8, 11)}{colBar(2.5, 11, 1.6)}</Svg>,
  // I-17 option 1 + note: a bar right of the grid
  insertColumnRight: () => <Svg>{gridCols(2.5, 2.5, 8, 11)}{colBar(2.5, 11, 12.4)}</Svg>,
  // I-18 option 1: pushed together (the split run backwards), the dividing line fading
  merge: () => (
    <Svg>
      <rect x="1.2" y="4.2" width="13.6" height="7.6" rx=".6" />
      <path d="M8 4.2v7.6" strokeWidth={1} strokeDasharray="2.2 1.1 .3 1.1" opacity={0.7} />
      <path d="M2.6 8h1.6M13.4 8h-1.6" />
      <path d="M6.4 8 4.7 6.5v3z" {...F} />
      <path d="M9.6 8l1.7-1.5v3z" {...F} />
    </Svg>
  ),
  // I-21 option 2 + note: the padlock beside the word; open = the shackle swung OUT to the right of the body (like the emoji 🔓), closed = over the body
  lockOpen: () => <Svg>{LOCK_BODY}<path d="M9 7.5V4.6a2.4 2.4 0 0 1 4.8 0v1.6" /></Svg>,
  lockClosed: () => <Svg>{LOCK_BODY}<path d="M4.6 7.5V5.3a2.15 2.15 0 0 1 4.3 0v2.2" /></Svg>,
  // I-22 option 1: quotation marks (the top bar's 1.1 line)
  cite: () => (
    <Svg strokeWidth={1.1}>
      <circle cx="4.6" cy="7.4" r="2" {...F} />
      <circle cx="11" cy="7.4" r="2" {...F} />
      <path d="M6.6 7.6c0 2.4-1.2 3.9-3.3 4.6M13 7.6c0 2.4-1.2 3.9-3.3 4.6" strokeWidth={1.3} />
    </Svg>
  ),
  // I-23 option 3: the app's copy icon, before the word
  copy: () => <Svg><rect x="5.5" y="5.5" width="8" height="8.5" rx="1" /><path d="M10.5 3.5v-.3a.7.7 0 0 0-.7-.7H3.2a.7.7 0 0 0-.7.7v7.1a.7.7 0 0 0 .7.7h.3" /></Svg>,
  // I-24 option 2 + note: the download tray, with the word Save
  saveTray: () => <Svg><path d="M2.5 10.2v3.3h11v-3.3M8 2.5v8M5 7.6l3 3 3-3" /></Svg>,
  // I-25 option 1: four corners (fit)
  fit: () => <Svg><path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" /></Svg>
} as const

export type PickedIconName = keyof typeof ICONS

export function PickedIcon({ name }: { name: PickedIconName }): JSX.Element {
  return ICONS[name]()
}

// What was built for each `I-n: <option>` line of wave-281/ICON_DECISIONS.md (verify-icon-choices reads this table from the source): the option number, and the icon(s).
export const ICON_CHOICES: Record<string, { option: number; icons: readonly PickedIconName[] }> = {
  'I-1': { option: 1, icons: ['openOutside'] },
  'I-2': { option: 1, icons: ['back', 'forward', 'upFolder'] },
  'I-3': { option: 1, icons: ['star', 'starFilled'] },
  'I-4': { option: 1, icons: ['clearSelection'] },
  'I-5': { option: 1, icons: ['bin'] },
  'I-6': { option: 1, icons: ['rotateText'] },
  'I-7': { option: 2, icons: ['tickMarks'] },
  'I-8': { option: 1, icons: ['borders'] },
  'I-9': { option: 1, icons: ['cellSize'] },
  'I-10': { option: 1, icons: ['thickness'] },
  'I-11': { option: 2, icons: ['columnWidth', 'rowHeight'] },
  'I-12': { option: 1, icons: ['sortAscending', 'sortDescending'] },
  'I-13': { option: 1, icons: ['split'] },
  'I-14': { option: 1, icons: ['insertRowAbove'] },
  'I-15': { option: 1, icons: ['insertRowBelow'] },
  'I-16': { option: 1, icons: ['insertColumnLeft'] },
  'I-17': { option: 1, icons: ['insertColumnRight'] },
  'I-18': { option: 1, icons: ['merge'] },
  'I-19': { option: 3, icons: ['insertRowBelow'] },
  // Prompt 291 (S-2): the toolbar `+ Column` draws the same icon as `Add column right` (I-17), no plus
  'I-20': { option: 1, icons: ['insertColumnRight'] },
  'I-21': { option: 2, icons: ['lockOpen', 'lockClosed'] },
  'I-22': { option: 1, icons: ['cite'] },
  'I-23': { option: 3, icons: ['copy'] },
  'I-24': { option: 2, icons: ['saveTray'] },
  'I-25': { option: 1, icons: ['fit'] },
  'I-26': { option: 1, icons: ['clearSelection'] }
}

// Prompt 291 (S-1..S-3): the user's own drawing and decisions after wave 281 (not in ICON_DECISIONS.md); verify-icon-choices checks this table
export const SPACING_ICONS: Record<string, PickedIconName> = {
  'Column width': 'columnWidth',
  'Row height': 'rowHeight',
  'Row spacing': 'rowSpacing',
  'Column spacing': 'columnSpacing'
}
