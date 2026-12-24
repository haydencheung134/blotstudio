// Prompt 305 (spec Rev 338 RS-2 / RS-4): the Quantify statistics' per-image view (control group, pooled blots, chart mode, error bars, Show ns). DEFAULT: UI state
// in the app settings (`quantStats`, keyed by image id), not in the library. The Statistics section (under the table) and the Quantify chart (in the inspector)
// share it through this small store, and both read the statistics with useQuantStatistics.
import { useEffect, useState, useSyncExternalStore } from 'react'
import { DEFAULT_QUANT_STATS_VIEW, normalizeQuantStatsView, type QuantStatistics, type QuantStatsViewSettings } from '../../../../shared/quantStats'
import type { QuantResultRow } from '../../../../shared/quantificationTypes'
import { subscribeDataChanged } from '../../state/dataInvalidation'

const views = new Map<string, QuantStatsViewSettings>()
const loading = new Set<string>()
const listeners = new Set<() => void>()
let version = 0

function emit(): void {
  version++
  for (const l of listeners) l()
}

function load(imageId: string): void {
  if (views.has(imageId) || loading.has(imageId)) return
  loading.add(imageId)
  void window.api.fileNav
    .readSettings()
    .then((settings) => {
      if (!views.has(imageId)) views.set(imageId, normalizeQuantStatsView(settings.quantStats?.[imageId]))
    })
    .catch(() => {
      if (!views.has(imageId)) views.set(imageId, { ...DEFAULT_QUANT_STATS_VIEW, extraImageIds: [] })
    })
    .finally(() => {
      loading.delete(imageId)
      emit()
    })
}

export function useQuantStatsView(imageId: string | null): [QuantStatsViewSettings, (patch: Partial<QuantStatsViewSettings>) => void] {
  useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => version
  )
  if (imageId) load(imageId)
  const view = (imageId ? views.get(imageId) : undefined) ?? DEFAULT_QUANT_STATS_VIEW
  const update = (patch: Partial<QuantStatsViewSettings>): void => {
    if (!imageId) return
    const next = normalizeQuantStatsView({ ...view, ...patch })
    views.set(imageId, next)
    emit()
    // read-merge-write: the map holds every image's view
    void window.api.fileNav
      .readSettings()
      .then((settings) => window.api.fileNav.writeSettings({ quantStats: { ...(settings.quantStats ?? {}), [imageId]: next } }))
      .catch(() => undefined)
  }
  return [view, update]
}

// The key of what the statistics depend on in the open table (values and groups); a change re-reads them
export function resultsKey(results: readonly QuantResultRow[]): string {
  return results.map((r) => `${r.regionId}:${r.groupName ?? ''}:${r.backgroundSubtractedValue ?? ''}:${r.normalisation?.normalised ?? ''}`).join('|')
}

export function useQuantStatistics(imageId: string | null, results: readonly QuantResultRow[], view: QuantStatsViewSettings): QuantStatistics | null {
  const [stats, setStats] = useState<QuantStatistics | null>(null)
  const [tick, setTick] = useState(0)
  const key = resultsKey(results)
  const extra = view.extraImageIds.join(',')
  // a pooled blot's own regions may change while this image is open
  useEffect(() => subscribeDataChanged('quantification_regions', () => setTick((t) => t + 1)), [])
  useEffect(() => {
    if (!imageId || !results.some((r) => r.role === 'signal' && (r.groupName ?? '').trim() !== '')) {
      setStats(null)
      return
    }
    let cancelled = false
    const ids = [imageId, ...view.extraImageIds.filter((id) => id !== imageId)]
    void window.api.quantification
      .statistics(ids, view.controlGroup)
      .then((s) => {
        if (!cancelled) setStats(s)
      })
      .catch(() => {
        if (!cancelled) setStats(null)
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` and `extra` stand for results / view.extraImageIds
  }, [imageId, key, extra, view.controlGroup, tick])
  return stats
}
