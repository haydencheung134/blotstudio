// Prompt 258 (spec Rev 319 OC-5, OC-9) - the pause gate in front of every IPC handler that needs the library. While the library is released (paused), a call does
// not run: it waits for the re-take, so nothing reads or writes the library while paused and the renderer's views simply keep what they show. Calls in progress
// are counted: the release starts only when none is running (a write in progress is never cut). After a re-take that found project.sqlite changed on another
// computer, the WRITE calls that waited are refused (the renderer loads every view again before any edit); the reads go on. No Electron here (the DB test uses it).
export const PAUSE_EXEMPT_PREFIXES = ['library:', 'theme:', 'autoRelease:'] // the library chooser, the re-take itself, the window colours: never the library's data
export const RELOAD_REFUSED_MESSAGE = 'The library was changed on another computer and is being reloaded. Nothing was saved; please do it again.'

let closed = false
let inFlight = 0
let waiters: Array<(refuseWrites: boolean) => void> = []

export function isPauseExempt(channel: string): boolean {
  return PAUSE_EXEMPT_PREFIXES.some((p) => channel.startsWith(p))
}

export function inFlightCalls(): number {
  return inFlight
}

export function isGateClosed(): boolean {
  return closed
}

export function waitingCalls(): number {
  return waiters.length
}

// called in the same turn as the release decision (no call can start in between)
export function closeGate(): void {
  closed = true
}

// the re-take: the waiting calls run (`refuseWrites`: the write calls among them are refused instead)
export function openGate(refuseWrites = false): void {
  closed = false
  const w = waiters
  waiters = []
  for (const resolve of w) resolve(refuseWrites)
}

// wraps one handler; `isWrite` = the channel writes user data (the view-only list of writes)
export function gateHandler<A extends unknown[], R>(isWrite: boolean, listener: (...args: A) => R | Promise<R>): (...args: A) => Promise<R> {
  return async (...args: A): Promise<R> => {
    while (closed) {
      const refuse = await new Promise<boolean>((resolve) => waiters.push(resolve))
      if (refuse && isWrite) throw new Error(RELOAD_REFUSED_MESSAGE)
    }
    inFlight++
    try {
      return await listener(...args)
    } finally {
      inFlight--
    }
  }
}
