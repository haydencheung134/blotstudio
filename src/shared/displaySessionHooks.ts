// DP-10 (Prompt 150) - the two sets of callbacks the display edit session runs through: a lone image (its four numbers) and the Channels strip (the targeted members' fields). They hold
// the rules - what "changed" means, what a write carries, what Escape restores - and are shared by the React hooks and the verify scripts, which drive them with a real database.
import type { SessionHooks } from './displayEditSession'
import type { DisplayParams } from './displayModel'

// ---- a lone image
export interface LoneImageIo {
  getLive: () => DisplayParams | null
  setLive: (next: DisplayParams) => void
  // the ONE history step: `{ min, max, gamma }` for Auto, the four numbers for everything else
  write: (imageId: string, update: { min: number; max: number; gamma: number; inverted?: boolean }) => void
  setGesturing: (open: boolean) => void
}
export function loneImageHooks(io: LoneImageIo): SessionHooks<DisplayParams, Partial<DisplayParams>> {
  return {
    snapshot: () => ({ ...(io.getLive() as DisplayParams) }),
    changed: (start, patch) => {
      const out: Partial<DisplayParams> = {}
      let any = false
      for (const key of Object.keys(patch) as Array<keyof DisplayParams>) {
        if (patch[key] !== start[key]) {
          ;(out as Record<string, unknown>)[key] = patch[key]
          any = true
        }
      }
      return any ? out : null
    },
    applyLive: (_scope, patch) => {
      const live = io.getLive()
      if (live) io.setLive({ ...live, ...patch })
    },
    restoreLive: (_scope, start) => io.setLive({ ...start }),
    write: (scope, patch) => {
      const live = io.getLive()
      if (!live) return
      // Auto sets gamma 1 and Min / Max only (it never touches Invert); every other write carries the four numbers as they are now
      const auto = 'min' in patch && 'max' in patch && 'gamma' in patch && !('inverted' in patch)
      io.write(scope[0], auto ? { min: live.min, max: live.max, gamma: live.gamma } : { min: live.min, max: live.max, gamma: live.gamma, inverted: live.inverted })
    },
    setGesturing: io.setGesturing
  }
}

// ---- the Channels strip
export interface AdjustmentPatch {
  display_gamma?: number
  inverted?: 0 | 1
  display_min?: number | null
  display_max?: number | null
}
export interface MemberAdjustments extends AdjustmentPatch {
  id: string
}
const ADJUSTMENT_FIELDS = ['display_min', 'display_max', 'display_gamma', 'inverted'] as const
// the fields of the patch that differ from the start on at least one targeted channel (null = nothing to write)
export function changedAdjustments(start: Record<string, AdjustmentPatch>, patch: AdjustmentPatch): AdjustmentPatch | null {
  const out: AdjustmentPatch = {}
  let any = false
  for (const field of ADJUSTMENT_FIELDS) {
    const value = patch[field]
    if (value === undefined) continue
    if (Object.values(start).some((row) => row[field] !== value)) {
      ;(out as Record<string, unknown>)[field] = value
      any = true
    }
  }
  return any ? out : null
}
export interface ChannelIo {
  getMembers: () => MemberAdjustments[]
  patchMembers: (ids: readonly string[], patch: AdjustmentPatch) => void
  write: (ids: readonly string[], patch: AdjustmentPatch) => void
  setGesturing: (open: boolean) => void
}
export function channelHooks(io: ChannelIo): SessionHooks<Record<string, AdjustmentPatch>, AdjustmentPatch> {
  return {
    snapshot: (ids) => {
      const out: Record<string, AdjustmentPatch> = {}
      for (const row of io.getMembers())
        if (ids.includes(row.id)) out[row.id] = { display_min: row.display_min, display_max: row.display_max, display_gamma: row.display_gamma, inverted: row.inverted }
      return out
    },
    changed: changedAdjustments,
    applyLive: (ids, patch) => io.patchMembers(ids, patch),
    restoreLive: (ids, start) => {
      for (const id of ids) io.patchMembers([id], start[id] ?? {})
    },
    write: (ids, patch) => io.write(ids, patch),
    setGesturing: io.setGesturing
  }
}
