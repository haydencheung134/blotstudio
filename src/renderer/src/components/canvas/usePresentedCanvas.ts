import { useEffect, useRef, useState } from 'react'
import type { DisplayParams } from '../../../../shared/displayModel'
import type { ImageRow, NativeDisplayBuffer } from '../../../../shared/imageTypes'

// What the canvas is actually showing. It deliberately lags the "open" state: when the user
// switches image / image set / layer, the new row + bitmap load asynchronously, and rendering
// straight from the open state would pass through a blank canvas (or the "Select an image"
// placeholder) while they arrive. Instead the previous picture stays on screen until the NEXT
// one is fully decoded, then both swap in together — the same seamless behaviour as moving from
// an image set to its composite. Only an explicit "nothing open" (imageId === null) clears it.
// Prompt 133: a LONE image brings its native-depth buffer and the display numbers (the canvas applies the transfer itself); a SET shows the already-tone-mapped
// composite as a decoded data-URL bitmap.
export interface PresentedCanvas {
  imageId: string
  image: ImageRow
  // composite only (empty for a lone image)
  displayDataUrl: string
  decoded: HTMLImageElement | null
  native: NativeDisplayBuffer | null
  composite: boolean
  display: DisplayParams | null
}

interface Source {
  imageId: string | null
  image: ImageRow | null
  displayDataUrl: string | null
  native: NativeDisplayBuffer | null
  composite: boolean
  display: DisplayParams | null
}

export function usePresentedCanvas(source: Source): PresentedCanvas | null {
  const [presented, setPresented] = useState<PresentedCanvas | null>(null)
  const presentedRef = useRef<PresentedCanvas | null>(null)
  // Declared before the effect below so it already holds the latest value when that one runs.
  useEffect(() => {
    presentedRef.current = presented
  }, [presented])
  const { imageId, image, displayDataUrl, native, composite, display } = source

  useEffect(() => {
    if (imageId === null) {
      setPresented(null)
      return
    }
    if (!image || image.id !== imageId) return // still loading: keep what is shown

    if (!composite) {
      // a lone image: the native buffer is the picture; no image decode is needed
      if (native === null || display === null) return
      setPresented({ imageId, image, displayDataUrl: '', decoded: null, native, composite: false, display })
      return
    }
    if (displayDataUrl === null) return
    const current = presentedRef.current
    if (current && current.imageId === imageId && current.displayDataUrl === displayDataUrl && current.composite) {
      setPresented({ ...current, image }) // same picture, only metadata changed: update in place, no re-decode
      return
    }
    let cancelled = false
    const img = new Image()
    img.onload = () => {
      if (cancelled) return
      setPresented({ imageId, image, displayDataUrl, decoded: img, native: null, composite: true, display: null })
    }
    img.src = displayDataUrl
    return () => {
      cancelled = true
    }
  }, [imageId, image, displayDataUrl, native, composite, display])

  return presented
}
