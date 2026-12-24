import { useSyncExternalStore } from 'react'

// UI-31 (Prompt 173): the ONE toast-action mechanism - a label and a callback. Clicking a button runs it and closes the toast.
export interface ToastAction {
  label: string
  onClick: () => void
  primary?: boolean // Prompt 286: the card's one main action (the accent button)
}

export interface Toast {
  id: number
  message: string
  variant: 'info' | 'error'
  actions?: ToastAction[]
  key?: string // Prompt 286: a card that stays until acted on and is updated in place (showCardToast)
  onClose?: () => void // told when the card closes (a button, or ×)
}

export const TOAST_MS = 4000
export const TOAST_WITH_ACTIONS_MS = 10000 // a toast with buttons stays about 10 s, long enough to reach them

// How long a toast stays: about 10 s with buttons, 4 s without.
export function toastLifetime(actions: readonly ToastAction[] | undefined): number {
  return actions && actions.length > 0 ? TOAST_WITH_ACTIONS_MS : TOAST_MS
}

let nextId = 1
let toasts: Toast[] = []
const listeners = new Set<() => void>()

function notify(): void {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function getSnapshot(): Toast[] {
  return toasts
}

// Prompt 307 (FP-1): `ms` overrides the lifetime (the Finish result toast: 8 s). A toast under the pointer is not closed: its time runs out only once the pointer leaves.
export function showToast(message: string, variant: Toast['variant'] = 'info', options?: { actions?: ToastAction[]; ms?: number }): void {
  const id = nextId++
  const actions = options?.actions?.filter((a) => a.label.length > 0)
  toasts = [...toasts, actions && actions.length > 0 ? { id, message, variant, actions } : { id, message, variant }]
  notify()
  setTimeout(() => expireToast(id), options?.ms ?? toastLifetime(actions))
}

const hovered = new Set<number>()
const expiredWhileHovered = new Set<number>()
export const TOAST_AFTER_HOVER_MS = 2000

function expireToast(id: number): void {
  if (hovered.has(id)) expiredWhileHovered.add(id)
  else dismissToast(id)
}

// ToastHost: the pointer entered (true) or left (false) a toast; one whose time ran out meanwhile closes a moment after the pointer leaves
export function holdToast(id: number, held: boolean): void {
  if (held) {
    hovered.add(id)
    return
  }
  hovered.delete(id)
  if (!expiredWhileHovered.delete(id)) return
  setTimeout(() => expireToast(id), TOAST_AFTER_HOVER_MS)
}

// A toast button was clicked: close the toast, then run the action.
export function runToastAction(id: number, action: ToastAction): void {
  dismissToast(id)
  action.onClick()
}

// for tests: the toasts on show
export function currentToasts(): readonly Toast[] {
  return toasts
}

// Prompt 161 - a toast that stays until it is dismissed, with updatable text (the Figure Passport progress toast for long jobs).
export function showStickyToast(message: string): { update: (message: string) => void; dismiss: () => void } {
  const id = nextId++
  toasts = [...toasts, { id, message, variant: 'info' }]
  notify()
  return {
    update: (next) => {
      toasts = toasts.map((t) => (t.id === id ? { ...t, message: next } : t))
      notify()
    },
    dismiss: () => dismissToast(id)
  }
}

export function dismissToast(id: number): void {
  hovered.delete(id)
  expiredWhileHovered.delete(id)
  const closing = toasts.find((t) => t.id === id)
  toasts = toasts.filter((t) => t.id !== id)
  notify()
  closing?.onClose?.()
}

// Prompt 286 (K-19) - a card in the toast host that stays until acted on (no timer): shown, or updated in place when one with the same key is on show
export function showCardToast(key: string, message: string, actions: ToastAction[], options: { variant?: Toast['variant']; onClose?: () => void } = {}): void {
  const existing = toasts.find((t) => t.key === key)
  const card: Toast = { id: existing?.id ?? nextId++, key, message, variant: options.variant ?? 'info', actions, ...(options.onClose ? { onClose: options.onClose } : {}) }
  toasts = existing ? toasts.map((t) => (t.id === existing.id ? card : t)) : [...toasts, card]
  notify()
}

// closes the keyed card without telling its onClose (the reason it was shown is gone)
export function removeCardToast(key: string): void {
  if (!toasts.some((t) => t.key === key)) return
  toasts = toasts.filter((t) => t.key !== key)
  notify()
}

export function useToasts(): Toast[] {
  return useSyncExternalStore(subscribe, getSnapshot)
}
