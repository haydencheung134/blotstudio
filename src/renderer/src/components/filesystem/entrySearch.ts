// Shared, presentation-agnostic entry-name search primitives. Tree search uses these against
// already loaded rows; crop search mirrors the same tiers in cropBrowserRepository's SQL.

export function normalizeQuery(raw: string): string {
  return raw.trim()
}

const WORD_START_DELIMITERS = new Set([' ', '\t', '-', '_', '.', '/', ',', '(', ')', '[', ']'])

export function matchTier(name: string, query: string): 0 | 1 | 2 | null {
  if (query.length === 0) return null
  const lowerName = name.toLowerCase()
  const lowerQuery = query.toLowerCase()
  const firstIndex = lowerName.indexOf(lowerQuery)
  if (firstIndex < 0) return null
  if (firstIndex === 0) return 0

  for (let index = firstIndex; index >= 0; index = lowerName.indexOf(lowerQuery, index + 1)) {
    if (WORD_START_DELIMITERS.has(lowerName[index - 1])) return 1
  }
  return 2
}

export function compareByRelevance<T>(
  a: T,
  b: T,
  tierOf: (item: T) => 0 | 1 | 2 | null,
  defaultCompare: (a: T, b: T) => number
): number {
  const aTier = tierOf(a) ?? Number.MAX_SAFE_INTEGER
  const bTier = tierOf(b) ?? Number.MAX_SAFE_INTEGER
  return aTier - bTier || defaultCompare(a, b)
}

export function firstMatchRange(name: string, query: string): [start: number, end: number] | null {
  if (query.length === 0) return null
  const start = name.toLowerCase().indexOf(query.toLowerCase())
  return start < 0 ? null : [start, start + query.length]
}
