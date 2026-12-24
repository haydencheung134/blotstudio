import { useCallback, useEffect, useRef, useState } from 'react'

const HOVER_DELAY_MS = 500

export type RowHoverPreviewSource =
  | { kind: 'image'; imageId: string }
  | { kind: 'imageSet'; setId: string }

export interface RowHoverPreviewState {
  rowId: string
  source: RowHoverPreviewSource
  rect: DOMRect
}

export interface UseRowHoverPreviewResult {
  preview: RowHoverPreviewState | null
  // Callers wire this to EVERY row's onMouseEnter, unconditionally (source null for a folder,
  // which has no single photo to preview) — entering a row (any row, including a folder) always
  // cancels whatever was pending/showing for the previous one first, matching §7.1.6's own "only
  // one row's preview can ever be pending or showing at a time."
  onRowMouseEnter: (rowId: string, source: RowHoverPreviewSource | null, element: HTMLElement) => void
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

// §7.1.6 — hover-for-0.5-second row preview (Upload-and-Label's own tree only). All state lives
// here, in one place shared across every row, rather than per-row local state, so "only one
// pending/showing at a time" falls out naturally rather than needing cross-row coordination.
export function useRowHoverPreview(): UseRowHoverPreviewResult {
  const [preview, setPreview] = useState<RowHoverPreviewState | null>(null)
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
    (rowId: string, source: RowHoverPreviewSource | null, element: HTMLElement) => {
      clearLeaveReset()
      hoveredRowIdRef.current = rowId
      clearPending()
      setPreview(null)
      if (!source) return
      const showPreview = (): void => {
        pendingRef.current = null
        // The virtualized row may have scrolled out of the mounted range during the wait —
        // a detached element's getBoundingClientRect() is all zeros, which would anchor the
        // preview at the window's top-left corner. Skip rather than show that.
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
