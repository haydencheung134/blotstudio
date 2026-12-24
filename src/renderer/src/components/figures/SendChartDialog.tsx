import { useEffect, useRef, useState } from 'react'
import type { FilesystemItemRow } from '../../../../shared/filesystemTypes'
import type { ChartSourceOptionDto } from '../../../../shared/figurePanelTypes'
import TypeIcon from '../filesystem/TypeIcon'
import { defaultChartSize } from '../../../../shared/chartLayout'
import { FIGURE_DEFAULT_BORDER_COLOUR, FIGURE_DEFAULT_BORDER_THICKNESS, FIGURE_DEFAULT_FONT_FAMILY, FIGURE_DEFAULT_TEXT_COLOUR, typicalCellFontSize } from '../../../../shared/chartDefaults'
import type { FigureCellRow } from '../../../../shared/figurePanelTypes'
import { requestNavigateToFigure } from '../../state/navigateToFigure'
import { notifyDataChanged } from '../../state/dataInvalidation'
import { runMutation } from '../../state/mutationRunner'
import { subscribeSendChart, type SendChartRequest } from '../../state/sendChart'
import { showToast } from '../../state/toast'
import { panelGridBottom } from './figureExport'
import { planChartRow } from '../../../../shared/quantChartFigure'
import './FigureChooserDialog.css'
import { userErrorText } from '../../../../shared/userErrorText'
import DelayedLoading from '../common/DelayedLoading' // MOT-8 (Prompt 280): `Loading…` only after 300 ms

// §10.6.2 / §8.9.15 - `Add to figure` (from the Quantify chart strip): choose an existing (unlocked) figure or a new one; the chart goes into ONE new row
// appended at the bottom of that figure, merged across all its columns and sized to the chart (no crop / lane alignment), as ONE undo step; then the
// figure opens with the chart selected. Mounted once in App.
function SendChartDialog(): JSX.Element | null {
  const [request, setRequest] = useState<SendChartRequest | null>(null)
  const [figures, setFigures] = useState<FilesystemItemRow[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [source, setSource] = useState<ChartSourceOptionDto | null>(null)
  const listRef = useRef<HTMLUListElement>(null)

  useEffect(() => subscribeSendChart(setRequest), [])
  useEffect(() => {
    if (!request) return
    setFigures(null)
    setSource(null)
    let live = true
    void window.api.filesystem.list().then((items) => {
      if (live) setFigures(items.filter((item) => item.type === 'figurePanel' && item.is_archived === 0))
    })
    void window.api.figurePanels.listChartSources().then((list) => {
      if (live) setSource(list.find((candidate) => candidate.imageId === request.imageId) ?? null)
    })
    return () => {
      live = false
    }
  }, [request])
  useEffect(() => {
    if (!request) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        setRequest(null)
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [request])

  const send = async (panelId: string, name: string): Promise<void> => {
    if (!request) return
    if (!source) {
      showToast('That image has no quantification regions to chart.', 'error')
      return
    }
    setBusy(true)
    try {
      const contents = await window.api.figurePanels.get(panelId)
      if (!contents) throw new Error('That figure no longer exists.')
      if (contents.panel.locked_at) throw new Error('That figure is locked.')
      const cellsByRow = new Map<string, FigureCellRow[]>(contents.rows.map((row) => [row.id, []]))
      for (const cell of contents.cells) cellsByRow.get(cell.row_id)?.push(cell)
      const groupsById = new Map(contents.groups.map((group) => [group.id, group]))
      // §8.9.15 - ONE new row at the bottom, merged across all columns, sized to the chart; the chart sits over it with no crop / lane alignment.
      const bottom = panelGridBottom(contents.panel, contents.rows, cellsByRow, groupsById)
      const fontSize = typicalCellFontSize(contents.cells)
      const plan = planChartRow(bottom, defaultChartSize(source.signalCount, fontSize))
      const created = await runMutation(() =>
        window.api.figurePanels.addChartRow({
          panelId,
          sourceImageId: request.imageId,
          value: request.value,
          rowHeight: plan.rowHeight,
          chart: plan.chart,
          fontSize,
          borderColor: FIGURE_DEFAULT_BORDER_COLOUR,
          borderThickness: FIGURE_DEFAULT_BORDER_THICKNESS,
          textColor: FIGURE_DEFAULT_TEXT_COLOUR,
          fontFamily: FIGURE_DEFAULT_FONT_FAMILY
        })
      )
      for (const table of ['panel_shapes', 'figure_rows', 'figure_cells', 'cell_groups', 'filesystem_items']) notifyDataChanged(table)
      setRequest(null)
      requestNavigateToFigure({ panelId, name, isTemplate: false, shapeId: created.shapeId })
    } catch (error) {
      showToast(userErrorText(error) ?? 'Could not send the chart.', 'error')
    } finally {
      setBusy(false)
    }
  }

  const sendToNew = async (): Promise<void> => {
    if (!request || !source) return
    setBusy(true)
    try {
      const title = await window.api.figurePanels.nextUntitledName()
      const created = await runMutation(() =>
        window.api.figurePanels.createBlank({ parentId: null, title, numLanes: Math.max(1, Math.min(source.signalCount, 20)), notes: '', tagNames: [] })
      )
      notifyDataChanged('filesystem_items')
      setBusy(false)
      await send(created.id, created.name)
    } catch (error) {
      showToast(userErrorText(error) ?? 'Could not create the figure.', 'error')
      setBusy(false)
    }
  }

  if (!request) return null
  return (
    <div className="bs-modal-overlay" onClick={() => setRequest(null)}>
      <div className="bs-figure-chooser" role="dialog" aria-modal="true" aria-label="Add chart to figure" onClick={(event) => event.stopPropagation()}>
        <div className="bs-figure-chooser__title">Add chart to figure</div>
        <div className="bs-figure-chooser__hint">
          {source ? `A live bar chart of “${source.name}” (${source.signalCount} region${source.signalCount === 1 ? '' : 's'}).` : 'A live bar chart of this image.'} Choose a figure, or make a new one. Esc to cancel.
        </div>
        <ul ref={listRef} className="bs-figure-chooser__list" role="listbox" aria-label="Figures">
          {figures === null && <DelayedLoading><li className="bs-figure-chooser__hint">Loading…</li></DelayedLoading>}
          {figures?.length === 0 && <li className="bs-figure-chooser__hint">No figures yet.</li>}
          {figures?.map((figure) => (
            <li key={figure.id} role="option" aria-selected={false} className="bs-figure-chooser__row" onClick={() => !busy && void send(figure.id, figure.name)}>
              <span className="bs-figure-chooser__name">
                <span className="bs-figure-chooser__icon"><TypeIcon type="figurePanel" size={16} /></span>
                {figure.name}
              </span>
            </li>
          ))}
        </ul>
        <div className="bs-figure-chooser__actions">
          <button type="button" className="bs-btn bs-figure-chooser__cancel" disabled={busy || !source} onClick={() => void sendToNew()}>New figure</button>
          <button type="button" className="bs-btn bs-figure-chooser__cancel" onClick={() => setRequest(null)}>Cancel</button>
        </div>
      </div>
    </div>
  )
}

export default SendChartDialog
