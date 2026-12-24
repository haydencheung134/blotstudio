// Prompt 211 (spec Rev 300 TU-33) - the tutorial's demonstration cursor opens a field's suggestion list for a typed text (UI only: the field's own value, the data and the
// focus are never touched; no event is sent). One module value, read by SuggestInput through `useDemoSuggest`; the demo cursor sets and clears it.
// Prompt 218 (TU-48): the demo also shows the text it types IN the field (`field`), the way a real typist's letters appear, and the field a pick fills; `zone` is the field's
// `data-tutorial` value (the entry name and the protein name fields). `list` is the text whose list is open (null: no list yet).
import { useSyncExternalStore } from 'react'

export interface DemoSuggestState {
  zone: string
  field: string | null // the text shown in the field instead of its value
  list: string | null // the text whose suggestion list is open
}

let shown: DemoSuggestState | null = null
const listeners = new Set<() => void>()

export function setDemoSuggest(next: DemoSuggestState | null): void {
  if (shown === next || (shown !== null && next !== null && shown.zone === next.zone && shown.field === next.field && shown.list === next.list)) return
  shown = next
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useDemoSuggest(): DemoSuggestState | null {
  return useSyncExternalStore(subscribe, () => shown)
}

// the fields the demo may type in: the tutorial's entry name and protein name fields (a SuggestInput carrying `data-tutorial` with one of these)
export const DEMO_SUGGEST_ZONES: readonly string[] = ['protein-name', 'entry-name']
