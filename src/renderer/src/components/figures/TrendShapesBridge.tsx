import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react'
import type { CellShapeType } from '../../../../shared/figureLayout'
import type { PanelShapeStyle, PanelShapeType } from '../../../../shared/panelShapeTypes'
import type { ResolvedChart } from '../../../../shared/chartTypes'
import type { FigureSymbol } from '../../../../shared/figureSymbols'

export interface SelectedCellShape {
  cellId: string
  shapeType: CellShapeType
  color: string
}

// §10.6.2 - the selected chart shape, published by the grid so the Shapes tab's Chart section can show and edit it.
export interface SelectedChartInfo {
  panelId: string
  shapeId: string
  styleJson: string
  resolved: ResolvedChart | null
  locked: boolean
}

interface TrendShapesBridgeValue {
  selectedChart: SelectedChartInfo | null
  publishSelectedChart: (chart: SelectedChartInfo | null) => void
  // Align the selected chart to a crop cell (null = off): the grid knows the cell's pixel rect, so it repositions the chart over the cell's
  // columns in the same undo step.
  setChartAlignWriter: (writer: ((cellId: string | null) => Promise<void>) | null) => void
  requestChartAlign: (cellId: string | null) => Promise<void>
  // Shapes > Chart: insert a chart linked to the chosen source into the open figure, in the current view.
  setChartInsertWriter: (writer: ((sourceImageId: string) => Promise<void>) | null) => void
  requestInsertChart: (sourceImageId: string) => Promise<void>
  canInsertChart: boolean
  nextDropColor: string
  setNextDropColor: (color: string) => void
  selectedCellShape: SelectedCellShape | null
  publishSelectedCellShape: (shape: SelectedCellShape | null) => void
  setSelectedShapeColorWriter: ((writer: ((color: string) => void) | null) => void)
  requestSelectedShapeColorWrite: (color: string) => void
  panelShapeDrawTool: PanelShapeType | null
  publishPanelShapeDrawTool: (tool: PanelShapeType | null) => void
  setPanelShapeDrawToolWriter: (writer: ((tool: PanelShapeType) => void) | null) => void
  requestPanelShapeDrawTool: (tool: PanelShapeType) => void
  selectedPanelShapeStyleJson: string | null
  publishSelectedPanelShapeStyleJson: (styleJson: string | null) => void
  // Which type the selected panel shape is (the style panel hides controls that are meaningless for
  // some types, e.g. Fill colour for Line/Arrow).
  selectedPanelShapeType: PanelShapeType | null
  publishSelectedPanelShapeType: (type: PanelShapeType | null) => void
  setPanelShapeStylePatchWriter: (writer: ((patch: Partial<PanelShapeStyle>) => void) | null) => void
  requestPanelShapeStylePatch: (patch: Partial<PanelShapeStyle>) => void
  // 10.7.12 - the Trend Shape armed for drawing across a cell range (session-only); null = none. Armed by clicking an icon in the Trends
  // list, disarmed by clicking it again, Esc, or leaving the Trend Shapes tab.
  armedCellShape: CellShapeType | null
  setArmedCellShape: (shape: CellShapeType | null) => void
  // Prompt 324 (spec Rev 343 SY-2): the Shapes tab's `Symbols` group inserts through the open figure (at the caret of the cell being edited, or as the whole text of
  // the one selected text cell). The writer answers whether there was a place to insert; with no figure open there is no writer (false).
  setSymbolInsertWriter: (writer: ((symbol: FigureSymbol) => boolean) | null) => void
  requestInsertSymbol: (symbol: FigureSymbol) => boolean
}

const TrendShapesBridgeContext = createContext<TrendShapesBridgeValue | null>(null)

export function TrendShapesBridgeProvider({ children }: { children: ReactNode }): JSX.Element {
  const [nextDropColor, setNextDropColor] = useState('#000000')
  const [selectedChart, publishSelectedChart] = useState<SelectedChartInfo | null>(null)
  const [canInsertChart, setCanInsertChart] = useState(false)
  const chartAlignWriterRef = useRef<((cellId: string | null) => Promise<void>) | null>(null)
  const chartInsertWriterRef = useRef<((sourceImageId: string) => Promise<void>) | null>(null)
  const setChartAlignWriter = useCallback((writer: ((cellId: string | null) => Promise<void>) | null) => {
    chartAlignWriterRef.current = writer
  }, [])
  const requestChartAlign = useCallback(async (cellId: string | null) => {
    await chartAlignWriterRef.current?.(cellId)
  }, [])
  const setChartInsertWriter = useCallback((writer: ((sourceImageId: string) => Promise<void>) | null) => {
    chartInsertWriterRef.current = writer
    setCanInsertChart(writer !== null)
  }, [])
  const requestInsertChart = useCallback(async (sourceImageId: string) => {
    await chartInsertWriterRef.current?.(sourceImageId)
  }, [])
  const [armedCellShape, setArmedCellShape] = useState<CellShapeType | null>(null)
  const [selectedCellShape, publishSelectedCellShape] = useState<SelectedCellShape | null>(null)
  const [panelShapeDrawTool, publishPanelShapeDrawTool] = useState<PanelShapeType | null>(null)
  const [selectedPanelShapeStyleJson, publishSelectedPanelShapeStyleJson] = useState<string | null>(null)
  const [selectedPanelShapeType, publishSelectedPanelShapeType] = useState<PanelShapeType | null>(null)
  const selectedShapeColorWriterRef = useRef<((color: string) => void) | null>(null)
  const panelShapeDrawToolWriterRef = useRef<((tool: PanelShapeType) => void) | null>(null)
  const panelShapeStylePatchWriterRef = useRef<((patch: Partial<PanelShapeStyle>) => void) | null>(null)
  const symbolInsertWriterRef = useRef<((symbol: FigureSymbol) => boolean) | null>(null)
  const setSymbolInsertWriter = useCallback((writer: ((symbol: FigureSymbol) => boolean) | null) => {
    symbolInsertWriterRef.current = writer
  }, [])
  const requestInsertSymbol = useCallback((symbol: FigureSymbol): boolean => symbolInsertWriterRef.current?.(symbol) ?? false, [])

  const setSelectedShapeColorWriter = useCallback((writer: ((color: string) => void) | null) => {
    selectedShapeColorWriterRef.current = writer
  }, [])
  const requestSelectedShapeColorWrite = useCallback((color: string) => {
    selectedShapeColorWriterRef.current?.(color)
  }, [])
  const setPanelShapeDrawToolWriter = useCallback((writer: ((tool: PanelShapeType) => void) | null) => {
    panelShapeDrawToolWriterRef.current = writer
  }, [])
  const requestPanelShapeDrawTool = useCallback((tool: PanelShapeType) => {
    panelShapeDrawToolWriterRef.current?.(tool)
  }, [])
  const setPanelShapeStylePatchWriter = useCallback((writer: ((patch: Partial<PanelShapeStyle>) => void) | null) => {
    panelShapeStylePatchWriterRef.current = writer
  }, [])
  const requestPanelShapeStylePatch = useCallback((patch: Partial<PanelShapeStyle>) => {
    panelShapeStylePatchWriterRef.current?.(patch)
  }, [])

  const value = useMemo(
    () => ({
      selectedChart,
      publishSelectedChart,
      setChartAlignWriter,
      requestChartAlign,
      setChartInsertWriter,
      requestInsertChart,
      canInsertChart,
      nextDropColor,
      setNextDropColor,
      selectedCellShape,
      publishSelectedCellShape,
      setSelectedShapeColorWriter,
      requestSelectedShapeColorWrite,
      panelShapeDrawTool,
      publishPanelShapeDrawTool,
      setPanelShapeDrawToolWriter,
      requestPanelShapeDrawTool,
      selectedPanelShapeStyleJson,
      publishSelectedPanelShapeStyleJson,
      selectedPanelShapeType,
      publishSelectedPanelShapeType,
      setPanelShapeStylePatchWriter,
      requestPanelShapeStylePatch,
      armedCellShape,
      setArmedCellShape,
      setSymbolInsertWriter,
      requestInsertSymbol
    }),
    [selectedChart, setChartAlignWriter, requestChartAlign, setChartInsertWriter, requestInsertChart, canInsertChart, nextDropColor, selectedCellShape, setSelectedShapeColorWriter, requestSelectedShapeColorWrite, panelShapeDrawTool, setPanelShapeDrawToolWriter, requestPanelShapeDrawTool, selectedPanelShapeStyleJson, selectedPanelShapeType, setPanelShapeStylePatchWriter, requestPanelShapeStylePatch, armedCellShape, setSymbolInsertWriter, requestInsertSymbol]
  )

  return <TrendShapesBridgeContext.Provider value={value}>{children}</TrendShapesBridgeContext.Provider>
}

export function useTrendShapesBridge(): TrendShapesBridgeValue {
  const value = useContext(TrendShapesBridgeContext)
  if (!value) throw new Error('useTrendShapesBridge must be used inside TrendShapesBridgeProvider')
  return value
}
