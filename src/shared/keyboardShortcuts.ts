// Prompt 203 (KB-4, Rev 298): every keyboard shortcut the app handles, in ONE table. Settings > `Keyboard shortcuts` lists it (read only), grouped by place.
// `keys` is written as the user presses them (`Ctrl` is Cmd on a Mac); `does` says what happens; `where` narrows the place when needed.
// The `?` button in the title bar is the tutorial (it is not a key). Scripts/verify-keyboard-shortcuts.ts checks that no key repeats in one place and that each
// Ctrl or Alt key named here appears in a handler's source. Add a row here whenever a key handler is added.

import { TAB_LABELS } from './tabLabels'

// Prompt 316 (TB-1): the places read `Prepare` / `Assemble`; their ids stay
export type ShortcutPlace = 'everywhere' | 'importAndLabel' | 'quantify' | 'myFigures'

export const SHORTCUT_PLACES: readonly { id: ShortcutPlace; label: string }[] = [
  { id: 'everywhere', label: 'Everywhere' },
  { id: 'importAndLabel', label: TAB_LABELS.uploadAndLabel },
  { id: 'quantify', label: 'Quantify' },
  { id: 'myFigures', label: TAB_LABELS.myFigures }
]

export interface KeyboardShortcut {
  keys: string
  place: ShortcutPlace
  does: string
  where?: string
}

export const KEYBOARD_SHORTCUTS: readonly KeyboardShortcut[] = [
  // everywhere
  { keys: 'Ctrl+Z', place: 'everywhere', does: 'Undo the last change (not while you type in a text field)' },
  { keys: 'Ctrl+Shift+Z', place: 'everywhere', does: 'Redo the change you undid' },
  { keys: 'Ctrl+Y', place: 'everywhere', does: 'Redo', where: 'Gallery' },
  { keys: 'Ctrl+Shift+F', place: 'everywhere', does: 'Search the library, from any tab' },
  { keys: 'Alt+1', place: 'everywhere', does: 'Turn Quantify on for the open image and arm the Region tool (last shape, 2-Line Area at first)' },
  { keys: 'Alt+2', place: 'quantify', does: 'Copy the one selected region to the next lane, to its right (Signal)' },
  { keys: 'Escape', place: 'everywhere', does: 'Close a menu or a dialog, or leave the tool you are using (in Quantify it clears the region selection first)' },
  // Prepare (place id importAndLabel)
  { keys: 'Ctrl+O', place: 'importAndLabel', does: 'Move focus to the Import strip' },
  { keys: 'Ctrl+A', place: 'importAndLabel', does: 'Select every crop and mark on the image' },
  { keys: 'Ctrl+C', place: 'importAndLabel', does: 'Copy the selected crop' },
  { keys: 'Ctrl+V', place: 'importAndLabel', does: 'Paste the copied crop' },
  { keys: 'Ctrl+Shift+S', place: 'importAndLabel', does: 'Save the selected crop as a new image' },
  { keys: 'Ctrl+Shift+C', place: 'importAndLabel', does: 'Copy the selected crop as an image' },
  { keys: 'Ctrl+=', place: 'importAndLabel', does: 'Zoom the image in' },
  { keys: 'Ctrl+-', place: 'importAndLabel', does: 'Zoom the image out' },
  { keys: 'Ctrl+0', place: 'importAndLabel', does: 'Fit the image to the window' },
  { keys: 'Delete', place: 'importAndLabel', does: 'Delete the selected crop or mark (asks first; a locked crop must be unlocked)' },
  { keys: 'Arrow keys', place: 'importAndLabel', does: 'Move the selected crop by a step (Shift: a bigger step)' },
  { keys: 'Alt+drag', place: 'importAndLabel', does: 'Drag a copy of the crop, not the crop' },
  { keys: 'Enter', place: 'importAndLabel', does: 'Close the molecular weight ladder window (the tool goes off, the marks stay)', where: 'Ladder tool' },
  // Quantify
  { keys: 'Ctrl+A', place: 'quantify', does: 'Select every region of the image (Signal and Background)' },
  { keys: 'Ctrl+C', place: 'quantify', does: 'Copy the selected regions' },
  { keys: 'Ctrl+V', place: 'quantify', does: 'Paste the copied regions (as Signal)' },
  { keys: 'Delete', place: 'quantify', does: 'Delete the selected regions (asks first)' },
  { keys: 'Arrow keys', place: 'quantify', does: 'Move the selected regions as one group by a step (Shift: a bigger step)' },
  { keys: 'Alt+drag', place: 'quantify', does: 'Drag a copy of the region, not the region' },
  // Assemble (place id myFigures)
  { keys: 'Ctrl+Z', place: 'myFigures', does: 'Undo the last change to the figure', where: 'Figure grid, not while you type' },
  { keys: 'Ctrl+A', place: 'myFigures', does: 'Select every cell of the figure' },
  { keys: 'Ctrl+B', place: 'myFigures', does: 'Bold the selected cell text' },
  { keys: 'Ctrl+I', place: 'myFigures', does: 'Italic the selected cell text' },
  { keys: 'Ctrl+U', place: 'myFigures', does: 'Underline the selected cell text' },
  { keys: 'Ctrl+Shift+>', place: 'myFigures', does: 'Grow the selected text one size' },
  { keys: 'Ctrl+Shift+<', place: 'myFigures', does: 'Shrink the selected text one size' },
  { keys: 'Ctrl+C', place: 'myFigures', does: 'Copy the selected shape or cell' },
  { keys: 'Ctrl+V', place: 'myFigures', does: 'Paste the copied shape or cell' },
  { keys: 'Delete', place: 'myFigures', does: 'Delete the selected shape (a text box or a line)' },
  { keys: 'Enter', place: 'myFigures', does: 'Edit the text of the selected cell (F2 does the same)' }
]
