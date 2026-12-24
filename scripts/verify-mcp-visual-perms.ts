// Prompt 232 (spec 10D AI-16) - the PICTURE PERMISSIONS of the read-only MCP server, through the SDK client against the BUILT out/main/mcp.js, on a SYNTHETIC
// library (scripts/helpers/mcpFixture.ts). settings.json is rewritten between calls; the server reads it fresh on every call:
//  - `aiAllow` missing: every picture tool says its thing is turned off; library_info.allowed = [text]; text tools still answer;
//  - each permission off on its own: exactly the tools (and modes / overlays) that need it refuse with its text, every other picture tool still answers;
//  - anything but exactly `true` is off; the AI access switch off beats every permission; a refused call is logged as `not-allowed` without its arguments.
//   npm run build && npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-mcp-visual-perms.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { BUILT_SERVER, MSG, hashTree, startServer, treeDifferences, writeSettings, type ServerSession } from './helpers/mcpHarness'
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
const OFF = {
  images: 'Images are turned off in BlotStudio Settings > AI assistants.',
  original: 'Original image data is turned off in BlotStudio Settings > AI assistants.',
  overlays: 'Crops, MW marks and regions on images are turned off in BlotStudio Settings > AI assistants.',
  profiles: 'Quantification profiles are turned off in BlotStudio Settings > AI assistants.'
}
type Perm = keyof typeof OFF

async function run(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `${process.env['BS_TEMP_PREFIX'] ?? 'bs'}-mcp-perms-`))
  try {
    check(fs.existsSync(BUILT_SERVER), 'out/main/mcp.js exists (npm run build)')
    const fx = await buildMcpFixture(root)
    const db = new Database(path.join(fx.library, 'project.sqlite'), { readonly: true })
    const region = (db.prepare("SELECT id FROM quantification_regions WHERE image_id = ? AND role = 'signal' ORDER BY entry_number LIMIT 1").get(fx.images.phospho) as { id: string }).id
    db.close()
    const ud = path.join(root, 'ud-mcp')
    const settings = (allow: unknown, access = true): void => writeSettings(ud, { lastOpenedLibraryPath: fx.library, aiAccessEnabled: access, ...(allow === undefined ? {} : { aiAllow: allow }) })
    const before = hashTree(fx.library)
    // every picture call shape and the permissions it needs
    const calls: Array<{ name: string; args: Record<string, unknown>; needs: Perm[] }> = [
      { name: 'view_image', args: { imageId: fx.images.actin }, needs: ['images'] },
      { name: 'view_image', args: { imageId: fx.images.actin, mode: 'original' }, needs: ['original'] },
      { name: 'view_image', args: { imageId: fx.images.actin, overlays: ['crops'] }, needs: ['images', 'overlays'] },
      { name: 'view_crop', args: { cropId: fx.crops.actin }, needs: ['images'] },
      { name: 'view_folder', args: {}, needs: ['images'] },
      { name: 'view_quantification', args: { imageId: fx.images.phospho }, needs: ['images', 'overlays'] },
      { name: 'get_profile', args: { regionId: region }, needs: ['profiles'] }
    ]
    settings(undefined)
    const s: ServerSession = await startServer({ userData: ud })
    const sweep = async (state: string, allow: Record<Perm, boolean>): Promise<void> => {
      let ok = 0
      for (const c of calls) {
        const r = await s.callRaw(c.name, c.args)
        const missing = c.needs.find((p) => !allow[p])
        const text = r.isError ? String(r.content[0]?.text) : ''
        const good = missing ? r.isError && text === OFF[missing] && r.images.length === 0 : !r.isError && r.images.length >= 1
        if (good) ok++
        else check(false, `${state}: ${c.name} ${JSON.stringify(c.args).slice(0, 60)}`, missing ? `expected "${OFF[missing]}", got ${r.isError ? text : 'a picture'}` : `expected a picture, got ${text}`)
      }
      check(ok === calls.length, `${state}: ${ok} of ${calls.length} picture calls answered or refused exactly as the permissions say`)
    }
    // 1. no aiAllow at all: everything off
    const none = { images: false, original: false, overlays: false, profiles: false }
    await sweep('aiAllow missing', none)
    let info = (await s.call('library_info')).json as J
    check(JSON.stringify(info?.allowed) === '["text"]', `aiAllow missing: library_info.allowed = ${JSON.stringify(info?.allowed)}`)
    const text = await s.call('get_item', { kind: 'image', id: fx.images.actin })
    check(!text.isError, 'text tools still answer with every picture permission off')
    // 2. all on
    const all = { images: true, original: true, overlays: true, profiles: true }
    settings(all)
    await sweep('all on', all)
    info = (await s.call('library_info')).json as J
    check(JSON.stringify(info?.allowed) === '["text","images","original","overlays","profiles"]', `all on: library_info.allowed = ${JSON.stringify(info?.allowed)}`)
    // 3. each permission off on its own (read fresh on the very next call)
    for (const p of Object.keys(OFF) as Perm[]) {
      const allow = { ...all, [p]: false }
      settings(allow)
      await sweep(`${p} off`, allow)
      info = (await s.call('library_info')).json as J
      check(!(info?.allowed as string[]).includes(p) && (info?.allowed as string[]).length === 4, `${p} off: library_info.allowed leaves it out`)
    }
    // 4. anything but exactly true is off
    settings({ images: 'yes', original: 1, overlays: 'true', profiles: null })
    await sweep('non-boolean values', none)
    // 5. the access switch off beats every permission
    settings(all, false)
    let offCount = 0
    for (const c of calls) {
      const r = await s.callRaw(c.name, c.args)
      if (r.isError && r.content[0]?.text === MSG.off) offCount++
    }
    check(offCount === calls.length, `access switch off: all ${calls.length} picture calls say "${MSG.off}"`)
    check(s.transportErrors.length === 0, 'no transport error')
    await s.close()
    // the call log: refusals logged as not-allowed, never an argument
    const logText = fs.readFileSync(path.join(ud, 'mcp-log.txt'), 'utf8')
    check(/\tview_image\tnot-allowed\t/.test(logText) && /\tget_profile\tnot-allowed\t/.test(logText), 'call log: refused picture calls are logged as not-allowed')
    check(!logText.includes(fx.images.actin) && !logText.includes(region) && !logText.includes('original'), 'call log: no argument (ids, mode) is written')
    check(treeDifferences(before, hashTree(fx.library)).length === 0, 'the library is byte-identical after every call')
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
  console.log(failures === 0 ? 'verify-mcp-visual-perms: all checks passed' : `verify-mcp-visual-perms: ${failures} FAILED`)
  if (process.env['BS_VERIFY_LOG']) fs.writeFileSync(process.env['BS_VERIFY_LOG'], log.join('\n') + '\n')
  app.exit(failures === 0 ? 0 : 1)
}

app.on('window-all-closed', () => undefined)
void app.whenReady().then(main)
