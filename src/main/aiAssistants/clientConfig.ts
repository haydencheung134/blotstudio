// Prompt 231 (spec 10D AI-12, AI-13) - the client configuration of the read-only MCP server, in ONE place: the `blotstudio` entry (the app's exe run in node mode on the server
// script), the `claude mcp add` line, Claude Desktop's configuration file and the safe merge into it. No Electron import (tests use it directly), no network, nothing here
// runs the server. Docs checked at build time (2026-12-13): modelcontextprotocol.io/quickstart/user (file paths, `mcpServers` with command / args / env) and
// code.claude.com/docs/en/mcp (`claude mcp add [options] <name> -- <command> [args...]`, `--env KEY=value`, `--transport stdio`, `--scope user`).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const SERVER_NAME = 'blotstudio'
export const BACKUP_SUFFIX = '.blotstudio-backup'
export const MSG_UNREADABLE = "Claude Desktop's settings file could not be read, so it was not changed. Use Copy configuration instead."
export const MSG_RESTART = 'Restart Claude Desktop to finish.'

export interface ServerEntry {
  command: string
  args: string[]
  env: Record<string, string>
}

// exe = the app's own executable (process.execPath), script = out/main/mcp.js inside the app (app.asar in the installed app), userData = app.getPath('userData')
export function buildServerEntry(input: { exe: string; script: string; userData: string }): ServerEntry {
  return { command: input.exe, args: [input.script], env: { ELECTRON_RUN_AS_NODE: '1', BS_USER_DATA: input.userData } }
}

// the JSON `Copy configuration` copies: the entry under its name, ready to paste inside "mcpServers"
export function configurationJson(entry: ServerEntry): string {
  return JSON.stringify({ [SERVER_NAME]: entry }, null, 2)
}

function quote(value: string, platform: NodeJS.Platform): string {
  if (/^[A-Za-z0-9_@%+=:,./\\-]+$/.test(value) && !(platform === 'win32' && /\s/.test(value))) return value
  return platform === 'win32' ? `"${value.replace(/"/g, '\\"')}"` : `'${value.replace(/'/g, `'\\''`)}'`
}

// `claude mcp add --scope user --env K=V --env K=V --transport stdio blotstudio -- <command> <args>`: the options sit before `--` and `--transport stdio` sits between the last
// --env and the name (the docs: a name straight after --env is read as another pair)
export function claudeCodeCommand(entry: ServerEntry, platform: NodeJS.Platform = process.platform): string {
  const envs = Object.entries(entry.env).map(([k, v]) => `--env ${quote(`${k}=${v}`, platform)}`)
  return ['claude mcp add --scope user', ...envs, `--transport stdio ${SERVER_NAME} --`, quote(entry.command, platform), ...entry.args.map((a) => quote(a, platform))].join(' ')
}

// Windows %APPDATA%\Claude\..., macOS ~/Library/Application Support/Claude/..., else ~/.config/Claude/...; BS_CLAUDE_DESKTOP_CONFIG replaces the path (TESTS ONLY)
export function claudeDesktopConfigPath(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string {
  const override = env['BS_CLAUDE_DESKTOP_CONFIG']
  if (override && override.trim()) return path.resolve(override.trim())
  if (platform === 'win32') return path.join(env['APPDATA'] || path.join(os.homedir(), 'AppData', 'Roaming'), 'Claude', 'claude_desktop_config.json')
  if (platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')
  return path.join(env['XDG_CONFIG_HOME'] || path.join(os.homedir(), '.config'), 'Claude', 'claude_desktop_config.json')
}

export interface MergeResult {
  ok: boolean
  message: string
  backupPath?: string
}

// ---- a small scanner so that the merge edits the TEXT: every byte outside our entry stays as it was (no re-serialising) ----
interface Member {
  key: string
  keyStart: number
  valStart: number
  valEnd: number
}

const isWs = (c: string): boolean => c === ' ' || c === '\t' || c === '\n' || c === '\r'

function skipWs(t: string, i: number): number {
  while (i < t.length && isWs(t[i])) i++
  return i
}

function skipString(t: string, i: number): number {
  i++
  while (t[i] !== '"') i += t[i] === '\\' ? 2 : 1
  return i + 1
}

function skipValue(t: string, i: number): number {
  if (t[i] === '"') return skipString(t, i)
  if (t[i] === '{' || t[i] === '[') {
    let depth = 0
    for (; i < t.length; i++) {
      const c = t[i]
      if (c === '"') i = skipString(t, i) - 1
      else if (c === '{' || c === '[') depth++
      else if ((c === '}' || c === ']') && --depth === 0) return i + 1
    }
    return t.length
  }
  while (i < t.length && !',}] \t\r\n'.includes(t[i])) i++
  return i
}

// t[open] is `{` of an already-validated JSON object
function scanObject(t: string, open: number): { members: Member[]; close: number } {
  const members: Member[] = []
  let i = open + 1
  for (;;) {
    i = skipWs(t, i)
    if (t[i] === '}') return { members, close: i }
    const keyEnd = skipString(t, i)
    const key = JSON.parse(t.slice(i, keyEnd)) as string
    const keyStart = i
    i = skipWs(t, keyEnd) + 1 // the colon
    const valStart = skipWs(t, i)
    const valEnd = skipValue(t, valStart)
    members.push({ key, keyStart, valStart, valEnd })
    i = skipWs(t, valEnd)
    if (t[i] === ',') i++
  }
}

// the white space in front of `pos` on its own line, or null when something else stands before it on that line
function lineIndent(t: string, pos: number): string | null {
  const before = t.slice(0, pos)
  const line = before.slice(before.lastIndexOf('\n') + 1)
  return /^[ \t]*$/.test(line) && before.includes('\n') ? line : null
}

// the file text with ONLY mcpServers.blotstudio set; throws when the text is not a JSON object whose mcpServers (if any) is an object
export function withServerEntry(text: string, entry: ServerEntry): string {
  const bom = text.charCodeAt(0) === 0xfeff ? '\ufeff' : ''
  const t = bom ? text.slice(1) : text
  const eol = t.includes('\r\n') ? '\r\n' : '\n'
  const parsed: unknown = JSON.parse(t)
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('not an object')
  const servers = (parsed as Record<string, unknown>)['mcpServers']
  if (servers !== undefined && (typeof servers !== 'object' || servers === null || Array.isArray(servers))) throw new Error('mcpServers is not an object')
  const rootOpen = skipWs(t, 0)
  const root = scanObject(t, rootOpen)
  const rootIndent = root.members.length > 0 ? lineIndent(t, root.members[0].keyStart) : null
  const unit = rootIndent !== null && rootIndent !== '' ? rootIndent : '  '
  const valueText = (indent: string | null): string => (indent === null ? JSON.stringify(entry) : JSON.stringify(entry, null, unit).split('\n').join(eol + indent))
  const memberText = (indent: string | null): string => `"${SERVER_NAME}": ${valueText(indent)}`
  const mcp = root.members.find((m) => m.key === 'mcpServers')
  // adds `memberText` as the last member of the object opened at `open`, written in the style of its own members
  const addTo = (open: number, parentIndent: string, build: (indent: string | null) => string): string => {
    const o = scanObject(t, open)
    if (o.members.length === 0) {
      const child = parentIndent + unit
      return t.slice(0, open + 1) + eol + child + build(child) + eol + parentIndent + t.slice(o.close)
    }
    const last = o.members[o.members.length - 1]
    const indent = lineIndent(t, last.keyStart)
    const piece = indent !== null ? `,${eol}${indent}${build(indent)}` : `, ${build(null)}`
    return t.slice(0, last.valEnd) + piece + t.slice(last.valEnd)
  }
  let out: string
  if (!mcp) {
    out = addTo(rootOpen, '', (indent) => (indent === null ? `"mcpServers": {${memberText(null)}}` : `"mcpServers": {${eol}${indent}${unit}${memberText(indent + unit)}${eol}${indent}}`))
  } else {
    const parentIndent = lineIndent(t, mcp.keyStart) ?? ''
    const inner = scanObject(t, mcp.valStart)
    const old = inner.members.find((m) => m.key === SERVER_NAME)
    if (old) out = t.slice(0, old.valStart) + valueText(lineIndent(t, old.keyStart) ?? parentIndent) + t.slice(old.valEnd)
    else out = addTo(mcp.valStart, parentIndent, memberText)
  }
  return bom + out
}

// Replaces or adds ONLY mcpServers.blotstudio. The file is parsed first and never rewritten when it is not a JSON object (or its mcpServers is not an object); the original is
// copied to `<file>.blotstudio-backup` first; the new text goes to a temp file beside it and is renamed over it. A missing file is created with just this entry.
export function mergeIntoClaudeDesktop(file: string, entry: ServerEntry): MergeResult {
  return mergeIntoMcpServersJson(file, entry, { unreadable: MSG_UNREADABLE, restart: MSG_RESTART })
}

// the same merge for any app whose file keeps its servers under `mcpServers` (Claude Desktop, Gemini CLI, GitHub Copilot, Cursor); `value` is that app's form of the entry
export function mergeIntoMcpServersJson(file: string, value: object, msg: { unreadable: string; restart: string }): MergeResult {
  let original: string | null = null
  try {
    original = fs.readFileSync(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return { ok: false, message: msg.unreadable }
  }
  let out: string
  if (original === null) out = JSON.stringify({ mcpServers: { [SERVER_NAME]: value } }, null, 2) + '\n'
  else {
    try {
      out = withServerEntry(original, value as ServerEntry)
    } catch {
      return { ok: false, message: msg.unreadable }
    }
  }
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    let backupPath: string | undefined
    if (original !== null) {
      backupPath = file + BACKUP_SUFFIX
      fs.writeFileSync(backupPath, original) // the original bytes, before anything changes
    }
    const temp = `${file}.blotstudio-tmp-${process.pid}`
    fs.writeFileSync(temp, out, 'utf8')
    fs.renameSync(temp, file)
    return { ok: true, message: msg.restart, backupPath }
  } catch {
    return { ok: false, message: 'The settings file could not be written, so it was not changed. Use Copy configuration instead.' }
  }
}

// ---- Codex (CLI, IDE extension) and the ChatGPT desktop app: they share ONE file, config.toml (learn.chatgpt.com/docs/extend/mcp, checked 2026-12-13:
// `[mcp_servers.<name>]` with command / args / env / startup_timeout_sec; `codex mcp add <name> --env K=V -- <command>`). Web ChatGPT cannot start a local program. ----
export const CODEX_MSG_UNREADABLE = "Codex's settings file could not be read safely, so it was not changed. Use Copy Codex command instead."
export const CODEX_MSG_RESTART = 'Restart Codex and the ChatGPT app to finish.'
// the app's exe starting in node mode can be slow on a cold start (virus scanners); Codex's default is 10 s
export const CODEX_STARTUP_TIMEOUT_SEC = 30

// $CODEX_HOME/config.toml, else ~/.codex/config.toml (all platforms); BS_CODEX_CONFIG replaces the path (TESTS ONLY)
export function codexConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  const override = env['BS_CODEX_CONFIG']
  if (override && override.trim()) return path.resolve(override.trim())
  const home = env['CODEX_HOME']
  return path.join(home && home.trim() ? home.trim() : path.join(os.homedir(), '.codex'), 'config.toml')
}

// `codex mcp add blotstudio --env K=V --env K=V -- <command> <args>`
export function codexCommand(entry: ServerEntry, platform: NodeJS.Platform = process.platform): string {
  const envs = Object.entries(entry.env).map(([k, v]) => `--env ${quote(`${k}=${v}`, platform)}`)
  return [`codex mcp add ${SERVER_NAME}`, ...envs, '--', quote(entry.command, platform), ...entry.args.map((a) => quote(a, platform))].join(' ')
}

// a JSON string is a valid TOML basic string (same escapes, \uXXXX for control characters)
const tomlString = (s: string): string => JSON.stringify(s)
const tomlKey = (k: string): string => (/^[A-Za-z0-9_-]+$/.test(k) ? k : tomlString(k))

// the `[mcp_servers.blotstudio]` table, lines joined by `eol`
export function codexTomlBlock(entry: ServerEntry, eol = '\n'): string {
  const env = Object.entries(entry.env).map(([k, v]) => `${tomlKey(k)} = ${tomlString(v)}`)
  return [
    `[mcp_servers.${SERVER_NAME}]`,
    `command = ${tomlString(entry.command)}`,
    `args = [${entry.args.map(tomlString).join(', ')}]`,
    `env = { ${env.join(', ')} }`,
    `startup_timeout_sec = ${CODEX_STARTUP_TIMEOUT_SEC}`
  ].join(eol)
}

// a table header line: `[a.b]` or `[[a.b]]`, with an optional comment; returns the dotted name without spaces or quotes, or null
function tomlHeader(line: string): string | null {
  const m = /^\s*\[\[?\s*([^\]]+?)\s*\]\]?\s*(#.*)?$/.exec(line)
  return m ? m[1].replace(/\s*\.\s*/g, '.').replace(/["']/g, '') : null
}

// opening minus closing [ and { on a line, outside strings and comments
function bracketBalance(line: string): number {
  const code = line.replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, '""').replace(/#.*$/, '')
  let n = 0
  for (const c of code) n += c === '[' || c === '{' ? 1 : c === ']' || c === '}' ? -1 : 0
  return n
}

// The file text with ONLY our table set (replaced in place, or appended at the end). The file is read as lines, not re-serialised: every other byte stays. It throws, and
// nothing is written, when the file defines mcp_servers or blotstudio in a form we cannot edit safely (an inline `mcp_servers = {...}`, dotted keys, or a second copy).
export function withCodexEntry(text: string, entry: ServerEntry): string {
  const bom = text.charCodeAt(0) === 0xfeff ? '﻿' : ''
  const t = bom ? text.slice(1) : text
  const eol = t.includes('\r\n') ? '\r\n' : '\n'
  const lines = t.split(/\r?\n/)
  let inMultiline: string | null = null
  let depth = 0 // open [ and { of a value that goes on over several lines
  let ours: { start: number; end: number } | null = null
  let table = '' // the table the current line belongs to
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (inMultiline) {
      if (line.split(inMultiline).length % 2 === 0) inMultiline = null
      continue
    }
    if (depth > 0) {
      depth += bracketBalance(line)
      continue
    }
    const code = line.replace(/^\s+/, '')
    if (code.startsWith('#') || code === '') continue
    for (const q of ['"""', "'''"]) if (line.split(q).length % 2 === 0) inMultiline = q
    const header = inMultiline ? null : tomlHeader(line)
    if (header !== null) {
      if (ours && ours.end === -1 && header !== `mcp_servers.${SERVER_NAME}` && !header.startsWith(`mcp_servers.${SERVER_NAME}.`)) ours.end = i
      table = header
      if (header === `mcp_servers.${SERVER_NAME}`) {
        if (ours) throw new Error('blotstudio twice')
        ours = { start: i, end: -1 }
      } else if (header.startsWith(`mcp_servers.${SERVER_NAME}.`) && !ours) throw new Error('blotstudio sub-table first')
      continue
    }
    const key = /^\s*([^=]+?)\s*=/.exec(line)?.[1].replace(/\s*\.\s*/g, '.').replace(/["']/g, '')
    if (key === undefined) continue
    const full = table ? `${table}.${key}` : key
    if (full === 'mcp_servers' || (full.startsWith('mcp_servers.') && !table.startsWith('mcp_servers.') && table !== '') || (table === '' && key.startsWith('mcp_servers.'))) throw new Error('mcp_servers inline or dotted')
    if (table === 'mcp_servers' && (key === SERVER_NAME || key.startsWith(`${SERVER_NAME}.`))) throw new Error('blotstudio inline')
    if (!inMultiline) depth = Math.max(0, bracketBalance(line.slice(line.indexOf('=') + 1)))
  }
  if (inMultiline || depth > 0) throw new Error('unclosed multi-line value')
  const block = codexTomlBlock(entry, eol)
  let out: string
  if (ours) {
    let end = ours.end === -1 ? lines.length : ours.end
    // keep the blank lines and comments in front of the next table (they belong to it)
    if (ours.end !== -1) while (end > ours.start + 1 && /^\s*(#.*)?$/.test(lines[end - 1])) end--
    out = [...lines.slice(0, ours.start), block, ...lines.slice(end)].join(eol)
    if (ours.end === -1 && !out.endsWith(eol)) out += eol
  } else {
    const body = t.replace(/(\r?\n)+$/, '')
    out = body === '' ? block + eol : body + eol + eol + block + eol
  }
  return bom + out
}

// Replaces or adds ONLY [mcp_servers.blotstudio] in Codex's config.toml, the same way as for Claude Desktop: original copied to `<file>.blotstudio-backup` first, the new
// text written to a temp file and renamed over it, a missing file created with just this table, and nothing written when the file cannot be edited safely.
export function mergeIntoCodex(file: string, entry: ServerEntry): MergeResult {
  let original: string | null = null
  try {
    original = fs.readFileSync(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return { ok: false, message: CODEX_MSG_UNREADABLE }
  }
  let out: string
  try {
    out = original === null ? codexTomlBlock(entry) + '\n' : withCodexEntry(original, entry)
  } catch {
    return { ok: false, message: CODEX_MSG_UNREADABLE }
  }
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    let backupPath: string | undefined
    if (original !== null) {
      backupPath = file + BACKUP_SUFFIX
      fs.writeFileSync(backupPath, original)
    }
    const temp = `${file}.blotstudio-tmp-${process.pid}`
    fs.writeFileSync(temp, out, 'utf8')
    fs.renameSync(temp, file)
    return { ok: true, message: CODEX_MSG_RESTART, backupPath }
  } catch {
    return { ok: false, message: "Codex's settings file could not be written, so it was not changed. Use Copy Codex command instead." }
  }
}

// ---- other apps whose file keeps local servers under `mcpServers` (checked 2026-12-13): Gemini CLI ~/.gemini/settings.json (geminicli docs, mcp-server.md);
// GitHub Copilot ~/.copilot/mcp-config.json or $COPILOT_HOME (code.visualstudio.com: the native file VS Code's Copilot and Copilot CLI read, `type` + `tools`);
// Cursor ~/.cursor/mcp.json (its docs page now redirects elsewhere; the path every current guide gives). BS_<APP>_CONFIG replaces a path (TESTS ONLY). ----
const homeFile = (env: NodeJS.ProcessEnv, override: string, ...parts: string[]): string => {
  const o = env[override]
  return o && o.trim() ? path.resolve(o.trim()) : path.join(os.homedir(), ...parts)
}
export function geminiConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  return homeFile(env, 'BS_GEMINI_CONFIG', '.gemini', 'settings.json')
}
export function copilotConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  const o = env['BS_COPILOT_CONFIG']
  if (o && o.trim()) return path.resolve(o.trim())
  const home = env['COPILOT_HOME']
  return path.join(home && home.trim() ? home.trim() : path.join(os.homedir(), '.copilot'), 'mcp-config.json')
}
export function cursorConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  return homeFile(env, 'BS_CURSOR_CONFIG', '.cursor', 'mcp.json')
}

const jsonMessages = (name: string): { unreadable: string; restart: string } => ({
  unreadable: `The settings file of ${name} could not be read, so it was not changed. Use Copy configuration instead.`,
  restart: `Restart ${name} to finish.`
})

export type JsonTarget = 'gemini' | 'copilot' | 'cursor'
export const JSON_TARGETS: Record<JsonTarget, { name: string; path: (env?: NodeJS.ProcessEnv) => string; override: string; value: (e: ServerEntry) => object }> = {
  gemini: { name: 'Gemini CLI', path: geminiConfigPath, override: 'BS_GEMINI_CONFIG', value: (e) => e },
  copilot: { name: 'GitHub Copilot', path: copilotConfigPath, override: 'BS_COPILOT_CONFIG', value: (e) => ({ type: 'stdio', ...e, tools: ['*'] }) },
  cursor: { name: 'Cursor', path: cursorConfigPath, override: 'BS_CURSOR_CONFIG', value: (e) => e }
}

export function mergeIntoJsonTarget(target: JsonTarget, entry: ServerEntry, env: NodeJS.ProcessEnv = process.env): MergeResult {
  const t = JSON_TARGETS[target]
  return mergeIntoMcpServersJson(t.path(env), t.value(entry), jsonMessages(t.name))
}
