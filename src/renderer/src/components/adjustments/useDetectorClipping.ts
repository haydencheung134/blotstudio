import { useEffect, useState } from 'react'
import type { ImageRow } from '../../../../shared/imageTypes'
import type { DetectorClippingSummary } from '../../../../shared/detectorClipping'

// Prompt 301 (spec Rev 337 DC-1): the image's detector-level clipping, counted by main on the FULL-RESOLUTION samples (never in this thread). `counting` until
// the answer arrives; null = no image or the count failed (the panel then shows no line, as for an image with nothing to say).
export type DetectorClippingState = { status: 'counting' } | { status: 'done'; summary: DetectorClippingSummary }

// what decides the answer for a row (the same keys main caches on, plus the id)
function keyOf(row: ImageRow): string {
  return [row.id, row.content_hash, row.orientation, row.pixel_format ?? '', row.nominal_max ?? '', row.saturation_value ?? '', row.mime_type].join('|')
}
const known = new Map<string, DetectorClippingSummary>() // the answers of this session (main holds the masks); small, kept to avoid a `Counting…` flash on re-open
const COUNTING: DetectorClippingState = { status: 'counting' }

export function useDetectorClipping(row: ImageRow | null): DetectorClippingState | null {
  const key = row ? keyOf(row) : null
  const [state, setState] = useState<{ key: string | null; value: DetectorClippingState | null }>(() => ({ key, value: key && known.has(key) ? { status: 'done', summary: known.get(key)! } : key ? COUNTING : null }))
  useEffect(() => {
    if (!key || !row) {
      setState({ key: null, value: null })
      return
    }
    const cached = known.get(key)
    if (cached) {
      setState({ key, value: { status: 'done', summary: cached } })
      return
    }
    setState({ key, value: COUNTING })
    let alive = true
    window.api.images
      .detectorClipping(row.id)
      .then((summary) => {
        known.set(key, summary)
        if (known.size > 64) known.delete(known.keys().next().value as string)
        if (alive) setState({ key, value: { status: 'done', summary } })
      })
      .catch(() => {
        if (alive) setState({ key, value: null })
      })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  if (state.key !== key) return key ? (known.has(key) ? { status: 'done', summary: known.get(key)! } : COUNTING) : null
  return state.value
}

// the overlay's mask on the working grid (gridWidth x gridHeight); fetched only while `enabled` (the overlay is on) and the image has clipped pixels
export function useDetectorClippingMask(row: ImageRow | null, state: DetectorClippingState | null, gridWidth: number, gridHeight: number, enabled: boolean): Uint8Array | null {
  const wanted = enabled && row !== null && state?.status === 'done' && state.summary.count > 0 && gridWidth > 0 && gridHeight > 0
  const key = wanted && row ? `${keyOf(row)}|${gridWidth}x${gridHeight}` : null
  const [mask, setMask] = useState<{ key: string; mask: Uint8Array | null } | null>(null)
  useEffect(() => {
    if (!key || !row) return
    let alive = true
    window.api.images
      .detectorClippingMask(row.id, gridWidth, gridHeight)
      .then((m) => {
        if (alive) setMask({ key, mask: m })
      })
      .catch(() => {
        if (alive) setMask({ key, mask: null })
      })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return key && mask?.key === key ? mask.mask : null
}

// CH-8 + DC-1 for a set: per VISIBLE channel (members passed in), its full-resolution count and its mask on its own working picture's grid, fetched only while the
// overlay is on. `pending` lists the channels main is still counting (their magenta falls back to the working picture meanwhile).
export interface SetDetectorMasks {
  masks: Record<string, Uint8Array | null>
  counts: Record<string, number>
  done: Record<string, boolean>
}
const EMPTY_SET_MASKS: SetDetectorMasks = { masks: {}, counts: {}, done: {} }
export function useSetDetectorMasks(members: readonly ImageRow[], grids: Record<string, { width: number; height: number } | undefined>, enabled: boolean): SetDetectorMasks {
  const wanted = enabled ? members.filter((m) => grids[m.id]) : []
  const key = wanted.map((m) => `${keyOf(m)}|${grids[m.id]!.width}x${grids[m.id]!.height}`).join(';')
  const [result, setResult] = useState<{ key: string; value: SetDetectorMasks }>({ key: '', value: EMPTY_SET_MASKS })
  useEffect(() => {
    if (key === '') return
    let alive = true
    const value: SetDetectorMasks = { masks: {}, counts: {}, done: {} }
    void Promise.all(
      wanted.map(async (m) => {
        try {
          const rowKey = keyOf(m)
          const summary = known.get(rowKey) ?? (await window.api.images.detectorClipping(m.id))
          known.set(rowKey, summary)
          const grid = grids[m.id]!
          value.counts[m.id] = summary.count
          value.masks[m.id] = summary.count > 0 ? await window.api.images.detectorClippingMask(m.id, grid.width, grid.height) : null
          value.done[m.id] = true
        } catch {
          // not counted: this channel keeps the working picture's magenta
        }
      })
    ).then(() => {
      if (alive) setResult({ key, value })
    })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return result.key === key ? result.value : EMPTY_SET_MASKS
}

// DC-5: per quantification region of an image, its full-resolution pixels clipped at the detector (null until counted). Re-asked whenever the results change
// (a region drawn, moved or deleted); main keeps the analysis, so a recount is one pass over the region boxes.
export function useRegionDetectorClipped(imageId: string | null, results: unknown): Record<string, number> | null {
  const [value, setValue] = useState<{ imageId: string; results: unknown; counts: Record<string, number> } | null>(null)
  useEffect(() => {
    if (!imageId) return
    let alive = true
    window.api.images
      .detectorClippedPerRegion(imageId)
      .then((counts) => {
        if (alive) setValue({ imageId, results, counts })
      })
      .catch(() => {
        if (alive) setValue(null)
      })
    return () => {
      alive = false
    }
  }, [imageId, results])
  return value && value.imageId === imageId ? value.counts : null
}
