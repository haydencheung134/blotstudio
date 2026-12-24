// UI-2 (Prompt 147) - the folder pin button's state: pinned (this folder is the default upload folder) or not, and the attributes the button shows for each. Pure.
function normalise(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, '')
  // Windows paths (a drive letter or backslashes) compare case-insensitively
  return /^[a-z]:|\\/i.test(trimmed) ? trimmed.replace(/\//g, '\\').toLowerCase() : trimmed
}
export function isPinnedFolder(current: string | null | undefined, pinned: string | null | undefined): boolean {
  if (!current || !pinned) return false
  return normalise(current) === normalise(pinned)
}
export interface PinButtonState {
  pressed: boolean
  title: string
  label: string
}
export function pinButtonState(pinned: boolean): PinButtonState {
  return pinned ? { pressed: true, title: 'Unpin folder', label: 'Unpin folder' } : { pressed: false, title: 'Pin folder', label: 'Pin folder' }
}
