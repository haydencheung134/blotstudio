// K-2 (Prompt 282, spec Rev 330): the plain-words name of one undo step, for the Undo / Redo ▾ lists. The history rows carry no name (and a new column would be a
// schema change), so the name is read from what the step changed: the table, whether a row was added, removed or edited, and which columns (for a figure cell's
// style, which style fields). One rule here names every write path at once, the same before and after a restart. `Edit` only when nothing below fits.

export interface NamedHistoryRow {
  table_name: string
  before_json: string | null
  after_json: string | null
}

type Row = Record<string, unknown>
interface Change {
  table: string
  before: Row | null
  after: Row | null
  changed: Set<string>
}

const FALLBACK_NAME = 'Edit'

const ITEM_KIND: Record<string, string> = { folder: 'folder', image: 'image', imageSet: 'image set', figurePanel: 'figure', figurePanelTemplate: 'template' }

function parse(json: string | null): Row | null {
  if (json === null) return null
  try {
    return JSON.parse(json) as Row
  } catch {
    return null
  }
}

function changedColumns(before: Row | null, after: Row | null): Set<string> {
  const out = new Set<string>()
  if (!before || !after) return out
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) out.add(key)
  }
  return out
}

const some = (changed: Set<string>, ...columns: string[]): boolean => columns.some((c) => changed.has(c))
const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many)

// the cell style fields a step changed (style_json is one JSON text per cell)
function styleKeysChanged(change: Change): Set<string> {
  const a = parse(typeof change.before?.style_json === 'string' ? change.before.style_json : null) ?? {}
  const b = parse(typeof change.after?.style_json === 'string' ? change.after.style_json : null) ?? {}
  return changedColumns(a, b)
}

function cellStyleName(keys: Set<string>): string {
  const names = new Set<string>()
  for (const key of keys) {
    if (key === 'borders') names.add('Change border')
    else if (key === 'fontSize') names.add('Change font size')
    else if (key === 'fontFamily') names.add('Change font')
    else if (key === 'fontWeight') names.add('Bold')
    else if (key === 'fontStyle') names.add('Italic')
    else if (key === 'textDecoration') names.add('Underline')
    else if (key === 'color') names.add('Change text colour')
    else if (key === 'fillColor' || key === 'background') names.add('Change fill colour')
    else if (key === 'textAlign' || key === 'verticalAlign') names.add('Align text')
    else if (key === 'angle' || key === 'angleAnchor' || key === 'allowOverlap') names.add('Rotate text')
    else if (key === 'wrap') names.add('Wrap text')
    else if (key === 'verticalScript' || key === 'verticalScriptRanges') names.add('Superscript or subscript')
    else if (key === 'styleRanges') names.add('Format text')
    else if (key === 'mwUnitPosition') names.add('Change size unit')
    else names.add('Change cell format')
  }
  return names.size === 1 ? [...names][0] : 'Change cell format'
}

// one row's name and weight: the heaviest row names the step (adding or removing an item outweighs the edits that come with it)
function nameOne(change: Change, all: Change[]): { name: string; weight: number } | null {
  const { table, before, after, changed } = change
  const added = before === null && after !== null
  const removed = before !== null && after === null
  const count = (pred: (c: Change) => boolean): number => all.filter(pred).length
  const sameKind = (c: Change): boolean => c.table === table && (c.before === null) === (before === null) && (c.after === null) === (after === null)
  switch (table) {
    case 'filesystem_items': {
      const type = String((after ?? before)?.type ?? '')
      const kind = ITEM_KIND[type] ?? 'item'
      if (added) {
        if (type === 'image' || type === 'imageSet') return { name: 'Import', weight: 100 }
        return { name: `New ${kind}`, weight: 100 }
      }
      if (removed) return { name: `Delete ${kind}`, weight: 100 }
      if (changed.has('is_archived')) return { name: Number(after?.is_archived) === 1 ? 'Move to Recycle Bin' : 'Restore from Recycle Bin', weight: 95 }
      if (changed.has('name')) return { name: `Rename ${kind}`, weight: 60 }
      if (some(changed, 'parent_id', 'sort_order')) return { name: `Move ${kind}`, weight: 60 }
      return null // only last_edited_at: the figure's own touch, never the step's name
    }
    case 'images':
      // Prompt 302 (DU-2): a copy made by `Duplicate image` (the whole step is copies); an import batch with `Import as a copy` rows among new files stays `Import`
      if (added && after?.duplicate_of_image_id && !all.some((c) => c.table === 'images' && c.before === null && c.after !== null && !c.after.duplicate_of_image_id)) return { name: 'Duplicate image', weight: 120 }
      if (added) return { name: 'Import', weight: 100 }
      if (removed) return { name: 'Delete image', weight: 100 }
      if (changed.has('content_hash')) return { name: 'Replace image', weight: 90 }
      if (changed.has('orientation')) return { name: 'Rotate or flip image', weight: 55 }
      if (some(changed, 'resolution_x', 'resolution_y', 'resolution_units', 'resolution_unit_name')) return { name: 'Set image resolution', weight: 55 }
      if (changed.has('image_set_id')) return { name: 'Change image set', weight: 55 }
      if (some(changed, 'channel_color', 'channel_tint_off', 'channel_slot', 'channel_title')) return { name: 'Change channel', weight: 50 }
      if (some(changed, 'quant_inverted', 'quant_is_control')) return { name: 'Change quantification setting', weight: 50 }
      if (some(changed, 'gamma', 'contrast', 'brightness', 'inverted', 'display_min', 'display_max', 'display_gamma')) return { name: 'Change display', weight: 50 }
      return null
    case 'image_replacements':
      return { name: 'Replace image', weight: 90 }
    case 'acquisitions':
      return { name: 'Import', weight: 90 }
    case 'shared_from':
      return { name: 'Add shared copy', weight: 110 }
    case 'annotations': {
      if (added) return { name: plural(count(sameKind), 'Add crop', 'Add crops'), weight: 80 }
      if (removed) return { name: plural(count(sameKind), 'Delete crop', 'Delete crops'), weight: 80 }
      if (changed.has('geometry_json')) return { name: 'Move or resize crop', weight: 50 }
      if (some(changed, 'name', 'entry_name', 'protein_name')) return { name: 'Rename crop', weight: 50 }
      if (changed.has('notes')) return { name: 'Edit crop notes', weight: 50 }
      if (changed.has('is_locked')) return { name: Number(after?.is_locked) === 1 ? 'Lock crop' : 'Unlock crop', weight: 50 }
      if (some(changed, 'is_loading_control', 'linked_loading_control_id')) return { name: 'Change loading control', weight: 50 }
      if (changed.has('expected_mw_kda')) return { name: 'Set expected MW', weight: 50 }
      if (changed.has('replicate_group_id')) return { name: 'Change replicate group', weight: 50 }
      if (changed.has('image_id')) return { name: 'Move crop', weight: 50 }
      return null
    }
    case 'crop_antibodies':
      return { name: 'Change antibody', weight: 45 }
    case 'annotation_hidden_channels':
      return { name: 'Show or hide channel', weight: 45 }
    case 'tags':
    case 'annotation_tags':
    case 'figure_panel_tags':
    case 'filesystem_folder_tags':
    case 'filesystem_image_tags':
      return { name: 'Change tags', weight: 40 }
    case 'mw_marks':
      if (added) return { name: plural(count(sameKind), 'Add MW mark', 'Add MW marks'), weight: 70 }
      if (removed) return { name: plural(count(sameKind), 'Delete MW mark', 'Delete MW marks'), weight: 70 }
      if (changed.has('value_kda')) return { name: 'Change MW value', weight: 50 }
      if (changed.has('value_unit')) return { name: 'Change MW unit', weight: 50 }
      if (some(changed, 'label_offset_x', 'label_offset_y')) return { name: 'Move MW label', weight: 50 }
      if (some(changed, 'position_x', 'position_y')) return { name: 'Move MW mark', weight: 50 }
      return { name: 'Change MW mark', weight: 45 }
    case 'mw_mark_crops':
      return { name: 'Change MW mark', weight: 30 }
    case 'quantification_regions':
      if (added) return { name: 'Add region', weight: 70 }
      if (removed) return { name: 'Delete region', weight: 70 }
      if (changed.has('geometry_json')) return { name: 'Move or resize region', weight: 50 }
      if (changed.has('group_name')) return { name: 'Set group', weight: 50 }
      return null // cached results only
    case 'figure_panels':
      if (added) return { name: 'New figure', weight: 100 }
      if (removed) return { name: 'Delete figure', weight: 100 }
      if (changed.has('locked_at')) return { name: after?.locked_at ? 'Lock figure' : 'Unlock figure', weight: 95 }
      if (changed.has('column_count')) return { name: Number(after?.column_count) > Number(before?.column_count) ? 'Add column' : 'Delete column', weight: 90 }
      if (changed.has('column_widths_json')) return { name: 'Change column width', weight: 50 }
      if (some(changed, 'row_spacing', 'column_spacing', 'column_spacings_json')) return { name: 'Change spacing', weight: 50 }
      if (changed.has('notes')) return { name: 'Edit figure notes', weight: 50 }
      if (some(changed, 'mw_pointer_width', 'mw_label_spacing', 'mw_label_font_size')) return { name: 'Change MW labels', weight: 50 }
      if (changed.has('mw_unit_position')) return { name: 'Change size unit', weight: 50 }
      if (changed.has('show_gridlines')) return { name: 'Show or hide gridlines', weight: 50 }
      if (changed.has('export_preference')) return { name: 'Change save format', weight: 50 }
      return null
    case 'figure_rows':
      if (added) return { name: plural(count(sameKind), 'Add row', 'Add rows'), weight: 90 }
      if (removed) return { name: plural(count(sameKind), 'Delete row', 'Delete rows'), weight: 90 }
      if (changed.has('row_order')) return { name: 'Move row', weight: 50 }
      if (changed.has('height_override')) return { name: 'Change row height', weight: 50 }
      if (changed.has('spacing_override')) return { name: 'Change row spacing', weight: 50 }
      return null
    case 'cell_groups':
      if (added) return { name: 'Merge cells', weight: 85 }
      if (removed) return { name: 'Split cells', weight: 85 }
      return { name: 'Merge cells', weight: 60 }
    case 'figure_cells': {
      if (added) return { name: plural(count(sameKind), 'Add cell', 'Add cells'), weight: 30 }
      if (removed) return { name: plural(count(sameKind), 'Delete cell', 'Delete cells'), weight: 30 }
      if (changed.has('content_type') && after?.content_type === 'empty') return { name: plural(count((c) => c.table === table && c.after?.content_type === 'empty'), 'Clear cell', 'Clear cells'), weight: 55 }
      if (some(changed, 'crop_annotation_id') || (changed.has('content_type') && after?.content_type === 'crop')) return { name: 'Place crop', weight: 55 }
      if (changed.has('text_value')) return { name: 'Edit cell text', weight: 50 }
      if (changed.has('crop_frame_json')) return { name: 'Move or resize crop in cell', weight: 50 }
      if (changed.has('frame_height_px')) return { name: 'Change crop height', weight: 50 }
      if (some(changed, 'column_start', 'row_id')) return { name: 'Move cells', weight: 50 }
      if (some(changed, 'column_span', 'row_span', 'cell_group_id')) return { name: 'Merge or split cells', weight: 45 }
      if (some(changed, 'cell_shape_type', 'cell_shape_color')) return { name: 'Change cell shape', weight: 45 }
      if (changed.has('bracket_value')) return { name: 'Change bracket', weight: 45 }
      if (changed.has('style_json')) return { name: cellStyleName(styleKeysChanged(change)), weight: 40 }
      return null
    }
    case 'panel_shapes': {
      const type = String((after ?? before)?.shape_type ?? '')
      const what = type === 'textBox' ? 'text box' : type === 'chart' ? 'chart' : 'shape'
      if (added) return { name: `Add ${what}`, weight: 80 }
      if (removed) return { name: `Delete ${what}`, weight: 80 }
      if (changed.has('text_value')) return { name: 'Edit text box', weight: 50 }
      if (some(changed, 'width', 'height')) return { name: `Resize ${what}`, weight: 50 }
      if (some(changed, 'x', 'y')) return { name: `Move ${what}`, weight: 50 }
      if (changed.has('rotation_deg')) return { name: `Rotate ${what}`, weight: 50 }
      if (changed.has('style_json')) return { name: type === 'chart' ? 'Change chart' : `Change ${what} style`, weight: 45 }
      return null
    }
    case 'shape_icons':
      return { name: added ? 'Add icon' : removed ? 'Delete icon' : 'Change icon', weight: 70 }
    default:
      return null
  }
}

export function nameHistoryCommand(rows: readonly NamedHistoryRow[]): string {
  const changes: Change[] = rows.map((row) => {
    const before = parse(row.before_json)
    const after = parse(row.after_json)
    return { table: row.table_name, before, after, changed: changedColumns(before, after) }
  })
  let best: { name: string; weight: number } | null = null
  for (const change of changes) {
    const named = nameOne(change, changes)
    if (named && (!best || named.weight > best.weight)) best = named
  }
  return best?.name ?? FALLBACK_NAME
}
