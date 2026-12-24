import { useEffect, useState } from 'react'
import { subscribeDataChanged } from '../../state/dataInvalidation'
import type { ImageStatsDto } from '../../../../shared/imageTypes'

// §6B.1 (Prompt 133): the image's statistics (data range, percentiles, histogram) for the Min / Max ranges, Auto, Reset and the disclosure line. Fetched once per image
// (the main process computes them lazily when missing) and again only when the picture itself changes (a Replace image gives a new source hash).
export function useImageStats(imageId: string | null): ImageStatsDto | null {
  const [stats, setStats] = useState<ImageStatsDto | null>(null)
  useEffect(() => {
    if (!imageId) {
      setStats(null)
      return
    }
    let cancelled = false
    const load = (): void => {
      void window.api.images.getStats(imageId).then(
        (next) => {
          if (!cancelled) setStats((previous) => (previous && previous.imageId === next.imageId && previous.sourceHash === next.sourceHash ? previous : next))
        },
        () => {
          if (!cancelled) setStats(null)
        }
      )
    }
    setStats(null)
    load()
    const unsubscribe = subscribeDataChanged('images', load)
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [imageId])
  return stats
}
