// Prompt 200 (spec Rev 297 TU-13, TU-14) - the sample preparations a tour's step can need, so each step works on its own. Prompt 204 (TU-18): the writes live in
// tutorialPlan.ts (the planned results); this file keeps the `ensure` entry point the renderer calls, and refuses anything outside a tutorial sample.
import { ensurePlanned, type PlannedOutcome } from './tutorialPlan'
import type { TutorialEnsureKind, TutorialSession } from '../../shared/libraryTypes'

export type EnsureOutcome = { ok: true } | { ok: false; reason: string }

export function ensureTutorialSample(kind: TutorialEnsureKind, session: TutorialSession): EnsureOutcome {
  const outcome: PlannedOutcome = ensurePlanned(session, kind)
  return outcome.ok ? { ok: true } : { ok: false, reason: outcome.reason }
}
