import { measureTextWidth } from './textMeasure'

// §7.1.4 Resizable Name column — shared by both Filesystem View tree UIs
// (FilesystemTree.tsx, PanelList.tsx). Each keeps its own session-only width state, but uses the
// same lower bound and auto-fit calculation. Manual resizing deliberately has no upper cap: Tags
// is the flexible column and may contract to zero in a narrow pane.

export const NAME_COLUMN_DEFAULT_WIDTH = 160 // px [design decision]
export const NAME_COLUMN_MIN_WIDTH = 80 // px — must stay wide enough for toggle/badge/star/name text
export const NAME_COLUMN_AUTOFIT_BUFFER_PX = 6

// `nameElement` is the actual flexible text span within a rendered row. Its client width lets us
// derive that row's live non-text width (toggle/badge/star plus gaps) without duplicating either
// renderer's optional-control assumptions.
export function autoFitNameColumnWidth(name: string, nameElement: HTMLElement, currentWidth: number): number {
  const textWidth = measureTextWidth(name, getComputedStyle(nameElement).font)
  const nonTextWidth = currentWidth - nameElement.clientWidth
  return Math.max(NAME_COLUMN_MIN_WIDTH, nonTextWidth + textWidth + NAME_COLUMN_AUTOFIT_BUFFER_PX)
}
