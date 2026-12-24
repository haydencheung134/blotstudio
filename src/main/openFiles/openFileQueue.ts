// Prompt 175 (spec Rev 277 FA-3) - files handed to BlotStudio by Windows. Electron-free so the verify scripts can drive it.
// A launch's command line is `<exe> [switches] <file> ...` (`<electron> <app path> ...` when not packaged). Switches (`-x`, `--x`) are dropped, relative paths
// are resolved against the launching process's working folder, and only existing files of a type the installer registers are kept. The first launch's files
// and every later launch's (`second-instance`) go into ONE queue; the renderer takes them when a library is open and asks once (shared/openFilesQuestion.ts).
import path from 'node:path'
import { isRegisteredExtension } from '../../shared/fileAssociations'

export interface CommandLineOptions {
  workingDirectory: string
  skip: number // leading arguments that are the program (1 packaged; 2 when run as `electron <app path>`)
  isFile: (p: string) => boolean
}

export function filesFromCommandLine(argv: readonly string[], options: CommandLineOptions): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const arg of argv.slice(options.skip)) {
    if (arg.length === 0 || arg.startsWith('-') || /^blotstudio:/i.test(arg)) continue // Prompt 307: a `blotstudio://show` link is not a file
    const full = path.resolve(options.workingDirectory, arg)
    if (!isRegisteredExtension(path.extname(full)) || !options.isFile(full)) continue
    const key = full.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(full)
  }
  return out
}

// What a second instance sends the running one (Electron's `additionalData`): its own, already parsed files, so the running app never re-parses an argv
// Chromium may have rewritten. A malformed value is no files.
export interface OpenFilesHandoff {
  files: string[]
  links?: string[] // Prompt 307 (FP-3): the `blotstudio://show` links of the second launch's command line
}
export function filesOfHandoff(data: unknown): string[] | null {
  if (data === null || typeof data !== 'object' || !Array.isArray((data as { files?: unknown }).files)) return null
  return ((data as { files: unknown[] }).files).filter((f): f is string => typeof f === 'string' && path.isAbsolute(f))
}

// Prompt 307 (FP-3): the links a second instance sent; null when it sent none (an older version: the argv is read instead)
export function linksOfHandoff(data: unknown): string[] | null {
  if (data === null || typeof data !== 'object' || !Array.isArray((data as { links?: unknown }).links)) return null
  return ((data as { links: unknown[] }).links).filter((l): l is string => typeof l === 'string' && /^blotstudio:/i.test(l)).slice(0, 10)
}

export class OpenFileQueue {
  private pending: string[] = []
  // true when something was added (the renderer is then told)
  push(files: readonly string[]): boolean {
    let added = false
    for (const f of files) {
      if (this.pending.some((p) => p.toLowerCase() === f.toLowerCase())) continue
      this.pending.push(f)
      added = true
    }
    return added
  }
  // the queue as it is, left in place (Prompt 181: saved while a tutorial holds it)
  peek(): string[] {
    return [...this.pending]
  }
  take(): string[] {
    const out = this.pending
    this.pending = []
    return out
  }
  get size(): number {
    return this.pending.length
  }
}
