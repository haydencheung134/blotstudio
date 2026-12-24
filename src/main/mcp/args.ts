// Prompt 229 / 230 (spec 10D AI-11) - the tool types and argument checks every tool module shares (moved from tools.ts so the retrieval tools need no cycle).
import type { AiAllow } from '../../shared/appSettingsTypes'
import { Refusal } from './messages'

export interface ToolDefinition {
  name: string
  description: string
  inputSchema: { type: 'object'; properties: Record<string, unknown>; required?: string[]; additionalProperties?: boolean }
}

export interface ToolEnv {
  appVersion: string
  // Prompt 232 (AI-16): the picture permissions read for THIS call (library_info lists them)
  allow?: AiAllow
  // Prompt 266 (SG-1): the `Suggest changes` tick read for THIS call (library_info lists it)
  suggest?: boolean
}

export type Args = Record<string, unknown>
export type Body = Record<string, unknown>

export function badArgs(message: string): Refusal {
  return new Refusal('bad-arguments', message)
}

export function optionalString(args: Args, key: string): string | null {
  const v = args[key]
  if (v === undefined || v === null || v === '') return null
  if (typeof v !== 'string' || v.length > 200) throw badArgs(`${key} must be a short text.`)
  return v
}

export function notFound(kind: string): Refusal {
  return new Refusal('not-found', `No live ${kind} with that id in this library (it may be in the Recycle Bin).`)
}
