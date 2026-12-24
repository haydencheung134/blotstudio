// Prompt 229 (spec 10D AI-2, AI-4..AI-9, AI-11, AI-13) - the read-only MCP server, driven as a real MCP client drives it (SDK Client + StdioClientTransport,
// Electron in node mode on the built out/main/mcp.js), on a SYNTHETIC library in a temp folder with a temp userData (never the user's settings or libraries):
//  1. switch off (missing settings.json, then aiAccessEnabled false): the AI-2 text for every tool;
//  2. on: tools/list (every description ends with the AI-5 sentence); library_info, get_folder_tree (depth, folderId, paging, a bad cursor), get_item (image,
//     crop, figure: the AI-11 fields; Recycle Bin items refused); user text only inside userText; no private column, no absolute path anywhere;
//  3. AI-6: a library switch between two calls is followed; `--library` wins over lastOpenedLibraryPath; a review-package cache and a .blotreview are refused;
//  4. AI-7: an older-schema and a newer-schema copy refused with the two texts;
//  5. AI-8: a library held in an EXCLUSIVE write transaction by another connection: released after 1 s -> the call succeeds; held 7 s -> the AI-8 text; no crash;
//  6. AI-13: a raw spawn: every stdout line is a JSON-RPC message;
//  7. AI-9: the call log has one line per call, the five fields, and none of the seeded user text.
//   npm run build && npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-mcp-core.js
import { app } from 'electron'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { unpackReviewPackage } from '../src/main/reviewPackage/openPackage'
import { SCHEMA_VERSION } from '../src/main/db/schema'
import { BUILT_SERVER, MSG, startServer, stringsOutsideUserText, writeSettings, type CallOutcome, type ServerSession } from './helpers/mcpHarness'
import { buildMcpFixture, copyLibrary, SENTINEL, setUserVersion, type McpFixture } from './helpers/mcpFixture'

const log: string[] = []
let failures = 0
function check(ok: boolean, what: string, detail = ''): void {
  if (ok) log.push(`  ok ${what}`)
  else {
    failures++
    log.push(`  FAIL ${what}${detail ? `: ${detail}` : ''}`)
  }
}

type J = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const ut = (v: unknown): string | null => (v && typeof v === 'object' && typeof (v as J).userText === 'string' ? (v as J).userText : null)
const sentinels = Object.values(SENTINEL)
let callCount = 0

async function call(s: ServerSession, name: string, args: Record<string, unknown> = {}): Promise<CallOutcome> {
  callCount++
  return s.call(name, args)
}

// user text only inside userText; no private column, no absolute path of the fixture anywhere
function privacy(what: string, r: CallOutcome, root: string): void {
  const outside = r.json ? stringsOutsideUserText(r.json) : [r.text]
  const leaks = outside.filter((s) => sentinels.some((x) => s.includes(x)) || s.includes(root) || /[A-Za-z]:\\|\\\\/.test(s))
  check(leaks.length === 0, `${what}: no user text outside userText, no path`, leaks.slice(0, 3).join(' | '))
  for (const p of [SENTINEL.scanUser, SENTINEL.scanComment, SENTINEL.rawMetadata]) check(!r.text.includes(p), `${what}: private ${p} never returned`)
  check(!r.text.includes(root.replace(/\\/g, '\\\\')) && !r.text.includes(root), `${what}: the library's absolute path never returned`)
}

async function run(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `${process.env['BS_TEMP_PREFIX'] ?? 'bs'}-mcp-core-`))
  try {
    check(fs.existsSync(BUILT_SERVER), 'out/main/mcp.js exists (npm run build)')
    const fx: McpFixture = await buildMcpFixture(root)
    const ud = path.join(root, 'ud-mcp')
    fs.mkdirSync(ud, { recursive: true })

    // ---- 1. off ----
    log.push('1. switch off')
    let s = await startServer({ userData: ud })
    for (const [name, args] of [['library_info', {}], ['get_folder_tree', {}], ['get_item', { kind: 'image', id: fx.images.actin }]] as const) {
      const r = await call(s, name, args)
      check(r.isError && r.text === MSG.off, `no settings.json: ${name} -> the off text`, r.text.slice(0, 120))
    }
    writeSettings(ud, { lastOpenedLibraryPath: fx.library, aiAccessEnabled: false })
    for (const [name, args] of [['library_info', {}], ['get_folder_tree', {}], ['get_item', { kind: 'crop', id: fx.crops.actin }]] as const) {
      const r = await call(s, name, args)
      check(r.isError && r.text === MSG.off, `aiAccessEnabled false: ${name} -> the off text`, r.text.slice(0, 120))
    }

    // ---- 2. on ----
    log.push('2. switch on: the tools')
    writeSettings(ud, { lastOpenedLibraryPath: fx.library, aiAccessEnabled: true })
    const tools = await s.listTools()
    // Prompt 230 added the four retrieval tools (this check listed Prompt 229's three)
    check(tools.map((t) => t.name).sort().join(',') === 'compare_quantification,estimate_kda,find_by_antibody,get_chart_data,get_figure_layout,get_figure_methods,get_figure_text,get_folder_tree,get_item,get_profile,get_quantification_table,library_info,search_library,suggest_changes,suggest_figure,view_crop,view_figure,view_folder,view_image,view_quantification', 'tools/list: the twenty tools (Prompt 306 adds suggest_figure; Prompt 266 adds suggest_changes; Prompt 232 adds the five picture tools, Prompt 233 get_chart_data, Prompt 234 view_figure, Prompt 263 get_figure_layout, Prompt 264 estimate_kda)', tools.map((t) => t.name).join(','))
    for (const t of tools) check((t.description ?? '').endsWith(MSG.userTextSentence), `${t.name}: description ends with the AI-5 sentence`)

    const pkgVersion = (JSON.parse(fs.readFileSync('package.json', 'utf8')) as { version: string }).version
    let r = await call(s, 'library_info')
    privacy('library_info', r, root)
    const info = r.json as J
    check(!r.isError && ut(info?.library?.name) === 'QA blot library', 'library_info: library.name as userText', r.text.slice(0, 200))
    check(info?.schemaVersion === 35 && info?.appVersion === pkgVersion, `library_info: schema 35, app version ${pkgVersion}`, `${info?.schemaVersion} ${info?.appVersion}`)
    const c = info?.counts ?? {}
    check(c.images === 2 && c.crops === 2 && c.figures === 1 && c.folders === 63 && c.imageSets === 0, 'library_info: counts (Recycle Bin folder and its figure excluded)', JSON.stringify(c))

    r = await call(s, 'get_folder_tree')
    privacy('get_folder_tree', r, root)
    let tree = r.json as J
    const names = (t: J): string[] => (t.entries as J[]).map((e) => `${e.depth}:${e.kind}:${ut(e.name)}`)
    check(tree?.total > 50 && (tree.entries as J[]).length === 50 && typeof tree.nextCursor === 'string', 'get_folder_tree: a page of 50 with a nextCursor', `${tree?.total} ${(tree?.entries as J[])?.length}`)
    r = await call(s, 'get_folder_tree', { cursor: tree.nextCursor })
    check(!r.isError && (r.json as J).entries.length === (tree.total as number) - 50 && (r.json as J).nextCursor === null, 'get_folder_tree: the second page holds the rest, no cursor after it')
    const both = [...names(tree), ...(r.isError ? [] : names(r.json as J))]
    check(tree?.depth === 2 && both.includes('1:folder:Paper 1') && both.includes('2:folder:Figures'), 'get_folder_tree: default depth 2 lists Paper 1 > Figures (two pages)', both.slice(0, 6).join(', '))
    check(!both.some((n) => n.includes('Figure 2')), 'get_folder_tree: depth 2 stops above Figure 2 (depth 3)')
    check(!both.some((n) => n.includes('Old drafts') || n.includes('Figure 3')), 'get_folder_tree: the Recycle Bin folder is not listed')
    check(both.filter((n) => n.startsWith('1:image:')).length === 2, 'get_folder_tree: the two images at the top level')
    check(both.indexOf('1:folder:Many') < both.indexOf('1:folder:Paper 1') && both.indexOf('1:folder:Paper 1') < both.findIndex((n) => n.startsWith('1:image:')), 'get_folder_tree: folders first, then by name (the app order)', both.filter((n) => n.startsWith('1:')).join(', '))
    r = await call(s, 'get_folder_tree', { depth: 3, cursor: tree.nextCursor })
    check(r.isError && r.text === MSG.badCursor, 'get_folder_tree: a cursor of another request is refused', r.text)
    r = await call(s, 'get_folder_tree', { cursor: 'not-a-cursor' })
    check(r.isError && r.text === MSG.badCursor, 'get_folder_tree: a forged cursor is refused', r.text)
    r = await call(s, 'get_folder_tree', { folderId: fx.folders.paper, depth: 5 })
    tree = r.json as J
    check(!r.isError && ut(tree.folder.name) === 'Paper 1' && names(tree).includes('2:figure:Figure 2 - Quantification'), 'get_folder_tree: folderId + depth 5 reaches Figure 2', names(tree ?? { entries: [] }).join(', '))
    r = await call(s, 'get_folder_tree', { folderId: fx.folders.many, depth: 1 })
    check(!r.isError && (r.json as J).total === 60 && (r.json as J).entries.length === 50, 'get_folder_tree: 60 folders -> 50 on the first page')
    r = await call(s, 'get_folder_tree', { folderId: fx.folders.binned })
    check(r.isError && /Recycle Bin/.test(r.text), 'get_folder_tree: a Recycle Bin folder is refused', r.text)
    r = await call(s, 'get_folder_tree', { depth: 9 })
    check(!r.isError && (r.json as J).depth === 5, 'get_folder_tree: depth above 5 is capped at 5')

    r = await call(s, 'get_item', { kind: 'image', id: fx.images.phospho })
    privacy('get_item image', r, root)
    const img = r.json as J
    check(!r.isError && ut(img.name)?.startsWith('Phospho-ERK') === true && ut(img.originalFileName) === 'Phospho-ERK 20 min.png', 'get_item image: name and original FILE NAME only', r.text.slice(0, 240))
    check(img.format?.mimeType === 'image/png' && img.size?.width === 600 && img.size?.height === 220, 'get_item image: format and size')
    check(img.acquisition?.vendor === 'LI-COR' && img.acquisition?.model === 'Odyssey CLx' && img.acquisition?.channelLabel === '685Ex-720Em', 'get_item image: acquisition facts (no private field)', JSON.stringify(img.acquisition))
    check((img.crops as J[]).some((x) => x.id === fx.crops.phospho) && (img.figuresUsingIt as J[]).some((f) => f.id === fx.figures.chart), 'get_item image: crops on it and figures using it')
    check(!(img.figuresUsingIt as J[]).some((f) => f.id === fx.figures.review), 'get_item image: a figure in the Recycle Bin is not listed')

    r = await call(s, 'get_item', { kind: 'crop', id: fx.crops.phospho })
    privacy('get_item crop', r, root)
    const crop = r.json as J
    check(!r.isError && ut(crop.entryName) === SENTINEL.entryName && ut(crop.notes) === SENTINEL.cropNote, 'get_item crop: entry name and the instruction-like note, as userText', r.text.slice(0, 240))
    check(ut(crop.antibody?.antibody) === 'anti-ERK1/2' && ut(crop.antibody?.dilution) === '1:2000' && ut(crop.antibody?.supplier) === 'Santa Cruz', 'get_item crop: the antibody record (AB-1)')
    check((crop.tags as J[]).some((t) => ut(t) === SENTINEL.tag) && crop.locked === false && crop.image?.id === fx.images.phospho, 'get_item crop: tags, locked, its image')
    check(Array.isArray(crop.mwValuesKda) && (crop.figuresUsingIt as J[]).some((f) => f.id === fx.figures.chart), 'get_item crop: MW values and figures using it')

    r = await call(s, 'get_item', { kind: 'figure', id: fx.figures.chart })
    privacy('get_item figure', r, root)
    const fig = r.json as J
    check(!r.isError && ut(fig.title) === 'Figure 2 - Quantification' && ut(fig.folder?.path) === 'Paper 1 / Figures', 'get_item figure: title and library-relative folder path', r.text.slice(0, 240))
    check(ut(fig.notes) === SENTINEL.figureNote && (fig.tags as J[]).some((t) => ut(t) === SENTINEL.tag) && fig.locked === false && typeof fig.createdAt === 'string', 'get_item figure: notes, tags, locked, dates')
    check((fig.cropsInPanelOrder as J[]).some((x) => x.cropId === fx.crops.phospho && x.column === 2) && Array.isArray(fig.cellText), 'get_item figure: crops in panel order (column 2), cell text list')
    r = await call(s, 'get_item', { kind: 'figure', id: fx.figures.review })
    check(r.isError && /Recycle Bin/.test(r.text), 'get_item: a figure in the Recycle Bin is refused', r.text)
    r = await call(s, 'get_item', { kind: 'pixels', id: fx.images.actin })
    check(r.isError && /kind must be/.test(r.text), 'get_item: an unknown kind is refused')
    r = await call(s, 'rename_crop', { id: fx.crops.actin, name: 'x' })
    check(r.isError && /no such BlotStudio tool/.test(r.text), 'an unknown (writing) tool does not exist')

    // ---- 3. which library ----
    log.push('3. which library (AI-6)')
    const second = copyLibrary(fx.library, path.join(root, 'Second library'))
    writeSettings(ud, { lastOpenedLibraryPath: second, aiAccessEnabled: true })
    r = await call(s, 'library_info')
    check(!r.isError && ut((r.json as J).library.name) === 'Second library', 'a library switch in settings.json is followed at the next call', r.text.slice(0, 120))
    writeSettings(ud, { lastOpenedLibraryPath: fx.library, aiAccessEnabled: true })
    r = await call(s, 'library_info')
    check(!r.isError && ut((r.json as J).library.name) === 'QA blot library', 'and back')
    const cacheBase = path.join(ud, 'review-packages')
    fs.mkdirSync(cacheBase, { recursive: true })
    const un = await unpackReviewPackage(fx.packagePath, cacheBase)
    writeSettings(ud, { lastOpenedLibraryPath: un.libraryRoot, aiAccessEnabled: true })
    r = await call(s, 'library_info')
    check(r.isError && r.text === MSG.reviewPackage, 'a review-package cache folder (userData/review-packages) is refused', r.text)
    const outsideCache = path.join(root, 'moved-cache')
    fs.cpSync(un.cacheDir, outsideCache, { recursive: true })
    writeSettings(ud, { lastOpenedLibraryPath: path.join(outsideCache, 'library'), aiAccessEnabled: true })
    r = await call(s, 'library_info')
    check(r.isError && r.text === MSG.reviewPackage, 'a package cache copied elsewhere (manifest.json beside library/) is refused', r.text)
    writeSettings(ud, { lastOpenedLibraryPath: fx.packagePath, aiAccessEnabled: true })
    r = await call(s, 'library_info')
    check(r.isError && r.text === MSG.reviewPackage, 'a .blotreview file is refused', r.text)
    writeSettings(ud, { lastOpenedLibraryPath: path.join(root, 'no such folder'), aiAccessEnabled: true })
    r = await call(s, 'library_info')
    check(r.isError && /not a BlotStudio library/.test(r.text) && !r.text.includes(root), 'a missing folder: refused without naming the path', r.text)
    writeSettings(ud, { lastOpenedLibraryPath: fx.library, aiAccessEnabled: true })
    await s.close()
    s = await startServer({ userData: ud, library: second })
    r = await call(s, 'library_info')
    check(!r.isError && ut((r.json as J).library.name) === 'Second library', '--library wins over lastOpenedLibraryPath', r.text.slice(0, 120))
    await s.close()

    // ---- 4. versions ----
    log.push('4. schema versions (AI-7)')
    const older = copyLibrary(fx.library, path.join(root, 'Older library'))
    setUserVersion(older, 31)
    const newer = copyLibrary(fx.library, path.join(root, 'Newer library'))
    setUserVersion(newer, SCHEMA_VERSION + 1)
    s = await startServer({ userData: ud, library: older })
    r = await call(s, 'library_info')
    check(r.isError && r.text === MSG.older, 'an older-schema library: the AI-7 upgrade text', r.text)
    await s.close()
    s = await startServer({ userData: ud, library: newer })
    r = await call(s, 'get_folder_tree')
    check(r.isError && r.text === MSG.newer, 'a newer-schema library: the AI-7 update text', r.text)
    await s.close()
    // Prompt 233 (AI-7 amended): the app leaves a library on v30 only when some crops block its crop upgrade; it has run the v32 crop_antibodies step on it by then
    const blocked = copyLibrary(fx.library, path.join(root, 'Blocked library'))
    setUserVersion(blocked, 30)
    const oldV30 = copyLibrary(fx.library, path.join(root, 'Old v30 library'))
    setUserVersion(oldV30, 30)
    const oldDb = new Database(path.join(oldV30, 'project.sqlite'))
    oldDb.exec('DROP TABLE crop_antibodies')
    oldDb.close()
    s = await startServer({ userData: ud, library: blocked })
    r = await call(s, 'library_info')
    check(r.isError && r.text === MSG.upgradeBlocked, 'a v30 library the app could not upgrade: the blocked-upgrade text, not "open it once"', r.text)
    r = await call(s, 'get_item', { kind: 'crop', id: fx.crops.actin })
    check(r.isError && r.text === MSG.upgradeBlocked, 'and every other tool says the same', r.text)
    await s.close()
    s = await startServer({ userData: ud, library: oldV30 })
    r = await call(s, 'library_info')
    check(r.isError && r.text === MSG.older, 'a v30 file the app never opened (no crop_antibodies table): still the "open it once" text', r.text)
    await s.close()
    check(fs.readFileSync(path.join(ud, 'mcp-log.txt'), 'utf8').includes('\tupgrade-blocked\t'), 'the call log holds the code upgrade-blocked (and no text)')

    // ---- 5. busy ----
    log.push('5. busy (AI-8)')
    const busy = copyLibrary(fx.library, path.join(root, 'Busy library'))
    s = await startServer({ userData: ud, library: busy })
    const writer = new Database(path.join(busy, 'project.sqlite'))
    try {
      writer.exec('BEGIN EXCLUSIVE')
      writer.prepare("UPDATE filesystem_items SET name = name || '' WHERE type = 'folder'").run()
      const release = setTimeout(() => writer.exec('ROLLBACK'), 1000)
      let t0 = Date.now()
      r = await call(s, 'library_info')
      clearTimeout(release)
      if (writer.inTransaction) writer.exec('ROLLBACK')
      check(!r.isError && Date.now() - t0 >= 800, `held 1 s: the call waited (${Date.now() - t0} ms) and succeeded`, r.text.slice(0, 120))
      writer.exec('BEGIN EXCLUSIVE')
      writer.prepare("UPDATE filesystem_items SET name = name || '' WHERE type = 'folder'").run()
      const release2 = setTimeout(() => writer.exec('ROLLBACK'), 7000)
      t0 = Date.now()
      r = await call(s, 'get_item', { kind: 'image', id: fx.images.actin })
      const waited = Date.now() - t0
      check(r.isError && r.text === MSG.busy, `held 7 s: the AI-8 text after one retry (${waited} ms)`, r.text)
      await new Promise((res) => setTimeout(res, Math.max(0, 7300 - waited)))
      clearTimeout(release2)
      if (writer.inTransaction) writer.exec('ROLLBACK')
      r = await call(s, 'library_info')
      check(!r.isError, 'after the write ends the same server answers again (no crash)')
    } finally {
      if (writer.inTransaction) writer.exec('ROLLBACK')
      writer.close()
      await s.close()
    }

    // ---- 6. stdout is JSON-RPC only (a raw spawn, no SDK in between) ----
    log.push('6. stdout carries only MCP messages (AI-13)')
    const lines = await rawSpawn(ud)
    callCount += 4
    const bad = lines.filter((l) => {
      try {
        return (JSON.parse(l) as J).jsonrpc !== '2.0'
      } catch {
        return true
      }
    })
    check(lines.length >= 5 && bad.length === 0, `every stdout line parses as JSON-RPC (${lines.length} lines)`, bad.slice(0, 2).join(' | '))

    // ---- 7. the call log ----
    log.push('7. the call log (AI-9)')
    const callLog = fs.readFileSync(path.join(ud, 'mcp-log.txt'), 'utf8').split('\n').filter(Boolean)
    check(callLog.length === callCount, `one line per call (${callLog.length} lines, ${callCount} calls)`)
    check(callLog.every((l) => /^\d{4}-\d\d-\d\dT[\d:.]+Z\t[a-z_]+\t[a-z-]+\t\d+\t.+$/.test(l)), 'every line: UTC time, tool, outcome, bytes, library', callLog.find((l) => !/^\d{4}-\d\d-\d\dT[\d:.]+Z\t[a-z_]+\t[a-z-]+\t\d+\t.+$/.test(l)) ?? '')
    const logText = callLog.join('\n')
    check(!sentinels.some((x) => logText.includes(x)) && !logText.includes(root) && !logText.includes('anti-ERK'), 'the log holds no seeded user text, no result contents and no path')
    check(/\toff\t/.test(logText) && /\tbusy\t/.test(logText) && /\tok\t/.test(logText) && /\tunknown_tool\t/.test(logText), 'the log records ok, off, busy and an unknown tool')
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
}

// initialize + three calls written straight to the server's stdin; every stdout line collected
function rawSpawn(userData: string): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [BUILT_SERVER], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', BS_USER_DATA: userData }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    let out = ''
    child.stdout.on('data', (d: Buffer) => (out += d.toString('utf8')))
    child.on('error', reject)
    child.on('close', () => resolve(out.split('\n').filter((l) => l.trim() !== '')))
    const send = (m: unknown): boolean => child.stdin.write(`${JSON.stringify(m)}\n`)
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'raw', version: '1' } } })
    send({ jsonrpc: '2.0', method: 'notifications/initialized' })
    send({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
    send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'library_info', arguments: {} } })
    send({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'get_folder_tree', arguments: {} } })
    send({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'get_item', arguments: { kind: 'image', id: 'nope' } } })
    send({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'get_item', arguments: { kind: 'crop', id: 'nope' } } })
    setTimeout(() => child.stdin.end(), 3000)
    setTimeout(() => child.kill(), 20000)
  })
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-mcp-core: all checks passed' : `verify-mcp-core: ${failures} FAILED`)
  if (process.env['BS_VERIFY_LOG']) fs.writeFileSync(process.env['BS_VERIFY_LOG'], log.join('\n') + '\n')
  app.exit(failures === 0 ? 0 : 1)
}

app.on('window-all-closed', () => undefined)
void app.whenReady().then(main)
