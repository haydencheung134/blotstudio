// Prompt 316 (spec Rev 341 TB-1): the three tabs' visible names, in ONE place. The stored ids never change (`uploadAndLabel` / `myFigures` / `gallery` for the view,
// `importAndLabel` / `myFigures` for shortcut places and workflow destinations); only the words the user reads do. The welcome page (P317) and the Assemble landing (P318)
// read the names and one-line texts from here.

export type TabId = 'uploadAndLabel' | 'myFigures' | 'gallery'

export const TAB_LABELS: Readonly<Record<TabId, string>> = {
  uploadAndLabel: 'Prepare',
  myFigures: 'Assemble',
  gallery: 'Gallery'
}

// the one-line texts of the welcome mock (TB-1), used by the workflow map and the welcome page cards
export const TAB_LINES: Readonly<Record<TabId, string>> = {
  uploadAndLabel: 'Crop scans, mark kDa sizes and quantify the bands.',
  myFigures: 'Drop crops into a grid. Labels follow. Then Finish to save.',
  gallery: 'Search, compare and star every finished figure.'
}

export const TAB_ORDER: readonly TabId[] = ['uploadAndLabel', 'myFigures', 'gallery']

// TB2-2 / TB2-4 (Prompt 320, spec Rev 343): the right group, left to right (verify-topbar-order reads it). The Library button always carries the library name; on a narrow
// bar the name shrinks first (ellipsis), then the save status hides below SAVE_STATUS_MIN_WIDTH (TopBar.css, a container rule on the bar's width).
export const TOPBAR_RIGHT_ORDER = ['library', 'saved', 'divider', 'undo', 'redo', 'divider', 'Search library', 'Clipboard', 'Recycle Bin', 'Settings', 'Cite BlotStudio', 'Help'] as const
export const SAVE_STATUS_MIN_WIDTH = 1280
