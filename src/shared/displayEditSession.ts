// DP-10 (Prompt 150) - the display edit session: the ONE controller behind every display edit (a lone image and the Channels strip use it through thin hooks; the verify scripts drive
// the same code with a fake clock and a real database). No React, no DOM, no timers of its own: the scheduler is injected.
//   begin(scope)               a held drag opens: the numbers live in memory, NOTHING is written
//   edit(scope, patch)         a frame of that drag; outside a gesture it is a key / stepper / typed edit, coalesced by a quiet period into one step
//   edit(scope, patch, true)   Auto / Invert / Reset: an immediate single step (whatever was pending is written first, as its own step)
//   end(cancel)                release / capture lost / blur / unmount (cancel = Escape: restore the start, write nothing); ONE write, and none if nothing changed
//   flush()                    write everything pending now (before Undo / Redo, on unmount, when the open image changes)
import { gestureReduce, IDLE_GESTURE, KEY_QUIET_MS, type GestureState } from './displayGesture'

export interface SessionHooks<S, P> {
  snapshot(scope: readonly string[]): S // the numbers of the scope as they are now
  changed(start: S, patch: P): P | null // the fields of the patch that differ from the start (null = nothing to write)
  applyLive(scope: readonly string[], patch: P): void // update the in-memory numbers (the picture follows)
  restoreLive(scope: readonly string[], start: S): void
  write(scope: readonly string[], patch: P): void // the ONE history step
  setGesturing(open: boolean): void
}
export interface Scheduler {
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((v, i) => v === b[i])

export class DisplayEditSession<S, P extends object> {
  private gesture: { scope: string[]; start: S; patch: P; state: GestureState } | null = null
  private quiet: { scope: string[]; start: S; patch: P; timer: unknown } | null = null

  constructor(
    private hooks: SessionHooks<S, P>,
    private scheduler: Scheduler,
    private quietMs: number = KEY_QUIET_MS
  ) {}

  get gestureOpen(): boolean {
    return this.gesture !== null
  }
  get hasPending(): boolean {
    return this.gesture !== null || this.quiet !== null
  }

  begin(scope: readonly string[]): void {
    if (scope.length === 0) return
    if (this.gesture) return // a repeated press is the same gesture
    this.flush()
    const ids = [...scope]
    this.gesture = { scope: ids, start: this.hooks.snapshot(ids), patch: {} as P, state: gestureReduce(IDLE_GESTURE, { type: 'begin', start: {} }).state }
    this.hooks.setGesturing(true)
  }

  edit(scope: readonly string[], patch: P, immediate: boolean = false): void {
    if (scope.length === 0) return
    const g = this.gesture
    if (g && same(g.scope, scope)) {
      g.patch = { ...g.patch, ...patch }
      this.hooks.applyLive(scope, patch)
      return
    }
    if (immediate) {
      this.flush()
      this.hooks.applyLive(scope, patch)
      this.hooks.write(scope, patch)
      return
    }
    if (this.quiet && !same(this.quiet.scope, scope)) this.flushQuiet()
    const q = this.quiet
    const start = q ? q.start : this.hooks.snapshot(scope)
    if (q) this.scheduler.clearTimeout(q.timer)
    this.hooks.applyLive(scope, patch)
    const ids = [...scope]
    this.quiet = { scope: ids, start, patch: { ...(q?.patch ?? ({} as P)), ...patch }, timer: this.scheduler.setTimeout(() => this.flushQuiet(), this.quietMs) }
  }

  end(cancel: boolean = false): void {
    const g = this.gesture
    if (!g) return
    this.gesture = null
    this.hooks.setGesturing(false)
    if (cancel) {
      this.hooks.restoreLive(g.scope, g.start)
      return
    }
    const commit = this.hooks.changed(g.start, g.patch)
    if (commit) this.hooks.write(g.scope, commit)
  }

  flushQuiet(): void {
    const q = this.quiet
    if (!q) return
    this.scheduler.clearTimeout(q.timer)
    this.quiet = null
    const commit = this.hooks.changed(q.start, q.patch)
    if (commit) this.hooks.write(q.scope, commit)
  }

  flush(): void {
    this.end(false)
    this.flushQuiet()
  }

  // forget everything pending WITHOUT writing (the open image changed; its pending numbers were flushed first)
  drop(): void {
    if (this.quiet) this.scheduler.clearTimeout(this.quiet.timer)
    this.quiet = null
    if (this.gesture) this.hooks.setGesturing(false)
    this.gesture = null
  }
}
