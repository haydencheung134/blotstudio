import { useCallback, useRef, useState } from 'react'

export interface CellCoord {
  row: number
  column: number
}

export interface CellPointerModifiers {
  shiftKey: boolean
  ctrlKey: boolean
  metaKey: boolean
}

export interface UseCellSelectionResult {
  selectedCells: Set<string>
  isSelected: (row: number, column: number) => boolean
  onCellPointerDown: (row: number, column: number, mods: CellPointerModifiers) => void
  onCellPointerEnter: (row: number, column: number) => void
  onCellPointerUp: () => void
  clearSelection: () => void
  selectRect: (a: CellCoord, b: CellCoord) => void
  toggleRect: (a: CellCoord, b: CellCoord) => void
  // §10.7.1 (rev 236) — keyboard navigation drives the SAME range model the pointer does: `anchor` is where a range grows from, `focus` is its
  // moving end. `selectRange` sets both plus the selected rectangle; the getters read them (null before any selection).
  selectRange: (anchor: CellCoord, focus: CellCoord, rectFrom: CellCoord, rectTo: CellCoord) => void
  getAnchor: () => CellCoord | null
  getFocus: () => CellCoord | null
}

export function cellKey(row: number, column: number): string {
  return `${row}:${column}`
}

export function parseCellKey(key: string): CellCoord {
  const [row, column] = key.split(':').map(Number)
  return { row, column }
}

function rectCells(a: CellCoord, b: CellCoord): Set<string> {
  const r0 = Math.min(a.row, b.row)
  const r1 = Math.max(a.row, b.row)
  const c0 = Math.min(a.column, b.column)
  const c1 = Math.max(a.column, b.column)
  const set = new Set<string>()
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) set.add(cellKey(r, c))
  }
  return set
}

interface DragState {
  kind: 'replace' | 'ctrl'
  anchor: CellCoord
  base: Set<string> // pre-drag selection (only meaningful for 'ctrl')
  hasMoved: boolean
}

// §10.0's exact Excel-style selection model: plain click-drag replaces the whole selection with
// the rectangle from anchor to hovered cell, recomputed live every mousemove; Shift+click extends
// from the existing anchor in one step, no drag needed; Ctrl/Cmd+click toggles one cell without
// clearing the rest; Ctrl/Cmd+drag ADDS a whole rectangle to whatever was selected before the drag
// started. The click-vs-drag distinction for Ctrl/Cmd matters (toggle vs additive-rectangle) — a
// plain click never moves off its own cell, so `hasMoved` is what tells them apart.
export function useCellSelection(): UseCellSelectionResult {
  const [selectedCells, setSelectedCells] = useState<Set<string>>(new Set())
  const anchorRef = useRef<CellCoord | null>(null)
  const focusRef = useRef<CellCoord | null>(null)
  const dragRef = useRef<DragState | null>(null)

  const isSelected = useCallback((row: number, column: number) => selectedCells.has(cellKey(row, column)), [selectedCells])

  const onCellPointerDown = useCallback(
    (row: number, column: number, mods: CellPointerModifiers) => {
      const mod = mods.ctrlKey || mods.metaKey
      if (mods.shiftKey && anchorRef.current) {
        setSelectedCells(rectCells(anchorRef.current, { row, column }))
        focusRef.current = { row, column }
        return
      }
      if (mod) {
        dragRef.current = { kind: 'ctrl', anchor: { row, column }, base: new Set(selectedCells), hasMoved: false }
        return
      }
      anchorRef.current = { row, column }
      focusRef.current = { row, column }
      setSelectedCells(new Set([cellKey(row, column)]))
      dragRef.current = { kind: 'replace', anchor: { row, column }, base: new Set(), hasMoved: false }
    },
    [selectedCells]
  )

  const onCellPointerEnter = useCallback((row: number, column: number) => {
    const drag = dragRef.current
    if (!drag) return
    if (row !== drag.anchor.row || column !== drag.anchor.column) drag.hasMoved = true
    if (drag.kind === 'replace') {
      focusRef.current = { row, column }
      setSelectedCells(rectCells(drag.anchor, { row, column }))
    } else if (drag.hasMoved) {
      setSelectedCells(new Set([...drag.base, ...rectCells(drag.anchor, { row, column })]))
    }
  }, [])

  const onCellPointerUp = useCallback(() => {
    const drag = dragRef.current
    if (drag?.kind === 'ctrl' && !drag.hasMoved) {
      const k = cellKey(drag.anchor.row, drag.anchor.column)
      const next = new Set(drag.base)
      if (next.has(k)) next.delete(k)
      else next.add(k)
      setSelectedCells(next)
    }
    dragRef.current = null
  }, [])

  const clearSelection = useCallback(() => {
    setSelectedCells(new Set())
    anchorRef.current = null
    focusRef.current = null
    dragRef.current = null
  }, [])

  // Ctrl/Cmd+A uses the same rectangular Set representation as a plain marquee or Shift+click
  // range. Keeping this here avoids a second "all selected" state in the grid component.
  const selectRect = useCallback((a: CellCoord, b: CellCoord) => {
    setSelectedCells(rectCells(a, b))
    anchorRef.current = a
    focusRef.current = b
    dragRef.current = null
  }, [])

  // Post-launch addition — Ctrl/Cmd+click on a column/row HEADER (FigureGridCanvas.tsx's colStrip/
  // rowStrip handling): toggles a whole rectangle (every cell of the clicked column/row) in one
  // shot, analogous to the existing single-cell Ctrl/Cmd+click toggle above but for a header's
  // "every row"/"every column" span rather than one cell. Mirrors Excel's own discrete-multi-
  // column-header-click convention: if the ENTIRE rectangle is already selected, the click removes
  // exactly that rectangle (not the whole selection); otherwise it's added to whatever was already
  // selected. `a` becomes the new anchor either way, so a following Shift+click on another header
  // extends from this rectangle's corner, the same "Shift extends from the last anchor" contract
  // onCellPointerDown's shift branch already provides for plain cells.
  const toggleRect = useCallback(
    (a: CellCoord, b: CellCoord) => {
      const rect = rectCells(a, b)
      setSelectedCells((prev) => {
        const allAlreadySelected = [...rect].every((k) => prev.has(k))
        const next = new Set(prev)
        if (allAlreadySelected) {
          for (const k of rect) next.delete(k)
        } else {
          for (const k of rect) next.add(k)
        }
        return next
      })
      anchorRef.current = a
      focusRef.current = b
      dragRef.current = null
    },
    []
  )

  const selectRange = useCallback((anchor: CellCoord, focus: CellCoord, rectFrom: CellCoord, rectTo: CellCoord) => {
    setSelectedCells(rectCells(rectFrom, rectTo))
    anchorRef.current = anchor
    focusRef.current = focus
    dragRef.current = null
  }, [])
  const getAnchor = useCallback(() => anchorRef.current, [])
  const getFocus = useCallback(() => focusRef.current, [])

  return { selectedCells, isSelected, onCellPointerDown, onCellPointerEnter, onCellPointerUp, clearSelection, selectRect, toggleRect, selectRange, getAnchor, getFocus }
}
