import { useEffect, useMemo, useState } from 'react'
import { CHART_BAR_WIDTH_PCT_MAX, CHART_BAR_WIDTH_PCT_MIN, CHART_FONT_SIZE_MAX, CHART_FONT_SIZE_MIN, chartBarColour, chartBarKey, parseChartSettings, type ChartCropCellOption, type ChartValueKind } from '../../../../shared/chartTypes'
import type { ChartSourceOptionDto } from '../../../../shared/figurePanelTypes'
import ColorPicker from '../common/ColorPicker'
import Stepper from '../common/Stepper'
import { notifyDataChanged } from '../../state/dataInvalidation'
import { runMutation } from '../../state/mutationRunner'
import { showToast } from '../../state/toast'
import { chartBarsFor, chartGroupsFor } from './chartDraw'
import { useTrendShapesBridge, type SelectedChartInfo } from './TrendShapesBridge'
import { isViewOnlyNow } from '../../state/viewOnly'
import { userErrorText } from '../../../../shared/userErrorText'
import DelayedLoading from '../common/DelayedLoading' // MOT-8 (Prompt 280): `Loading…` only after 300 ms

const VALUE_LABELS: Record<ChartValueKind, string> = { raw: 'Raw integrated', bs: 'Background Subtracted', normalised: 'Normalised', scaled: 'Scaled 0-1' }

// §10.6.2 - the picker for choosing a chart's source image (Shapes > Chart, and Relink). Lists the images that have quantification regions.
export function ChartSourcePicker({ onPick, onCancel }: { onPick: (imageId: string) => void; onCancel: () => void }): JSX.Element {
  const [sources, setSources] = useState<ChartSourceOptionDto[] | null>(null)
  useEffect(() => {
    let live = true
    void window.api.figurePanels.listChartSources().then((list) => {
      if (live) setSources(list)
    })
    return () => {
      live = false
    }
  }, [])
  return (
    <div className="bs-chart-source-picker" role="listbox" aria-label="Chart source">
      <div className="bs-trend-shapes-panel-shape-style-label">Choose the image to chart</div>
      {sources === null && <DelayedLoading><div className="bs-chart-source-picker__note">Loading…</div></DelayedLoading>}
      {sources?.length === 0 && <div className="bs-chart-source-picker__note">No image has quantification regions yet. Draw some in Quantify mode first.</div>}
      {sources?.map((source) => (
        <button key={source.imageId} type="button" role="option" aria-selected={false} className="bs-btn-bare bs-chart-source-picker__item" onClick={() => onPick(source.imageId)}>
          {source.name} <span className="bs-chart-source-picker__meta">{source.signalCount} region{source.signalCount === 1 ? '' : 's'}</span>
        </button>
      ))}
      <button type="button" className="bs-btn bs-btn--quiet bs-figure-grid-toolbar-btn" onClick={onCancel}>
        Cancel
      </button>
    </div>
  )
}

function NumberField({ value, ariaLabel, onCommit }: { value: number | undefined; ariaLabel: string; onCommit: (next: number | null) => void }): JSX.Element {
  const [draft, setDraft] = useState(value === undefined ? '' : String(value))
  useEffect(() => setDraft(value === undefined ? '' : String(value)), [value])
  const commit = (): void => {
    const trimmed = draft.trim()
    if (trimmed === '') {
      if (value !== undefined) onCommit(null)
      return
    }
    const n = Number(trimmed)
    if (!Number.isFinite(n)) {
      setDraft(value === undefined ? '' : String(value))
      return
    }
    if (n !== value) onCommit(n)
  }
  return (
    <input
      className="bs-chart-number"
      type="text"
      inputMode="decimal"
      value={draft}
      placeholder="Auto"
      aria-label={ariaLabel}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') (event.target as HTMLInputElement).blur()
        else if (event.key === 'Escape') setDraft(value === undefined ? '' : String(value))
      }}
    />
  )
}

// §10.6.2, moved by Prompt 185 (CHT-2) from the Shapes tab's shape inspector into the right-hand Details strip, where FigureDetailsStrip wraps it in the
// expandable `Chart` group (so this renders no heading of its own): Value, Value, Min / Max / Axis starts at 0, Align bars to lanes (+ cell), Bar width, Font size,
// Colours, Value labels, Detach / Refresh / Relink. Every control is ONE undo step (a json_patch of `style_json.chart`, the same path as every
// other panel-shape formatting control); alignment goes through the grid, which knows the cell's pixel rect.
export function ChartInspector({ chart }: { chart: SelectedChartInfo }): JSX.Element {
  const { requestChartAlign } = useTrendShapesBridge()
  const settings = useMemo(() => parseChartSettings(chart.styleJson), [chart.styleJson])
  const resolved = chart.resolved
  const [cells, setCells] = useState<ChartCropCellOption[]>([])
  const [picking, setPicking] = useState(false)
  const sourceImageId = settings?.sourceImageId ?? null

  useEffect(() => {
    let live = true
    void window.api.figurePanels.listChartCropCells(chart.panelId, sourceImageId).then((list) => {
      if (live) setCells(list)
    })
    return () => {
      live = false
    }
  }, [chart.panelId, sourceImageId, chart.styleJson])

  const run = async (action: () => Promise<unknown>): Promise<void> => {
    if (chart.locked) {
      if (!isViewOnlyNow()) showToast('This figure is locked.', 'error') // Prompt 184 (RP-22): in a review package the group is greyed (View only) and says nothing
      return
    }
    try {
      await runMutation(action)
      for (const table of ['panel_shapes', 'filesystem_items']) notifyDataChanged(table)
    } catch (error) {
      showToast(userErrorText(error) ?? 'Could not change the chart.', 'error')
    }
  }
  const align = async (cellId: string | null): Promise<void> => {
    try {
      await requestChartAlign(cellId)
    } catch (error) {
      showToast(userErrorText(error) ?? 'Could not align the chart.', 'error')
    }
  }
  const patch = (chartPatch: Record<string, unknown>): Promise<void> => run(() => window.api.figurePanels.applyPanelShapeStylePatch(chart.shapeId, JSON.stringify({ chart: chartPatch })))

  if (!settings) {
    return (
      <div className="bs-trend-shapes-panel-shape-style" aria-label="Chart">
        <div className="bs-chart-note">This chart’s settings are unusable (it draws as “Unavailable”).</div>
      </div>
    )
  }

  const detached = sourceImageId === null
  const state = resolved?.state ?? (detached ? 'detached' : 'live')
  const normalisedAvailable = resolved?.normalisedAvailable ?? false
  // §8.9.15 - without a Background the Background-based choices are unavailable (the chart falls back to Raw integrated).
  const hasBackground = resolved?.hasBackground ?? true
  const effectiveValue: ChartValueKind = resolved?.valueKind ?? settings.value
  const alignOk = cells.filter((c) => c.ok)
  const alignReason = detached
    ? 'Relink the chart to a source first.'
    : alignOk.length === 0
      ? (cells.find((c) => c.reason)?.reason ?? 'This figure has no crop of the chart’s source image.')
      : null
  const alignedCell = settings.alignCellId
  const bars = chartBarsFor(settings, resolved)?.bars ?? []
  const groupsShown = chartGroupsFor(settings, bars) !== null // Prompt 305 (RS-4)

  return (
    <div className="bs-trend-shapes-panel-shape-style" aria-label="Chart formatting">
      <div className="bs-chart-status" data-state={state}>
        {state === 'live' && `Linked to ${resolved?.sourceName ?? 'the source'}`}
        {state === 'detached' && 'Detached (a frozen copy of the numbers)'}
        {state === 'sourceChanged' && 'Source changed - showing the last values'}
      </div>
      <div className="bs-trend-shapes-panel-shape-style-row bs-chart-actions">
        <button type="button" className="bs-btn bs-btn--quiet bs-figure-grid-toolbar-btn" disabled={detached} title="Freeze the current numbers and remove the link" onClick={() => void run(() => window.api.figurePanels.detachChart(chart.shapeId))}>
          Detach
        </button>
        <button type="button" className="bs-btn bs-btn--quiet bs-figure-grid-toolbar-btn" disabled={detached} title="Re-read the source now (all of its regions)" onClick={() => void run(() => window.api.figurePanels.refreshChart(chart.shapeId))}>
          Refresh
        </button>
        <button type="button" className="bs-btn bs-btn--quiet bs-figure-grid-toolbar-btn" title="Pick a source image" onClick={() => setPicking(true)}>
          {detached ? 'Link' : 'Relink'}
        </button>
      </div>
      {picking && (
        <ChartSourcePicker
          onCancel={() => setPicking(false)}
          onPick={(imageId) => {
            setPicking(false)
            void run(() => window.api.figurePanels.relinkChart(chart.shapeId, imageId))
          }}
        />
      )}

      <div className="bs-trend-shapes-panel-shape-style-row">
        <span className="bs-trend-shapes-panel-shape-style-label">Value</span>
        <select
          className="bs-chart-select"
          aria-label="Chart value"
          value={effectiveValue}
          disabled={detached}
          onChange={(event) => void patch({ value: event.target.value })}
        >
          {(['raw', 'bs', 'normalised', 'scaled'] as const).map((kind) => {
            const needsBackground = kind !== 'raw' && !hasBackground
            const needsControl = kind === 'normalised' && hasBackground && !normalisedAvailable
            return (
              <option key={kind} value={kind} disabled={needsBackground || needsControl} title={needsBackground ? 'Needs a Background region' : needsControl ? 'Needs a loading control (Quantify mode)' : undefined}>
                {VALUE_LABELS[kind]}
                {needsBackground ? ' (no Background)' : needsControl ? ' (no loading control)' : ''}
              </option>
            )
          })}
        </select>
      </div>
      <div className="bs-trend-shapes-panel-shape-style-row">
        <span className="bs-trend-shapes-panel-shape-style-label">Min</span>
        <NumberField value={settings.yMin} ariaLabel="Chart axis minimum" onCommit={(next) => void patch({ yMin: next })} />
        <span className="bs-trend-shapes-panel-shape-style-label">Max</span>
        <NumberField value={settings.yMax} ariaLabel="Chart axis maximum" onCommit={(next) => void patch({ yMax: next })} />
      </div>
      <div className="bs-trend-shapes-panel-shape-style-row">
        <span className="bs-trend-shapes-panel-shape-style-label">Axis</span>
        <label className="bs-trend-shapes-panel-shape-dash-toggle">
          <input type="checkbox" checked={settings.startAtZero} onChange={(event) => void patch({ startAtZero: event.target.checked })} />
          Starts at 0
        </label>
      </div>

      {/* Prompt 305 (spec Rev 338 RS-4): replicate groups (set in the Quantify table) - one bar per group with its error bar, the replicates as dots and the brackets */}
      {bars.some((b) => typeof b.group === 'string' && b.group.trim() !== '') && (
        <>
          <div className="bs-trend-shapes-panel-shape-style-row" role="group" aria-label="Show">
            <span className="bs-trend-shapes-panel-shape-style-label">Show</span>
            {(['lanes', 'groups'] as const).map((mode) => (
              <button key={mode} type="button" className="bs-btn bs-btn--quiet bs-figure-grid-toolbar-btn" aria-pressed={groupsShown === (mode === 'groups')} onClick={() => void patch({ show: mode })}>
                {mode === 'lanes' ? 'Lanes' : 'Groups'}
              </button>
            ))}
          </div>
          {groupsShown && (
            <div className="bs-trend-shapes-panel-shape-style-row" role="group" aria-label="Error bars">
              <span className="bs-trend-shapes-panel-shape-style-label">Error bars</span>
              {(['sd', 'sem'] as const).map((kind) => (
                <button key={kind} type="button" className="bs-btn bs-btn--quiet bs-figure-grid-toolbar-btn" aria-pressed={(settings.errorBars ?? 'sd') === kind} onClick={() => void patch({ errorBars: kind })}>
                  {kind === 'sd' ? 'SD' : 'SEM'}
                </button>
              ))}
              <label className="bs-trend-shapes-panel-shape-dash-toggle">
                <input type="checkbox" checked={settings.showNs === true} onChange={(event) => void patch({ showNs: event.target.checked })} />
                Show ns
              </label>
            </div>
          )}
        </>
      )}
      <div className="bs-trend-shapes-panel-shape-style-row">
        <span className="bs-trend-shapes-panel-shape-style-label">Bars</span>
        <label className="bs-trend-shapes-panel-shape-dash-toggle" title={alignReason ?? 'Centre each bar on its blot lane in a crop cell'}>
          <input
            type="checkbox"
            checked={alignedCell !== null}
            disabled={alignReason !== null && alignedCell === null}
            onChange={(event) => {
              if (!event.target.checked) void align(null)
              else if (alignOk[0]) void align(alignOk[0].cellId)
            }}
          />
          Align to lanes
        </label>
      </div>
      {alignReason !== null && alignedCell === null && <div className="bs-chart-note">{alignReason}</div>}
      {(alignedCell !== null || alignOk.length > 0) && (
        <div className="bs-trend-shapes-panel-shape-style-row">
          <span className="bs-trend-shapes-panel-shape-style-label">Cell</span>
          <select
            className="bs-chart-select"
            aria-label="Crop cell to align to"
            value={alignedCell ?? ''}
            onChange={(event) => void align(event.target.value === '' ? null : event.target.value)}
          >
            <option value="">(none)</option>
            {cells.map((cell) => (
              <option key={cell.cellId} value={cell.cellId} disabled={!cell.ok} title={cell.reason ?? undefined}>
                {cell.label}
                {cell.ok ? '' : ` - ${cell.reason}`}
              </option>
            ))}
          </select>
        </div>
      )}
      {alignedCell !== null && resolved && !resolved.lane.ok && <div className="bs-chart-note">Alignment unavailable: {resolved.lane.reason ?? 'unknown reason'}. Bars are spaced evenly.</div>}

      <div className="bs-trend-shapes-panel-shape-style-row">
        <span className="bs-trend-shapes-panel-shape-style-label">Bar width</span>
        <Stepper
          value={settings.barWidthPct}
          min={CHART_BAR_WIDTH_PCT_MIN}
          max={CHART_BAR_WIDTH_PCT_MAX}
          step={5}
          decimals={0}
          suffix=" %"
          ariaLabel="Chart bar width as a percentage of the lane pitch"
          onChange={(value) => void patch({ barWidthPct: value })}
        />
      </div>
      <div className="bs-trend-shapes-panel-shape-style-row">
        <span className="bs-trend-shapes-panel-shape-style-label">Font size</span>
        <Stepper
          value={settings.fontSize}
          min={CHART_FONT_SIZE_MIN}
          max={CHART_FONT_SIZE_MAX}
          step={1}
          decimals={0}
          suffix=" px"
          ariaLabel="Chart font size"
          onChange={(value) => void patch({ fontSize: value })}
        />
      </div>
      <div className="bs-trend-shapes-panel-shape-style-row">
        <span className="bs-trend-shapes-panel-shape-style-label">Bar colour</span>
        <label className="bs-trend-shapes-panel-shape-dash-toggle">
          <input type="checkbox" checked={settings.barColour === 'entry'} onChange={(event) => void patch({ barColour: event.target.checked ? 'entry' : '#4b5563' })} />
          Entry colours
        </label>
        {settings.barColour !== 'entry' && <ColorPicker value={settings.barColour} onCommit={(color) => void patch({ barColour: color })} ariaLabel="Chart single bar colour" />}
      </div>
      {bars.length > 0 && (
        <div className="bs-chart-bar-colours" role="group" aria-label="Colour of each bar">
          <span className="bs-trend-shapes-panel-shape-style-label">Each bar</span>
          {bars.map((bar, index) => {
            const key = chartBarKey(bar, index)
            const own = settings.barColours?.[key]
            return (
              <div key={key} className="bs-chart-bar-colour-row" data-bar-key={key}>
                <span className="bs-chart-bar-colour-name" title={bar.label}>
                  {bar.label || `Bar ${index + 1}`}
                </span>
                <ColorPicker value={chartBarColour(settings, bar, index)} onCommit={(color) => void patch({ barColours: { [key]: color } })} ariaLabel={`Colour of bar ${bar.label || index + 1}`} />
                <button type="button" className="bs-btn bs-btn--quiet bs-figure-grid-toolbar-btn" disabled={own === undefined} title="Back to the chart's colour" onClick={() => void patch({ barColours: { [key]: null } })}>
                  Reset
                </button>
              </div>
            )
          })}
        </div>
      )}
      <div className="bs-trend-shapes-panel-shape-style-row">
        <span className="bs-trend-shapes-panel-shape-style-label">Labels</span>
        <label className="bs-trend-shapes-panel-shape-dash-toggle">
          <input type="checkbox" checked={settings.valueLabels} onChange={(event) => void patch({ valueLabels: event.target.checked })} />
          Value labels
        </label>
      </div>
    </div>
  )
}
