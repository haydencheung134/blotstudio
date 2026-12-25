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
