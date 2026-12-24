// Prompt 306 (spec Rev 338 AF-1, AF-4; 10D AI-1, AI-7, AI-14) - `suggest_figure`: an assistant that has looked at the imported picture of an OLD figure (view_image) SUGGESTS
// the same figure as a BlotStudio figure: its grid, its text cells (lane labels, kDa marks, antibody names), merges, borders / brackets and its blot panels as rects on that
// picture. Nothing in the library changes: the proposal is stored with the other suggestions in <userData>/ai-suggestions/<library key>.json (suggestionStore.ts) and the
// user accepts or rejects it in BlotStudio. The library is opened read-only as for every tool (the AI-14 proof still holds); this module imports no write path.
// One call = one figure = one waiting suggestion. Checked as the app checks a human edit (newFigureProposal.ts); one bad item refuses the whole call and names the item.
import { randomUUID } from 'node:crypto'
import { MSG_SUGGEST_WAITING, NEW_FIGURE_SUGGESTION_KIND, SUGGEST_MAX_WAITING, SUGGEST_REASON_MAX, isFigureSuggestion, type StoredFigureSuggestion } from '../../shared/aiSuggestionTypes'
import {
  checkNewFigureProposal,
  FIGURE_BRACKET_MAX,
  FIGURE_MAX_COLS,
  FIGURE_MAX_PANELS,
  FIGURE_MAX_ROWS,
  FIGURE_SAMPLE_KEY_MAX,
  FIGURE_SIZE_MAX,
  FIGURE_SIZE_MIN,
  FIGURE_TEXT_MAX,
  SUGGEST_FIGURE_TOOL_NAME,
  type ProposalLookup
} from '../../shared/newFigureProposal'
import { FIGURE_SYMBOL_IDS } from '../../shared/figureSymbols'
import type { Args, Body, ToolDefinition } from './args'
import { LibraryIndex } from './libraryIndex'
import { Refusal } from './messages'
import { describeTool } from './result'
import { updateSuggestions } from './suggestionStore'
import { isLockedTarget, resolveTarget } from './suggestTargets'
import type { OpenLibrary } from './gate'

export { SUGGEST_FIGURE_TOOL_NAME }

const POS = { type: 'integer', minimum: 1 }

export const SUGGEST_FIGURE_TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: SUGGEST_FIGURE_TOOL_NAME,
    description: describeTool(
      'BlotStudio: SUGGEST a new BlotStudio figure that rebuilds an OLD figure from its picture (a figure made elsewhere, e.g. in Excel or PowerPoint, imported into BlotStudio as an image). ' +
        'Nothing changes until the user accepts it in BlotStudio (Suggestions button in its title bar); accepting makes the figure, its crops on the picture, its text cells, merges and borders in one step the user can undo. ' +
        'How: 1. Find the imported picture (get_folder_tree / search; its imageId). 2. Look at it with view_image (needs the user\'s permission "Images, as you see them"); zoom in with region to read small text; the caption gives the picture\'s size in image pixels. ' +
        "3. Keep the old figure's layout of rows and columns: one grid cell per label or panel position. Give every text label as a cell (lane labels such as sample names or + / -, kDa marks, antibody / protein names, titles), exactly as written; use runs for bold, italic, sub / superscript or coloured parts and symbol for a pointer or mark. " +
        '4. Give every blot panel as a panel whose source is a rect {x, y, width, height} in THAT picture\'s pixels (the whole picture as BlotStudio shows it, x to the right and y down from its top-left corner), tight around the blot strip without its labels; a panel can span cells (rowSpan / colSpan) so lane labels sit in the columns above it. ' +
        'cropName is the name of the new crop (e.g. the protein and the blot); an existing crop can be used instead with source {cropId}. 5. Merges join cells (e.g. a label over several lanes); borders draw cell edges, with bracket ticks at the ends of the line (bracket: px, positive into the cell). ' +
        `Rows and columns count from 1. Limits: ${FIGURE_MAX_ROWS} x ${FIGURE_MAX_COLS} cells, ${FIGURE_MAX_PANELS} panels, texts ${FIGURE_TEXT_MAX} characters, sizes ${FIGURE_SIZE_MIN}-${FIGURE_SIZE_MAX} figure px, sample key ${FIGURE_SAMPLE_KEY_MAX} entries. ` +
        `Symbols: ${FIGURE_SYMBOL_IDS.join(', ')}. One call = one figure (one waiting suggestion; at most ${SUGGEST_MAX_WAITING} wait per library); a newer call with the same picture and name replaces the waiting one. ` +
        'Every item is checked as BlotStudio checks a person\'s edit; one bad item refuses the whole call and the message names it. There is no way to change the picture itself, its display settings, MW marks or regions. ' +
        'Needs the user\'s tick "Suggest changes" in BlotStudio Settings > AI assistants. Tell the user to check every label: AI can misread text.'
    ),
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'the new figure\'s name' },
        imageId: { type: 'string', description: 'id of the imported picture of the old figure' },
        rows: { type: 'integer', minimum: 1, maximum: FIGURE_MAX_ROWS },
        cols: { type: 'integer', minimum: 1, maximum: FIGURE_MAX_COLS },
        colWidths: { type: 'array', items: { type: 'number' }, description: 'optional: one width per column, figure px (default 40)' },
        rowHeights: { type: 'array', items: { type: ['number', 'null'] }, description: 'optional: one height per row, figure px, null = automatic' },
        cells: {
          type: 'array',
          description: 'the text cells',
          items: {
            type: 'object',
            properties: {
              row: POS,
              col: POS,
              text: { type: 'string' },
              runs: {
                type: 'array',
                description: 'instead of text: parts with their own style, joined in order',
                items: {
                  type: 'object',
                  properties: { text: { type: 'string' }, bold: { type: 'boolean' }, italic: { type: 'boolean' }, sub: { type: 'boolean' }, super: { type: 'boolean' }, colour: { type: 'string', description: '#rrggbb' } },
                  required: ['text'],
                  additionalProperties: false
                }
              },
              align: { type: 'string', enum: ['left', 'center', 'right'] },
              rotation: { type: 'number', description: 'degrees, -180 to 180 (e.g. -45 for slanted lane labels)' },
              symbol: { type: 'string', enum: [...FIGURE_SYMBOL_IDS], description: 'written before the text' }
            },
            required: ['row', 'col'],
            additionalProperties: false
          }
        },
        merges: {
          type: 'array',
          items: { type: 'object', properties: { row: POS, col: POS, rowSpan: POS, colSpan: POS }, required: ['row', 'col', 'rowSpan', 'colSpan'], additionalProperties: false }
        },
        borders: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              row: POS,
              col: POS,
              edges: { description: 'a list of top, right, bottom, left, or "all"' },
              bracket: { type: 'number', description: `optional bracket ticks at the line ends, px, -${FIGURE_BRACKET_MAX} to ${FIGURE_BRACKET_MAX}, not 0` }
            },
            required: ['row', 'col', 'edges'],
            additionalProperties: false
          }
        },
        panels: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              row: POS,
              col: POS,
              rowSpan: POS,
              colSpan: POS,
              cropName: { type: 'string' },
              protein: { type: 'string' },
              source: { type: 'object', description: '{cropId} of an existing crop, or {imageId, rect: {x, y, width, height}} in that image\'s pixels' }
            },
            required: ['row', 'col', 'cropName', 'source'],
            additionalProperties: false
          }
        },
        sampleKey: {
          type: 'array',
          description: 'optional: what short lane codes mean; placed below the figure as Code / Description rows',
          items: { type: 'object', properties: { code: { type: 'string' }, description: { type: 'string' } }, required: ['code', 'description'], additionalProperties: false }
        },
        reason: { type: 'string', description: `one short sentence the user reads (at most ${SUGGEST_REASON_MAX} characters)` }
      },
      required: ['name', 'imageId', 'rows', 'cols', 'cells', 'panels', 'reason'],
      additionalProperties: false
    }
  }
]

// what the check needs, from the read-only handle (live as the read tools see it)
export function proposalLookup(lib: OpenLibrary, index: LibraryIndex): ProposalLookup {
  const size = lib.db.prepare('SELECT pixel_width AS w, pixel_height AS h FROM images WHERE id = ?')
  return {
    image(id) {
      const t = resolveTarget(lib.db, index, id)
      if (!t || t.kind !== 'image') return null
      const s = size.get(id) as { w: number; h: number } | undefined
      return s ? { width: s.w, height: s.h, inImageSet: t.inImageSet } : null
    },
    crop(id) {
      if (index.rows.has(id)) return null
      const t = resolveTarget(lib.db, index, id)
      return t && t.kind === 'crop' ? { locked: isLockedTarget(lib.db, t) } : null
    }
  }
}

export function suggestFigure(lib: OpenLibrary, args: Args, userData: string): Body {
  const index = new LibraryIndex(lib.db)
  const checked = checkNewFigureProposal(args, proposalLookup(lib, index))
  if (checked.problems.length > 0 || !checked.proposal) {
    const shown = checked.problems.slice(0, 5).join(' ')
    throw new Refusal('bad-suggestion', `Nothing was stored. ${shown}${checked.problems.length > 5 ? ` (and ${checked.problems.length - 5} more)` : ''}`)
  }
  const proposal = checked.proposal
  const hash = (lib.db.prepare('SELECT content_hash AS h FROM images WHERE id = ?').get(proposal.imageId) as { h: string }).h
  const added: StoredFigureSuggestion = { id: randomUUID(), kind: NEW_FIGURE_SUGGESTION_KIND, targetId: proposal.imageId, targetKind: 'image', value: proposal, reason: checked.reason, current: hash, createdAt: new Date().toISOString() }
  const sameSlot = (w: StoredFigureSuggestion): boolean => w.targetId === added.targetId && w.value.name.toLocaleLowerCase() === proposal.name.toLocaleLowerCase()
  const merged = updateSuggestions(userData, lib.root, (waiting) => {
    const next = [...waiting.filter((w) => !(isFigureSuggestion(w) && sameSlot(w))), added]
    if (next.length > SUGGEST_MAX_WAITING) {
      throw new Refusal('too-many-waiting', `At most ${SUGGEST_MAX_WAITING} suggestions can wait for one library; ${waiting.length} are waiting. Ask the user to accept or reject some in BlotStudio first. Nothing was stored.`)
    }
    return { next, result: next }
  })
  return {
    message: MSG_SUGGEST_WAITING(merged.length),
    stored: 1,
    waiting: merged.length,
    figure: { name: proposal.name, rows: proposal.rows, cols: proposal.cols, panels: proposal.panels.length, cells: proposal.cells.length },
    note: 'The user accepts or rejects it in BlotStudio. Tell them to check every label: AI can misread text.'
  }
}
