// Shared row geometry for the two intentionally separate library-tree renderers.
export const TREE_ROW_PADDING_PX = 6
export const TREE_INDENT_STEP_PX = 16

// The indent lives INSIDE the Name cell (not in the row's left padding), so the date and tags columns line up with their headers
// at every depth.
export function treeIndentPx(depth: number): number {
  return depth * TREE_INDENT_STEP_PX
}

export function treeNameCellStyle(width: number, depth: number): Record<string, string | number> {
  return { width, flex: 'none', paddingLeft: treeIndentPx(depth), '--tree-indent': `${treeIndentPx(depth)}px` }
}
