import { useSyncExternalStore, type ReactNode } from 'react'
import { isViewOnlyNow } from './viewOnly'

// Generic right-click menu primitive — not scoped to any one feature. §7.3.1's "Remove from
// image set" is the first consumer; crop deletion, lock/unlock, and copy/paste (§8.3.1/.4/.5,
// upcoming) register their own entries here too, all sharing the same positioning/dismissal
// logic rather than each building their own.

export interface ContextMenuItem {
  label: string
  // §10.0.7 — an optional monochrome icon shown to the left of the label (inherits the item's colour, so it greys out
  // with a disabled item). Items without one keep their label aligned when a sibling has an icon.
  icon?: ReactNode
  onClick: () => void
  // Prompt 324 (FM-1): drawn at the item's right edge like a shortcut hint (the Gallery's Copy / Save as show the remembered file format)
  hint?: ReactNode
  disabled?: boolean
  // Shown as a tooltip on the (disabled) item — e.g. "Delete crop" disabled while locked (§8.3.5).
  disabledReason?: string
  // Prompt 184 (RP-20): the entry works in a review package (it only reads: Copy, Copy as image, Go to figure, Go to source image, Open, Save…). In a package a menu lists
  // ONLY these entries; every other entry is not shown.
  inPackage?: boolean
  // Prompt 335: a set of choices, one of them current (ticked), opened beside the entry (hover, click, Enter or Right); the entry itself then does nothing else
  choices?: ContextMenuChoice[]
}

// Prompt 342 (SU-3, SU-4): `note` is a line shown under the label (why a choice is greyed, or what it does not do); an `action` is not one of the choices: it stands last, after a line, and is
// never ticked
export interface ContextMenuChoice {
  label: string
  checked: boolean
  onClick: () => void
  disabled?: boolean
  note?: string
  action?: boolean
}

export interface ContextMenuDivider {
  divider: true
}

// Prompt 284 (K-12): a row drawn by its owner (the Gallery's format row). Clicking inside it does not close the menu.
export interface ContextMenuCustom {
  custom: ReactNode
  key: string
  inPackage?: boolean
}

export type ContextMenuEntry = ContextMenuItem | ContextMenuDivider | ContextMenuCustom

export function isContextMenuDivider(entry: ContextMenuEntry): entry is ContextMenuDivider {
  return 'divider' in entry
}

export function isContextMenuCustom(entry: ContextMenuEntry): entry is ContextMenuCustom {
  return 'custom' in entry
}

interface ContextMenuState {
  x: number
  y: number
  entries: ContextMenuEntry[]
  demo?: boolean // Prompt 217 (TU-45): opened by the tutorial's demo: drawn as usual but it takes no press, and only the demo closes it
}

let state: ContextMenuState | null = null
const listeners = new Set<() => void>()

function notify(): void {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function getSnapshot(): ContextMenuState | null {
  return state
}

// RP-20: the entries that work in a review package, with no divider left at an end or doubled.
export function packageMenuEntries(entries: ContextMenuEntry[]): ContextMenuEntry[] {
  const kept: ContextMenuEntry[] = []
  for (const entry of entries) {
    if (isContextMenuDivider(entry)) {
      if (kept.length > 0 && !isContextMenuDivider(kept[kept.length - 1])) kept.push(entry)
    } else if (isContextMenuCustom(entry)) {
      if (entry.inPackage === true) kept.push(entry)
    } else if (entry.inPackage === true && entry.disabled !== true) kept.push(entry)
  }
  while (kept.length > 0 && isContextMenuDivider(kept[kept.length - 1])) kept.pop()
  return kept
}

// Position at cursor: callers pass the contextmenu event's clientX/clientY directly.
export function showContextMenu(x: number, y: number, entries: ContextMenuEntry[]): void {
  if (isViewOnlyNow()) {
    const kept = packageMenuEntries(entries)
    if (kept.length === 0) return // nothing here works in a package: the menu does not open
    entries = kept
  }
  state = { x, y, entries }
  notify()
}

export function hideContextMenu(): void {
  if (state === null) return
  state = null
  notify()
}

// Prompt 217 (spec Rev 301 TU-45): the tutorial's demo shows a right-click menu (UI only; see state/demoMenus.ts). A real menu open at the time is replaced.
export function showDemoContextMenu(x: number, y: number, entries: ContextMenuEntry[]): void {
  state = { x, y, entries: isViewOnlyNow() ? packageMenuEntries(entries) : entries, demo: true }
  notify()
}
// closes the menu only when the demo opened it (a menu the user opened since stays)
export function hideDemoContextMenu(): void {
  if (state?.demo !== true) return
  state = null
  notify()
}

export function useContextMenuState(): ContextMenuState | null {
  return useSyncExternalStore(subscribe, getSnapshot)
}
