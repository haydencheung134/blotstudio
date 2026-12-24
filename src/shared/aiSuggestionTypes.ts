// Prompt 266 (spec Rev 323 SG-1..SG-6, amends 10D AI-1 / AI-7) - suggested changes: an AI assistant may SUGGEST text-only Organise edits; nothing changes until the user
// accepts each one in BlotStudio. The MCP server stores them in the app's user-data folder (`<userData>/ai-suggestions/<library key>.json`), never in the library.
// Pure types, texts and limits shared by the server (suggest_changes), the app's accept path and the renderer's `Suggestions (<n>)` panel.

// the Organise kinds of AI-1, text only (SG-2). Anything else is refused with this list.
export const SUGGESTION_KINDS = ['rename', 'set_notes', 'add_tag', 'remove_tag', 'set_entry_name', 'set_protein_name', 'set_antibody', 'new_folder', 'move_item'] as const
export type SuggestionKind = (typeof SUGGESTION_KINDS)[number]

// what a suggestion's target is (new_folder: the parent folder, or the library's top level)
export type SuggestionTargetKind = 'image' | 'imageSet' | 'crop' | 'figure' | 'folder' | 'top'

export interface AntibodyFields {
  antibody?: string
  productCode?: string
  dilution?: string
  supplier?: string
}

export type SuggestionValue = string | null | AntibodyFields

// one waiting suggestion as stored in the file. `current` is the target's value when the suggestion was made (SG-2): a different value now = `Changed since it was suggested`.
export interface StoredSuggestion {
  id: string
  kind: SuggestionKind
  targetId: string | null // null only for new_folder at the top level
  targetKind: SuggestionTargetKind
  value: SuggestionValue
  reason: string
  current: SuggestionValue | boolean
  createdAt: string // ISO UTC
}

export interface SuggestionsFile {
  format: 1
  suggestions: StoredSuggestion[]
}

// SG-2 limits (DEFAULTS)
export const SUGGEST_MAX_PER_CALL = 50
export const SUGGEST_MAX_WAITING = 500
export const SUGGEST_NAME_MAX = 200 // a name (rename, entry / protein name, new folder)
export const SUGGEST_NOTES_MAX = 5000
export const SUGGEST_FIELD_MAX = 200 // one antibody record field
export const SUGGEST_REASON_MAX = 300
export const AI_SUGGESTIONS_DIR = 'ai-suggestions'

// SG-1 texts
export const AI_SUGGEST_LABEL = 'Suggest changes (you accept each one in BlotStudio)'
export const MSG_SUGGEST_OFF = 'Suggesting changes is turned off in BlotStudio Settings > AI assistants.'
export const MSG_SUGGEST_WAITING = (n: number): string => `${n} ${n === 1 ? 'suggestion is' : 'suggestions are'} waiting for you in BlotStudio.`
// SG-4 texts
export const MSG_CHANGED_SINCE = 'Changed since it was suggested'
// Prompt 271 (B-9): a lock means the assistant keeps its hands off
export const MSG_SUGGEST_LOCKED = 'This item is locked; suggestions are not accepted for it.'
export const MSG_LOCKED_SINCE = 'Locked since it was suggested'
export const MSG_DROPPED = (n: number): string => `${n} ${n === 1 ? 'suggestion was' : 'suggestions were'} for items that no longer exist.`

const TARGET_WORD: Record<SuggestionTargetKind, string> = { image: 'image', imageSet: 'image set', crop: 'crop', figure: 'figure', folder: 'folder', top: 'top level' }

// the row's `what` (SG-3): `Rename crop`, `Add tag to figure`, `Set protein name`, `New folder`, `Move image`
export function suggestionWhat(kind: SuggestionKind, targetKind: SuggestionTargetKind): string {
  const t = TARGET_WORD[targetKind]
  switch (kind) {
    case 'rename':
      return `Rename ${t}`
    case 'set_notes':
      return `Set notes of ${t}`
    case 'add_tag':
      return `Add tag to ${t}`
    case 'remove_tag':
      return `Remove tag from ${t}`
    case 'set_entry_name':
      return 'Set entry name'
    case 'set_protein_name':
      return 'Set protein name'
    case 'set_antibody':
      return 'Set antibody record'
    case 'new_folder':
      return 'New folder'
    case 'move_item':
      return `Move ${t}`
  }
}

const AB_LABEL: Record<keyof AntibodyFields, string> = { antibody: 'Antibody', productCode: 'Product code', dilution: 'Dilution', supplier: 'Supplier' }

// a value as one line of text for the panel's old -> new
export function suggestionValueText(value: SuggestionValue | boolean | undefined): string {
  if (value === null || value === undefined) return '(none)'
  if (typeof value === 'boolean') return value ? 'has the tag' : 'does not have the tag'
  if (typeof value === 'string') return value === '' ? '(empty)' : value
  const parts = (Object.keys(AB_LABEL) as Array<keyof AntibodyFields>).filter((k) => value[k] !== undefined).map((k) => `${AB_LABEL[k]}: ${value[k] === '' ? '(empty)' : value[k]}`)
  return parts.length ? parts.join(' · ') : '(empty)'
}

// one row of the panel, as main resolves it for the renderer
export interface SuggestionRow {
  id: string
  kind: SuggestionKind
  what: string
  targetId: string | null
  targetKind: SuggestionTargetKind
  itemName: string // the item's name now (for a crop: its entry or protein name; new_folder: the parent's name or `Top level`)
  goTo: { kind: 'image' | 'crop' | 'figure' | 'folder'; id: string; isTemplate?: boolean } | null
  oldText: string
  newText: string
  reason: string
  changed: boolean // SG-4: the item's value changed since the suggestion was made -> Accept disabled
  locked: boolean // Prompt 271 (B-9): the item (a crop or a figure) has been locked since -> Accept disabled, the row reads MSG_LOCKED_SINCE
}

export interface SuggestionList {
  rows: SuggestionRow[]
  dropped: number // suggestions for items that no longer exist, removed from the file by this read
}

export interface AcceptOutcome {
  accepted: number
  refused: Array<{ id: string; message: string }>
  list: SuggestionList
}

export interface AiSuggestionsApi {
  count(): Promise<number> // waiting suggestions of the open library (0 in a review package or with none)
  list(): Promise<SuggestionList>
  accept(ids: string[]): Promise<AcceptOutcome> // through the app's normal edit path; several ids = ONE undo step
  reject(ids: string[]): Promise<SuggestionList>
}
