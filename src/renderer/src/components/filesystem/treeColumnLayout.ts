import type { CSSProperties } from 'react'
import { NAME_COLUMN_DEFAULT_WIDTH, NAME_COLUMN_MIN_WIDTH } from './nameColumnResize'

// The table's scroll content needs enough width for each visible column. These values mirror the
// existing fixed Edited/Created cells and the 6px header padding on each side; they do not alter
// the columns' own sizing rules.
const FIXED_METADATA_COLUMNS_WIDTH = 96 + 96
const TAGS_SCROLL_WIDTH = 80
const HEADER_HORIZONTAL_PADDING = 6 + 6

// The ONE named constant for the fixed spacing after the Edited column. With the default Name column (160px), the row padding
// (6px) and the Edited column (96px), the Uploaded/Created column starts at 6 + 160 + 96 + 44 = 306px: just beyond the default
// U&L navigator (300px) and My Figures list (220px), so Created is out of sight until a slight scroll reveals it.
export const EDITED_TRAILING_SPACE_PX = 44

// UI-18 (Prompt 172): the Edited date is shown WHOLE at a browser's default pane width. The pinned rule above still holds (Created starts just past the
// pane, a slight sideways scroll reveals it), so the fix is the Name column's DEFAULT width: never so wide that Edited runs past the pane's right edge.
// The allowance covers the row padding (6px), a vertical scrollbar (17px classic Windows) and the pane border. Manual resizing and auto-fit are unchanged.
export const FIGURE_LIST_PANE_DEFAULT_WIDTH = 220 // My Figures' figure list (the U&L navigator is 300px, --bs-nav-width-default)
const DATE_COLUMN_WIDTH = 96
const EDITED_FIT_ALLOWANCE_PX = 6 + 17 + 1
export function defaultNameColumnWidth(paneWidth: number): number {
  return Math.max(NAME_COLUMN_MIN_WIDTH, Math.min(NAME_COLUMN_DEFAULT_WIDTH, paneWidth - DATE_COLUMN_WIDTH - EDITED_FIT_ALLOWANCE_PX))
}

// A layer row under an image set shows no dates, so its Name cell runs across the Edited column, the spacing and the Created column.
export function layerNameCellWidth(nameColumnWidth: number): number {
  return nameColumnWidth + FIXED_METADATA_COLUMNS_WIDTH + EDITED_TRAILING_SPACE_PX
}

export function treeScrollContentMinWidth(nameColumnWidth: number): number {
  return nameColumnWidth + FIXED_METADATA_COLUMNS_WIDTH + EDITED_TRAILING_SPACE_PX + TAGS_SCROLL_WIDTH + HEADER_HORIZONTAL_PADDING
}

// Inline style shared by both trees: the header (translated with the body, Name cell held in place) and the scroll content
// (rows) both read the same spacing variable, so header and rows can never disagree about it.
type VarStyle = CSSProperties & Record<`--${string}`, string>

export function treeColumnStyle(scrollContentMinWidth: number): VarStyle {
  return { minWidth: scrollContentMinWidth, '--bs-tree-edited-space': `${EDITED_TRAILING_SPACE_PX}px` }
}

export function treeHeaderStyle(scrollContentMinWidth: number, scrollLeft: number): VarStyle {
  return {
    ...treeColumnStyle(scrollContentMinWidth),
    transform: `translateX(-${scrollLeft}px)`
  }
}
