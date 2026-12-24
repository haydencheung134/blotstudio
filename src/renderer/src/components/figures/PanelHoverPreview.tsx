import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { exportPanelToPng } from './figureExport'
import type { FigurePanelContents } from '../../../../shared/figurePanelTypes'
import type { PanelHoverPreviewSource } from './usePanelHoverPreview'
import { subscribeDataChanged } from '../../state/dataInvalidation'
import './PanelHoverPreview.css'

const PREVIEW_MAX_EDGE = 200
const PREVIEW_POINTER_WIDTH = 9 // px; matches the left caret's outer triangle
const PANEL_THUMBNAIL_CACHE_CAP = 40
const panelThumbnailCache = new Map<string, string>()

export function clearPanelHoverPreviewCache(): void {
  panelThumbnailCache.clear()
}

interface PanelHoverPreviewProps {
  source: PanelHoverPreviewSource
  rect: DOMRect
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Panel preview did not produce a data URL.'))
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read panel preview.'))
    reader.readAsDataURL(blob)
  })
}

async function thumbnailCacheKeyFor(contents: FigurePanelContents, source: PanelHoverPreviewSource): Promise<string> {
  const annotationIds = [...new Set(contents.cells
    .map((cell) => cell.crop_annotation_id)
    .filter((id): id is string => id !== null))]
  const sourceVersions = await Promise.all(annotationIds.map(async (annotationId) => {
    const image = await window.api.cropBrowser.resolveSourceImage(annotationId)
    return image
      ? [annotationId, image.id, image.content_hash, image.gamma, image.contrast, image.brightness, image.inverted, image.orientation, image.last_edited_at].join(':')
      : `${annotationId}:missing`
  }))
  return [source.panelId, source.lastEditedAt, JSON.stringify(contents), ...sourceVersions.sort()].join('|')
}

function mapsFor(contents: FigurePanelContents): {
  cellsByRow: Map<string, FigurePanelContents['cells']>
  groupsById: Map<string, FigurePanelContents['groups'][number]>
} {
  const cellsByRow = new Map<string, FigurePanelContents['cells']>()
  for (const row of contents.rows) cellsByRow.set(row.id, [])
  for (const cell of contents.cells) {
    const cells = cellsByRow.get(cell.row_id) ?? []
    cells.push(cell)
    cellsByRow.set(cell.row_id, cells)
  }
  return { cellsByRow, groupsById: new Map(contents.groups.map((group) => [group.id, group])) }
}

// Uses the existing export renderer, preserving the same crop/frame/label/shape drawing path as
// the full figure. This component only converts that output to a small, in-memory cached preview.
function PanelHoverPreview({ source, rect }: PanelHoverPreviewProps): JSX.Element | null {
  const [dataUrl, setDataUrl] = useState<string | null>(null)
  const [cacheRevision, setCacheRevision] = useState(0)
  const [left, setLeft] = useState<number | null>(null)
  const previewRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const invalidate = (): void => {
      clearPanelHoverPreviewCache()
      setCacheRevision((revision) => revision + 1)
    }
    const unsubscriptions = [
      'figure_panels', 'figure_rows', 'figure_cells', 'cell_groups', 'panel_shapes',
      'images', 'annotations', 'mw_marks'
    ].map((tableName) => subscribeDataChanged(tableName, invalidate))
    return () => unsubscriptions.forEach((unsubscribe) => unsubscribe())
  }, [])

  useEffect(() => {
    let cancelled = false
    setDataUrl(null)
    void (async () => {
      try {
        const contents = await window.api.figurePanels.get(source.panelId)
        if (!contents) return
        const key = await thumbnailCacheKeyFor(contents, source)
        const cached = panelThumbnailCache.get(key)
        if (cached) {
          if (!cancelled) setDataUrl(cached)
          return
        }
        const { cellsByRow, groupsById } = mapsFor(contents)
        const result = await exportPanelToPng(contents.panel, contents.rows, cellsByRow, groupsById, contents.shapes)
        const nextDataUrl = await blobToDataUrl(result.blob)
        panelThumbnailCache.set(key, nextDataUrl)
        if (panelThumbnailCache.size > PANEL_THUMBNAIL_CACHE_CAP) {
          const oldestKey = panelThumbnailCache.keys().next().value
          if (oldestKey !== undefined) panelThumbnailCache.delete(oldestKey)
        }
        if (!cancelled) setDataUrl(nextDataUrl)
      } catch {
        if (!cancelled) setDataUrl(null)
      }
    })()
    return () => { cancelled = true }
  }, [cacheRevision, source])

  useLayoutEffect(() => {
    setLeft(null)
    if (!dataUrl) return
    const previewElement = previewRef.current
    if (!previewElement) return
    const idealLeft = rect.right + PREVIEW_POINTER_WIDTH
    const updateLeft = (): void => {
      const rightmostVisibleLeft = Math.max(0, window.innerWidth - previewElement.getBoundingClientRect().width)
      const nextLeft = Math.min(idealLeft, rightmostVisibleLeft)
      setLeft((current) => current === nextLeft ? current : nextLeft)
    }
    updateLeft()
    const observer = new ResizeObserver(updateLeft)
    observer.observe(previewElement)
    window.addEventListener('resize', updateLeft)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', updateLeft)
    }
  }, [dataUrl, rect.right])

  if (!dataUrl) return null
  const style: CSSProperties = {
    top: rect.top + rect.height / 2,
    transform: 'translateY(-50%)',
    left: left ?? 0,
    visibility: left === null ? 'hidden' : undefined
  }

  if (typeof document === 'undefined') return null
  return createPortal(
    <div ref={previewRef} className="bs-panel-hover-preview" style={style}>
      <img src={dataUrl} alt="" style={{ maxWidth: PREVIEW_MAX_EDGE, maxHeight: PREVIEW_MAX_EDGE }} />
    </div>,
    document.body
  )
}

export default PanelHoverPreview
