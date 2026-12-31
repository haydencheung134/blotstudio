// LC-2 (Prompt 337, spec Rev 354): the ladders ticked in Settings > Ladders, shared by that page and the ladder list (a tick shows in an open list at once). Stored per computer
// in the app settings (`shownLadders`); nothing stored = the default 10.
import { useSyncExternalStore } from 'react'
import { LADDERS } from '../data/ladderDefinitions'

// the seven older protein ladders and NEB 100 bp, 1 kb and 1 kb Plus
export const DEFAULT_LADDER_IDS: readonly string[] = [
  'bio-rad-all-blue',
  'bio-rad-dual-color',
  'bio-rad-kaleidoscope',
  'licor-chameleon-duo',
  'neb-blue-broad-range',
  'neb-color-broad-range',
  'neb-unstained-broad-range',
  'neb-100bp',
  'neb-1kb',
  'neb-1kb-plus'
]
export const LADDER_SEARCH_ID = 'bs-ladder-search' // the page's search field, where `Choose ladders in Settings` puts the cursor

const KNOWN = new Set(LADDERS.map((ladder) => ladder.id))
const knownIds = (ids: readonly string[]): ReadonlySet<string> => new Set(ids.filter((id) => KNOWN.has(id)))

let stored: readonly string[] | null = null // as in the settings file: ids of another version stay in it
let shown = knownIds(DEFAULT_LADDER_IDS)
const listeners = new Set<() => void>()
function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
function apply(ids: readonly string[] | null): void {
  stored = ids
  shown = knownIds(ids ?? DEFAULT_LADDER_IDS)
  listeners.forEach((l) => l())
}

export const shownLadders = (): ReadonlySet<string> => shown
export function useShownLadders(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, shownLadders)
}

export function loadShownLadders(): void {
  void window.api.fileNav.readSettings().then((settings) => apply(settings.shownLadders)).catch(() => undefined)
}

// One write after the other: a write reads the file, changes it and saves it, so two at once could save the older ticks.
let writing: Promise<unknown> = Promise.resolve()
function save(ids: string[] | null): void {
  apply(ids)
  writing = writing.then(() => window.api.fileNav.writeSettings({ shownLadders: ids })).catch(() => undefined)
}

export function showLadder(id: string, on: boolean): void {
  const others = (stored ?? DEFAULT_LADDER_IDS).filter((entry) => entry !== id)
  save(on ? [...others, id] : others)
}
export function resetShownLadders(): void {
  save(null)
}
