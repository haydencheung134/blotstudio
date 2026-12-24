// §8.6B / §8.7 (Prompt 143, CH-1 / CH-2): the PURE logic of "which channels does a display edit reach". The target is ONE explicit state - the set of selected channel ids, where
// the EMPTY set means `All` - changed ONLY by the `Editing:` chips and the channel cards (never by a click inside the panel, a drag, a menu, or Escape), reset to `All` when the
// open image changes. An edit writes only the field(s) that changed (`patchFromPartial`); when the targeted channels disagree on a field the panel marks it `mixed`.
import type { DisplayParams } from './displayModel'

export type TargetIds = Set<string>
export const TARGET_ALL: ReadonlySet<string> = new Set<string>()

export interface TargetMember {
  id: string
  channel_slot: string | null
  channel_title: string | null
  display_min: number | null
  display_max: number | null
  display_gamma: number | null
  inverted: number
}

// A chip / card click: that channel alone (clicking the already-selected one keeps it - a click never toggles the target off; `All` is its own chip).
export function selectOnly(_current: TargetIds, id: string): TargetIds {
  return new Set([id])
}
// Ctrl / Cmd / Shift click: add or remove that channel; removing the last one returns to `All`.
export function toggleTarget(current: TargetIds, id: string): TargetIds {
  const next = new Set(current)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  return next
}
// The `All` chip.
export function selectAll(): TargetIds {
  return new Set<string>()
}
// The set's members changed (a channel was removed, the open set changed): drop ids that no longer exist; nothing left = `All`.
export function pruneTarget(current: TargetIds, memberIds: readonly string[]): TargetIds {
  const alive = new Set(memberIds)
  const next = [...current].filter((id) => alive.has(id))
  return next.length === current.size ? current : new Set(next)
}

// The channels an edit reaches, in slot order: the selected ones, or every real channel (a member with a slot) for `All`.
export function resolveTargets<T extends Pick<TargetMember, 'id' | 'channel_slot'>>(target: TargetIds, members: readonly T[]): T[] {
  const real = members.filter((m) => m.channel_slot !== null)
  const chosen = real.filter((m) => target.has(m.id))
  return chosen.length > 0 ? chosen : real
}
export function isAll(target: TargetIds, members: readonly Pick<TargetMember, 'id' | 'channel_slot'>[]): boolean {
  return !members.some((m) => m.channel_slot !== null && target.has(m.id))
}

export function chipLabel(member: Pick<TargetMember, 'channel_slot' | 'channel_title'>): string {
  const slot = member.channel_slot ?? 'Channel'
  return member.channel_title ? `${slot} ${member.channel_title}` : slot
}
// `All`, `C1 700`, or `C1 + C2` (several).
export function targetLabel(target: TargetIds, members: readonly TargetMember[]): string {
  if (isAll(target, members)) return 'All'
  const chosen = resolveTargets(target, members)
  return chosen.length === 1 ? chipLabel(chosen[0]) : chosen.map((m) => m.channel_slot ?? 'Channel').join(' + ')
}

// CH-2: the stored fields an edit touches. Min / Max together only when BOTH were part of the edit (a handle drag of one handle changes one; Auto / Brightness-Contrast change both).
export function patchFromPartial(partial: Partial<DisplayParams>): { display_min?: number; display_max?: number; display_gamma?: number; inverted?: 0 | 1 } {
  const patch: { display_min?: number; display_max?: number; display_gamma?: number; inverted?: 0 | 1 } = {}
  if (partial.min !== undefined) patch.display_min = partial.min
  if (partial.max !== undefined) patch.display_max = partial.max
  if (partial.gamma !== undefined) patch.display_gamma = partial.gamma
  if (partial.inverted !== undefined) patch.inverted = partial.inverted ? 1 : 0
  return patch
}

export interface MixedFlags {
  min: boolean
  max: boolean
  gamma: boolean
  inverted: boolean
}
// The `mixed` marker rule: a field is mixed when the targeted channels do not all hold the same value (a null window counts as equal to another null; gamma at two decimals).
export function mixedFields(targets: readonly Pick<TargetMember, 'display_min' | 'display_max' | 'display_gamma' | 'inverted'>[]): MixedFlags {
  const differs = <T,>(read: (m: (typeof targets)[number]) => T): boolean => targets.some((m) => read(m) !== read(targets[0]))
  if (targets.length < 2) return { min: false, max: false, gamma: false, inverted: false }
  return {
    min: differs((m) => m.display_min),
    max: differs((m) => m.display_max),
    gamma: differs((m) => Math.round((m.display_gamma ?? 1) * 100)),
    inverted: differs((m) => (m.inverted === 1 ? 1 : 0))
  }
}
