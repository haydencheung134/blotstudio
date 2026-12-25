// Prompt 317 (spec Rev 341 WP-2): the welcome page's `New figure` starts Assemble's existing new-figure flow (the `New figure` form, as Assemble's own `New figure` does).
// App switches the tab; MyFiguresView (always mounted) listens here and opens the form.
const listeners = new Set<() => void>()

export function requestNewFigure(): void {
  listeners.forEach((l) => l())
}

export function subscribeNewFigureRequest(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
