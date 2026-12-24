// §8.3 — each tool picker's last-used entry, kept IN MEMORY ONLY for the session (no persistence, no
// schema, no settings). Module state so it survives the canvas remounting when another image opens.
import { INITIAL_PICKER_MEMORY, type PickerMemory } from '../../../shared/toolbarPicker'

let memory: PickerMemory = INITIAL_PICKER_MEMORY

export function getPickerMemory(): PickerMemory {
  return memory
}

// Prompt 218 (TU-49): a tutorial step may set the Crop shape the bar shows; a mounted toolbar follows through this
const listeners = new Set<() => void>()
export function subscribePickerMemory(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function setPickerMemory(next: PickerMemory): void {
  memory = next
  for (const listener of listeners) listener()
}
