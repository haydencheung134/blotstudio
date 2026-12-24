import { useCallback, useEffect, useRef, useState } from 'react'
import { subscribeDataChanged } from '../../state/dataInvalidation'

// §8.3 rev 199 — the number of stored quantification regions on the image the results table shows. A cheap
// COUNT (never a results computation), kept live through the existing data-invalidation channel: local
// create/delete notify 'quantification_regions', and undo/redo notify every table they touched.
export function useQuantRegionCount(imageId: string | null): number {
  const [count, setCount] = useState(0)
  const latest = useRef(0)

  const refresh = useCallback(async () => {
    const request = ++latest.current
    if (!imageId) {
      setCount(0)
      return
    }
    const next = await window.api.quantification.count(imageId)
    if (request === latest.current) setCount(next) // ignore an out-of-order answer
  }, [imageId])

  useEffect(() => {
    void refresh()
  }, [refresh])
  useEffect(() => subscribeDataChanged('quantification_regions', () => void refresh()), [refresh])

  return count
}
