// §10A.5 - one long-running Gallery job at a time (copy / save of several figures): a tiny observable with progress and cancel.
export interface JobState {
  label: string
  done: number
  total: number
  cancelled: boolean
}

let current: JobState | null = null // mutable, owned by the running job
let snapshot: JobState | null = null // what subscribers read (a new object per change, so React sees it)
const listeners = new Set<() => void>()

function publish(): void {
  snapshot = current ? { ...current } : null
  listeners.forEach((l) => l())
}

export function subscribeJob(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export function getJob(): JobState | null {
  return snapshot
}

export interface JobHandle {
  isCancelled: () => boolean
  tick: () => void
  finish: () => void
  setLabel: (label: string) => void // Prompt 166: a job whose work is mostly main-side shows its current phase
}

// Returns null when another job is already running (the caller tells the user).
export function startJob(label: string, total: number): JobHandle | null {
  if (current) return null
  const job: JobState = { label, done: 0, total, cancelled: false }
  current = job
  publish()
  return {
    isCancelled: () => job.cancelled,
    tick: () => {
      if (current === job) {
        job.done += 1
        publish()
      }
    },
    finish: () => {
      if (current === job) {
        current = null
        publish()
      }
    },
    setLabel: (label: string) => {
      if (current === job && job.label !== label) {
        job.label = label
        publish()
      }
    }
  }
}

export function cancelJob(): void {
  if (current) {
    current.cancelled = true
    publish()
  }
}
