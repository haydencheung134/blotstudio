import { useEffect, useState, type JSX } from 'react'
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
import './AssembleLanding.css'

// Prompt 318 (spec Rev 341 AL-1..AL-4): the page Assemble shows when no figure is open, from the user's mock-up `Figures page landing.svg`. Text checked against the app (see the
// report): a crop is armed with a click and drawn across the lanes of ONE row; a crop in a cell has its own frame (top / bottom edges: height; left / right handles: angle and
// length), and changing it does not change the crop on the scan; the Shapes tab holds Shapes, Trends, Brackets and User; a shape is dragged onto one cell or armed and drawn across cells.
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

function Band({ x, y, w, kind = 'band' }: { x: number; y: number; w: number; kind?: 'band' | 'grey' | 'soft' }): JSX.Element {
  return <rect className={`bs-al-fill-${kind}`} x={x} y={y} width={w} height={6} rx={3} />
}

function Pointer({ x, y }: { x: number; y: number }): JSX.Element {
  return <path className="bs-al-pointer bs-al-move" d={`M${x} ${y}l0 14l3.6-3.4l2.6 6l2.4-1l-2.6-5.8l5 -.2z`} />
}

// Step 1: the crop browser as it is (tabs Crops / Shapes), three crops as minimal bands; on hover the pointer settles on the first crop.
function CropsIllustration(): JSX.Element {
  const cards: { name: string; kind: 'band' | 'grey'; y: number }[] = [{ name: 'HRAS', kind: 'band', y: 36 }, { name: 'GAPDH', kind: 'grey', y: 74 }, { name: 'ERK', kind: 'grey', y: 112 }]
  return (
    <svg className="bs-al-ill" viewBox="0 0 200 150" role="img" aria-label="The Crops tab with three crops: HRAS, GAPDH and ERK">
      <rect className="bs-al-panel" x="6" y="4" width="188" height="142" rx="6" />
      <text className="bs-al-ill-tab bs-al-ill-tab--on" x="30" y="24">Crops</text>
      <rect className="bs-al-fill-accent" x="22" y="28" width="46" height="2" />
      <text className="bs-al-ill-tab" x="96" y="24">Shapes</text>
      {cards.map((c, i) => (
        <g key={c.name} className={i === 0 ? 'bs-al-move bs-al-ill-card-first' : undefined}>
          <rect className={i === 0 ? 'bs-al-card-on' : 'bs-al-card'} x="14" y={c.y} width="172" height="32" rx="5" />
          <Band x={24} y={c.y + 13} w={10} kind={c.kind} />
          <Band x={38} y={c.y + 13} w={16} kind={c.kind} />
          <Band x={58} y={c.y + 13} w={10} kind={c.kind} />
          <Band x={72} y={c.y + 13} w={14} kind={c.kind} />
          <text className="bs-al-ill-label" x="104" y={c.y + 20}>{c.name}</text>
        </g>
      ))}
      <Pointer x={44} y={58} />
    </svg>
  )
}

// Step 2: a crop in its cell with the real handles: the whole top and bottom edge (more or less of the scan), the side handles (rotate with up / down, zoom with in / out).
function FrameIllustration(): JSX.Element {
  return (
    <svg className="bs-al-ill bs-al-ill--wide" viewBox="0 0 300 150" role="img" aria-label="A crop in its cell: top and bottom edges show more or less of the scan, side handles rotate and zoom">
      <rect className="bs-al-panel-soft" x="0" y="0" width="300" height="150" rx="6" />
      <rect className="bs-al-dashed" x="58" y="50" width="184" height="56" />
      <rect className="bs-al-frame" x="56" y="54" width="188" height="52" />
      <Band x={68} y={77} w={22} kind="soft" />
      <Band x={96} y={77} w={34} />
      <Band x={136} y={77} w={20} kind="soft" />
      <Band x={162} y={77} w={34} />
      <Band x={202} y={77} w={30} kind="soft" />
      <g className="bs-al-move bs-al-edge-top"><rect className="bs-al-edge" x="118" y="51" width="64" height="6" rx="3" /><path className="bs-al-arrow" d="M150 38v10M146 42l4-5 4 5" /></g>
      <g className="bs-al-move bs-al-edge-bottom"><rect className="bs-al-edge" x="118" y="103" width="64" height="6" rx="3" /><path className="bs-al-arrow" d="M150 122v-10M146 118l4 5 4-5" /></g>
      <g className="bs-al-move bs-al-side-left"><circle className="bs-al-handle" cx="56" cy="80" r="6" /><path className="bs-al-arrow" d="M30 66v26M26 70l4-5 4 5M26 88l4 5 4-5" /><text className="bs-al-ill-label bs-al-ill-label--accent" x="14" y="112">Rotate</text></g>
      <g className="bs-al-move bs-al-side-right"><circle className="bs-al-handle" cx="244" cy="80" r="6" /><path className="bs-al-arrow" d="M254 80h28M258 76l-5 4 5 4M278 76l5 4-5 4" /><text className="bs-al-ill-label bs-al-ill-label--accent" x="246" y="102">Zoom</text></g>
    </svg>
  )
}

// Step 3: the Shapes tab with its real groups (Shapes, Trends, Brackets) and the real icons.
function ShapesIllustration(): JSX.Element {
  const tools = PANEL_SHAPE_TOOLS.filter((t) => t.tool !== 'line')
  const trendRect = { x: 0, y: 0, width: 28, height: 28 }
  const trend = (direction: 'ascending' | 'descending'): string => cornerTriangleVertices(trendRect, direction).map((p) => `${p.x},${p.y}`).join(' ')
  const brackets = (['bracketOpenDown', 'bracketTickOpenDown'] as const).map((t) => lineCellShapeGeometry({ x: 2, y: 2, width: 24, height: 24 }, t).d)
  return (
    <div className="bs-al-shapes" role="img" aria-label="The Shapes tab with the groups Shapes, Trends and Brackets">
      <div className="bs-al-shapes-tabs"><span>Crops</span><span className="bs-al-shapes-tab--on">Shapes</span></div>
      <div className="bs-al-shapes-group">Shapes</div>
      <div className="bs-al-shapes-row">{tools.map((t) => <span key={t.tool} className="bs-al-shape-tile bs-al-move"><PanelShapeToolIcon tool={t.tool} /></span>)}</div>
      <div className="bs-al-shapes-group">Trends</div>
      <div className="bs-al-shapes-row">
        {(['ascending', 'descending'] as const).map((d) => (
          <span key={d} className="bs-al-shape-tile bs-al-move"><svg viewBox="0 0 28 28" width="28" height="28" aria-hidden="true"><polygon points={trend(d)} fill="currentColor" /></svg></span>
        ))}
      </div>
      <div className="bs-al-shapes-group">Brackets</div>
      <div className="bs-al-shapes-row">
        {brackets.map((d) => (
          <span key={d} className="bs-al-shape-tile bs-al-move"><svg viewBox="0 0 28 28" width="28" height="28" aria-hidden="true"><path d={d} fill="none" stroke="currentColor" strokeWidth={1.75} /></svg></span>
        ))}
      </div>
    </div>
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
          {!viewOnly && (
            <div className="bs-al-actions">
              <button type="button" className="bs-btn" onClick={onFromTemplate}>From template</button>
              <button type="button" className="bs-btn bs-btn--primary" onClick={onNewFigure}>{asTemplate ? 'New template' : 'New figure'}</button>
            </div>
          )}
        </header>
        {lastOpened && (
          <a href="#" className="bs-al-last" onClick={(event) => { event.preventDefault(); onOpenLast() }}>Open last opened figure</a>
        )}
        <div className="bs-al-steps">
          <section className="bs-al-step" aria-labelledby="bs-al-s1">
            <h2 id="bs-al-s1"><span className="bs-al-num">1</span> Pick from Crops</h2>
            <div className="bs-al-ill-box"><CropsIllustration /></div>
            <p>Click a crop, then draw it across the lanes.</p>
          </section>
          <section className="bs-al-step bs-al-step--wide" aria-labelledby="bs-al-s2">
            <h2 id="bs-al-s2"><span className="bs-al-num">2</span> Fine-tune it inside the cell</h2>
            <div className="bs-al-ill-box"><FrameIllustration /></div>
            <p className="bs-al-hints"><b>Top and bottom edges:</b> show more or less of the scan. <b>Side handles:</b> up or down to rotate, in or out to zoom.</p>
            <p>The bands are never distorted. Only this cell changes: the crop on your scan stays as it was.</p>
          </section>
          <section className="bs-al-step" aria-labelledby="bs-al-s3">
            <h2 id="bs-al-s3"><span className="bs-al-num">3</span> Add shapes</h2>
            <div className="bs-al-ill-box"><ShapesIllustration /></div>
            <p>Drag one onto a cell, or click it and draw it across several cells.</p>
          </section>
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
