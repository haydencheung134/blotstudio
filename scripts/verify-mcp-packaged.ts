// Prompt 229 (spec 10D AI-13) - the launch from the UNPACKED packaged build (release/win-unpacked, made by `npx electron-builder --win --dir`; never an installer):
//   ELECTRON_RUN_AS_NODE=1 BS_USER_DATA=<temp> release/win-unpacked/BlotStudio.exe release/win-unpacked/resources/app.asar/out/main/mcp.js --library <temp library>
// driven by the SDK client; `library_info` answers with the library's name and the packaged app's version. SKIPS (with a clear line) when the unpacked build
// is missing or older than out/main/mcp.js. A SYNTHETIC library in a temp folder; the user's settings and libraries are never touched.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-mcp-packaged.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { BUILT_SERVER, hashTree, MSG, startServer, treeDifferences, writeSettings } from './helpers/mcpHarness'
import { buildMcpFixture } from './helpers/mcpFixture'
import { buildVisualFixture } from './helpers/mcpVisualFixture'
import { buildServerEntry } from '../src/main/aiAssistants/clientConfig'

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
const UNPACKED = path.resolve('release', 'win-unpacked')
const EXE = path.join(UNPACKED, 'BlotStudio.exe')
const ASAR = path.join(UNPACKED, 'resources', 'app.asar')
const PACKAGED_SCRIPT = path.join(ASAR, 'out', 'main', 'mcp.js')

function skipReason(): string | null {
  if (process.platform !== 'win32') return 'not Windows (the unpacked build is release/win-unpacked)'
  if (!fs.existsSync(EXE) || !fs.existsSync(ASAR)) return 'release/win-unpacked/ is missing (npm run build && npx electron-builder --win --dir --config electron-builder.yml)'
  if (!fs.existsSync(BUILT_SERVER)) return 'out/main/mcp.js is missing (npm run build)'
  if (fs.statSync(ASAR).mtimeMs < fs.statSync(BUILT_SERVER).mtimeMs) return 'release/win-unpacked/ is older than out/main/mcp.js (rebuild the unpacked build)'
  return null
}

async function run(): Promise<boolean> {
  const skip = skipReason()
  if (skip) {
    log.push(`SKIP: mcp-packaged: ${skip}`)
    return false
  }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `${process.env['BS_TEMP_PREFIX'] ?? 'bs'}-mcp-pkg-`))
  try {
    const fx = await buildMcpFixture(root)
    const ud = path.join(root, 'ud-mcp')
    writeSettings(ud, { aiAccessEnabled: false })
    const before = hashTree(fx.library)
    const s = await startServer({ userData: ud, library: fx.library, exe: EXE, script: PACKAGED_SCRIPT })
    let r = await s.call('library_info')
    check(r.isError && r.text === MSG.off, 'packaged: switch off -> the off text', r.text.slice(0, 120))
    writeSettings(ud, { aiAccessEnabled: true })
    r = await s.call('library_info')
    const pkgVersion = (JSON.parse(fs.readFileSync('package.json', 'utf8')) as { version: string }).version
    const info = r.json as J
    check(!r.isError && info?.library?.name?.userText === 'QA blot library', 'packaged: library_info names the --library library', r.text.slice(0, 200))
    check(info?.appVersion === pkgVersion && info?.schemaVersion === 35, `packaged: app version ${pkgVersion} (package.json read inside app.asar), schema 35`, `${info?.appVersion} ${info?.schemaVersion}`)
    check(info?.counts?.images === 2, 'packaged: better-sqlite3 loaded from app.asar.unpacked (counts read)', JSON.stringify(info?.counts))
    r = await s.call('get_item', { kind: 'crop', id: fx.crops.phospho })
    check(!r.isError && (r.json as J).antibody?.antibody?.userText === 'anti-ERK1/2', 'packaged: get_item works')
    check(s.transportErrors.length === 0, 'packaged: stdout held only JSON-RPC', s.transportErrors.join(' | '))
    await s.close()
    check(treeDifferences(before, hashTree(fx.library)).length === 0, 'packaged: the library folder byte-identical')
    check(fs.readFileSync(path.join(ud, 'mcp-log.txt'), 'utf8').split('\n').filter(Boolean).length === 3, 'packaged: three call-log lines in the temp userData')
    // Prompt 231: the entry of the app's own builder, run exactly as Claude Desktop would run it
    const ud2 = path.join(root, 'ud-config')
    writeSettings(ud2, { aiAccessEnabled: true, lastOpenedLibraryPath: fx.library })
    const entry = buildServerEntry({ exe: EXE, script: PACKAGED_SCRIPT, userData: ud2 })
    check(entry.command === EXE && entry.args.length === 1 && entry.args[0] === PACKAGED_SCRIPT && entry.env['ELECTRON_RUN_AS_NODE'] === '1' && entry.env['BS_USER_DATA'] === ud2, 'config: the builder gives the exe, the script alone and the two env values')
    const before2 = hashTree(fx.library)
    const c = await startServer({ userData: entry.env['BS_USER_DATA'], exe: entry.command, script: entry.args[0], env: entry.env })
    const tools = (await c.listTools()).map((t) => t.name).sort()
    check(tools.join(',') === 'compare_quantification,estimate_kda,find_by_antibody,get_chart_data,get_figure_layout,get_figure_methods,get_figure_text,get_folder_tree,get_item,get_profile,get_quantification_table,library_info,search_library,suggest_changes,suggest_figure,view_crop,view_figure,view_folder,view_image,view_quantification', 'config: tools/list answers all twenty tools (Prompt 306: suggest_figure; Prompt 266: suggest_changes; Prompt 232: five picture tools, Prompt 233: get_chart_data, Prompt 234: view_figure, Prompt 263: get_figure_layout, Prompt 264: estimate_kda)', tools.join(','))
    const calls: Array<[string, Record<string, unknown>]> = [
      ['library_info', {}],
      ['search_library', { query: 'Actin' }],
      ['get_folder_tree', {}],
      ['get_item', { kind: 'crop', id: fx.crops.phospho }],
      ['get_quantification_table', { imageId: fx.images.phospho }],
      ['get_figure_text', { figureId: fx.figures.chart }],
      ['find_by_antibody', { antibody: 'ERK' }]
    ]
    for (const [name, args] of calls) {
      const res = await c.call(name, args)
      check(!res.isError && res.json !== null && (res.json as J)['library'] !== undefined, `config, switch on: ${name} answers`, res.text.slice(0, 160))
    }
    writeSettings(ud2, { aiAccessEnabled: false, lastOpenedLibraryPath: fx.library })
    for (const [name, args] of calls) {
      const res = await c.call(name, args)
      check(res.isError && res.text === MSG.off, `config, switch off: ${name} says it is off`, res.text.slice(0, 120))
    }
    check(c.transportErrors.length === 0, 'config: stdout held only JSON-RPC', c.transportErrors.join(' | '))
    await c.close()
    check(treeDifferences(before2, hashTree(fx.library)).length === 0, 'config: the library folder byte-identical after fourteen calls')
    check(fs.readFileSync(path.join(ud2, 'mcp-log.txt'), 'utf8').split('\n').filter(Boolean).length === 14, 'config: fourteen call-log lines')
    // Prompt 233 (AI-16..AI-18): from the unpacked build, with the picture ticks ON, every picture tool once: a PNG comes back; then the ticks off: each says so
    const vis = await buildVisualFixture(path.join(root, 'visual'))
    const ud3 = path.join(root, 'ud-pictures')
    const allOn = { images: true, original: true, overlays: true, profiles: true }
    writeSettings(ud3, { aiAccessEnabled: true, lastOpenedLibraryPath: vis.library, aiAllow: allOn })
    const entry3 = buildServerEntry({ exe: EXE, script: PACKAGED_SCRIPT, userData: ud3 })
    const before3 = hashTree(vis.library)
    const p = await startServer({ userData: entry3.env['BS_USER_DATA'], exe: entry3.command, script: entry3.args[0], env: entry3.env })
    const pictureCalls: Array<[string, string, Record<string, unknown>]> = [
      ['view_image', 'display', { imageId: vis.img.lamin }],
      ['view_image', 'original', { imageId: vis.img.lamin, mode: 'original' }],
      ['view_image', 'overlays', { imageId: vis.images.actin, overlays: ['crops', 'mw', 'quant'] }],
      ['view_crop', '', { cropId: vis.crop.lamin }],
      ['view_folder', '', {}],
      ['view_quantification', '', { imageId: vis.images.phospho }],
      ['get_profile', '', { regionId: vis.regions.phosphoSignal1 }]
    ]
    const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    const libInfo = (await p.call('library_info')).json as J
    check(JSON.stringify(libInfo?.allowed) === '["text","images","original","overlays","profiles"]', 'pictures: library_info lists every permission as allowed', JSON.stringify(libInfo?.allowed))
    for (const [name, what, args] of pictureCalls) {
      const res = await p.callRaw(name, args)
      check(!res.isError && res.images.length >= 1 && res.images.every((b) => b.subarray(0, 8).equals(PNG)), `pictures, ticks on: ${name}${what ? ` (${what})` : ''} returns a PNG`, JSON.stringify(res.content.map((c) => c.type)) + ' ' + (res.json ? '' : (res.content[0]?.text ?? '').slice(0, 120)))
    }
    const chart = await p.call('get_chart_data', { id: vis.figures.chart })
    check(!chart.isError && (chart.json as J)?.chartCount === 1, 'pictures: get_chart_data answers from the packaged server', chart.text.slice(0, 160))
    // unticking Images makes the next view say so (settings.json is read on every call)
    writeSettings(ud3, { aiAccessEnabled: true, lastOpenedLibraryPath: vis.library, aiAllow: { ...allOn, images: false } })
    const off = await p.callRaw('view_image', { imageId: vis.img.lamin })
    check(off.isError && off.images.length === 0 && (off.content[0]?.text ?? '') === 'Images are turned off in BlotStudio Settings > AI assistants.', 'pictures: with Images unticked the next view_image says pictures are off', off.content[0]?.text ?? '')
    check(p.transportErrors.length === 0, 'pictures: stdout held only JSON-RPC', p.transportErrors.join(' | '))
    await p.close()
    check(treeDifferences(before3, hashTree(vis.library)).length === 0, 'pictures: the library folder byte-identical after the picture calls', treeDifferences(before3, hashTree(vis.library)).slice(0, 3).join(' | '))
    log.push(`  note command: ELECTRON_RUN_AS_NODE=1 BS_USER_DATA=<userData> "<install>\\BlotStudio.exe" "<install>\\resources\\app.asar\\out\\main\\mcp.js" [--library <folder>]`)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
  return true
}

async function main(): Promise<void> {
  let ran = false
  try {
    ran = await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(!ran && failures === 0 ? 'verify-mcp-packaged: SKIPPED (see the SKIP line above)' : failures === 0 ? 'verify-mcp-packaged: all checks passed' : `verify-mcp-packaged: ${failures} FAILED`)
  if (process.env['BS_VERIFY_LOG']) fs.writeFileSync(process.env['BS_VERIFY_LOG'], log.join('\n') + '\n')
  app.exit(failures === 0 ? 0 : 1)
}

app.on('window-all-closed', () => undefined)
void app.whenReady().then(main)
