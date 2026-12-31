// §10A.1 - the content hash that keys a figure's Gallery renditions. It covers everything that changes the figure's PUBLISHED look (the panel's
// layout, rows, cells, groups, shapes, resolved chart data, and the crop sources it draws) and nothing else: notes, tags, the dates, the
// open/selection/zoom state of the editor never reach it, so merely looking at or annotating a figure does not re-render it.
// Pure: a stable canonical JSON string run through two seeded 53-bit hashes (106 bits, hex) - fast, deterministic, collision-safe for a library.

function cyrb53(text: string, seed: number): number {
  let h1 = 0xdeadbeef ^ seed
  let h2 = 0x41c6ce57 ^ seed
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return 4294967296 * (2097151 & h2) + (h1 >>> 0)
}

// JSON with object keys sorted, so the same data always gives the same string whatever order a query returned its columns in.
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return `[${value.map((v) => stableStringify(v)).join(',')}]`
  const record = value as Record<string, unknown>
  return `{${Object.keys(record)
    .sort()
    .filter((k) => record[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${stableStringify(record[k])}`)
    .join(',')}}`
}

export function hashString(text: string): string {
  return cyrb53(text, 1).toString(16).padStart(14, '0') + cyrb53(text, 2).toString(16).padStart(14, '0')
}

// Panel columns that do NOT change how the figure looks.
const NON_VISUAL_PANEL_KEYS = ['notes', 'export_preference'] as const

export interface FigureHashInput {
  panel: Record<string, unknown>
  rows: unknown[]
  cells: unknown[]
  groups: unknown[]
  shapes: unknown[] // including any resolvedChart the shape carries
  // One opaque, deterministic string per crop source the figure draws (annotation geometry + the image's content hash and adjustments + its MW marks).
  sources: string[]
}

export function figureContentHash(input: FigureHashInput): string {
  const panel: Record<string, unknown> = { ...input.panel }
  for (const key of NON_VISUAL_PANEL_KEYS) delete panel[key]
  if (panel['mw_unit_position'] === null) delete panel['mw_unit_position'] // Prompt 335 (FU-5): a figure without a unit setting hashes as before schema v37
  return hashString(stableStringify({ panel, rows: input.rows, cells: input.cells, groups: input.groups, shapes: input.shapes, sources: [...input.sources].sort() }))
}
