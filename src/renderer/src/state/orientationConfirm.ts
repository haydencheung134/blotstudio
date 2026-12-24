// §8.7.1 — "is the image-flip confirmation modal open?". The modal lives inside
// OrientationControls (a different subtree from the canvas), but the canvas interaction hook and
// the Channels panel both have window-level Escape handlers that would otherwise fire underneath
// it (the R5-CANVAS Escape-guard lesson). A module-level flag keeps those handlers honest without
// threading props through App.
let open = false

export function setOrientationConfirmOpen(value: boolean): void {
  open = value
}

export function isOrientationConfirmOpen(): boolean {
  return open
}
