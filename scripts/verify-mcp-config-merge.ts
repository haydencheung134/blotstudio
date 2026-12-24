// Prompt 231 (spec 10D AI-12) - the client configuration (src/main/aiAssistants/clientConfig.ts), on TEMP files only (never the real Claude Desktop / Claude Code files):
// the entry and the `claude mcp add` line; the merge into Claude Desktop's file: absent file, other servers and unrelated keys kept, an old `blotstudio` entry replaced,
// malformed JSON (and a wrong shape) untouched with the error text, the backup written first, no temp file left; the path rules and the test override. Plain Node.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-mcp-config-merge.js
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { BACKUP_SUFFIX, CODEX_MSG_RESTART, CODEX_MSG_UNREADABLE, MSG_RESTART, MSG_UNREADABLE, buildServerEntry, claudeCodeCommand, claudeDesktopConfigPath, codexCommand, codexConfigPath, codexTomlBlock, configurationJson, copilotConfigPath, cursorConfigPath, geminiConfigPath, mergeIntoClaudeDesktop, mergeIntoCodex, mergeIntoJsonTarget } from '../src/main/aiAssistants/clientConfig'

const log: string[] = []
let failures = 0
function check(ok: boolean, what: string, detail = ''): void {
  if (ok) log.push(`  ok ${what}`)
  else {
    failures++
    log.push(`  FAIL ${what}${detail ? `: ${detail}` : ''}`)
  }
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-231-merge-'))
const entry = buildServerEntry({ exe: 'C:\\Users\\Lab User\\AppData\\Local\\Programs\\BlotStudio\\BlotStudio.exe', script: 'C:\\Users\\Lab User\\AppData\\Local\\Programs\\BlotStudio\\resources\\app.asar\\out\\main\\mcp.js', userData: 'C:\\Users\\Lab User\\AppData\\Roaming\\BlotStudio' })
const leftovers = (dir: string): string[] => fs.readdirSync(dir).filter((f) => f.includes('blotstudio-tmp'))

try {
  // the entry and the two copy texts
  check(entry.args.length === 1 && entry.env['ELECTRON_RUN_AS_NODE'] === '1' && entry.env['BS_USER_DATA'].endsWith('BlotStudio') && Object.keys(entry.env).length === 2, 'entry: command, the script alone as args, env ELECTRON_RUN_AS_NODE + BS_USER_DATA')
  const json = JSON.parse(configurationJson(entry)) as Record<string, unknown>
  check(JSON.stringify(Object.keys(json)) === '["blotstudio"]' && JSON.stringify(json['blotstudio']) === JSON.stringify(entry), 'Copy configuration: the entry under its name')
  const win = claudeCodeCommand(entry, 'win32')
  check(win.startsWith('claude mcp add --scope user --env ELECTRON_RUN_AS_NODE=1 --env "BS_USER_DATA=C:\\Users\\Lab User\\AppData\\Roaming\\BlotStudio" --transport stdio blotstudio -- "C:\\Users\\Lab User\\') && win.endsWith('mcp.js"'), 'Copy command (Windows): options, --transport between --env and the name, `--`, quoted paths', win)
  const mac = claudeCodeCommand(buildServerEntry({ exe: '/Applications/BlotStudio.app/Contents/MacOS/BlotStudio', script: '/Applications/BlotStudio.app/Contents/Resources/app.asar/out/main/mcp.js', userData: "/Users/o'neil/Library/Application Support/BlotStudio" }), 'darwin')
  check(mac.includes(`--env 'BS_USER_DATA=/Users/o'\\''neil/Library/Application Support/BlotStudio' --transport stdio blotstudio -- /Applications/BlotStudio.app/`), 'Copy command (macOS): single quotes, a quote inside is escaped', mac)

  // paths
  check(claudeDesktopConfigPath({ APPDATA: 'C:\\Users\\x\\AppData\\Roaming' }, 'win32') === path.join('C:\\Users\\x\\AppData\\Roaming', 'Claude', 'claude_desktop_config.json'), 'path (Windows): %APPDATA%\\Claude\\claude_desktop_config.json')
  check(claudeDesktopConfigPath({}, 'darwin').endsWith(path.join('Library', 'Application Support', 'Claude', 'claude_desktop_config.json')), 'path (macOS): ~/Library/Application Support/Claude/...')
  check(claudeDesktopConfigPath({ BS_CLAUDE_DESKTOP_CONFIG: path.join(root, 'x.json'), APPDATA: 'C:\\no' }, 'win32') === path.join(root, 'x.json'), 'path: BS_CLAUDE_DESKTOP_CONFIG replaces it (tests)')

  // 1. absent file (and absent folder): created with just this entry, no backup
  const absent = path.join(root, 'new-folder', 'claude_desktop_config.json')
  let r = mergeIntoClaudeDesktop(absent, entry)
  check(r.ok && r.message === MSG_RESTART && r.backupPath === undefined, 'absent file: ok, Restart text, no backup')
  check(JSON.stringify(JSON.parse(fs.readFileSync(absent, 'utf8'))) === JSON.stringify({ mcpServers: { blotstudio: entry } }), 'absent file: created with only mcpServers.blotstudio')
  check(!fs.existsSync(absent + BACKUP_SUFFIX) && leftovers(path.dirname(absent)).length === 0, 'absent file: no backup, no temp file left')

  // 2. other servers and unrelated keys kept; the original bytes in the backup; our entry added last
  const other = path.join(root, 'other.json')
  const original = `{\n  "globalShortcut": "Ctrl+Space",\n  "preferences": { "sidebarMode": "chat", "list": [1, 2.50, "x", null, true], "big": 12345678901234 },\n  "mcpServers": {\n    "filesystem": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem@2.4.1", "C:\\\\Users\\\\u\\\\Desktop"] },\n    "other": { "command": "node", "args": ["a.js"], "env": { "K": "v" } }\n  }\n}\n`
  fs.writeFileSync(other, original)
  r = mergeIntoClaudeDesktop(other, entry)
  check(r.ok && r.backupPath === other + BACKUP_SUFFIX, 'other servers: ok, backup path named')
  check(fs.readFileSync(other + BACKUP_SUFFIX, 'utf8') === original, 'other servers: the backup holds the original bytes')
  const after = fs.readFileSync(other, 'utf8')
  const parsed = JSON.parse(after) as { mcpServers: Record<string, unknown> } & Record<string, unknown>
  const want = JSON.parse(original) as { mcpServers: Record<string, unknown> } & Record<string, unknown>
  check(JSON.stringify(parsed.mcpServers['filesystem']) === JSON.stringify(want.mcpServers['filesystem']) && JSON.stringify(parsed.mcpServers['other']) === JSON.stringify(want.mcpServers['other']), 'other servers: each kept exactly')
  check(parsed['globalShortcut'] === 'Ctrl+Space' && JSON.stringify(parsed['preferences']) === JSON.stringify(want['preferences']), 'other servers: unrelated keys kept exactly')
  check(JSON.stringify(Object.keys(parsed.mcpServers)) === '["filesystem","other","blotstudio"]' && JSON.stringify(parsed.mcpServers['blotstudio']) === JSON.stringify(entry), 'other servers: only blotstudio added (order kept)')
  const withoutOurs = after.replace(/,\n {4}"blotstudio": \{[\s\S]*?\n {4}\}(?=\n {2}\})/, '')
  check(withoutOurs === original, 'other servers: byte for byte equal to the original apart from our entry', JSON.stringify(withoutOurs.slice(0, 400)))
  check(leftovers(root).length === 0, 'other servers: no temp file left')

  // 2b. the same rule for other layouts: CRLF, one line, empty objects, no mcpServers key at all, an old entry in the middle
  const piece = (indent: string): string => JSON.stringify(entry, null, 2).split('\n').join('\r\n' + indent)
  const crlf = '{\r\n  "a": [1,\r\n  2],\r\n  "mcpServers": {\r\n    "x": {"command":"c"}\r\n  }\r\n}\r\n'
  const crlfWant = '{\r\n  "a": [1,\r\n  2],\r\n  "mcpServers": {\r\n    "x": {"command":"c"},\r\n    "blotstudio": ' + piece('    ') + '\r\n  }\r\n}\r\n'
  const layouts: Array<[string, string, string]> = [
    ['CRLF', crlf, crlfWant],
    ['one line', '{"a":1,"mcpServers":{"x":{"command":"c"}}}', `{"a":1,"mcpServers":{"x":{"command":"c"}, "blotstudio": ${JSON.stringify(entry)}}}`],
    ['one line, no key', '{"a":1}', `{"a":1, "mcpServers": {"blotstudio": ${JSON.stringify(entry)}}}`],
    ['empty object', '{}', `{\n  "mcpServers": {\n    "blotstudio": ${piece('    ').replace(/\r\n/g, '\n')}\n  }\n}`],
    ['empty servers', '{\n  "a": 1,\n  "mcpServers": {}\n}\n', `{\n  "a": 1,\n  "mcpServers": {\n    "blotstudio": ${piece('    ').replace(/\r\n/g, '\n')}\n  }\n}\n`],
    ['no mcpServers key', '{\n  "a": 1\n}\n', `{\n  "a": 1,\n  "mcpServers": {\n    "blotstudio": ${piece('    ').replace(/\r\n/g, '\n')}\n  }\n}\n`],
    ['old entry in the middle', '{\n  "mcpServers": {\n    "p": 1,\n    "blotstudio": { "command": "old" },\n    "q": [ 1, 2 ]\n  },\n  "z": 2.0\n}\n', `{\n  "mcpServers": {\n    "p": 1,\n    "blotstudio": ${piece('    ').replace(/\r\n/g, '\n')},\n    "q": [ 1, 2 ]\n  },\n  "z": 2.0\n}\n`]
  ]
  for (const [name, text, want2] of layouts) {
    const f = path.join(root, `layout-${name.replace(/ /g, '-')}.json`)
    fs.writeFileSync(f, text)
    const res = mergeIntoClaudeDesktop(f, entry)
    const got = fs.readFileSync(f, 'utf8')
    check(res.ok && got === want2, `layout ${name}: only our entry added or replaced, every other byte kept`, JSON.stringify(got))
  }

  // 3. an old blotstudio entry is replaced; a second merge changes nothing more
  const old = path.join(root, 'old.json')
  fs.writeFileSync(old, JSON.stringify({ mcpServers: { blotstudio: { command: 'C:\\old\\BlotStudio.exe', args: ['old.js'], env: { OLD: '1' } }, keep: { command: 'k' } } }, null, 2))
  r = mergeIntoClaudeDesktop(old, entry)
  const oldAfter = JSON.parse(fs.readFileSync(old, 'utf8')) as { mcpServers: Record<string, unknown> }
  check(r.ok && JSON.stringify(oldAfter.mcpServers['blotstudio']) === JSON.stringify(entry) && JSON.stringify(oldAfter.mcpServers['keep']) === '{"command":"k"}' && Object.keys(oldAfter.mcpServers).length === 2, 'old entry: replaced, the other server kept, no second copy')
  const once = fs.readFileSync(old, 'utf8')
  mergeIntoClaudeDesktop(old, entry)
  check(fs.readFileSync(old, 'utf8') === once, 'old entry: merging again gives the same file')

  // 4. malformed or wrong shape: NOT rewritten, error text, no backup, no temp file
  const bad: Array<[string, string]> = [
    ['malformed', '{ "mcpServers": { "a": '],
    ['comment', '{\n // hi\n "mcpServers": {} }'],
    ['array root', '[1,2]'],
    ['servers not an object', '{"mcpServers": ["x"]}'],
    ['empty file', '']
  ]
  for (const [name, text] of bad) {
    const f = path.join(root, `bad-${name.replace(/ /g, '-')}.json`)
    fs.writeFileSync(f, text)
    r = mergeIntoClaudeDesktop(f, entry)
    check(!r.ok && r.message === MSG_UNREADABLE && fs.readFileSync(f, 'utf8') === text && !fs.existsSync(f + BACKUP_SUFFIX), `${name}: untouched, the error text, no backup`)
  }
  check(leftovers(root).length === 0, 'refused files: no temp file left')
  const dirAsFile = path.join(root, 'a-folder.json')
  fs.mkdirSync(dirAsFile)
  r = mergeIntoClaudeDesktop(dirAsFile, entry)
  check(!r.ok && r.message === MSG_UNREADABLE, 'a path that cannot be read: the error text')

  // 5. a BOM-prefixed file (Notepad) and a tab-indented file are read; the rest is kept
  const bom = path.join(root, 'bom.json')
  fs.writeFileSync(bom, '\ufeff{\n\t"x": 1\n}\n')
  r = mergeIntoClaudeDesktop(bom, entry)
  const bomText = fs.readFileSync(bom, 'utf8')
  check(r.ok && JSON.parse(bomText.slice(1)).x === 1 && bomText.includes('\n\t"mcpServers"'), 'BOM file: read, tab indentation kept, other key kept')

  // 6. Codex (CLI, IDE extension) and the ChatGPT desktop app: config.toml
  const cwin = codexCommand(entry, 'win32')
  check(cwin === 'codex mcp add blotstudio --env ELECTRON_RUN_AS_NODE=1 --env "BS_USER_DATA=C:\\Users\\Lab User\\AppData\\Roaming\\BlotStudio" -- "C:\\Users\\Lab User\\AppData\\Local\\Programs\\BlotStudio\\BlotStudio.exe" "C:\\Users\\Lab User\\AppData\\Local\\Programs\\BlotStudio\\resources\\app.asar\\out\\main\\mcp.js"', 'Copy Codex command (Windows): name, --env pairs, `--`, quoted paths', cwin)
  check(codexConfigPath({}).endsWith(path.join('.codex', 'config.toml')), 'Codex path: ~/.codex/config.toml')
  check(codexConfigPath({ CODEX_HOME: path.join(root, 'ch') }) === path.join(root, 'ch', 'config.toml'), 'Codex path: CODEX_HOME moves it')
  check(codexConfigPath({ BS_CODEX_CONFIG: path.join(root, 'y.toml'), CODEX_HOME: 'C:\\no' }) === path.join(root, 'y.toml'), 'Codex path: BS_CODEX_CONFIG replaces it (tests)')
  const block = codexTomlBlock(entry)
  check(block === '[mcp_servers.blotstudio]\ncommand = "C:\\\\Users\\\\Lab User\\\\AppData\\\\Local\\\\Programs\\\\BlotStudio\\\\BlotStudio.exe"\nargs = ["C:\\\\Users\\\\Lab User\\\\AppData\\\\Local\\\\Programs\\\\BlotStudio\\\\resources\\\\app.asar\\\\out\\\\main\\\\mcp.js"]\nenv = { ELECTRON_RUN_AS_NODE = "1", BS_USER_DATA = "C:\\\\Users\\\\Lab User\\\\AppData\\\\Roaming\\\\BlotStudio" }\nstartup_timeout_sec = 30', 'Codex table: command, args, env inline, startup timeout; backslashes escaped', block)

  const cabsent = path.join(root, 'codex-new', 'config.toml')
  r = mergeIntoCodex(cabsent, entry)
  check(r.ok && r.message === CODEX_MSG_RESTART && r.backupPath === undefined && fs.readFileSync(cabsent, 'utf8') === block + '\n', 'Codex absent file: created with only our table, no backup')

  const codexOriginal = 'model = "gpt-5"\napproval_policy = "on-request"\n\n[mcp_servers.context7]\ncommand = "npx"\nargs = [\n  "-y",\n  "@upstash/context7-mcp",\n]\n\n[mcp_servers.context7.env]\nKEY = "v"\n\n# the docs server\n[mcp_servers.docs]\nurl = "https://example.org/mcp"\n'
  const tomlCases: Array<[string, string, string]> = [
    ['other servers kept, ours appended', codexOriginal, codexOriginal + '\n' + block + '\n'],
    ['old table in the middle replaced, its sub-table removed, the comment before the next table kept', 'a = 1\n\n[mcp_servers.blotstudio]\ncommand = "old"\n\n[mcp_servers.blotstudio.env]\nOLD = "1"\n\n# keep me\n[mcp_servers.x]\ncommand = "x"\n', 'a = 1\n\n' + block + '\n\n# keep me\n[mcp_servers.x]\ncommand = "x"\n'],
    ['old table last, quoted header', 'a = 1\n\n[mcp_servers."blotstudio"]\ncommand = "old"\n', 'a = 1\n\n' + block + '\n'],
    ['CRLF', 'a = 1\r\n', 'a = 1\r\n\r\n' + block.split('\n').join('\r\n') + '\r\n'],
    ['empty file', '', block + '\n'],
    ['multi-line string holding a header', 'instructions = """\n[mcp_servers.blotstudio]\n"""\n', 'instructions = """\n[mcp_servers.blotstudio]\n"""\n\n' + block + '\n']
  ]
  for (const [name, text, want3] of tomlCases) {
    const f = path.join(root, `codex-${name.replace(/[^a-z]+/gi, '-')}.toml`)
    fs.writeFileSync(f, text)
    const res = mergeIntoCodex(f, entry)
    const got = fs.readFileSync(f, 'utf8')
    check(res.ok && got === want3 && fs.readFileSync(f + BACKUP_SUFFIX, 'utf8') === text, `Codex ${name}: only our table set, every other byte kept, backup written`, JSON.stringify(got))
    const once2 = got
    mergeIntoCodex(f, entry)
    check(fs.readFileSync(f, 'utf8') === once2, `Codex ${name}: merging again gives the same file`)
  }
  const tomlBad: Array<[string, string]> = [
    ['inline mcp_servers', 'mcp_servers = { x = { command = "x" } }\n'],
    ['dotted root key', 'mcp_servers.blotstudio.command = "x"\n'],
    ['inline blotstudio', '[mcp_servers]\nblotstudio = { command = "x" }\n'],
    ['two copies', '[mcp_servers.blotstudio]\ncommand = "a"\n[mcp_servers.blotstudio]\ncommand = "b"\n'],
    ['unclosed array', 'a = [\n1,\n'],
    ['unclosed string', 'a = """\nxx\n']
  ]
  for (const [name, text] of tomlBad) {
    const f = path.join(root, `codex-bad-${name.replace(/ /g, '-')}.toml`)
    fs.writeFileSync(f, text)
    r = mergeIntoCodex(f, entry)
    check(!r.ok && r.message === CODEX_MSG_UNREADABLE && fs.readFileSync(f, 'utf8') === text && !fs.existsSync(f + BACKUP_SUFFIX), `Codex ${name}: untouched, the error text, no backup`)
  }
  check(leftovers(root).length === 0, 'Codex: no temp file left')

  // 7. GitHub Copilot, Cursor, Gemini CLI: the same JSON merge under mcpServers, each in its own file
  check(geminiConfigPath({}).endsWith(path.join('.gemini', 'settings.json')) && cursorConfigPath({}).endsWith(path.join('.cursor', 'mcp.json')) && copilotConfigPath({}).endsWith(path.join('.copilot', 'mcp-config.json')), 'paths: ~/.gemini/settings.json, ~/.cursor/mcp.json, ~/.copilot/mcp-config.json')
  check(copilotConfigPath({ COPILOT_HOME: path.join(root, 'cp') }) === path.join(root, 'cp', 'mcp-config.json'), 'Copilot path: COPILOT_HOME moves it')
  const gem = path.join(root, 'gemini-settings.json')
  const gemOriginal = '{\n  "theme": "Default",\n  "mcpServers": {\n    "github": { "httpUrl": "https://example.org/mcp" }\n  }\n}\n'
  fs.writeFileSync(gem, gemOriginal)
  const genv = { BS_GEMINI_CONFIG: gem, BS_COPILOT_CONFIG: path.join(root, 'copilot', 'mcp-config.json'), BS_CURSOR_CONFIG: path.join(root, 'cursor', 'mcp.json') }
  r = mergeIntoJsonTarget('gemini', entry, genv)
  const g = JSON.parse(fs.readFileSync(gem, 'utf8')) as { theme: string; mcpServers: Record<string, unknown> }
  check(r.ok && r.message === 'Restart Gemini CLI to finish.' && g.theme === 'Default' && Object.keys(g.mcpServers).join() === 'github,blotstudio' && JSON.stringify(g.mcpServers['blotstudio']) === JSON.stringify(entry) && fs.readFileSync(gem + BACKUP_SUFFIX, 'utf8') === gemOriginal, 'Gemini CLI: settings kept, the other server kept, our entry added, backup written')
  r = mergeIntoJsonTarget('copilot', entry, genv)
  const cp = JSON.parse(fs.readFileSync(genv.BS_COPILOT_CONFIG, 'utf8')) as { mcpServers: Record<string, Record<string, unknown>> }
  check(r.ok && JSON.stringify(cp.mcpServers['blotstudio']) === JSON.stringify({ type: 'stdio', ...entry, tools: ['*'] }), 'GitHub Copilot: absent file created; the entry has type stdio and tools *')
  r = mergeIntoJsonTarget('cursor', entry, genv)
  check(r.ok && JSON.stringify((JSON.parse(fs.readFileSync(genv.BS_CURSOR_CONFIG, 'utf8')) as { mcpServers: Record<string, unknown> }).mcpServers['blotstudio']) === JSON.stringify(entry), 'Cursor: absent file created with our entry')
  const gbad = path.join(root, 'gemini-comment.json')
  fs.writeFileSync(gbad, '{\n  // my settings\n  "theme": "x"\n}\n')
  r = mergeIntoJsonTarget('gemini', entry, { BS_GEMINI_CONFIG: gbad })
  check(!r.ok && r.message === 'The settings file of Gemini CLI could not be read, so it was not changed. Use Copy configuration instead.' && !fs.existsSync(gbad + BACKUP_SUFFIX), 'Gemini CLI: a file with comments is left untouched, with the error text')
} catch (error) {
  failures++
  log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
} finally {
  fs.rmSync(root, { recursive: true, force: true })
}
console.log(log.join('\n'))
console.log(failures === 0 ? 'verify-mcp-config-merge: all checks passed' : `verify-mcp-config-merge: ${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
