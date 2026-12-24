// Prompt 231 (AI-9) - Settings > AI assistants > Show log: the last lines of mcp-log.txt (written by the server), newest first. Read only; a missing file is an empty list.
import fs from 'node:fs'
import path from 'node:path'
import type { AiLogLine } from '../../shared/aiAssistantTypes'

export const LOG_LINES_SHOWN = 200

export function readCallLog(userData: string): AiLogLine[] {
  let text: string
  try {
    text = fs.readFileSync(path.join(userData, 'mcp-log.txt'), 'utf8')
  } catch {
    return []
  }
  return text
    .split('\n')
    .filter((l) => l.trim() !== '')
    .slice(-LOG_LINES_SHOWN)
    .reverse()
    .map((line) => {
      const [time = '', tool = '', outcome = '', bytes = '0', library = ''] = line.split('\t')
      return { time, tool, outcome, bytes: Number(bytes) || 0, library }
    })
}
