import { useEffect, useState, type JSX, type ReactNode } from 'react'
import AssembleMascot from './AssembleMascot'
import { GridlinesIcon } from './FigureGridCanvas'
import { PANEL_SHAPE_TOOLS, PanelShapeToolIcon } from './TrendShapesPanel'
import { PickedIcon, type PickedIconName } from '../pickedIcons'
import { FigureMenuIcon } from './figureMenuIcons'
import { GO_TO_SOURCE_LABEL } from '../../state/navigateToImage'
import { KEYBOARD_SHORTCUTS } from '../../../../shared/keyboardShortcuts'
import { cornerTriangleVertices } from '../../../../shared/figureLayout'
import { lineCellShapeGeometry } from '../../../../shared/cellLineShapes'
import { PagePager } from '../welcome/PagePager'
import { usePointerMotion } from '../illustration/usePointerMotion'
import './AssembleLanding.css'

// Prompt 318 (spec Rev 341 AL-1..AL-4): the page Assemble shows when no figure is open, from the user's mock-up `Figures page landing.svg`. Text checked against the app (see the
// report): a crop is armed with a click and drawn across the lanes of ONE row; a crop in a cell has its own frame (top / bottom edges: height; left / right handles: angle and
// length), and changing it does not change the crop on the scan; the Shapes tab holds Shapes, Trends, Brackets and User; a shape is dragged onto one cell or armed and drawn across cells.
// Prompt 323 (spec Rev 343 AL2-1..AL2-6): step 2 as in the mock (tilted dashed outline, the descriptions inside the frame), equal band lengths, one card frame, `Open last opened figure` as a
// button in the header, the pointer-motion loops of P322 on all three illustrations.
// Prompt 322 (spec Rev 343 WN-4, WN-5): page 2 of the pager (page 1 = Home: Prepare with the welcome page), centred in the canvas when it fits.

// The six figure shortcuts of the row: the KEYS are looked up in KEYBOARD_SHORTCUTS (place myFigures), only the short label is written here.
export const LANDING_SHORTCUTS: readonly { keys: string; label: string }[] = [
  { keys: 'Ctrl+Z', label: 'Undo' },
  { keys: 'Ctrl+A', label: 'Select all' },
  { keys: 'Ctrl+B', label: 'Bold' },
  { keys: 'Ctrl+C', label: 'Copy' },
  { keys: 'Ctrl+Shift+>', label: 'Bigger text' },
  { keys: 'Enter', label: 'Edit text' }
]

export function landingShortcuts(): { keys: string; label: string }[] {
  return LANDING_SHORTCUTS.filter((s) => KEYBOARD_SHORTCUTS.some((k) => k.place === 'myFigures' && k.keys === s.keys))
}

interface Tool { icon: JSX.Element; title: string; text: string; id: string }

const TOOLS: readonly Tool[] = [
  { id: 'brackets', icon: <PickedIcon name={'borders' satisfies PickedIconName} />, title: 'Brackets in Borders', text: 'Borders ▾ has a Bracket size that turns a border into a bracket.' },
  { id: 'gridlines', icon: <GridlinesIcon hidden={false} />, title: 'Show or hide gridlines', text: 'Preview how the finished figure will save.' },
  { id: 'lock', icon: <PickedIcon name="lockClosed" />, title: 'Lock figure', text: 'Lock it so a click cannot change it by mistake.' },
  { id: 'source', icon: <FigureMenuIcon name="goToSource" />, title: GO_TO_SOURCE_LABEL, text: 'Right-click a crop in a cell to open its scan.' },
  { id: 'rotate', icon: <PickedIcon name="rotateText" />, title: 'Rotate text', text: 'Angle the words and pick where they pivot in the cell.' },
  { id: 'tick', icon: <PickedIcon name="tickMarks" />, title: 'Tick marks', text: 'Add a short tick to the middle of a side of the selection.' }
]

// AL2-2: bands in one row have EQUAL LENGTH, only the thickness (h) varies
function Band({ x, y, w, h = 6, kind = 'band' }: { x: number; y: number; w: number; h?: number; kind?: 'band' | 'grey' | 'soft' }): JSX.Element {
  return <rect className={`bs-al-fill-${kind}`} x={x} y={y - h / 2} width={w} height={h} rx={Math.min(3, h / 2)} />
}

function Pointer({ x, y }: { x: number; y: number }): JSX.Element {
  return <path className="bs-al-pointer bs-illustration-loop" d={`M${x} ${y}l0 14l3.6-3.4l2.6 6l2.4-1l-2.6-5.8l5 -.2z`} />
}

const CROP_HEIGHTS = [5, 8, 5, 7] as const

// Step 1: the crop browser as it is (tabs Crops / Shapes), three crops as minimal bands; while the pointer moves over the crops the picked one changes (HRAS <-> GAPDH).
function CropsIllustration(): JSX.Element {
  const cards: { name: string; kind: 'band' | 'grey'; y: number }[] = [{ name: 'HRAS', kind: 'band', y: 36 }, { name: 'GAPDH', kind: 'grey', y: 74 }, { name: 'ERK', kind: 'grey', y: 112 }]
  return (
    <svg className="bs-al-ill" viewBox="0 0 200 150" role="img" aria-label="The Crops tab with three crops: HRAS, GAPDH and ERK">
      <rect className="bs-al-panel" x="6" y="4" width="188" height="142" rx="6" />
      <text className="bs-al-ill-tab bs-al-ill-tab--on" x="30" y="24">Crops</text>
      <rect className="bs-al-fill-accent" x="22" y="28" width="46" height="2" />
      <text className="bs-al-ill-tab" x="96" y="24">Shapes</text>
      {cards.map((c, i) => (
        <g key={c.name}>
          <rect className="bs-al-card" x="14" y={c.y} width="172" height="32" rx="5" />
          {i < 2 && <rect className={`bs-al-card-on bs-al-pick-${i + 1} bs-illustration-loop`} x="14" y={c.y} width="172" height="32" rx="5" />}
          {CROP_HEIGHTS.map((h, k) => <Band key={k} x={24 + k * 18} y={c.y + 16} w={14} h={h} kind={c.kind} />)}
          <text className="bs-al-ill-label" x="104" y={c.y + 20}>{c.name}</text>
        </g>
      ))}
      <Pointer x={44} y={58} />
    </svg>
  )
}

// Step 2: a crop in its cell with the real handles: the whole top and bottom edge (more or less of the scan), the side handles (rotate with up / down, zoom with in / out).
// The two handle descriptions sit inside the illustration frame (AL2-4): the first line above the crop, the second below.
function FrameIllustration(): JSX.Element {
  const heights = [4, 9, 5, 9, 4]
  return (
    <>
      <p className="bs-al-hint bs-al-hint--top"><b>Top and bottom edges:</b> show more or less of the scan</p>
      <svg className="bs-al-ill bs-al-ill--wide" viewBox="0 0 300 140" role="img" aria-label="A crop in its cell: top and bottom edges show more or less of the scan, side handles rotate and zoom">
        <g transform="rotate(-3 150 74)"><rect className="bs-al-dashed bs-al-tilt bs-illustration-loop" x="52" y="40" width="196" height="68" /></g>
        <rect className="bs-al-frame" x="56" y="44" width="188" height="60" />
        <g className="bs-al-bands bs-illustration-loop">
          {heights.map((h, i) => <Band key={i} x={69 + i * 34} y={74} w={26} h={h} />)}
        </g>
        <g className="bs-al-edge-top bs-illustration-loop"><rect className="bs-al-edge" x="118" y="41" width="64" height="6" rx="3" /><path className="bs-al-arrow" d="M150 28v10M146 32l4-5 4 5" /></g>
        <g className="bs-al-edge-bottom bs-illustration-loop"><rect className="bs-al-edge" x="118" y="101" width="64" height="6" rx="3" /><path className="bs-al-arrow" d="M150 120v-10M146 116l4 5 4-5" /></g>
        <g className="bs-al-side-left bs-illustration-loop"><circle className="bs-al-handle" cx="56" cy="74" r="6" /><path className="bs-al-arrow" d="M30 58v32M26 62l4-5 4 5M26 86l4 5 4-5" /></g>
        <g className="bs-al-side-right bs-illustration-loop"><circle className="bs-al-handle" cx="244" cy="74" r="6" /><path className="bs-al-arrow" d="M254 74h28M258 70l-5 4 5 4M278 70l5 4-5 4" /></g>
        <text className="bs-al-ill-label bs-al-ill-label--accent" x="8" y="112">Rotate</text>
        <text className="bs-al-ill-label bs-al-ill-label--accent" x="252" y="96">Zoom</text>
      </svg>
      <p className="bs-al-hint bs-al-hint--bottom"><b>Side handles:</b> up or down to rotate, in or out to zoom</p>
    </>
  )
}

// Step 3: the Shapes tab with its real groups (Shapes, Trends, Brackets) and the real icons; while the pointer moves a shape is dragged onto a cell.
function ShapesIllustration(): JSX.Element {
  const tools = PANEL_SHAPE_TOOLS.filter((t) => t.tool !== 'line')
  const trendRect = { x: 0, y: 0, width: 28, height: 28 }
  const trend = (direction: 'ascending' | 'descending'): string => cornerTriangleVertices(trendRect, direction).map((p) => `${p.x},${p.y}`).join(' ')
  const brackets = (['bracketOpenDown', 'bracketTickOpenDown'] as const).map((t) => lineCellShapeGeometry({ x: 2, y: 2, width: 24, height: 24 }, t).d)
  const first = tools[0]
  return (
    <div className="bs-al-shapes" role="img" aria-label="The Shapes tab with the groups Shapes, Trends and Brackets">
      <div className="bs-al-shapes-tabs"><span>Crops</span><span className="bs-al-shapes-tab--on">Shapes</span></div>
      <div className="bs-al-shapes-group">Shapes</div>
      <div className="bs-al-shapes-row">{tools.map((t) => <span key={t.tool} className="bs-al-shape-tile"><PanelShapeToolIcon tool={t.tool} /></span>)}</div>
      <div className="bs-al-shapes-group">Trends</div>
      <div className="bs-al-shapes-row">
        {(['ascending', 'descending'] as const).map((d) => (
          <span key={d} className="bs-al-shape-tile"><svg viewBox="0 0 28 28" width="28" height="28" aria-hidden="true"><polygon points={trend(d)} fill="currentColor" /></svg></span>
        ))}
      </div>
      <div className="bs-al-shapes-group">Brackets</div>
      <div className="bs-al-shapes-row">
        {brackets.map((d) => (
          <span key={d} className="bs-al-shape-tile"><svg viewBox="0 0 28 28" width="28" height="28" aria-hidden="true"><path d={d} fill="none" stroke="currentColor" strokeWidth={1.75} /></svg></span>
        ))}
      </div>
      <div className="bs-al-cell" aria-hidden="true">
        <span className="bs-al-cell-on bs-illustration-loop" />
        {first && <span className="bs-al-shape-tile bs-al-drag-ghost bs-illustration-loop"><PanelShapeToolIcon tool={first.tool} /></span>}
      </div>
    </div>
  )
}

// MO-1 (P322's hook): the card is the illustration's frame - the picture loops while the pointer moves anywhere inside it
function StepCard({ n, id, title, wide, children }: { n: number; id: string; title: string; wide?: boolean; children: ReactNode }): JSX.Element {
  const motion = usePointerMotion()
  return (
    <section className={`bs-al-step bs-illustration-frame${wide ? ' bs-al-step--wide' : ''}`} aria-labelledby={id} data-al-step={n} {...motion.props}>
      <h2 id={id}><span className="bs-al-num">{n}</span> {title}</h2>
      {children}
    </section>
  )
}

interface AssembleLandingProps {
  viewOnly: boolean
  asTemplate: boolean
  onFromTemplate: () => void
  onNewFigure: () => void
  lastOpened?: { id: string; name: string }
  onOpenLast: () => void
}

function AssembleLanding({ viewOnly, asTemplate, onFromTemplate, onNewFigure, lastOpened, onOpenLast }: AssembleLandingProps): JSX.Element {
  const [version, setVersion] = useState('')
  useEffect(() => {
    let alive = true
    void window.api.appInfo.version().then((v) => { if (alive) setVersion(v) }).catch(() => undefined)
    return () => { alive = false }
  }, [])
  const shortcuts = landingShortcuts()
  return (
    <div className="bs-myfigures-empty bs-al" data-testid="assemble-landing">
      <div className="bs-al-page">
        <header className="bs-al-header">
          <AssembleMascot />
          <div className="bs-al-header-text">
            <h1 className="bs-al-title">A blank grid. The fun part starts here.</h1>
            <p className="bs-al-lead">A figure works like a spreadsheet, but its cells can hold live crops of your scans.</p>
          </div>
          <div className="bs-al-actions">
            {lastOpened && <button type="button" className="bs-btn" data-testid="assemble-open-last" title={lastOpened.name} onClick={onOpenLast}>Open last opened figure</button>}
            {!viewOnly && (
              <>
                <button type="button" className="bs-btn" onClick={onFromTemplate}>From template</button>
                <button type="button" className="bs-btn bs-btn--primary" onClick={onNewFigure}>{asTemplate ? 'New template' : 'New figure'}</button>
              </>
            )}
          </div>
        </header>
        <div className="bs-al-steps">
          <StepCard n={1} id="bs-al-s1" title="Pick from Crops">
            <div className="bs-al-ill-box"><CropsIllustration /><svg className="bs-step-arrow bs-al-step-arrow" viewBox="0 0 16 12" width="16" height="12" aria-hidden="true" focusable="false"><path d="M1 6h13M10 2l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg></div>
            <p>Click a crop, then draw it across the lanes.</p>
          </StepCard>
          <StepCard n={2} id="bs-al-s2" title="Fine-tune it inside the cell" wide>
            <div className="bs-al-ill-box"><FrameIllustration /><svg className="bs-step-arrow bs-al-step-arrow" viewBox="0 0 16 12" width="16" height="12" aria-hidden="true" focusable="false"><path d="M1 6h13M10 2l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg></div>
            <p>The bands are never distorted. Only this cell changes: the crop on your scan stays as it was.</p>
          </StepCard>
          <StepCard n={3} id="bs-al-s3" title="Add shapes">
            <div className="bs-al-ill-box"><ShapesIllustration /></div>
            <p>Drag one onto a cell, or click it and draw it across several cells.</p>
          </StepCard>
        </div>
        <section className="bs-al-tools" aria-labelledby="bs-al-tools-h">
          <h2 id="bs-al-tools-h">Small tools worth knowing</h2>
          <ul className="bs-al-tool-list">
            {TOOLS.map((t) => (
              <li key={t.id} data-tool={t.id}>
                <span className="bs-al-tool-icon" aria-hidden="true">{t.icon}</span>
                <span><b>{t.title}</b><br />{t.text}</span>
              </li>
            ))}
          </ul>
          <div className="bs-al-shortcuts" aria-label="Shortcuts">
            <b>Shortcuts</b>
            {shortcuts.map((s) => (
              <span key={s.keys} className="bs-al-shortcut" data-keys={s.keys}><kbd>{s.keys}</kbd> {s.label}</span>
            ))}
          </div>
        </section>
        <PagePager current={2} />
        <footer className="bs-al-footer">BlotStudio · Version {version}</footer>
      </div>
    </div>
  )
}

export default AssembleLanding
