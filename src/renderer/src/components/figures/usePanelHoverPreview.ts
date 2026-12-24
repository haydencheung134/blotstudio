import { useCallback, useEffect, useRef, useState } from 'react'

const HOVER_DELAY_MS = 500

export interface PanelHoverPreviewSource {
  panelId: string
  lastEditedAt: string
}

export interface PanelHoverPreviewState {
  rowId: string
  source: PanelHoverPreviewSource
  rect: DOMRect
}

export interface UsePanelHoverPreviewResult {
  preview: PanelHoverPreviewState | null
  onRowMouseEnter: (rowId: string, source: PanelHoverPreviewSource | null, element: HTMLElement) => void
  onRowMouseLeave: (rowId: string) => void
}

// The caret tip must land exactly at the right edge of the visible column strip — i.e. where the
// column HEADER strip (Name / Edited / Created / Tags) ends on screen, which is also the pane's
// inner edge and where each row's rendered content ends. That boundary is the header viewport's
// right edge: it is clipped by `overflow: hidden`, so it stays correct under Name-column resize,
// horizontal scroll, and an empty (zero-height) Tags cell — none of which the row's own trailing
// cell reports reliably (an empty Tags cell collapses to height 0 and was being skipped, leaving
// the preview anchored one whole column early).
function previewAnchorRect(element: HTMLElement): DOMRect {
  const rowRect = element.getBoundingClientRect()
  const headerViewport = element
    .closest('.bs-fstree, .bs-panel-list')
    ?.querySelector('.bs-fstree-header-viewport')
  const stripRight = headerViewport?.getBoundingClientRect().right ?? rowRect.right
  return new DOMRect(stripRight - rowRect.width, rowRect.top, rowRect.width, rowRect.height)
}

// This timing state is deliberately independent of the Image-library preview. It carries only
// figure-panel identity and geometry; PanelHoverPreview owns thumbnail rendering and caching.
export function usePanelHoverPreview(): UsePanelHoverPreviewResult {
  const [preview, setPreview] = useState<PanelHoverPreviewState | null>(null)
  const pendingRef = useRef<{ rowId: string; timeoutId: number } | null>(null)
  const hoveredRowIdRef = useRef<string | null>(null)
  const previewWasShowingRef = useRef(false)
  const leaveResetTimeoutRef = useRef<number | null>(null)

  const clearPending = useCallback(() => {
    if (pendingRef.current) {
      window.clearTimeout(pendingRef.current.timeoutId)
      pendingRef.current = null
    }
  }, [])

  const clearLeaveReset = useCallback(() => {
    if (leaveResetTimeoutRef.current !== null) {
      window.clearTimeout(leaveResetTimeoutRef.current)
      leaveResetTimeoutRef.current = null
    }
  }, [])

  useEffect(() => () => {
    clearPending()
    clearLeaveReset()
  }, [clearLeaveReset, clearPending])

  const onRowMouseEnter = useCallback(
    (rowId: string, source: PanelHoverPreviewSource | null, element: HTMLElement) => {
      clearLeaveReset()
      hoveredRowIdRef.current = rowId
      clearPending()
      setPreview(null)
      if (!source) return
      const showPreview = (): void => {
        pendingRef.current = null
        if (!element.isConnected || hoveredRowIdRef.current !== rowId) return
        previewWasShowingRef.current = true
        setPreview({ rowId, source, rect: previewAnchorRect(element) })
      }
      if (previewWasShowingRef.current) {
        showPreview()
        return
      }
      const timeoutId = window.setTimeout(showPreview, HOVER_DELAY_MS)
      pendingRef.current = { rowId, timeoutId }
    },
    [clearLeaveReset, clearPending]
  )

  const onRowMouseLeave = useCallback(
    (rowId: string) => {
      if (hoveredRowIdRef.current === rowId) hoveredRowIdRef.current = null
      if (pendingRef.current?.rowId === rowId) clearPending()
      setPreview((prev) => (prev?.rowId === rowId ? null : prev))
      clearLeaveReset()
      // A row transition dispatches leave before enter. A single deferred reset preserves the
      // shown state for that transition but restores the cold-hover delay after leave-all.
      leaveResetTimeoutRef.current = window.setTimeout(() => {
        leaveResetTimeoutRef.current = null
        if (hoveredRowIdRef.current !== null) return
        previewWasShowingRef.current = false
      }, 0)
    },
    [clearLeaveReset, clearPending]
  )

  return { preview, onRowMouseEnter, onRowMouseLeave }
}
