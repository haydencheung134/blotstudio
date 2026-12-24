// The figure pane clears the cell / shape selection on a pointerdown that lands OUTSIDE the pane (and its own popovers).
// The shared colour picker's popover (§3.3.1) is portalled into document.body, so it lies outside the pane's DOM; it must be
// recognised explicitly or pressing a swatch would clear the selection BEFORE the swatch's click applies the colour — which
// then applied to no cell at all (the "Text colour does not change the text colour" bug, rev 205 §10.7.10).
export const COLOUR_PICKER_POPOVER_CLASS = 'bs-colour-picker__popover'

export function isInColourPickerPopover(target: unknown): boolean {
  const el = target as { closest?: (selector: string) => unknown } | null
  return typeof el?.closest === 'function' && el.closest(`.${COLOUR_PICKER_POPOVER_CLASS}`) !== null
}

// §3.7 — the floating Clipboard window (a card click pastes at the CURRENT selection, so pressing it must not clear that selection).
export const CLIPBOARD_WINDOW_CLASS = 'bs-clipboard-window'

export function isInClipboardWindow(target: unknown): boolean {
  const el = target as { closest?: (selector: string) => unknown } | null
  return typeof el?.closest === 'function' && el.closest(`.${CLIPBOARD_WINDOW_CLASS}`) !== null
}
