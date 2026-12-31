// Prompt 229 (spec 10D AI-3, AI-7, AI-14) - the STRUCTURAL guarantee of the read-only MCP server (plain Node, reads files only):
//  1. the server's import graph, walked from src/main/mcp/server.ts through every relative import, never reaches `electron`, `sharp`, mutate(), a repository,
//     or any module under src/main/import, export, display, quantification, storage, passport (file decoders, exporters, the display engine, measurement);
//     no reached file mentions ensureImageStats; the only packages are node built-ins (no network module), better-sqlite3 and @modelcontextprotocol/sdk;
//  2. the server's own files hold no SQL that writes, no write pragma, no image content type, and write no file but the call log;
//     Prompt 230: four read-only modules are reused from those places (collectStoredFacts, factRows, originalFiles' name lookup, librarySearchRepository); every
//     reached app module outside src/main/mcp is checked to read only, and collectFacts (the export's facts) is never reached;
//  3. the BUILT out/main/mcp.js and every chunk it requires: the same package rule (no electron, no sharp), no ensureImageStats, no mutate code.
// Prompt 232 (spec 10D AI-14 as amended in rev 306; name kept): the server may now draw read-only pictures, so it MAY reach sharp, the decoders, the display
// code and profile measurement - exactly the allow-listed modules below (behaviour-neutral splits of the app's own code). It must STILL never reach electron,
// mutate, ensureImageStats, touchImage (or any cache-budget write), the library's decoded-cache writer (decodedCache.ts / ensureDecoded), a rendition or
// working-picture writer (displayEngine.ts, generateRenditions.ts), the app's crop wrapper (rasterizeCrop.ts, which passes the library writer) or any export
// writer; the only file writes in reach are the call log and the temp decoded folder (os.tmpdir()/blotstudio-mcp-decoded, through decodedBuild).
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-mcp-no-pixels.js   (after npm run build for part 3)
import fs from 'node:fs'
import path from 'node:path'

const log: string[] = []
let failures = 0
function check(ok: boolean, what: string, detail = ''): void {
  if (ok) log.push(`  ok ${what}`)
  else {
    failures++
    log.push(`  FAIL ${what}${detail ? `: ${detail}` : ''}`)
  }
}

const ROOT = process.cwd()
const ENTRY = path.join(ROOT, 'src', 'main', 'mcp', 'server.ts')
const FORBIDDEN_DIRS = ['import', 'export', 'display', 'quantification', 'storage', 'passport', 'reviewPackage', 'ipc', 'library', 'project', 'settings'].map((d) => path.join(ROOT, 'src', 'main', d) + path.sep)
const NETWORK = new Set(['net', 'http', 'https', 'http2', 'dgram', 'tls', 'child_process', 'cluster', 'worker_threads', 'dns'])
// Prompt 230: read-only modules the retrieval tools reuse from otherwise-forbidden places (each checked below: no write, no decode, no hash). Everything else in those
// places stays forbidden - collectFacts.ts (the export's facts: decodes, hashes, fills the statistics cache) above all.
const READ_ONLY_REUSED = [
  'src/main/passport/collectStoredFacts.ts',
  'src/main/passport/factRows.ts',
  'src/main/storage/originalFiles.ts',
  'src/main/db/librarySearchRepository.ts',
  // Prompt 232: the read-only drawing path (each a behaviour-neutral split or an unchanged pure module)
  'src/main/display/nativeRead.ts',
  'src/main/import/decodedRead.ts',
  'src/main/import/decodedBuild.ts',
  'src/main/import/tiffReader.ts',
  'src/main/import/floatRenditions.ts',
  'src/main/import/pixelFormatSniff.ts',
  'src/main/export/rasterizeCropCore.ts',
  'src/main/export/orientImage.ts',
  'src/main/quantification/profileCore.ts',
  'src/main/quantification/measureValues.ts',
  'src/main/import/xmlLite.ts',
  // Prompt 283 (C-1): the long-path helper nativeRead / rasterizeCropCore now route sharp paths through; a pure string function (node:path only, no fs)
  'src/main/storage/longPath.ts'
].map((f) => path.join(ROOT, ...f.split('/')))
// the registered instrument-format decoders (pure readers of a file into memory)
const FORMATS_DIR = path.join(ROOT, 'src', 'main', 'import', 'formats') + path.sep
// Prompt 232: the one reached app module allowed to write a file: the decoder, which writes ONLY to the paths it is given (decodedReadOnly gives it temp paths)
const TEMP_WRITER = path.join(ROOT, 'src', 'main', 'import', 'decodedBuild.ts')
// channelIndex.ts holds the import pipeline's writeChannelIndex beside readChannelIndex (which the Bio-Rad .scn decoder reads); it is reached, but no reached file
// may CALL the writer (checked in the graph walk)
const CHANNEL_INDEX = path.join(ROOT, 'src', 'main', 'import', 'formats', 'channelIndex.ts')
// modules that must never be reached, by name (each writes into a library or its caches)
const NEVER = ['src/main/db/mutate.ts', 'src/main/import/decodedCache.ts', 'src/main/storage/cacheBudget.ts', 'src/main/import/imageStats.ts', 'src/main/display/displayEngine.ts', 'src/main/import/generateRenditions.ts', 'src/main/export/rasterizeCrop.ts', 'src/main/passport/collectFacts.ts', 'src/main/db/connection.ts']
const WRITER_SYMBOLS = /\b(touchImage|noteCacheWrite|withSpaceRetry|ensureImageStats|persistComputedStats|ensureWorkingTiff|ensureToneRendition|ensureRenditionPath|mutateMany|migrateImageDisplayPhase2)\b/
const allowedPackage = (spec: string): boolean =>
  (spec.startsWith('node:') && !NETWORK.has(spec.slice(5))) || spec === 'better-sqlite3' || spec === 'sharp' || spec.startsWith('@modelcontextprotocol/sdk/')

function importsOf(source: string): string[] {
  const out: string[] = []
  // `import type` / `export type` are erased at build time and never load a module: not followed
  for (const m of source.matchAll(/(?:^|\n)\s*(?:import|export)\s+(?!type\s)(?:[^'"]*?\sfrom\s+)?['"]([^'"]+)['"]/g)) out.push(m[1])
  for (const m of source.matchAll(/(?:require|import)\(\s*['"]([^'"]+)['"]\s*\)/g)) out.push(m[1])
  return out
}

function resolveTs(from: string, spec: string): string | null {
  const base = path.resolve(path.dirname(from), spec)
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts')]) if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate
  return null
}

function sourceGraph(): void {
  log.push('1. the source import graph from src/main/mcp/server.ts')
  const seen = new Set<string>()
  const packages = new Set<string>()
  const problems: string[] = []
  const mainFiles: string[] = []
  const queue = [ENTRY]
  while (queue.length) {
    const file = queue.pop()!
    if (seen.has(file)) continue
    seen.add(file)
    const rel = path.relative(ROOT, file)
    const text = fs.readFileSync(file, 'utf8')
    for (const spec of importsOf(text)) {
      if (spec.startsWith('.')) {
        const target = resolveTs(file, spec)
        if (!target) problems.push(`${rel}: cannot resolve ${spec}`)
        else queue.push(target)
      } else packages.add(spec)
    }
    const reused = READ_ONLY_REUSED.includes(file) || file.startsWith(FORMATS_DIR)
    if (!reused && FORBIDDEN_DIRS.some((d) => file.startsWith(d))) problems.push(`reaches ${rel}`)
    if (!reused && /[\\/]db[\\/](mutate|[A-Za-z]+Repository|connection)\.ts$/.test(file)) problems.push(`reaches ${rel}`)
    if (/[\\/]src[\\/]main[\\/]/.test(file) && !file.includes(`${path.sep}mcp${path.sep}`)) mainFiles.push(file)
    const code = text.replace(/^\s*\/\/.*$/gm, '').replace(/\/\/.*$/gm, '')
    const symbol = WRITER_SYMBOLS.exec(code)
    if (symbol) problems.push(`${rel} uses ${symbol[1]}`)
    if (file !== CHANNEL_INDEX && /\bwriteChannelIndex\b/.test(code)) problems.push(`${rel} calls writeChannelIndex`)
  }
  // Prompt 266: up to 100 (suggest_changes adds four small modules: suggestTool, suggestTargets, suggestionStore, aiSuggestionTypes)
  // Wave 331 (Prompt 333): 101, for the one new module src/shared/mwUnits.ts (the unit formatter: pure functions, imports nothing)
  // Wave 335 (Prompt 335): 102, for the one new module src/shared/mwUnitLayout.ts (where a figure writes its size unit: pure functions, imports only mwUnits.ts)
  check(seen.size >= 5 && seen.size <= 102, `the graph is small: ${seen.size} files (${[...seen].map((f) => path.relative(ROOT, f)).join(', ')})`)
  const rels = [...seen].map((f) => path.relative(ROOT, f).split(path.sep).join('/'))
  check(rels.includes('src/main/passport/collectStoredFacts.ts') && !rels.includes('src/main/passport/collectFacts.ts'), 'get_figure_text reads stored facts (collectStoredFacts in the graph, collectFacts not)')
  const reachedNever = NEVER.filter((n) => rels.includes(n))
  check(reachedNever.length === 0, `never reached: ${NEVER.map((n) => path.basename(n)).join(', ')}`, reachedNever.join(', '))
  check(rels.includes('src/main/export/rasterizeCropCore.ts') && rels.includes('src/main/display/nativeRead.ts') && rels.includes('src/main/quantification/profileCore.ts'), 'the pictures are drawn by the app\'s own code (rasterizeCropCore, nativeRead, profileCore reached)')
  // Prompt 230: every app module outside src/main/mcp that the server reaches reads only: no write SQL, no run / exec, no file write, no hash
  for (const file of mainFiles) {
    const text = fs.readFileSync(file, 'utf8').replace(/^\s*\/\/.*$/gm, '')
    const sql = [...text.matchAll(/prepare\(\s*(`[^`]*`|'[^']*'|"[^"]*")/g)].map((m) => m[1])
    const bad = sql.filter((q) => /\b(INSERT|UPDATE|DELETE|REPLACE INTO|CREATE|DROP|ALTER|VACUUM|ATTACH)\b/.test(q))
    const writes = [...text.matchAll(/\b(?:fs|fsSync|fsp)\.(writeFileSync|appendFileSync|renameSync|mkdirSync|rmSync|unlinkSync|copyFileSync|writeFile|appendFile|rename|mkdir|rm|unlink|copyFile)\b/g)].map((m) => m[1])
    const writesOk = file === CHANNEL_INDEX ? writes.every((w) => w === 'writeFileSync') : file === TEMP_WRITER ? writes.every((w) => w === 'writeFileSync' || w === 'renameSync' || w === 'rmSync') : writes.length === 0
    check(bad.length === 0 && !/\.run\(|\bdb\.exec\(/.test(text) && writesOk && (file === CHANNEL_INDEX || !/createHash/.test(text)), `${path.relative(ROOT, file)}: reads only (no write SQL, run / exec, file write or hash)`, [...bad, ...writes].join('; '))
  }
  check(problems.length === 0, 'no forbidden module reached (electron, mutate, repositories, cache writers, exporters; only the allow-listed read-only drawing modules)', problems.join('; '))
  const badPackages = [...packages].filter((p) => !allowedPackage(p))
  check(badPackages.length === 0, `packages only node built-ins (no network), better-sqlite3, the MCP SDK: ${[...packages].sort().join(', ')}`, badPackages.join(', '))
  check(!packages.has('electron'), 'electron is never imported (sharp is allowed since Prompt 232, for read-only pictures)')
}

function ownFiles(): void {
  log.push('2. the server files themselves')
  const dir = path.join(ROOT, 'src', 'main', 'mcp')
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.ts'))
  for (const f of files) {
    const text = fs.readFileSync(path.join(dir, f), 'utf8').replace(/^\s*\/\/.*$/gm, '')
    const sql = [...text.matchAll(/prepare\(\s*(`[^`]*`|'[^']*'|"[^"]*")/g)].map((m) => m[1])
    // Prompt 305 (merge of P309): a read-only `PRAGMA table_info(<table>)` (column check, retrievalTools.ts) is allowed; every other PRAGMA is still banned
    check(sql.every((q) => !/\b(INSERT|UPDATE|DELETE|REPLACE|CREATE|DROP|ALTER|VACUUM|ATTACH)\b/.test(q) && !/\bPRAGMA\b(?!\s+table_info\(\s*\w+\s*\)\s*['"`]$)/.test(q)), `${f}: ${sql.length} SQL statements, none writes`)
    check(!/\.(exec|run)\(/.test(text) && !/\bpragma\(\s*['"`][a-z_]+\s*=/.test(text), `${f}: no exec / run, no pragma that sets a value`)
    // Prompt 232: PNG pictures are allowed, built in ONE place (result.ts pictureResult); no audio / resource content anywhere
    check(f === 'result.ts' ? !/type:\s*'(audio|resource)'/.test(text) : !/type:\s*'(image|audio|resource)'/.test(text) && !/base64,|image\/png/.test(text), `${f}: ${f === 'result.ts' ? 'pictures only as PNG image content, no audio / resource' : 'no image / resource content'}`)
    check(!/\.toFile\(/.test(text), `${f}: no picture written to a file`)
    const writes = [...text.matchAll(/fs\.(writeFileSync|appendFileSync|renameSync|mkdirSync|rmSync|unlinkSync|copyFileSync|writeFile|appendFile|rename|mkdir|rm|unlink)\b/g)].map((m) => m[1])
    // Prompt 266 (SG-2): suggestionStore.ts writes the suggestions file in the user-data folder (temp file, rename, folder, remove when empty); never the library (verify-mcp-suggest)
    const allowedWrites = f === 'callLog.ts' ? ['appendFileSync', 'renameSync'] : f === 'decodedReadOnly.ts' ? ['mkdirSync', 'rmSync'] : f === 'suggestionStore.ts' ? ['writeFileSync', 'renameSync', 'mkdirSync', 'rmSync'] : []
    check(writes.every((w) => allowedWrites.includes(w)), `${f}: writes no file${f === 'callLog.ts' ? ' but the call log (append, rotate)' : f === 'decodedReadOnly.ts' ? ' but its temp folder (make, prune)' : f === 'suggestionStore.ts' ? ' but the suggestions file in the user-data folder' : ''}`, writes.join(', '))
  }
  // Prompt 232: the temp decoded folder is os.tmpdir()/blotstudio-mcp-decoded, the decoder is only ever handed paths made by tempDecodedPaths, and the library's
  // sidecar is only READ (readSidecarIfValid)
  {
    const t2 = fs.readFileSync(path.join(dir, 'decodedReadOnly.ts'), 'utf8').replace(/^\s*\/\/.*$/gm, '')
    const builds = [...t2.matchAll(/buildDecodedFrom(?:Tiff|Format)\(([^)]*)\)/g)].map((m) => m[1])
    check(/path\.join\(os\.tmpdir\(\), MCP_DECODED_DIR_NAME\)/.test(t2) && /MCP_DECODED_DIR_NAME = 'blotstudio-mcp-decoded'/.test(t2), 'decodedReadOnly.ts: the temp folder is os.tmpdir()/blotstudio-mcp-decoded')
    check(builds.length === 2 && builds.every((a) => /f32Path, sidecarPath, key$/.test(a.trim())) && /= tempDecodedPaths\(/.test(t2) && /readSidecarIfValid\(/.test(t2) && !/decodedPaths\(/.test(t2), 'decodedReadOnly.ts: the decoder writes only to tempDecodedPaths; the library sidecar is only read', builds.join(' | '))
  }
  const gate = fs.readFileSync(path.join(dir, 'gate.ts'), 'utf8')
  check(/readonly:\s*true/.test(gate) && /fileMustExist:\s*true/.test(gate) && !/journal_mode/.test(gate.replace(/^\s*\/\/.*$/gm, '')), 'gate.ts opens readonly + fileMustExist, no journal-mode pragma')
}

function built(): void {
  log.push('3. the built server (out/main/mcp.js and its chunks)')
  const entry = path.join(ROOT, 'out', 'main', 'mcp.js')
  if (!fs.existsSync(entry)) {
    check(false, 'out/main/mcp.js exists (run npm run build)')
    return
  }
  const seen = new Set<string>()
  const packages = new Set<string>()
  const problems: string[] = []
  const queue = [entry]
  while (queue.length) {
    const file = queue.pop()!
    if (seen.has(file)) continue
    seen.add(file)
    const text = fs.readFileSync(file, 'utf8')
    for (const m of text.matchAll(/require\(\s*["']([^"']+)["']\s*\)/g)) {
      if (m[1].startsWith('.')) queue.push(path.resolve(path.dirname(file), m[1]))
      else packages.add(m[1])
    }
    if (/ensureImageStats|mutateMany|function mutate\b|touchImage|noteCacheWrite|withSpaceRetry|persistComputedStats/.test(text)) problems.push(`${path.basename(file)} holds write / statistics code`)
  }
  const bad = [...packages].filter((p) => !allowedPackage(p))
  check(bad.length === 0, `built: packages ${[...packages].sort().join(', ')}`, bad.join(', '))
  check(problems.length === 0, `built: ${seen.size} files, no mutate / ensureImageStats code`, problems.join('; '))
}

try {
  sourceGraph()
  ownFiles()
  built()
} catch (error) {
  failures++
  log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
}
console.log(log.join('\n'))
console.log(failures === 0 ? 'verify-mcp-no-pixels: all checks passed' : `verify-mcp-no-pixels: ${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
