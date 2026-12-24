import { useEffect, useState } from 'react'
import { subscribeDataChanged } from '../../state/dataInvalidation'
import { isFresh, nextShown, type Shown } from '../../../../shared/statsTransition'
import type { ImageStatsDto } from '../../../../shared/imageTypes'

// DP-28 / DP-29 (Prompt 157): the statistics of SEVERAL images (the targeted channels of a set), with NO empty state between two loaded sets. Unlike `useImageStats` (which still serves
// Quantify and nulls on every id change), the last COMPLETE set stays shown until every requested image's statistics have arrived, then the new set replaces it in one state update
// (one frame) - the rule is the pure `nextShown` (shared/statsTransition.ts). `fresh` says whether what is shown belongs to the requested ids; the panel refuses edits while it is not.
// Refetched on any `images` data change (a Replace image gives a new source hash).
export type ShownStats = Shown<ImageStatsDto>

export function useImagesStats(ids: readonly string[]): { shown: ShownStats | null; fresh: boolean } {
  const [shown, setShown] = useState<ShownStats | null>(null)
  const key = ids.join('|')
  useEffect(() => {
    const wanted = key === '' ? [] : key.split('|')
    if (wanted.length === 0) return
    let cancelled = false
    const load = (): void => {
      void Promise.all(wanted.map((id) => window.api.images.getStats(id).catch(() => null))).then((loaded) => {
        if (!cancelled) setShown((previous) => nextShown(previous, wanted, loaded))
      })
    }
    load()
    const unsubscribe = subscribeDataChanged('images', load)
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [key])
  return { shown: ids.length === 0 ? null : shown, fresh: isFresh(shown, ids) }
}
