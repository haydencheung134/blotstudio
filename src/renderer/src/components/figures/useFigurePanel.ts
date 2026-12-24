import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { subscribeDataChanged } from '../../state/dataInvalidation'
import type { CellGroupRow, FigureCellRow, FigurePanelContents, FigureRowRow } from '../../../../shared/figurePanelTypes'
import type { VerticalScriptRange } from '../../../../shared/verticalScriptRanges'
import type { StyleRange } from '../../../../shared/styleRanges'
import { repairGridForDrawing } from '../../../../shared/figureGridInvariants'
import { noteAiFigureShown } from './aiFigurePictures'

export interface OptimisticCellTextUpdate {
  previous: FigureCellRow
  applied: FigureCellRow
}

export interface UseFigurePanelResult {
  contents: FigurePanelContents | null
  loading: boolean
  cellsByRow: Map<string, FigureCellRow[]>
  groups: CellGroupRow[]
  groupsById: Map<string, CellGroupRow>
  // Row 40 — same optimistic-cache-update fix already applied to crops (useAnnotations.ts's own
  // updateGeometry): updatePanelShapeGeometry is an async IPC round-trip, not an instant local
  // write, so without patching the local cache immediately on mouseup, the canvas keeps
  // rendering the PRE-drag geometry for a frame or two until the refetch catches up (a visible
  // flash back). FigureGridCanvas.tsx's commitShapeDrag calls this BEFORE awaiting the actual
  // mutation, and again with the drag's own startGeometry to revert if that mutation fails — it
  // already holds both the new and the previous geometry, so no separate capture is needed here.
  applyOptimisticShapeGeometry: (shapeId: string, geometry: { x: number; y: number; width: number; height: number; rotationDeg: number }) => void
  // P4.1 — an inline editor must hand its final text straight to the Canvas cache before its
  // native overlay disappears. Keep the prior and applied rows together so a rejected one-write
  // mutation can restore only this exact optimistic update.
  applyOptimisticCellText: (cellId: string, finalText: string, finalRanges: VerticalScriptRange[], finalStyleRanges?: StyleRange[]) => OptimisticCellTextUpdate | null
  rollbackOptimisticCellText: (update: OptimisticCellTextUpdate) => void
  // §10.5.2 - a height-handle drag patches the cell (frame + height) and its row's manual height in the cached contents on every preview frame, so the WHOLE
  // grid (layout, every row below, borders) repaints through the ordinary render path; `restoreCropHeight` puts the cached rows back (Esc / a failed write).
  applyOptimisticCropHeight: (cellId: string, frameJson: string, frameHeightPx: number, rowHeightOverride: number | null | undefined) => void
  restoreCropHeight: (cell: FigureCellRow, row: FigureRowRow) => void
}

// Data layer for whichever panel is currently open in the grid canvas. Row/column/merge/split
// mutations (§10.2/§10.2.1/§10.3.1) are called directly against window.api.figurePanels from
// FigureGridCanvas.tsx — this hook only fetches/re-fetches; it already subscribed to every table
// those mutations touch (figure_panels/figure_rows/figure_cells/cell_groups), so no new
// subscriptions were needed, only actually fetching cell_groups (previously a permanent empty
// stub) and wiring it through isLayoutVisible/mergeHardValidationError/canSplit.
export function useFigurePanel(panelId: string | null): UseFigurePanelResult {
  const [contents, setContents] = useState<FigurePanelContents | null>(null)
  const [loading, setLoading] = useState(false)

  // §10.6.2 - a chart shape's numbers come from the quantification results, so those changes refresh a panel that holds a chart (quietly: no
  // loading flash). A ref, so the subscriptions below never need to resubscribe when the contents change.
  const hasChartRef = useRef(false)
  const loggedRepairRef = useRef<string | null>(null)
  // 2026-12-17: only the newest reload's answer is shown (several can be in flight; an older one could land last)
  const refreshSeqRef = useRef(0)
  const refresh = useCallback(async () => {
    const seq = ++refreshSeqRef.current
    if (!panelId) {
      setContents(null)
      return
    }
    setLoading(true)
    const result = await window.api.figurePanels.get(panelId)
    if (seq !== refreshSeqRef.current) return
    // Prompt 222 (MG-1): stored cells that break the grid's rules (an old merge / split bug) are mended IN MEMORY for drawing only - nothing is
    // written until the user edits - and the main log names them (once per figure and set of problems).
    const repaired = result ? repairGridForDrawing(result) : null
    if (repaired && repaired.problems.length > 0) {
      const key = `${panelId}|${repaired.problems.join('|')}`
      if (loggedRepairRef.current !== key) {
        loggedRepairRef.current = key
        const mended = repaired.repaired.length > 0 ? ` Drawn with repairs (nothing written): ${repaired.repaired.join('; ')}.` : ''
        console.warn(`[figure grid] figure ${panelId} breaks the grid's rules: ${repaired.problems.join('; ')}.${mended}`)
      }
    }
    setContents(repaired ? repaired.contents : null)
    setLoading(false)
  }, [panelId])

  useEffect(() => {
    void refresh()
  }, [refresh])
  // Prompt 234 (AI-21): the figure on screen is the one the assistant's picture saver looks at first (nothing is drawn unless the user ticked `Figures and charts`)
  useEffect(() => {
    noteAiFigureShown(panelId)
    return () => noteAiFigureShown(null)
  }, [panelId])

  // 2026-12-17: one edit announces up to six tables in a row (runPanelMutation, undo / redo); they are gathered into ONE reload at the end of the
  // current task (was one full reload per table, 5 per edit).
  const refreshQueuedRef = useRef(false)
  const requestRefresh = useCallback(() => {
    if (refreshQueuedRef.current) return
    refreshQueuedRef.current = true
    queueMicrotask(() => {
      refreshQueuedRef.current = false
      void refresh()
    })
  }, [refresh])
  useEffect(() => {
    const unsubscribers = ['figure_panels', 'figure_rows', 'figure_cells', 'cell_groups', 'panel_shapes'].map((table) => subscribeDataChanged(table, requestRefresh)) // panel_shapes: §10.6
    return () => unsubscribers.forEach((off) => off())
  }, [requestRefresh])
  useEffect(() => {
    hasChartRef.current = contents?.shapes.some((s) => s.shape_type === 'chart') ?? false
  }, [contents])
  // quantification regions / results, the loading-control flag (images), a trashed source (filesystem_items) and a re-framed crop (annotations).
  useEffect(() => {
    const onChartSourceChanged = (): void => {
      if (hasChartRef.current) requestRefresh()
    }
    const unsubscribers = ['quantification_regions', 'images', 'filesystem_items', 'annotations'].map((table) => subscribeDataChanged(table, onChartSourceChanged))
    return () => unsubscribers.forEach((off) => off())
  }, [requestRefresh])

  const cellsByRow = useMemo(() => {
    const map = new Map<string, FigureCellRow[]>()
    if (!contents) return map
    for (const row of contents.rows) map.set(row.id, [])
    for (const cell of contents.cells) map.get(cell.row_id)?.push(cell)
    return map
  }, [contents])

  const groups = useMemo(() => contents?.groups ?? [], [contents])
  const groupsById = useMemo(() => new Map(groups.map((g) => [g.id, g])), [groups])

  const applyOptimisticCropHeight = useCallback((cellId: string, frameJson: string, frameHeightPx: number, rowHeightOverride: number | null | undefined) => {
    setContents((prev) => {
      if (!prev) return prev
      const cell = prev.cells.find((c) => c.id === cellId)
      if (!cell) return prev
      return {
        ...prev,
        // Prompt 177: a derived crop's aspect scales with its height (same width), so the layout's crop_aspect x width gives the dragged height
        cells: prev.cells.map((c) =>
          c.id === cellId
            ? { ...c, crop_frame_json: frameJson, frame_height_px: frameHeightPx, crop_aspect: c.crop_aspect != null && c.frame_height_px ? (c.crop_aspect * frameHeightPx) / c.frame_height_px : c.crop_aspect }
            : c
        ),
        rows: rowHeightOverride === undefined ? prev.rows : prev.rows.map((r) => (r.id === cell.row_id ? { ...r, height_override: rowHeightOverride } : r))
      }
    })
  }, [])
  const restoreCropHeight = useCallback((cell: FigureCellRow, row: FigureRowRow) => {
    setContents((prev) =>
      prev ? { ...prev, cells: prev.cells.map((c) => (c.id === cell.id ? cell : c)), rows: prev.rows.map((r) => (r.id === row.id ? row : r)) } : prev
    )
  }, [])

  const applyOptimisticShapeGeometry = useCallback((shapeId: string, geometry: { x: number; y: number; width: number; height: number; rotationDeg: number }) => {
    setContents((prev) =>
      prev
        ? {
            ...prev,
            shapes: prev.shapes.map((s) =>
              s.id === shapeId ? { ...s, x: geometry.x, y: geometry.y, width: geometry.width, height: geometry.height, rotation_deg: geometry.rotationDeg } : s
            )
          }
        : prev
    )
  }, [])

  const applyOptimisticCellText = useCallback(
    (cellId: string, finalText: string, finalRanges: VerticalScriptRange[], finalStyleRanges: StyleRange[] = []): OptimisticCellTextUpdate | null => {
      const previous = contents?.cells.find((cell) => cell.id === cellId)
      if (!previous) return null

      let rawStyle: Record<string, unknown>
      try {
        rawStyle = JSON.parse(previous.style_json) as Record<string, unknown>
      } catch {
        rawStyle = {}
      }
      const applied: FigureCellRow = {
        ...previous,
        content_type: finalText.length > 0 ? 'text' : 'empty',
        text_value: finalText.length > 0 ? finalText : null,
        style_json: JSON.stringify({
          ...rawStyle,
          verticalScriptRanges: finalRanges,
          // mirrors updateCellText: no ranges (or no text) stores no key
          styleRanges: finalText.length > 0 && finalStyleRanges.length > 0 ? finalStyleRanges : undefined
        })
      }
      setContents((current) =>
        current
          ? {
              ...current,
              cells: current.cells.map((cell) => (cell.id === cellId ? applied : cell))
            }
          : current
      )
      return { previous, applied }
    },
    [contents]
  )

  const rollbackOptimisticCellText = useCallback((update: OptimisticCellTextUpdate): void => {
    setContents((current) =>
      current
        ? {
            ...current,
            cells: current.cells.map((cell) =>
              cell.id === update.applied.id &&
              cell.content_type === update.applied.content_type &&
              cell.text_value === update.applied.text_value &&
              cell.style_json === update.applied.style_json
                ? update.previous
                : cell
            )
          }
        : current
    )
  }, [])

  return {
    contents,
    loading,
    cellsByRow,
    groups,
    groupsById,
    applyOptimisticShapeGeometry,
    applyOptimisticCellText,
    applyOptimisticCropHeight,
    restoreCropHeight,
    rollbackOptimisticCellText
  }
}
