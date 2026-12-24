// Prompt 198 (spec Rev 297 TU-7) - watches one step's `done` rule. A baseline is read when the step starts (the database part from the main process, plus
// the renderer's own counters); then every TUTORIAL_PROGRESS_EVERY_MS the snapshot is compared with it by progressDone (shared/tutorialProgress.ts). Only a result
// that is NEW since the baseline counts, so a step chosen again (or a step gone back to) never jumps forward on an old result.
import { useEffect, useRef } from 'react'
import { progressDone, TUTORIAL_PROGRESS_EVERY_MS, type TutorialDone, type TutorialProgress } from '../../../../shared/tutorialProgress'
import { tutorialResultCounts } from '../../state/tutorial'

// what the app holds now: the database part (one read in main) plus the renderer's counters; null when no tutorial runs
export async function readTutorialProgress(): Promise<TutorialProgress | null> {
  const db = await window.api.tutorial.progress()
  if (!db) return null
  return { ...db, ...tutorialResultCounts() }
}

// `done` undefined = nothing to watch (the step moves on by hand only). `startKey` changes when the step is started again, so the baseline is taken again.
export function useTutorialStepDone(done: TutorialDone | undefined, startKey: string, watching: boolean, onDone: () => void): void {
  const onDoneRef = useRef(onDone)
  useEffect(() => {
    onDoneRef.current = onDone
  })
  useEffect(() => {
    if (!done || !watching) return
    let live = true
    let baseline: TutorialProgress | null = null
    let busy = false
    let timer = 0
    const check = async (): Promise<void> => {
      if (busy) return
      busy = true
      try {
        const now = await readTutorialProgress()
        if (!live || !now) return
        if (baseline === null) {
          baseline = now
          return
        }
        if (progressDone(done, baseline, now)) {
          live = false
          window.clearInterval(timer)
          onDoneRef.current()
        }
      } catch {
        // a failed read is simply tried again at the next tick
      } finally {
        busy = false
      }
    }
    void check() // the baseline
    timer = window.setInterval(() => void check(), TUTORIAL_PROGRESS_EVERY_MS)
    return () => {
      live = false
      window.clearInterval(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the rule object is read once per start; a new start is a new startKey
  }, [startKey, watching])
}
