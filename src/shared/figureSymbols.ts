// Spec Rev 338 FE-5 / AF-1 (Prompts 309 and 306, one table): the figure symbols of the Shapes tab's `Symbols` group (Prompt 324, SY-2; was `Insert symbol ▾`) and of the AI conversion's `symbol` field (suggest_figure). Ids and characters are fixed by the
// contract; a symbol is inserted as ordinary cell TEXT, so its colour, size and alignment follow the cell text and every export draws it as text.
// The figure fonts (Arial, Times New Roman, ...) lack some of these glyphs (the open pointers, the left / right filled pointers, the star); Chromium draws
// those from the system symbol font (Segoe UI Symbol on Windows) on screen, in the PNG and in the PDF (which embeds that font), and an SVG viewer falls back
// the same way.

export type FigureSymbolId =
  | 'pointer-right'
  | 'pointer-left'
  | 'pointer-up'
  | 'pointer-down'
  | 'pointer-right-open'
  | 'pointer-left-open'
  | 'pointer-up-open'
  | 'pointer-down-open'
  | 'asterisk'
  | 'double-asterisk'
  | 'hash'
  | 'dagger'
  | 'dot'
  | 'circle'
  | 'star'

export interface FigureSymbol {
  id: FigureSymbolId
  char: string
  label: string // the menu entry's accessible name / tooltip (sentence case)
}

export const FIGURE_SYMBOLS: readonly FigureSymbol[] = [
  { id: 'pointer-right', char: '▶', label: 'Pointer right' },
  { id: 'pointer-left', char: '◀', label: 'Pointer left' },
  { id: 'pointer-up', char: '▲', label: 'Pointer up' },
  { id: 'pointer-down', char: '▼', label: 'Pointer down' },
  { id: 'pointer-right-open', char: '▷', label: 'Open pointer right' },
  { id: 'pointer-left-open', char: '◁', label: 'Open pointer left' },
  { id: 'pointer-up-open', char: '△', label: 'Open pointer up' },
  { id: 'pointer-down-open', char: '▽', label: 'Open pointer down' },
  { id: 'asterisk', char: '*', label: 'Asterisk' },
  { id: 'double-asterisk', char: '**', label: 'Double asterisk' },
  { id: 'hash', char: '#', label: 'Hash' },
  { id: 'dagger', char: '†', label: 'Dagger' },
  { id: 'dot', char: '●', label: 'Dot' },
  { id: 'circle', char: '○', label: 'Circle' },
  { id: 'star', char: '★', label: 'Star' }
]

export const FIGURE_SYMBOL_CHARS: Readonly<Record<FigureSymbolId, string>> = Object.fromEntries(FIGURE_SYMBOLS.map((s) => [s.id, s.char])) as Record<FigureSymbolId, string>

// Prompt 306 (AF-1, suggest_figure): the ids in menu order, for the tool schema enum and its error text.
export const FIGURE_SYMBOL_IDS: readonly FigureSymbolId[] = FIGURE_SYMBOLS.map((s) => s.id)

export function isFigureSymbolId(value: unknown): value is FigureSymbolId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(FIGURE_SYMBOL_CHARS, value)
}

// A known id gives its character; any other string (P306 validates untrusted AI input with it) gives null.
export function figureSymbolChar(id: FigureSymbolId): string
export function figureSymbolChar(id: string): string | null
export function figureSymbolChar(id: string): string | null {
  return isFigureSymbolId(id) ? FIGURE_SYMBOL_CHARS[id] : null
}

// Prompt 324 (SY-2): a symbol dragged from the Shapes tab's `Symbols` group carries its id under this type (and its character as text/plain, so a text field
// being edited takes it at the drop point by itself)
export const FIGURE_SYMBOL_DRAG_MIME_TYPE = 'application/x-blotstudio-figure-symbol'

export function figureSymbolById(id: string): FigureSymbol | null {
  return FIGURE_SYMBOLS.find((s) => s.id === id) ?? null
}

// The text after inserting `symbol` into `text` at the selection (replacing the selected part); the caret lands after the symbol.
export function insertSymbolText(text: string, selection: { start: number; end: number } | null, symbol: string): { value: string; caret: number } {
  const start = Math.max(0, Math.min(selection?.start ?? text.length, text.length))
  const end = Math.max(start, Math.min(selection?.end ?? start, text.length))
  return { value: text.slice(0, start) + symbol + text.slice(end), caret: start + symbol.length }
}
