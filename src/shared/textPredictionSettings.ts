// §3.7 / §8.3.10 (rev 209) — the app-level text-prediction settings. Pure (no Electron / React), so the main process can validate
// what it reads from settings.json, the renderer can use the very same defaults and rules, and the tests can pin them.
//
// `kinds` has one entry per text field that predicts: the five SuggestInput kinds (§8.3.10), the figure-cell kind (rev 209) and
// `tags` (the tag fields' own suggestions). `enabled` is the master switch: when it is off every kind is off WITHOUT losing the
// individual states, which come straight back when it is switched on again.

export const PREDICTION_KINDS = ['proteinName', 'entryName', 'figureTitle', 'imageSetTitle', 'channelTitle', 'cellText', 'tags'] as const
export type PredictionKind = (typeof PREDICTION_KINDS)[number]

export interface TextPredictionSettings {
  enabled: boolean
  kinds: Record<PredictionKind, boolean>
}

// The friendly names shown in the Settings window, in display order.
export const PREDICTION_KIND_LABELS: ReadonlyArray<{ kind: PredictionKind; label: string }> = [
  { kind: 'proteinName', label: 'Protein name' },
  { kind: 'entryName', label: 'Entry name' },
  { kind: 'figureTitle', label: 'Figure title' },
  { kind: 'imageSetTitle', label: 'Image set title' },
  { kind: 'channelTitle', label: 'Channel title' },
  { kind: 'cellText', label: 'Cell text' },
  { kind: 'tags', label: 'Tags' }
]

// A fresh object every time (callers keep and mutate copies; nothing shares one).
export function defaultTextPrediction(): TextPredictionSettings {
  return {
    enabled: true,
    kinds: { proteinName: true, entryName: true, figureTitle: true, imageSetTitle: true, channelTitle: true, cellText: true, tags: true }
  }
}

// A missing, partial or unreadable value means "on": every field that is not a real boolean falls back to true independently,
// so a hand-edited or truncated file can never switch prediction off by accident (and never throws).
export function normalizeTextPrediction(value: unknown): TextPredictionSettings {
  const result = defaultTextPrediction()
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return result
  const record = value as Record<string, unknown>
  if (typeof record.enabled === 'boolean') result.enabled = record.enabled
  const kinds = record.kinds
  if (typeof kinds === 'object' && kinds !== null && !Array.isArray(kinds)) {
    for (const kind of PREDICTION_KINDS) {
      const stored = (kinds as Record<string, unknown>)[kind]
      if (typeof stored === 'boolean') result.kinds[kind] = stored
    }
  }
  return result
}

// The one rule: a kind predicts only when the master switch AND its own checkbox are on.
export function isKindEnabled(settings: TextPredictionSettings, kind: PredictionKind): boolean {
  return settings.enabled && settings.kinds[kind]
}
