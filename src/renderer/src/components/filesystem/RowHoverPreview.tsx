import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { useChannelComposite } from '../channels/useChannelComposite'
import type { RowHoverPreviewSource } from './useRowHoverPreview'
import './RowHoverPreview.css'

// §7.1.6 — display.jpg (getDisplayImage) is already generated at 800px on the longest edge
// (imageRepository.ts's getDisplayImageDataUrl), so this preview is only ever downscaling it, no
// new thumbnail pipeline needed.
const PREVIEW_MAX_EDGE = 140 // px, longest edge
const PREVIEW_POINTER_WIDTH = 9 // px; matches the left caret's outer triangle

interface RowHoverPreviewProps {
  source: RowHoverPreviewSource
  rect: DOMRect
  activeImageSetComposite: { setId: string; dataUrl: string | null } | null
}

// Portalled at document root so tree panes and their scroll containers cannot clip or layer above
// it. The preview starts exactly at the row's right border and stays on that side if the window
// clips its right edge.
function RowHoverPreview({ source, rect, activeImageSetComposite }: RowHoverPreviewProps): JSX.Element | null {
  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null)
  const [left, setLeft] = useState<number | null>(null)
  const previewRef = useRef<HTMLDivElement>(null)
  const useActiveCanvasComposite = source.kind === 'imageSet' && activeImageSetComposite?.setId === source.setId
  // This is the established image-set composite path: its data loading, LUT, channel-enable,
  // and blend logic are read-only here. A set already open on the canvas uses that exact existing
  // composite (including its session-local enabled channels); other sets use the same hook path.
  // Hover preview never calls its mutation callbacks.
  const composite = useChannelComposite(source.kind === 'imageSet' && !useActiveCanvasComposite ? source.setId : null)

  useEffect(() => {
    let cancelled = false
    setImageDataUrl(null)
    if (source.kind === 'image') {
      void window.api.images.getDisplayImage(source.imageId).then((url) => {
        if (!cancelled) setImageDataUrl(url)
      })
    }
    return () => {
      cancelled = true
    }
  }, [source])

  const dataUrl = source.kind === 'image'
    ? imageDataUrl
    : useActiveCanvasComposite
      ? activeImageSetComposite.dataUrl
      : composite.compositeDataUrl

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
    <div ref={previewRef} className="bs-row-hover-preview" style={style}>
      <img src={dataUrl} alt="" style={{ maxWidth: PREVIEW_MAX_EDGE, maxHeight: PREVIEW_MAX_EDGE }} />
    </div>,
    document.body
  )
}

export default RowHoverPreview
