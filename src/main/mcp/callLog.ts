// Prompt 229 (spec 10D AI-9) - the local call log `mcp-log.txt` in the app's user-data folder: one tab-separated line per tool call
// (UTC time, tool, ok / error code, result size in bytes, library name). Never the arguments' text, never the result's contents. At 1 MB the file
// becomes `mcp-log.txt.1` (one old file kept). Not in the library, never sent anywhere. A log that cannot be written never stops a call.
import fs from 'node:fs'
import path from 'node:path'

export const CALL_LOG_FILE = 'mcp-log.txt'
export const CALL_LOG_MAX_BYTES = 1024 * 1024

export interface CallLogEntry {
  tool: string
  outcome: string // 'ok' or the refusal code
  resultBytes: number
  libraryName: string | null
}

const clean = (s: string): string => s.replace(/[\t\r\n]+/g, ' ')

export function appendCallLog(userData: string, entry: CallLogEntry, now: Date = new Date()): void {
  try {
    if (!fs.statSync(userData).isDirectory()) return // the app's own folder: never created by the server
    const file = path.join(userData, CALL_LOG_FILE)
    try {
      if (fs.statSync(file).size >= CALL_LOG_MAX_BYTES) fs.renameSync(file, `${file}.1`)
    } catch {
      // no log yet
    }
    const tool = /^[a-z_]{1,40}$/.test(entry.tool) ? entry.tool : 'unknown_tool' // a tool name sent by the client is argument text: logged only when it is ours
    fs.appendFileSync(file, `${now.toISOString()}\t${tool}\t${clean(entry.outcome)}\t${entry.resultBytes}\t${clean(entry.libraryName ?? '-')}\n`, 'utf8')
  } catch {
    // AI-9: the log never stops a call
  }
}
