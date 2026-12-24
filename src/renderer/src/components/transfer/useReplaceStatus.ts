// Prompt 162 (spec 8.3.4.2, RI-2 / RI-4) - whether `Replace image` is offered for one image, and its replacement records. Refetched when the image changes and
// whenever `images` or `image_replacements` change (a replace, or undo / redo of one - both notify by table name).
import { useEffect, useState } from 'react'
import { subscribeDataChanged } from '../../state/dataInvalidation'
import type { ReplaceStatus } from '../../../../shared/replaceImageTypes'

export function useReplaceStatus(imageId: string | null): ReplaceStatus | null {
  const [status, setStatus] = useState<{ id: string; value: ReplaceStatus } | null>(null)
  useEffect(() => {
    if (!imageId) return
    let alive = true
    const load = (): void => {
      window.api.replaceImage.status(imageId).then(
        (value) => {
          if (alive) setStatus({ id: imageId, value })
        },
        () => undefined // no status = the item stays as it was; Replace itself still checks main-side
      )
    }
    load()
    const offImages = subscribeDataChanged('images', load)
    const offRecords = subscribeDataChanged('image_replacements', load)
    return () => {
      alive = false
      offImages()
      offRecords()
    }
  }, [imageId])
  return imageId && status?.id === imageId ? status.value : null
}
