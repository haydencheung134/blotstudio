// Spec Rev 338 FE-5 / AF-1 (wave 305) - the figure symbols: id -> the character written into the cell text. ONE table for the `Insert symbol ▾` menu (FE-5) and the
// AI conversion's `symbol` field (AF-1, suggest_figure). A symbol is plain text in the cell, so colour, size and alignment follow the cell text and exports are exact.
export const FIGURE_SYMBOLS = [
  { id: 'pointer-right', char: '▶' },
  { id: 'pointer-left', char: '◀' },
  { id: 'pointer-up', char: '▲' },
  { id: 'pointer-down', char: '▼' },
  { id: 'pointer-right-open', char: '▷' },
  { id: 'pointer-left-open', char: '◁' },
  { id: 'pointer-up-open', char: '△' },
  { id: 'pointer-down-open', char: '▽' },
  { id: 'asterisk', char: '*' },
  { id: 'double-asterisk', char: '**' },
  { id: 'hash', char: '#' },
  { id: 'dagger', char: '†' },
  { id: 'dot', char: '●' },
  { id: 'circle', char: '○' },
  { id: 'star', char: '★' }
] as const

export type FigureSymbolId = (typeof FIGURE_SYMBOLS)[number]['id']

export const FIGURE_SYMBOL_IDS: readonly FigureSymbolId[] = FIGURE_SYMBOLS.map((s) => s.id)

export function figureSymbolChar(id: string): string | null {
  return FIGURE_SYMBOLS.find((s) => s.id === id)?.char ?? null
}
