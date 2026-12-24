// Prompt 266 (spec Rev 323 SG-2, SG-5; amends 10D AI-1 / AI-7) - `suggest_changes`: an assistant SUGGESTS text-only Organise edits; nothing in the library changes. The
// suggestions (each with its target's value at this moment) are stored in <userData>/ai-suggestions/<library key>.json (suggestionStore.ts); the user accepts or rejects each
// one in BlotStudio, where an accepted one goes through the app's normal edit path. The library is opened read-only as for every tool (the AI-14 proof still holds).
// Values are checked as the app checks a human edit; one bad suggestion refuses the whole call (DEFAULT: nothing is stored then). The Never list of AI-1 has no kind here.
import { randomUUID } from 'node:crypto'
import { normaliseTagName } from '../../shared/tagInput'
import {
  MSG_SUGGEST_LOCKED,
  MSG_SUGGEST_WAITING,
  SUGGEST_FIELD_MAX,
  SUGGEST_MAX_PER_CALL,
  SUGGEST_MAX_WAITING,
  SUGGEST_NAME_MAX,
  SUGGEST_NOTES_MAX,
  SUGGEST_REASON_MAX,
  SUGGESTION_KINDS,
  isFigureSuggestion,
  type AntibodyFields,
  type StoredSuggestion,
  type SuggestionKind,
  type SuggestionValue
} from '../../shared/aiSuggestionTypes'
import { badArgs, type Args, type Body, type ToolDefinition } from './args'
import { LibraryIndex } from './libraryIndex'
import { Refusal } from './messages'
import { describeTool } from './result'
import { updateSuggestions } from './suggestionStore'
import { currentValueOf, isLockedTarget, resolveTarget, sameValue, TARGETS_OF, type ResolvedTarget } from './suggestTargets'
import type { OpenLibrary } from './gate'

export const SUGGEST_TOOL_NAME = 'suggest_changes'

export const MSG_NOT_A_KIND = (kind: string): string => `"${kind.slice(0, 60)}" cannot be suggested. Allowed kinds: ${SUGGESTION_KINDS.join(', ')}.`

export const SUGGEST_TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: SUGGEST_TOOL_NAME,
    description: describeTool(
      `BlotStudio: SUGGEST text changes to the library. Nothing changes until the user accepts each suggestion in BlotStudio (Suggestions button in its title bar); the user may also reject them. ` +
        `At most ${SUGGEST_MAX_PER_CALL} suggestions per call, ${SUGGEST_MAX_WAITING} waiting per library. Each suggestion: kind, targetId (an id from an earlier result), value, and a short reason the user will read. ` +
        `Kinds: rename (image, crop, figure or folder; value = the new name; a crop's name is its entry name), set_notes (crop or figure; value = the whole new notes text), add_tag / remove_tag (image, crop, figure or folder; value = the tag), ` +
        `set_entry_name / set_protein_name (crop; value = the name), set_antibody (crop; value = an object with any of antibody, productCode, dilution, supplier), new_folder (targetId = the parent folder id, or null for the top level; value = the name), ` +
        `move_item (image, image set, figure or folder; value = the folder id to move it into, or null for the top level). ` +
        'A locked crop or figure accepts no suggestion (refused: "This item is locked; suggestions are not accepted for it."). ' +
        'There is no way to change images, crop shapes, MW marks, display settings, orientation, regions, Bands or control choices, or to import, delete, replace, bake or unlock anything. ' +
        'Needs the user\'s tick "Suggest changes" in BlotStudio Settings > AI assistants.'
    ),
    inputSchema: {
      type: 'object',
      properties: {
        suggestions: {
          type: 'array',
          maxItems: SUGGEST_MAX_PER_CALL,
          items: {
            type: 'object',
            properties: {
              kind: { type: 'string', enum: [...SUGGESTION_KINDS] },
              targetId: { type: ['string', 'null'], description: 'id of the item from an earlier result (new_folder: the parent folder, or null for the top level)' },
              value: { description: 'the new value (see the kinds); set_antibody: an object; move_item / new_folder parent: a folder id or null' },
              reason: { type: 'string', description: `why, in one short sentence the user reads (at most ${SUGGEST_REASON_MAX} characters)` }
            },
            required: ['kind', 'value', 'reason'],
            additionalProperties: false
          }
        }
      },
      required: ['suggestions'],
      additionalProperties: false
    }
  }
]

type Checked = Omit<StoredSuggestion, 'id' | 'createdAt'>

function text(v: unknown, what: string, max: number, required: boolean): string {
  if (typeof v !== 'string') throw new Error(`${what} must be a text.`)
  const t = v.trim()
  if (required && t === '') throw new Error(`${what} cannot be empty.`)
  if (t.length > max) throw new Error(`${what} is longer than ${max} characters.`)
  return t
}

// a folder may not move into itself or one of its own subfolders (the app's moveItem rule and text)
function insideItself(index: LibraryIndex, itemId: string, folderId: string | null): boolean {
  const seen = new Set<string>()
  let cursor = folderId
  while (cursor !== null && !seen.has(cursor)) {
    if (cursor === itemId) return true
    seen.add(cursor)
    cursor = index.rows.get(cursor)?.parentId ?? null
  }
  return false
}

function antibodyValue(v: unknown): AntibodyFields {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('set_antibody needs an object with any of antibody, productCode, dilution, supplier.')
  const out: AntibodyFields = {}
  for (const [k, raw] of Object.entries(v as Record<string, unknown>)) {
    if (k !== 'antibody' && k !== 'productCode' && k !== 'dilution' && k !== 'supplier') throw new Error(`set_antibody has no field "${k.slice(0, 40)}" (allowed: antibody, productCode, dilution, supplier).`)
    out[k] = text(raw, k, SUGGEST_FIELD_MAX, false)
  }
  if (Object.keys(out).length === 0) throw new Error('set_antibody needs at least one field.')
  return out
}

function checkOne(lib: OpenLibrary, index: LibraryIndex, raw: unknown): Checked {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('each suggestion must be an object with kind, targetId, value and reason.')
  const s = raw as Record<string, unknown>
  const unknownKey = Object.keys(s).find((k) => !['kind', 'targetId', 'value', 'reason'].includes(k))
  if (unknownKey) throw new Error(`unknown field "${unknownKey.slice(0, 40)}" (allowed: kind, targetId, value, reason).`)
  const kindArg = s['kind']
  if (typeof kindArg !== 'string' || !(SUGGESTION_KINDS as readonly string[]).includes(kindArg)) throw new Error(MSG_NOT_A_KIND(typeof kindArg === 'string' ? kindArg : String(kindArg)))
  const kind = kindArg as SuggestionKind
  const reason = text(s['reason'], 'reason', SUGGEST_REASON_MAX, true)
  const idArg = s['targetId'] ?? null
  if (idArg !== null && (typeof idArg !== 'string' || idArg.length > 200)) throw new Error('targetId must be an id from an earlier result.')
  if (idArg === null && kind !== 'new_folder') throw new Error(`${kind} needs a targetId.`)
  const target: ResolvedTarget | null = resolveTarget(lib.db, index, idArg as string | null)
  if (!target) throw new Error('no live item with that targetId (it may be in the Recycle Bin).')
  if (isLockedTarget(lib.db, target)) throw new Error(MSG_SUGGEST_LOCKED) // Prompt 271 (B-9)
  if (!TARGETS_OF[kind].includes(target.kind)) throw new Error(`${kind} cannot be used on ${target.kind === 'top' ? 'the top level' : `${target.kind === 'image' || target.kind === 'imageSet' ? 'an' : 'a'} ${target.kind === 'imageSet' ? 'image set' : target.kind}`} (only: ${TARGETS_OF[kind].join(', ')}).`)
  let value: SuggestionValue
  switch (kind) {
    case 'rename':
    case 'new_folder':
      value = text(s['value'], 'the name', SUGGEST_NAME_MAX, true)
      break
    case 'set_entry_name':
    case 'set_protein_name':
      value = text(s['value'], 'the name', SUGGEST_NAME_MAX, false)
      break
    case 'set_notes':
      if (typeof s['value'] !== 'string') throw new Error('the notes must be a text.')
      if (s['value'].length > SUGGEST_NOTES_MAX) throw new Error(`the notes are longer than ${SUGGEST_NOTES_MAX} characters.`)
      value = s['value']
      break
    case 'add_tag':
    case 'remove_tag':
      if (typeof s['value'] !== 'string') throw new Error('the tag must be a text.')
      value = normaliseTagName(s['value']) // as the app's tag input: spaces collapsed, at most 40 characters
      if (value === '') throw new Error('the tag cannot be empty.')
      break
    case 'set_antibody':
      value = antibodyValue(s['value'])
      break
    case 'move_item': {
      const to = s['value'] ?? null
      if (to !== null && typeof to !== 'string') throw new Error('move_item needs a folder id, or null for the top level.')
      if (to !== null && !index.liveOfType(to, ['folder'])) throw new Error('move_item: no live folder with that id.')
      if (target.inImageSet) throw new Error('an image of an image set moves with its set: suggest moving the set.')
      if (target.kind === 'folder' && insideItself(index, target.id!, to)) throw new Error("Can't move a folder into itself or one of its own subfolders.")
      value = to
      break
    }
  }
  const current = currentValueOf(lib.db, index, kind, target, value)
  const nothing =
    kind === 'add_tag' ? current === true : kind === 'remove_tag' ? current === false : kind === 'set_antibody' ? Object.entries(value as AntibodyFields).every(([k, v]) => (current as Record<string, string>)[k] === v) : kind !== 'new_folder' && sameValue(current, value)
  if (nothing) throw new Error('it changes nothing (the item already has that value).')
  return { kind, targetId: target.id, targetKind: target.kind, value, reason, current }
}

// a newer suggestion of the same kind for the same item (and the same tag) replaces the waiting one (DEFAULT)
function sameSlot(a: Checked, b: Checked): boolean {
  if (a.kind !== b.kind || a.targetId !== b.targetId) return false
  if (a.kind === 'add_tag' || a.kind === 'remove_tag') return String(a.value).toLowerCase() === String(b.value).toLowerCase()
  if (a.kind === 'new_folder') return a.value === b.value
  return true
}

export function suggestChanges(lib: OpenLibrary, args: Args, userData: string): Body {
  const list = args['suggestions']
  if (!Array.isArray(list) || list.length === 0) throw badArgs('suggestions must be a list of 1 to 50 suggestions.')
  if (list.length > SUGGEST_MAX_PER_CALL) throw new Refusal('too-many', `At most ${SUGGEST_MAX_PER_CALL} suggestions per call; this call has ${list.length}.`)
  const index = new LibraryIndex(lib.db)
  const checked: Checked[] = []
  const problems: string[] = []
  list.forEach((raw, i) => {
    try {
      checked.push(checkOne(lib, index, raw))
    } catch (error) {
      problems.push(`Suggestion ${i + 1}: ${error instanceof Error ? error.message : String(error)}`)
    }
  })
  if (problems.length > 0) {
    const shown = problems.slice(0, 5).join(' ')
    throw new Refusal('bad-suggestion', `Nothing was stored. ${shown}${problems.length > 5 ? ` (and ${problems.length - 5} more)` : ''}`)
  }
  // Prompt 271 (B-11): read fresh and merged under the file's lock, so an Accept in the app at the same instant is not lost
  const now = new Date().toISOString()
  const added: StoredSuggestion[] = checked.map((c) => ({ id: randomUUID(), ...c, createdAt: now }))
  const merged = updateSuggestions(userData, lib.root, (waiting) => {
    const kept = waiting.filter((w) => isFigureSuggestion(w) || !checked.some((c) => sameSlot(c, w))) // Prompt 306: a waiting new figure is never replaced here
    // two of the same slot in ONE call: the later one wins
    const next = [...kept, ...added.filter((a, i) => !added.slice(i + 1).some((b) => sameSlot(a, b)))]
    if (next.length > SUGGEST_MAX_WAITING) {
      throw new Refusal('too-many-waiting', `At most ${SUGGEST_MAX_WAITING} suggestions can wait for one library; ${waiting.length} are waiting. Ask the user to accept or reject some in BlotStudio first. Nothing was stored.`)
    }
    return { next, result: next }
  })
  return { message: MSG_SUGGEST_WAITING(merged.length), stored: added.length, waiting: merged.length }
}
