// Prompt 229 (spec 10D) - the read-only BlotStudio MCP server: a SEPARATE process (AI-10), started by the AI app the user connects, never by BlotStudio.
// Launch (AI-13): the app's own executable with ELECTRON_RUN_AS_NODE=1 runs this script (out/main/mcp.js), because better-sqlite3 is built for Electron's Node:
//   ELECTRON_RUN_AS_NODE=1 BS_USER_DATA=<userData> "<install>\BlotStudio.exe" "<install>\resources\app.asar\out\main\mcp.js" [--library <folder>]
// It never imports `electron`, never makes a window, never takes the single-instance lock. Transport: stdio only (AI-3), no port, no socket.
// stdout carries ONLY MCP messages: every console method is sent to stderr before anything else runs (the AI-13 trap).
import fs from 'node:fs'
import path from 'node:path'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { appendCallLog } from './callLog'
import { withLibraryAsync, type ServerContext } from './gate'
import { Refusal } from './messages'
import { errorResult, okResult, pictureResult, resultBytes, type ToolResult } from './result'
import { checkPermissions, permissionsFor, PICTURE_TOOL_NAMES, runPictureTool } from './pictureTools'
import { runTool, TOOL_DEFINITIONS, TOOL_NAMES, type ToolEnv } from './tools'
import { suggestChanges, SUGGEST_TOOL_NAME } from './suggestTool'
import { suggestFigure, SUGGEST_FIGURE_TOOL_NAME } from './suggestFigureTool'
import { MSG_SUGGEST_OFF } from '../../shared/aiSuggestionTypes'
import { resolveUserDataDir } from './userData'

const toStderr = (...parts: unknown[]): void => {
  process.stderr.write(`${parts.map((p) => (p instanceof Error ? (p.stack ?? p.message) : String(p))).join(' ')}\n`)
}
console.log = toStderr
console.info = toStderr
console.debug = toStderr
console.warn = toStderr
console.error = toStderr

export function parseLibraryArg(argv: readonly string[]): string | null {
  const i = argv.indexOf('--library')
  if (i < 0) return null
  const value = argv[i + 1]
  return value && !value.startsWith('--') ? value : null
}

// the app's version from the package.json shipped beside out/ (inside app.asar when installed)
function readAppVersion(): string {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf8')) as { version?: unknown }
    return typeof pkg.version === 'string' ? pkg.version : 'unknown'
  } catch {
    return 'unknown'
  }
}

// Every call: unknown tool refused, then the gate (AI-2 switch; Prompt 232: the picture permissions the call needs, AI-16), then the tool, then ONE result
// builder (text, or text + pictures), then one call-log line. Any throw becomes an error result, never a crash.
export async function handleCall(ctx: ServerContext, env: ToolEnv, name: string, args: Record<string, unknown>): Promise<ToolResult> {
  let result: ToolResult
  let outcome = 'ok'
  let libraryName: string | null = null
  try {
    if (!TOOL_NAMES.includes(name)) throw new Refusal('unknown-tool', 'There is no such BlotStudio tool.')
    if (PICTURE_TOOL_NAMES.includes(name)) {
      const required = permissionsFor(name, args)
      const { value, libraryName: lib } = await withLibraryAsync(ctx, (settings) => checkPermissions(required, settings.allow), (open, settings) => runPictureTool(name, open, args, { userData: ctx.userData, allow: settings.allow }))
      libraryName = lib
      result = pictureResult(lib, value.body, value.pictures)
    } else if (name === SUGGEST_TOOL_NAME || name === SUGGEST_FIGURE_TOOL_NAME) {
      // Prompt 266 (SG-1, SG-6): the AI-2 switch first, then the `Suggest changes` tick; the library is opened read-only as for every tool, the suggestions go to the user-data folder
      const { value, libraryName: lib } = await withLibraryAsync(
        ctx,
        (settings) => {
          if (!settings.suggest) throw new Refusal('suggest-off', MSG_SUGGEST_OFF)
        },
        async (open) => (name === SUGGEST_FIGURE_TOOL_NAME ? suggestFigure(open, args, ctx.userData) : suggestChanges(open, args, ctx.userData)) // Prompt 306 (AF-1): the same gate and tick
      )
      libraryName = lib
      result = okResult(lib, value)
    } else {
      const { value, libraryName: lib } = await withLibraryAsync(ctx, () => undefined, async (open, settings) => runTool(name, open, args, { ...env, allow: settings.allow, suggest: settings.suggest }))
      libraryName = lib
      result = okResult(lib, value)
    }
  } catch (error) {
    if (error instanceof Refusal) {
      outcome = error.code
      result = errorResult(error.message)
    } else {
      outcome = 'error'
      toStderr('blotstudio-mcp: tool failed', error)
      result = errorResult('BlotStudio could not answer this request.')
    }
  }
  appendCallLog(ctx.userData, { tool: TOOL_NAMES.includes(name) ? name : 'unknown_tool', outcome, resultBytes: resultBytes(result), libraryName })
  return result
}

async function main(): Promise<void> {
  const ctx: ServerContext = { userData: resolveUserDataDir(), libraryArg: parseLibraryArg(process.argv.slice(2)) }
  const env: ToolEnv = { appVersion: readAppVersion() }
  const server = new Server({ name: 'blotstudio', version: env.appVersion }, { capabilities: { tools: {} } })
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOL_DEFINITIONS }))
  server.setRequestHandler(CallToolRequestSchema, async (request) => handleCall(ctx, env, request.params.name, (request.params.arguments ?? {}) as Record<string, unknown>))
  await server.connect(new StdioServerTransport())
}

process.on('uncaughtException', (error) => toStderr('blotstudio-mcp: uncaught', error))
process.on('unhandledRejection', (error) => toStderr('blotstudio-mcp: unhandled', error))
main().catch((error) => {
  toStderr('blotstudio-mcp: could not start', error)
  process.exit(1)
})
