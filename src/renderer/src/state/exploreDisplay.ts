// Prompt 167 (spec 10C RP-11) - Explore display: in a review package the display numbers and the tint of any image can be changed TEMPORARILY. Every change
// lands here (image id -> the changed fields), in memory only: never written to the package, its cache copy or undo history. The canvas, the composite, the
// Channels strip, the Adjustments panel, the histogram and Show clipping read rows through `withExplore`; figures, exports, Copy as and passports read the
// STORED (author's) rows in main, so they never see these values. Closing or reopening the package starts empty.
import { useSyncExternalStore } from 'react'
import type { ImageRow } from '../../../shared/imageTypes'

export type ExploreField = 'display_min' | 'display_max' | 'display_gamma' | 'inverted' | 'channel_color' | 'channel_tint_off'
export type ExplorePatch = Partial<Pick<ImageRow, ExploreField>>
const FIELDS: readonly ExploreField[] = ['display_min', 'display_max', 'display_gamma', 'inverted', 'channel_color', 'channel_tint_off']

interface Entry {
  author: ExplorePatch // the author's values of the fields that were explored
  explored: ExplorePatch
}
const entries = new Map<string, Entry>()
let version = 0
const listeners = new Set<() => void>()
const publish = (): void => {
  version += 1
  listeners.forEach((l) => l())
}

// A change to `imageId`, given the AUTHOR's row (the stored one): fields back at the author's value stop being explored.
export function exploreImage(author: Pick<ImageRow, 'id' | ExploreField>, patch: ExplorePatch): void {
  const entry = entries.get(author.id) ?? { author: {}, explored: {} }
  for (const field of FIELDS) {
    if (!(field in patch)) continue
    const value = patch[field]
    if (value === author[field]) {
      delete entry.explored[field]
      delete entry.author[field]
    } else {
      ;(entry.explored as Record<string, unknown>)[field] = value
      ;(entry.author as Record<string, unknown>)[field] = author[field]
    }
  }
  if (Object.keys(entry.explored).length === 0) entries.delete(author.id)
  else entries.set(author.id, entry)
  publish()
}

// `Back to author's display`: every explored image at once.
export function clearExplore(): void {
  if (entries.size === 0) return
  entries.clear()
  publish()
}

export function withExplore<T extends Pick<ImageRow, 'id'>>(row: T): T {
  const entry = entries.get(row.id)
  return entry ? { ...row, ...entry.explored } : row
}
export function exploredFields(imageId: string | null | undefined): ExploreField[] {
  if (!imageId) return []
  return Object.keys(entries.get(imageId)?.explored ?? {}) as ExploreField[]
}
export const EXPORTED_WITH_AUTHOR_DISPLAY = "Saved with the author's display"
export function isExploring(): boolean {
  return entries.size > 0
}
export function subscribeExplore(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export function useExploreVersion(): number {
  return useSyncExternalStore(subscribeExplore, () => version)
}
