// Prompt 229 (spec 10D AI-7, AI-14) - the READ-ONLY PROOF of the MCP server, on a SYNTHETIC library in a temp folder (never a user's):
// every tool, with every kind and page, is called against the library; after EACH call the server's own handle reported total_changes() = 0 (test-only stderr
// line, BS_MCP_TEST_TOTAL_CHANGES=1) and every file of the library folder is byte-identical (SHA-256), with no new -journal / -wal / -shm file.
// A refused call (an item in the Recycle Bin, a missing id) is read-only too. Prompt 230: the four retrieval tools are in the list.
//   npm run build && npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-mcp-readonly.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { BUILT_SERVER, hashTree, startServer, treeDifferences, writeSettings } from './helpers/mcpHarness'
import { buildMcpFixture } from './helpers/mcpFixture'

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

async function run(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `${process.env['BS_TEMP_PREFIX'] ?? 'bs'}-mcp-ro-`))
  try {
    check(fs.existsSync(BUILT_SERVER), 'out/main/mcp.js exists (npm run build)')
    const fx = await buildMcpFixture(root)
    const ud = path.join(root, 'ud-mcp')
    writeSettings(ud, { lastOpenedLibraryPath: fx.library, aiAccessEnabled: true })
    const before = hashTree(fx.library)
    check(before.has('project.sqlite') && ![...before.keys()].some((f) => /-(journal|wal|shm)$/.test(f)), `baseline: ${before.size} files, no journal`)

    const s = await startServer({ userData: ud })
    const first = (await s.call('get_folder_tree')).json as J
    const calls: Array<[string, Record<string, unknown>]> = [
      ['library_info', {}],
      ['get_folder_tree', {}],
      ['get_folder_tree', { cursor: first.nextCursor }],
      ['get_folder_tree', { folderId: fx.folders.paper, depth: 5 }],
      ['get_folder_tree', { folderId: fx.folders.many, depth: 1 }],
      ['get_item', { kind: 'image', id: fx.images.actin }],
      ['get_item', { kind: 'image', id: fx.images.phospho }],
      ['get_item', { kind: 'crop', id: fx.crops.actin }],
      ['get_item', { kind: 'crop', id: fx.crops.phospho }],
      ['get_item', { kind: 'figure', id: fx.figures.chart }],
      ['get_item', { kind: 'figure', id: fx.figures.review }], // in the Recycle Bin: refused, still read-only
      ['get_item', { kind: 'image', id: 'missing' }],
      // Prompt 230: the four retrieval tools (get_figure_text reads stored facts only: no statistics cache filled, no display migration run)
      ['search_library', { query: 'a' }],
      ['search_library', { query: 'erk', kinds: ['crops'] }],
      ['get_quantification_table', { imageId: fx.images.phospho }],
      ['get_quantification_table', { imageId: fx.images.actin }],
      ['get_figure_text', { figureId: fx.figures.chart }],
      ['get_figure_text', { figureId: fx.figures.review }], // in the Recycle Bin: refused
      ['find_by_antibody', { antibody: 'erk' }],
      ['find_by_antibody', { productCode: 'sc' }]
    ]
    let allZero = true
    let allSame = true
    for (const [name, args] of calls) {
      const r = await s.call(name, args)
      const tc = await s.lastTotalChanges()
      const diffs = treeDifferences(before, hashTree(fx.library))
      if (tc !== 0) allZero = false
      if (diffs.length) allSame = false
      check(tc === 0 && diffs.length === 0, `${name} ${JSON.stringify(args).slice(0, 60)}: total_changes ${tc}, library byte-identical`, `${r.isError ? 'error ' : ''}${diffs.join(', ')}`)
    }
    check(allZero && allSame, `every one of ${calls.length} calls: total_changes() 0 and every file's SHA-256 unchanged`)
    check(s.transportErrors.length === 0, 'no transport error (stdout held only JSON-RPC)', s.transportErrors.join(' | '))
    await s.close()
    const after = hashTree(fx.library)
    check(treeDifferences(before, after).length === 0, 'after the server closed: the library folder byte-identical, no -journal / -wal / -shm left')
    check(fs.existsSync(path.join(ud, 'mcp-log.txt')) && !fs.existsSync(path.join(fx.library, 'mcp-log.txt')), 'the call log is in userData, never in the library')
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-mcp-readonly: all checks passed' : `verify-mcp-readonly: ${failures} FAILED`)
  if (process.env['BS_VERIFY_LOG']) fs.writeFileSync(process.env['BS_VERIFY_LOG'], log.join('\n') + '\n')
  app.exit(failures === 0 ? 0 : 1)
}

app.on('window-all-closed', () => undefined)
void app.whenReady().then(main)
