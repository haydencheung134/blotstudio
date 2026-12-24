// Prompt 284 (K-12): Up / Down through a menu's entries, the format row counted as ONE stop (its chosen format). Left / Right inside the row are the row's own
// (FormatRow). Returns whether the key was used.
export function moveMenuFocus(container: HTMLElement | null, key: string): boolean {
  if (!container || (key !== 'ArrowDown' && key !== 'ArrowUp')) return false
  const stops = [...container.querySelectorAll<HTMLButtonElement>('button')].filter((b) => {
    if (b.disabled) return false
    const row = b.closest('[data-format-row]')
    return row === null || b.getAttribute('aria-checked') === 'true'
  })
  if (stops.length === 0) return false
  const active = document.activeElement as HTMLElement | null
  const inRow = active?.closest('[data-format-row]')
  const at = stops.findIndex((b) => b === active || (inRow !== null && inRow !== undefined && b.closest('[data-format-row]') === inRow))
  const next = at < 0 ? (key === 'ArrowDown' ? 0 : stops.length - 1) : (at + (key === 'ArrowDown' ? 1 : stops.length - 1)) % stops.length
  stops[next].focus()
  return true
}
