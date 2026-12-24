// DP-10 (Prompt 150): a display edit that is waiting out its quiet period (keyboard burst, stepper click, typed number) or a drag that has not ended yet must reach the database
// BEFORE anything that reads history - above all Undo / Redo - runs, or the undo would act on the step before it and the pending numbers would land after it.
type Flusher = () => Promise<void> | void
const flushers = new Set<Flusher>()
export function registerPendingDisplayWrites(flush: Flusher): () => void {
  flushers.add(flush)
  return () => {
    flushers.delete(flush)
  }
}
export async function flushPendingDisplayWrites(): Promise<void> {
  for (const flush of [...flushers]) await flush()
}
