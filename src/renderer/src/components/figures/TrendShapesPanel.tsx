import { useCallback, useEffect, useId, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { arrowVertices, cornerTriangleVertices, gradientLineRect, type ArrowDirection, type CellShapeType, type TriangleDirection } from '../../../../shared/figureLayout'
import { ARROW_HEAD_PRESETS, ARROW_HEAD_SIZE_MAX, ARROW_HEAD_SIZE_MIN, arrowHeadSizeOf, parsePanelShapeStyle } from '../../../../shared/panelShapeTypes'
import { LINE_CELL_SHAPE_TYPES, lineCellShapeGeometry, lineShapeLabel } from '../../../../shared/cellLineShapes'
import { SHAPE_ICON_DRAG_MIME_TYPE, type ShapeIcon } from '../../../../shared/shapeIconTypes'
import ColorPicker from '../common/ColorPicker'
import Stepper from '../common/Stepper'
import { showContextMenu } from '../../state/contextMenu'
import { notifyDataChanged, subscribeDataChanged } from '../../state/dataInvalidation'
import { runMutation } from '../../state/mutationRunner'
import { showToast } from '../../state/toast'
import { useTrendShapesBridge } from './TrendShapesBridge'
import { ChartSourcePicker } from './ChartInspector'
import { FIGURE_SYMBOLS, FIGURE_SYMBOL_DRAG_MIME_TYPE, type FigureSymbol } from '../../../../shared/figureSymbols'
import { userErrorText } from '../../../../shared/userErrorText'

export const SYMBOL_NO_TARGET_TEXT = 'Select one text cell, or double-click a cell to edit it, then pick a symbol.'

export const PANEL_SHAPE_TOOLS = [
  { tool: 'rectangle', label: 'Rectangle' },
  { tool: 'oval', label: 'Oval' },
  { tool: 'line', label: 'Line' },
  { tool: 'arrow', label: 'Arrow' },
  { tool: 'textBox', label: 'Text box' }
] as const

export function PanelShapeToolIcon({ tool }: { tool: (typeof PANEL_SHAPE_TOOLS)[number]['tool'] }): JSX.Element {
  const uid = useId()
  const maskId = `panel-shape-tool-${tool}-${uid}`

  if (tool === 'rectangle') {
    return (
      <svg viewBox="0 0 28 28" width="28" height="28" aria-hidden="true" fill="currentColor">
        <mask id={maskId}>
          <rect x="3" y="5" width="22" height="18" rx="1" fill="#fff" />
          <rect x="5" y="7" width="18" height="14" fill="#000" />
        </mask>
        <rect x="3" y="5" width="22" height="18" rx="1" mask={`url(#${maskId})`} />
      </svg>
    )
  }

  if (tool === 'oval') {
    return (
      <svg viewBox="0 0 28 28" width="28" height="28" aria-hidden="true" fill="currentColor">
        <mask id={maskId}>
          <ellipse cx="14" cy="14" rx="11" ry="8" fill="#fff" />
          <ellipse cx="14" cy="14" rx="9" ry="6" fill="#000" />
        </mask>
        <ellipse cx="14" cy="14" rx="11" ry="8" mask={`url(#${maskId})`} />
      </svg>
    )
  }

  if (tool === 'line') {
    return (
      <svg viewBox="0 0 28 28" width="28" height="28" aria-hidden="true" fill="currentColor">
        <mask id={maskId}>
          <rect x="2" y="13" width="24" height="2" rx="1" fill="#fff" />
        </mask>
        <rect width="28" height="28" mask={`url(#${maskId})`} />
      </svg>
    )
  }

  if (tool === 'arrow') {
    return (
      <svg viewBox="0 0 28 28" width="28" height="28" aria-hidden="true" fill="currentColor">
        <mask id={maskId}>
          <path d="M2 13h16.5V8l7.5 6-7.5 6v-5H2z" fill="#fff" />
        </mask>
        <rect width="28" height="28" mask={`url(#${maskId})`} />
      </svg>
    )
  }

  return (
    <svg viewBox="0 0 28 28" width="28" height="28" aria-hidden="true" fill="currentColor">
      <mask id={maskId}>
        <rect x="3" y="3" width="22" height="22" rx="1" fill="#fff" />
        <rect x="5" y="5" width="18" height="18" fill="#000" />
      </mask>
      <rect x="3" y="3" width="22" height="22" rx="1" mask={`url(#${maskId})`} />
      <path d="M8 8h12v2h-5v10h-2V10H8z" />
    </svg>
  )
}

function TrendShapesPanel(): JSX.Element {
  const {
    nextDropColor,
    setNextDropColor,
    selectedCellShape,
    requestSelectedShapeColorWrite,
    panelShapeDrawTool,
    requestPanelShapeDrawTool,
    selectedPanelShapeStyleJson,
    selectedPanelShapeType,
    requestPanelShapeStylePatch,
    armedCellShape,
    setArmedCellShape,
    canInsertChart,
    requestInsertChart,
    requestInsertSymbol
  } = useTrendShapesBridge()
  // Prompt 324 (spec Rev 343 SY-2): a symbol tile inserts at the caret of the cell being edited, or as the whole text of the one selected text cell
  const insertSymbol = (symbol: FigureSymbol): void => {
    if (!requestInsertSymbol(symbol)) showToast(SYMBOL_NO_TARGET_TEXT, 'info')
  }
  // §10.6.2 - Shapes > Chart: choose a source, then the chart is inserted into the open figure's current view.
  const [pickingChartSource, setPickingChartSource] = useState(false)
  // 10.7.12 - a click arms the icon (a plain drag from it still drops it on one cell, exactly as before); clicking again disarms. Arming
  // takes the grid over from a panel-shape draw tool (the grid cancels that tool), so the two never fight over the pointer.
  const toggleArmed = (shapeType: CellShapeType): void => {
    if (armedCellShape === shapeType) {
      setArmedCellShape(null)
      return
    }
    setArmedCellShape(shapeType)
  }
  const selectedPanelShapeStyle = useMemo(
    () => (selectedPanelShapeStyleJson === null ? null : parsePanelShapeStyle(selectedPanelShapeStyleJson)),
    [selectedPanelShapeStyleJson]
  )
  // §10.6.1 rev 178 (FIG-53) — fill is nullable; the picker is committed at '#ffffff' while there is
  // none, so choosing white while 'No fill' is on needs the toggle (the picker sees no change).
  const commitTrendColor = useCallback((color: string): void => {
    if (selectedCellShape) {
      requestSelectedShapeColorWrite(color)
    } else {
      setNextDropColor(color)
    }
  }, [requestSelectedShapeColorWrite, selectedCellShape, setNextDropColor])
  const uploadInputRef = useRef<HTMLInputElement>(null)
  const [userIcons, setUserIcons] = useState<ShapeIcon[]>([])

  useEffect(() => {
    const refresh = (): void => {
      void window.api.shapeIcons.list().then(setUserIcons).catch(() => setUserIcons([]))
    }
    refresh()
    return subscribeDataChanged('shape_icons', refresh)
  }, [])

  const onUploadIcon = (event: ChangeEvent<HTMLInputElement>): void => {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file) return
    const filePath = window.api.getPathForFile(file)
    if (!filePath) {
      showToast('Could not read the selected icon file.', 'error')
      return
    }
    void runMutation(() => window.api.shapeIcons.createFromPath(filePath))
      .then((icon) => {
        setUserIcons((icons) => [...icons, icon])
        notifyDataChanged('shape_icons')
      })
      .catch(() => showToast('Could not import the selected icon.', 'error'))
  }

  const removeUserIcon = (iconId: string): void => {
    void runMutation(() => window.api.shapeIcons.remove(iconId))
      .then(() => {
        setUserIcons((icons) => icons.filter((icon) => icon.id !== iconId))
        notifyDataChanged('shape_icons')
      })
      .catch(() => showToast('Could not remove the icon.', 'error'))
  }

  return (
    <div className="bs-trend-shapes-panel" id="bs-trend-shapes-panel" role="tabpanel" aria-labelledby="bs-trend-shapes-tab" hidden={false}>
      <div className="bs-trend-shapes-section-label">Shapes</div>
      <div className="bs-trend-shapes-icon-grid">
        {PANEL_SHAPE_TOOLS.map(({ tool, label }) => (
          <button
            key={tool}
            type="button"
            className={'bs-btn bs-btn--quiet bs-btn--icon bs-trend-shapes-panel-shape-tool' + (panelShapeDrawTool === tool ? ' bs-figure-grid-toolbar-btn--active bs-btn--on' : '')}
            aria-label={label}
            aria-pressed={panelShapeDrawTool === tool}
            onClick={() => {
              setArmedCellShape(null)
              requestPanelShapeDrawTool(tool)
            }}
          >
            <PanelShapeToolIcon tool={tool} />
          </button>
        ))}
      </div>
      <div className="bs-trend-shapes-chart-insert">
        <button
          type="button"
          className="bs-btn bs-btn--quiet bs-figure-grid-toolbar-btn"
          disabled={!canInsertChart}
          title={canInsertChart ? 'Insert a live bar chart of a Quantify image into this figure' : 'Open an unlocked figure first'}
          onClick={() => {
            setArmedCellShape(null)
            setPickingChartSource(true)
          }}
        >
          Chart
        </button>
      </div>
      {pickingChartSource && (
        <ChartSourcePicker
          onCancel={() => setPickingChartSource(false)}
          onPick={(imageId) => {
            setPickingChartSource(false)
            void requestInsertChart(imageId).catch((error) => showToast(userErrorText(error) ?? 'Could not insert the chart.', 'error'))
          }}
        />
      )}
      {selectedPanelShapeStyle && (
        <div className="bs-trend-shapes-panel-shape-style" aria-label="Selected shape formatting">
          <div className="bs-trend-shapes-panel-shape-style-row">
            <span className="bs-trend-shapes-panel-shape-style-label">Border colour</span>
            <ColorPicker
              value={selectedPanelShapeStyle.borderColor ?? '#000000'}
              onCommit={(color) => requestPanelShapeStylePatch({ borderColor: color })}
              ariaLabel="Shape border colour"
            />
          </div>
          {(selectedPanelShapeType === 'rectangle' || selectedPanelShapeType === 'oval' || selectedPanelShapeType === 'textBox') && (
            <div className="bs-trend-shapes-panel-shape-style-row">
              <span className="bs-trend-shapes-panel-shape-style-label">Fill colour</span>
              <span className={`bs-trend-shapes-panel-shape-fill-swatch${selectedPanelShapeStyle.fill === null ? ' bs-trend-shapes-panel-shape-fill-swatch--none' : ''}`}>
                <ColorPicker
                  value={selectedPanelShapeStyle.fill ?? '#ffffff'}
                  onCommit={(color) => requestPanelShapeStylePatch({ fill: color })}
                  ariaLabel="Shape fill colour"
                />
              </span>
              <button
                type="button"
                className={`bs-btn-bare bs-trend-shapes-panel-shape-nofill${selectedPanelShapeStyle.fill === null ? ' bs-trend-shapes-panel-shape-nofill--on' : ''}`}
                aria-pressed={selectedPanelShapeStyle.fill === null}
                title={selectedPanelShapeStyle.fill === null ? 'Fill the shape' : 'Remove the fill (transparent)'}
                onClick={() => requestPanelShapeStylePatch({ fill: selectedPanelShapeStyle.fill === null ? '#ffffff' : null })}
              >
                No fill
              </button>
            </div>
          )}
          <div className="bs-trend-shapes-panel-shape-style-row">
            <span className="bs-trend-shapes-panel-shape-style-label">Thickness</span>
            <Stepper
              value={selectedPanelShapeStyle.borderThickness}
              min={1}
              max={10}
              step={1}
              decimals={0}
              suffix=" px"
              ariaLabel="Shape border thickness"
              onChange={(value) => requestPanelShapeStylePatch({ borderThickness: value })}
            />
          </div>
          {selectedPanelShapeType === 'arrow' && (
          // Spec Rev 338 FE-4 (Prompt 309): the arrow head's size, Small / Medium / Large or a number (percent of Medium = the size arrows always had)
          <div className="bs-trend-shapes-panel-shape-style-row bs-trend-shapes-arrow-head-row" data-arrow-head-control="true">
            <span className="bs-trend-shapes-panel-shape-style-label">Arrow head</span>
            <span className="bs-trend-shapes-arrow-head-presets" role="group" aria-label="Arrow head size">
              {ARROW_HEAD_PRESETS.map((preset) => {
                const on = arrowHeadSizeOf(selectedPanelShapeStyle) === preset.size
                return (
                  <button
                    key={preset.key}
                    type="button"
                    className={`bs-btn bs-btn--quiet bs-btn--sm${on ? ' bs-btn--on' : ''}`}
                    aria-pressed={on}
                    data-arrow-head={preset.key}
                    title={`${preset.label} arrow head (${preset.size} %)`}
                    onClick={() => requestPanelShapeStylePatch({ arrowHeadSize: preset.size })}
                  >
                    {preset.label}
                  </button>
                )
              })}
            </span>
            <Stepper
              value={arrowHeadSizeOf(selectedPanelShapeStyle)}
              min={ARROW_HEAD_SIZE_MIN}
              max={ARROW_HEAD_SIZE_MAX}
              step={10}
              decimals={0}
              suffix=" %"
              ariaLabel="Arrow head size"
              onChange={(value) => requestPanelShapeStylePatch({ arrowHeadSize: value })}
            />
          </div>
          )}
          {selectedPanelShapeType !== 'chart' && (
          <div className="bs-trend-shapes-panel-shape-style-row">
            <span className="bs-trend-shapes-panel-shape-style-label">Dash</span>
            <label className="bs-trend-shapes-panel-shape-dash-toggle">
              <input
                type="checkbox"
                checked={selectedPanelShapeStyle.borderDashed}
                onChange={(event) => requestPanelShapeStylePatch({ borderDashed: event.target.checked })}
              />
              Dashed
            </label>
          </div>
          )}
          {selectedPanelShapeType !== 'chart' && (
          <div className="bs-trend-shapes-panel-shape-style-row">
            <span className="bs-trend-shapes-panel-shape-style-label">Corner radius</span>
            <Stepper
              value={selectedPanelShapeStyle.cornerRadius}
              min={0}
              max={Number.MAX_SAFE_INTEGER}
              step={1}
              decimals={0}
              suffix=" px"
              ariaLabel="Shape corner radius"
              onChange={(value) => requestPanelShapeStylePatch({ cornerRadius: value })}
            />
          </div>
          )}
        </div>
      )}
      <div className="bs-trend-shapes-section-label">Trends</div>
      <div className="bs-trend-shapes-icon-grid">
        {(['triangleAscending', 'triangleDescending', 'triangleAscendingGradient', 'triangleDescendingGradient'] as const).map((shapeType) => {
          const isAscending = shapeType === 'triangleAscending' || shapeType === 'triangleAscendingGradient'
          const isGradient = shapeType === 'triangleAscendingGradient' || shapeType === 'triangleDescendingGradient'
          const direction: TriangleDirection = isAscending ? 'ascending' : 'descending'
          const vertices = cornerTriangleVertices({ x: 0, y: 0, width: 28, height: 28 }, direction)
          const iconPoints = vertices.map((p) => `${p.x},${p.y}`).join(' ')
          const gradientId = `trend-shape-icon-grad-${shapeType}`
          const label = `${isAscending ? 'Ascending' : 'Descending'} triangle${isGradient ? ' (gradient)' : ''}`
          return (
            <div
              key={shapeType}
              className={'bs-trend-shapes-icon' + (armedCellShape === shapeType ? ' bs-trend-shapes-icon--armed' : '')}
              draggable
              role="button"
              tabIndex={0}
              aria-pressed={armedCellShape === shapeType}
              onClick={() => toggleArmed(shapeType)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  toggleArmed(shapeType)
                }
              }}
              onDragStart={(event) => {
                event.dataTransfer.setData('application/x-blotstudio-cell-shape', shapeType)
                event.dataTransfer.effectAllowed = 'copy'
              }}
              aria-label={label}
            >
              <svg viewBox="0 0 28 28" width="28" height="28" aria-hidden="true">
                {isGradient && (
                  <defs>
                    <linearGradient id={gradientId} x1={isAscending ? vertices[0].x : vertices[1].x} y1="0" x2={isAscending ? vertices[1].x : vertices[0].x} y2="0" gradientUnits="userSpaceOnUse">
                      <stop offset="0" stopColor={nextDropColor} stopOpacity="0" />
                      <stop offset="1" stopColor={nextDropColor} stopOpacity="1" />
                    </linearGradient>
                  </defs>
                )}
                <polygon points={iconPoints} fill={isGradient ? `url(#${gradientId})` : nextDropColor} />
              </svg>
            </div>
          )
        })}
        {(['arrowLeft', 'arrowRight', 'arrowLeftGradient', 'arrowRightGradient'] as const).map((shapeType) => {
          const isGradient = shapeType === 'arrowLeftGradient' || shapeType === 'arrowRightGradient'
          const direction: ArrowDirection = shapeType === 'arrowLeft' || shapeType === 'arrowLeftGradient' ? 'left' : 'right'
          const arrow = arrowVertices({ x: 0, y: 0, width: 28, height: 28 }, direction)
          const iconPoints = arrow.points.map((p) => `${p.x},${p.y}`).join(' ')
          const gradientId = `trend-shape-icon-grad-${shapeType}`
          const label = `${direction === 'left' ? 'Left' : 'Right'} arrow${isGradient ? ' (gradient)' : ''}`
          return (
            <div
              key={shapeType}
              className={'bs-trend-shapes-icon' + (armedCellShape === shapeType ? ' bs-trend-shapes-icon--armed' : '')}
              draggable
              role="button"
              tabIndex={0}
              aria-pressed={armedCellShape === shapeType}
              onClick={() => toggleArmed(shapeType)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  toggleArmed(shapeType)
                }
              }}
              onDragStart={(event) => {
                event.dataTransfer.setData('application/x-blotstudio-cell-shape', shapeType)
                event.dataTransfer.effectAllowed = 'copy'
              }}
              aria-label={label}
            >
              <svg viewBox="0 0 28 28" width="28" height="28" aria-hidden="true">
                {isGradient && (
                  <defs>
                    <linearGradient id={gradientId} x1={arrow.tailX} y1="0" x2={arrow.headX} y2="0" gradientUnits="userSpaceOnUse">
                      <stop offset="0" stopColor={nextDropColor} stopOpacity="0" />
                      <stop offset="1" stopColor={nextDropColor} stopOpacity="1" />
                    </linearGradient>
                  </defs>
                )}
                <polygon points={iconPoints} fill={isGradient ? `url(#${gradientId})` : nextDropColor} />
              </svg>
            </div>
          )
        })}
        {(['lineGradientLeftSolid', 'lineGradientRightSolid'] as const).map((shapeType) => {
          const barRect = gradientLineRect({ x: 0, y: 0, width: 28, height: 28 })
          const x0 = shapeType === 'lineGradientLeftSolid' ? barRect.x + barRect.width : barRect.x
          const x1 = shapeType === 'lineGradientLeftSolid' ? barRect.x : barRect.x + barRect.width
          const gradientId = `trend-shape-icon-grad-${shapeType}`
          const label = `${shapeType === 'lineGradientLeftSolid' ? 'Left' : 'Right'}-solid gradient line`
          return (
            <div
              key={shapeType}
              className={'bs-trend-shapes-icon' + (armedCellShape === shapeType ? ' bs-trend-shapes-icon--armed' : '')}
              draggable
              role="button"
              tabIndex={0}
              aria-pressed={armedCellShape === shapeType}
              onClick={() => toggleArmed(shapeType)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  toggleArmed(shapeType)
                }
              }}
              onDragStart={(event) => {
                event.dataTransfer.setData('application/x-blotstudio-cell-shape', shapeType)
                event.dataTransfer.effectAllowed = 'copy'
              }}
              aria-label={label}
            >
              <svg viewBox="0 0 28 28" width="28" height="28" aria-hidden="true">
                <defs>
                  <linearGradient id={gradientId} x1={x0} y1="0" x2={x1} y2="0" gradientUnits="userSpaceOnUse">
                    <stop offset="0" stopColor={nextDropColor} stopOpacity="0" />
                    <stop offset="1" stopColor={nextDropColor} stopOpacity="1" />
                  </linearGradient>
                </defs>
                <rect x={barRect.x} y={barRect.y} width={barRect.width} height={barRect.height} fill={`url(#${gradientId})`} />
              </svg>
            </div>
          )
        })}
      </div>
      {/* Prompt 180 (SH-1, SH-2): brace / bracket / tick bracket, four openings each; arm-and-draw across cells or drag onto one, like the trends.
          The icon is the real geometry (cellLineShapes.ts) on a 28 px box, stroked a little heavier than 1 pt so it reads at icon size. */}
      <div className="bs-trend-shapes-section-label">Brackets</div>
      <div className="bs-trend-shapes-icon-grid">
        {LINE_CELL_SHAPE_TYPES.map((shapeType) => {
          const geometry = lineCellShapeGeometry({ x: 2, y: 2, width: 24, height: 24 }, shapeType)
          const label = lineShapeLabel(shapeType)
          return (
            <div
              key={shapeType}
              className={'bs-trend-shapes-icon' + (armedCellShape === shapeType ? ' bs-trend-shapes-icon--armed' : '')}
              draggable
              role="button"
              tabIndex={0}
              aria-pressed={armedCellShape === shapeType}
              onClick={() => toggleArmed(shapeType)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  toggleArmed(shapeType)
                }
              }}
              onDragStart={(event) => {
                event.dataTransfer.setData('application/x-blotstudio-cell-shape', shapeType)
                event.dataTransfer.effectAllowed = 'copy'
              }}
              aria-label={label}
              title={label}
            >
              <svg viewBox="0 0 28 28" width="28" height="28" aria-hidden="true">
                <path d={geometry.d} fill="none" stroke={nextDropColor} strokeWidth={1.75} strokeLinejoin={geometry.lineJoin} strokeLinecap={geometry.lineCap} />
              </svg>
            </div>
          )
        })}
      </div>
      <div
        className="bs-trend-shapes-panel-shape-style"
        aria-label={selectedCellShape ? 'Selected trend formatting' : 'Next trend formatting'}
      >
          <div className="bs-trend-shapes-panel-shape-style-row">
            <span className="bs-trend-shapes-panel-shape-style-label">Colour</span>
            <ColorPicker
              value={selectedCellShape?.color ?? nextDropColor}
              onCommit={commitTrendColor}
              ariaLabel={selectedCellShape ? 'Selected trend colour' : 'Colour for the next trend dropped'}
            />
          </div>
      </div>
      {/* Prompt 324 (spec Rev 343 SY-2): the figure symbols (FE-5's set and ids; was the `Insert symbol ▾` toolbar menu), real glyphs on the panel's tiles. A click
          inserts (see insertSymbol); a drag onto a cell inserts there too. While a cell is being edited a press keeps its caret (no focus change), so the click
          lands at the caret. */}
      <div className="bs-trend-shapes-section-label" id="bs-trend-shapes-symbols-label">Symbols</div>
      <div className="bs-trend-shapes-icon-grid" role="group" aria-labelledby="bs-trend-shapes-symbols-label" data-symbols-group="true">
        {FIGURE_SYMBOLS.map((symbol) => (
          <div
            key={symbol.id}
            className="bs-trend-shapes-icon bs-trend-shapes-symbol"
            draggable
            role="button"
            tabIndex={0}
            data-symbol-id={symbol.id}
            aria-label={symbol.label}
            title={symbol.label}
            onMouseDown={(event) => {
              if (document.activeElement instanceof HTMLTextAreaElement) event.preventDefault() // a cell being edited (overlay or entry bar) keeps its caret
            }}
            onClick={() => insertSymbol(symbol)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                event.stopPropagation() // the grid's window-level Enter would otherwise also start editing the selected cell
                insertSymbol(symbol)
              }
            }}
            onDragStart={(event) => {
              event.dataTransfer.setData(FIGURE_SYMBOL_DRAG_MIME_TYPE, symbol.id)
              event.dataTransfer.setData('text/plain', symbol.char)
              event.dataTransfer.effectAllowed = 'copy'
            }}
          >
            <span aria-hidden="true" className="bs-trend-shapes-symbol-glyph">
              {symbol.char}
            </span>
          </div>
        ))}
      </div>
      <div className="bs-trend-shapes-section-label">User</div>
      <div className="bs-trend-shapes-user-icons">
        <input ref={uploadInputRef} className="bs-trend-shapes-file-input" type="file" accept="image/*,.svg" onChange={onUploadIcon} />
        <div className="bs-trend-shapes-user-icon-grid">
          {userIcons.map((icon) => (
            <div
              key={icon.id}
              className="bs-trend-shapes-user-icon"
              draggable
              aria-label={`User icon: ${icon.name}`}
              title={icon.name}
              onDragStart={(event) => {
                event.dataTransfer.setData(SHAPE_ICON_DRAG_MIME_TYPE, icon.id)
                event.dataTransfer.effectAllowed = 'copy'
              }}
              onContextMenu={(event) => {
                event.preventDefault()
                showContextMenu(event.clientX, event.clientY, [{ label: 'Remove', onClick: () => removeUserIcon(icon.id) }])
              }}
            >
              <img src={icon.thumbnailDataUrl} alt="" width="44" height="44" />
              <span>{icon.name}</span>
            </div>
          ))}
        </div>
        <button type="button" className="bs-btn bs-btn--quiet bs-figure-grid-toolbar-btn" onClick={() => uploadInputRef.current?.click()}>
          + Upload icon
        </button>
      </div>
    </div>
  )
}

export default TrendShapesPanel
