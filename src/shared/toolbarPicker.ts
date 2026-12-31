// §8.3 "Toolbar layout" (rev 197–199, AN-69) — the PURE logic of the canvas tool selector: bar labels,
// each picker's default, quick-click / choose results, the Quantify shape's independence from Crop, the
// `Crop full image` toggle, the "edited before" indicator rule and the list geometry (current entry at the
// bar, slide-down-to-fit). The React component (ToolPicker.tsx / CropToolbar.tsx) only renders and wires
// pointer/keyboard events to these functions. Nothing here touches a tool's behaviour.
import type { ActiveTool, AnnotationTool } from './annotationTypes'
import type { QuantRole } from './quantificationTypes'

export type PickerGroup = 'crop' | 'mw' | 'quantShape'

export interface PickerEntry {
  id: string
  label: string
}

// FIXED orders — never reordered, whatever is chosen.
export const CROP_ENTRIES: readonly PickerEntry[] = [
  { id: 'twoLineRect', label: '2-Line Area' },
  { id: 'lineCrop', label: 'Band Select' },
  { id: 'rectangle', label: 'Rectangle' }
]
export const MW_ENTRIES: readonly PickerEntry[] = [
  { id: 'mwLadder', label: 'Ladder' },
  { id: 'mwMark', label: 'Manual' }
]
// Quantify's own shape list has the same three entries (its state is separate, below).
export const QUANT_SHAPE_ENTRIES: readonly PickerEntry[] = CROP_ENTRIES
// The last entry of the Crop list: a TOGGLE (after a divider), never a tool, never the bar's entry.
export const CROP_FULL_IMAGE: PickerEntry = { id: 'fullImage', label: 'Full image' }

// The static word in front of a picker's entry (it is NOT part of the button and never moves). Quantify's own
// picker is called `Region` (user decision, replacing `Shape`).
export const GROUP_BAR_PREFIX: Record<PickerGroup, string> = { crop: 'Crop', mw: 'MW marker', quantShape: 'Region' }

// --- timing (ms) --------------------------------------------------------------------------------------------------
export const HOVER_OPEN_MS = 400
export const HOLD_OPEN_MS = 250
export const CLOSE_GRACE_MS = 150
export const MODE_ANIMATION_MS = 200
// After a choice the list slides (quickly) so the chosen row lines up with the bar while the unused rows RETRACT
// into it (a little slower, so the disappearance is not abrupt); the list is removed when the retraction ends.
// MOT-1 (Prompt 276): the times at the Standard animation speed; CropToolbar.css uses --bs-dur-exit and 4/3 of it (Prompt 338: both follow the speed, as something that closes)
export const SLIDE_MS = 90
export const RETRACT_MS = 120
export const SETTLE_MS = RETRACT_MS
// Room kept around the clip so the list's shadow is not cut off while it retracts.
export const RETRACT_BLEED = 16

// The part of the list left visible when it has fully retracted: only the chosen row (px trimmed off each end).
export function retractInset(tops: readonly number[], listHeight: number, chosenIndex: number): { top: number; bottom: number } {
  const top = tops[chosenIndex] ?? 0
  return { top, bottom: Math.max(0, listHeight - top - ROW_HEIGHT) }
}

// How far the list moves (px, positive = down) to bring the chosen row onto the current row's position.
export function settleOffset(currentRowTop: number, chosenRowTop: number): number {
  return currentRowTop - chosenRowTop
}

export function groupEntries(group: PickerGroup): readonly PickerEntry[] {
  return group === 'crop' ? CROP_ENTRIES : group === 'mw' ? MW_ENTRIES : QUANT_SHAPE_ENTRIES
}

// --- session memory (in memory only) ---------------------------------------------------------------------------------
export interface PickerMemory {
  crop: ActiveTool // the Crop group's last-used entry; initial 2-Line Rect
  mw: ActiveTool // initial Ladder
  quantShape: AnnotationTool // Quantify's OWN last-used shape; independent of `crop`
}
export const INITIAL_PICKER_MEMORY: PickerMemory = { crop: 'twoLineRect', mw: 'mwLadder', quantShape: 'twoLineRect' }

function labelOf(group: PickerGroup, id: string | null): string | null {
  return id === null ? null : (groupEntries(group).find((entry) => entry.id === id)?.label ?? null)
}

// The entry a Crop / MW marker bar shows: the active tool when it belongs to the group, else the default.
export function currentToolEntry(group: 'crop' | 'mw', remembered: ActiveTool, activeTool: ActiveTool | null): ActiveTool {
  return activeTool !== null && groupEntries(group).some((entry) => entry.id === activeTool) ? activeTool : remembered
}

// `Crop: Line Crop`, `MW marker: Ladder`, `Region: Line Crop`; the Quantify region bar reads just `Region` with none.
export function barLabel(group: PickerGroup, currentId: string | null): string {
  const label = labelOf(group, currentId)
  return label === null ? GROUP_BAR_PREFIX[group] : `${GROUP_BAR_PREFIX[group]}: ${label}`
}

// The bar as two parts: the STATIC prefix (plain text, not part of the button, never moves) and the entry
// (the only part that is a button and slides when another entry is chosen). `entry` is null with no selection.
export function barParts(group: PickerGroup, currentId: string | null): { prefix: string; entry: string | null } {
  return { prefix: `${GROUP_BAR_PREFIX[group]}:`, entry: labelOf(group, currentId) }
}

// Quick click on a Crop / MW marker bar: activate its current entry, or deselect it if it is already active.
export function quickClick(currentId: ActiveTool, activeTool: ActiveTool | null): ActiveTool | null {
  return activeTool === currentId ? null : currentId
}

export interface ChooseResult {
  memory: PickerMemory
  // The tool to activate (null = leave the active tool alone).
  activate: ActiveTool | null
  // Choosing `Ladder` while it is already the active tool switches it off again (closing its window).
  deactivate: boolean
  // `Crop full image` was chosen: toggle it. Changes neither the default nor the active tool.
  toggleFullImage: boolean
}

// Choosing a list entry of the Crop or MW marker group.
export function chooseEntry(group: 'crop' | 'mw', entryId: string, memory: PickerMemory, activeTool: ActiveTool | null = null): ChooseResult {
  if (group === 'crop' && entryId === CROP_FULL_IMAGE.id) return { memory, activate: null, deactivate: false, toggleFullImage: true }
  if (!groupEntries(group).some((entry) => entry.id === entryId)) return { memory, activate: null, deactivate: false, toggleFullImage: false }
  const tool = entryId as ActiveTool
  if (group === 'mw' && tool === 'mwLadder' && activeTool === 'mwLadder') return { memory, activate: null, deactivate: true, toggleFullImage: false }
  return { memory: { ...memory, [group]: tool }, activate: tool, deactivate: false, toggleFullImage: false }
}

// --- Quantify's shape picker: its own shape (quant.drawShapeTool), independent of Crop ----------------------------------
// Quick click: clear the current shape, or (with none) restore the last-used one.
export function quickClickShape(currentShape: AnnotationTool | null, lastShape: AnnotationTool): AnnotationTool | null {
  return currentShape === null ? lastShape : null
}
// Choosing an entry: the already-selected shape is cleared (as today), any other becomes the shape.
export function chooseShape(entryId: string, currentShape: AnnotationTool | null, memory: PickerMemory): { shape: AnnotationTool | null; memory: PickerMemory } {
  if (!QUANT_SHAPE_ENTRIES.some((entry) => entry.id === entryId)) return { shape: currentShape, memory }
  const tool = entryId as AnnotationTool
  return { shape: currentShape === tool ? null : tool, memory: { ...memory, quantShape: tool } }
}

// --- the Quantify mode bar -----------------------------------------------------------------------------------------------
export interface ModeBarState {
  quantMode: boolean
  showCropPicker: boolean
  showMwPicker: boolean
  showSubBar: boolean
}
export function modeBarState(activeTool: ActiveTool | null): ModeBarState {
  const quantMode = activeTool === 'quantify'
  return { quantMode, showCropPicker: !quantMode, showMwPicker: !quantMode, showSubBar: quantMode }
}
// Entering Quantify always starts on Signal (the Signal | Background switch resets).
export const DEFAULT_QUANT_ROLE = 'signal' as const
// ...and its region (shape) starts as 2-Line Area (KB-2 amended, Rev 298).
export const DEFAULT_QUANT_SHAPE: AnnotationTool = 'twoLineRect'

// The ladder window follows its tool: switching the Ladder tool off, or picking Manual MW marker, hides it.
// Ladder mode: once EVERY value of the chosen ladder has a mark, the next click places an empty marker (for a custom value) instead of
// a ladder value. Removing a mark re-opens its value, so the rule is re-evaluated on every click from the marks that exist.
export function shouldPlaceEmptyLadderMark(ladderValues: readonly number[], placedValues: ReadonlySet<number>): boolean {
  return ladderValues.length > 0 && ladderValues.every((value) => placedValues.has(value))
}

export function shouldCloseLadderWindow(nextTool: ActiveTool | null, activeTool: ActiveTool | null): boolean {
  return nextTool === 'mwMark' || (nextTool === null && activeTool === 'mwLadder')
}

export function nextToolOnQuantifyClick(activeTool: ActiveTool | null): ActiveTool | null {
  return activeTool === 'quantify' ? null : 'quantify'
}

// --- "edited before" indicator (§8.3 rev 199) --------------------------------------------------------------------------
export interface QuantIndicator {
  show: boolean
  title: string | undefined
}
export function quantEditedIndicator(regionCount: number, quantMode: boolean): QuantIndicator {
  if (!(regionCount >= 1)) return { show: false, title: undefined }
  const title = `This image has ${regionCount} quantification ${regionCount === 1 ? 'region' : 'regions'}`
  // While Quantify is on, the mode's own outline applies and the "has regions" dot (UI-22) is not needed.
  return { show: !quantMode, title }
}

// --- the Crop bar's "full image is on" dot ------------------------------------------------------------------------------
export function showCropBarDot(fullImageOn: boolean): boolean {
  return fullImageOn
}

// --- list geometry --------------------------------------------------------------------------------------------------------
export const ROW_HEIGHT = 28
// The list is flush: rows run edge to edge inside a 1px border (no extra padding); the list, not the bar,
// defines the left/right boundaries.
export const LIST_PADDING = 1
export const DIVIDER_HEIGHT = 9
export const VIEW_MARGIN = 4

export interface ListRow {
  id: string
  label: string
  kind: 'entry' | 'toggle'
  dividerBefore: boolean
}

export function listRows(group: PickerGroup): ListRow[] {
  const rows: ListRow[] = groupEntries(group).map((entry) => ({ ...entry, kind: 'entry' as const, dividerBefore: false }))
  if (group === 'crop') rows.push({ ...CROP_FULL_IMAGE, kind: 'toggle', dividerBefore: true })
  return rows
}

export function rowOffsets(rows: readonly ListRow[]): { tops: number[]; height: number } {
  const tops: number[] = []
  let y = LIST_PADDING
  for (const row of rows) {
    if (row.dividerBefore) y += DIVIDER_HEIGHT
    tops.push(y)
    y += ROW_HEIGHT
  }
  return { tops, height: y + LIST_PADDING }
}

export interface ListPlacement {
  // The list's top edge relative to the bar's top edge (negative = pokes above the bar).
  offsetFromBar: number
  // True when the list could not line the current entry up with the bar (slid down, or up from the bottom).
  slid: boolean
}

// The current entry sits exactly on the bar; if the list would leave the pane (the pane's top edge is 0),
// the WHOLE list slides down to fit (order unchanged). `barTop` is the bar's top within the pane.
export function listPlacement(opts: { barTop: number; currentRowTop: number; listHeight: number; paneHeight: number }): ListPlacement {
  const { barTop, currentRowTop, listHeight, paneHeight } = opts
  const ideal = barTop - currentRowTop
  let top = ideal
  if (top < VIEW_MARGIN) top = VIEW_MARGIN
  if (top + listHeight > paneHeight - VIEW_MARGIN) top = Math.max(VIEW_MARGIN, paneHeight - VIEW_MARGIN - listHeight)
  return { offsetFromBar: top - barTop, slid: top !== ideal }
}

// Keyboard: Up/Down move through the list's selectable rows (the Crop toggle is the last of them).
export function moveHighlight(rowCount: number, index: number, delta: -1 | 1): number {
  return Math.max(0, Math.min(rowCount - 1, index + delta))
}

// §8.4.3 rev 203 — `Enter` and `Esc` FULLY exit the ladder tool (Ladder deactivated, window hidden, placed marks kept).
// `Esc` exits even from a field inside the ladder window; `Enter` inside an editable field only commits that field
// (the field's own handler runs first) and does not exit. Both are scoped to the active tool, not to focus (§3.4).
export function isLadderExitKey(key: string, activeTool: ActiveTool | null, inEditableField: boolean): boolean {
  if (activeTool !== 'mwLadder') return false
  if (key === 'Escape') return true
  return key === 'Enter' && !inEditableField
}

// --- Quantify polish 2 (8.9.14, rev 219) -----------------------------------------------------------------------------------------
// The Region button's entry: the ARMED shape, or - with none armed - the last used one (never `None`), so the bar keeps reading
// `Region: <last option>` in its un-armed look. `remembered` is the session memory (INITIAL_PICKER_MEMORY.quantShape at first).
export function regionBarEntry(armedShape: AnnotationTool | null, remembered: AnnotationTool): AnnotationTool {
  return armedShape ?? remembered
}

// What Esc does while Quantify mode is on. It NEVER leaves the mode (only the Quantify toggle does): with a region tool armed it
// disarms it (and the caller cancels any draw in progress); with none armed it clears a region selection if there is one, else
// nothing at all.
export type QuantEscapeAction = 'disarm' | 'clearSelection' | 'none'
export function quantEscapeAction(toolArmed: boolean, hasRegionSelection: boolean): QuantEscapeAction {
  if (toolArmed) return 'disarm'
  return hasRegionSelection ? 'clearSelection' : 'none'
}

// The Signal | Background switch: with EXACTLY one region selected it shows that region's kind and flipping it converts that region;
// otherwise (none, or several) it shows the next-draw default and flipping only changes that default.
// §8.9.15: with SEVERAL regions selected the switch is greyed out (not merely ignored); with none or exactly one it behaves as above.
export const QUANT_SWITCH_MULTI_REASON = 'Select a single region to change its type'
export function quantSwitchDisabled(selectedRegionCount: number): boolean {
  return selectedRegionCount >= 2
}

export function quantSwitchState(selectedRegionRoles: readonly QuantRole[], drawRole: QuantRole): { shown: QuantRole; convertsSelection: boolean } {
  return selectedRegionRoles.length === 1 ? { shown: selectedRegionRoles[0], convertsSelection: true } : { shown: drawRole, convertsSelection: false }
}
