// DP-28 (Prompt 157) - the hand-over of the display panel's statistics from one target (an image, or a set's targeted channels) to the next, PURE. What is SHOWN is always the last
// COMPLETE set: a request for new ids never clears it; the new set replaces it in one step once every requested image's statistics have arrived (an image that failed is `null` in
// its slot). `fresh` = what is shown belongs to the ids now requested (edits are refused while it is not). An entry whose picture is unchanged keeps its identity, so nothing is redrawn
// for a refetch that found nothing new. `useImagesStats` (renderer) drives this; `verify-display-panel-layout` tests it.
export interface StatsLike {
  imageId: string
  sourceHash: string | null
}
export interface Shown<S extends StatsLike> {
  ids: readonly string[]
  stats: ReadonlyArray<S | null>
}
export function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i])
}
// all of `wanted` has arrived (`loaded`, in the same order): the next shown set
export function nextShown<S extends StatsLike>(previous: Shown<S> | null, wanted: readonly string[], loaded: ReadonlyArray<S | null>): Shown<S> {
  const same = previous !== null && sameIds(previous.ids, wanted)
  const kept = loaded.map((s, i) => {
    const old = same ? previous.stats[i] : null
    return s && old && old.imageId === s.imageId && old.sourceHash === s.sourceHash ? old : s
  })
  if (same && kept.every((s, i) => s === previous.stats[i])) return previous
  return { ids: [...wanted], stats: kept }
}
export function isFresh(shown: Shown<StatsLike> | null, requested: readonly string[]): boolean {
  return shown !== null && requested.length > 0 && sameIds(shown.ids, requested)
}
