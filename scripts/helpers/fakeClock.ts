// A fake scheduler for the display edit session tests: time only moves when `advance` is called.
import type { Scheduler } from '../../src/shared/displayEditSession'

export class FakeClock implements Scheduler {
  now = 0
  private timers: Array<{ at: number; fn: () => void; id: number }> = []
  private n = 0
  setTimeout(fn: () => void, ms: number): unknown {
    const id = ++this.n
    this.timers.push({ at: this.now + ms, fn, id })
    return id
  }
  clearTimeout(handle: unknown): void {
    this.timers = this.timers.filter((t) => t.id !== handle)
  }
  advance(ms: number): void {
    const target = this.now + ms
    for (;;) {
      const next = this.timers.filter((t) => t.at <= target).sort((a, b) => a.at - b.at)[0]
      if (!next) break
      this.timers = this.timers.filter((t) => t !== next)
      this.now = next.at
      next.fn()
    }
    this.now = target
  }
}
