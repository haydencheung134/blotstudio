// Prompt 168 (spec 10C RP-13) - Explore measurement: in a review package Quantify's tools edit an IN-MEMORY copy of the author's regions (and the
// per-channel absorbance / the set's loading control). Kept here, per image, as differences from the author's stored state; never written (not to
// the package's cache copy, not to history). Values come from the read-only `quantification:resultsExplored`, i.e. the same measurement code.
// Independent of Explore display (state/exploreDisplay.ts): each `Back to author's ...` clears only its own store. Closing the package relaunches,
// so reopening starts from the author's regions and values.
import { useSyncExternalStore } from 'react'
import type { QuantExploreState, QuantRegionRow } from '../../../shared/quantificationTypes'
import { sameRegionSet } from '../../../shared/quantExplore'

interface ImageEntry {
  author: QuantRegionRow[] // the author's (stored) regions of the image, taken when it was first explored
  explored: QuantRegionRow[]
  edited: Set<string> // regions created, moved, resized or re-roled while exploring
}
const images = new Map<string, ImageEntry>()
const quantInverted = new Map<string, boolean>() // image id -> explored absorbance (only when it differs from the author's)
const control = new Map<string, string | null>() // set id -> explored loading control (only when it differs from the author's)
let version = 0
const listeners = new Set<() => void>()
function publish(): void {
  version += 1
  listeners.forEach((l) => l())
}

// The image's explored regions after an edit; `edited` = the ids this edit touched. Back at the author's set exactly = that image is no longer explored.
export function exploreQuantRegions(imageId: string, authorRows: readonly QuantRegionRow[], next: readonly QuantRegionRow[], edited: readonly string[] = []): void {
  const entry = images.get(imageId) ?? { author: [...authorRows], explored: [...authorRows], edited: new Set<string>() }
  entry.explored = [...next]
  for (const id of edited) entry.edited.add(id)
  const present = new Set(next.map((r) => r.id))
  for (const id of [...entry.edited]) if (!present.has(id)) entry.edited.delete(id)
  if (sameRegionSet(entry.explored, entry.author)) images.delete(imageId)
  else images.set(imageId, entry)
  publish()
}

export function exploreQuantInverted(imageId: string, authorValue: boolean, next: boolean): void {
  if (next === authorValue) quantInverted.delete(imageId)
  else quantInverted.set(imageId, next)
  publish()
}

export function exploreQuantControl(setId: string, authorControlId: string | null, next: string | null): void {
  if (next === authorControlId) control.delete(setId)
  else control.set(setId, next)
  publish()
}

// `Back to author's measurement`: every explored region set, absorbance and loading control at once.
export function clearExploreQuant(): void {
  if (images.size === 0 && quantInverted.size === 0 && control.size === 0) return
  images.clear()
  quantInverted.clear()
  control.clear()
  publish()
}

export function isExploringQuant(): boolean {
  return images.size > 0 || quantInverted.size > 0 || control.size > 0
}
export function exploredRegionsOf(imageId: string | null): QuantRegionRow[] | undefined {
  return imageId ? images.get(imageId)?.explored : undefined
}
export function authorRegionsOf(imageId: string | null): QuantRegionRow[] | undefined {
  return imageId ? images.get(imageId)?.author : undefined
}
export function editedRegionIds(imageId: string | null): Set<string> {
  return new Set(imageId ? (images.get(imageId)?.edited ?? []) : [])
}
export function exploredQuantInvertedOf(imageId: string): boolean | undefined {
  return quantInverted.get(imageId)
}
export function exploredControlOf(setId: string): { controlId: string | null } | undefined {
  return control.has(setId) ? { controlId: control.get(setId) ?? null } : undefined
}

// What `quantification:resultsExplored` needs; null = nothing is explored (the normal, stored results apply).
export function exploreQuantState(): QuantExploreState | null {
  if (!isExploringQuant()) return null
  return {
    regions: Object.fromEntries([...images].map(([id, e]) => [id, e.explored])),
    quantInverted: Object.fromEntries(quantInverted),
    control: Object.fromEntries(control)
  }
}

export function subscribeExploreQuant(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export function useExploreQuantVersion(): number {
  return useSyncExternalStore(subscribeExploreQuant, () => version)
}
