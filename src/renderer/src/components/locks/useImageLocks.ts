// Prompt 178 (LK-1 / LK-2): what locked figures freeze on the open image, for disabling controls with the tooltip `Used in locked figure "Fig 2"` (`and N more`).
// Asked from main (images:locks, lockGate.ts - the same rule main enforces) and asked again whenever a figure is locked / unlocked or a crop / chart changes.
import { useEffect, useState } from 'react'
import { subscribeDataChanged } from '../../state/dataInvalidation'

export interface ImageLocks {
  crops: Record<string, string>
  display: string | null
  quant: string | null
  quantControl: string | null
}

export const NO_LOCKS: ImageLocks = { crops: {}, display: null, quant: null, quantControl: null }

const TABLES = ['figure_panels', 'figure_cells', 'annotations', 'panel_shapes', 'images']

export function useImageLocks(imageId: string | null | undefined): ImageLocks {
  const [locks, setLocks] = useState<ImageLocks>(NO_LOCKS)
  useEffect(() => {
    if (!imageId) {
      setLocks(NO_LOCKS)
      return
    }
    let cancelled = false
    const load = (): void => {
      void window.api.images
        .locks(imageId)
        .then((value) => {
          if (!cancelled) setLocks(value)
        })
        .catch(() => undefined)
    }
    load()
    const unsubscribes = TABLES.map((table) => subscribeDataChanged(table, load))
    return () => {
      cancelled = true
      for (const unsubscribe of unsubscribes) unsubscribe()
    }
  }, [imageId])
  return locks
}

// Prompt 178 (LK-2) for an image set's channels: each member's display lock tip (absent = editable). Keyed by the joined ids so a new member list refetches.
export function useDisplayLocks(imageIds: readonly string[], off = false): Record<string, string> {
  const [tips, setTips] = useState<Record<string, string>>({})
  const key = off ? '' : imageIds.join('|')
  useEffect(() => {
    const ids = key === '' ? [] : key.split('|')
    if (ids.length === 0) {
      setTips({})
      return
    }
    let cancelled = false
    const load = (): void => {
      void Promise.all(ids.map((id) => window.api.images.locks(id).then((l) => [id, l.display] as const)))
        .then((entries) => {
          if (cancelled) return
          const next: Record<string, string> = {}
          for (const [id, tip] of entries) if (tip) next[id] = tip
          setTips(next)
        })
        .catch(() => undefined)
    }
    load()
    const unsubscribes = TABLES.map((table) => subscribeDataChanged(table, load))
    return () => {
      cancelled = true
      for (const unsubscribe of unsubscribes) unsubscribe()
    }
  }, [key])
  return tips
}
