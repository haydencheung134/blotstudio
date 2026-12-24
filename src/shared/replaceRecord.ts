// Prompt 162 (spec 8.3.4.2, rev 261 RI-2 / RI-4) - the PURE parts of the replacement record and of Replace image's scope: the refusal words, which ONE image a
// set's channel target names, the muted note under `Replace image` and its tooltip, and the calendar date of a record (shared with the passport legend).
import { resolveTargets } from './channelTarget'
import type { ImageReplacementRecord } from './replaceImageTypes'

export const REPLACE_ONE_CHANNEL = 'Select one channel to replace'
export const REPLACE_REIMPORT_SCAN = 'Re-import the scan to change this image'
// RI-6 (Prompt 164): the NEW file is claimed by a registered instrument format
export const REPLACE_IMPORT_INSTEAD = 'Import this scan instead of using it as a replacement'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// `replaced_at` is stored in UTC; the note and the legend show the calendar date on THIS computer's clock ("6 Dec 2026"). null for an unreadable value.
export function replacementDateText(iso: string): string | null {
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return null
  const d = new Date(t)
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`
}

// RI-4: the image a Replace acts on. A lone image is itself; in an open set it is the ONE channel the target resolves to (the `Editing:` chips; `All` = every
// channel), otherwise nothing, with the reason.
export function replaceTargetOf(
  open: { kind: 'image'; imageId: string } | { kind: 'set'; target: ReadonlySet<string>; members: ReadonlyArray<{ id: string; channel_slot: string | null }> }
): { imageId: string; refusal: null } | { imageId: null; refusal: string } {
  if (open.kind === 'image') return { imageId: open.imageId, refusal: null }
  const targets = resolveTargets(new Set(open.target), open.members)
  return targets.length === 1 ? { imageId: targets[0].id, refusal: null } : { imageId: null, refusal: REPLACE_ONE_CHANNEL }
}

// RI-2: the muted line for the LATEST record (records are oldest first). null when there are none.
export function replacementNoteText(records: readonly ImageReplacementRecord[]): string | null {
  const latest = records[records.length - 1]
  if (!latest) return null
  const date = replacementDateText(latest.replacedAt) ?? latest.replacedAt
  return `File replaced ${date} (was ${latest.oldFileName ?? 'an unnamed file'})`
}

const short = (hash: string | null): string => (hash ? hash.slice(0, 12) : '?')

// RI-2: the tooltip - every record, newest first: date, old -> new name, the first 12 hex of each hash, positions kept / scaled (+ how many were clamped).
export function replacementTooltipText(records: readonly ImageReplacementRecord[]): string {
  return [...records]
    .reverse()
    .map((r) => {
      const date = replacementDateText(r.replacedAt) ?? r.replacedAt
      const clamped = r.clampedCount > 0 ? `, ${r.clampedCount} clamped` : ''
      return `${date}: ${r.oldFileName ?? '?'} -> ${r.newFileName ?? '?'} (${short(r.oldSha256)} -> ${short(r.newSha256)}); positions ${r.positions}${clamped}`
    })
    .join('\n')
}
