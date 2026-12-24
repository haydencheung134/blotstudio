// Prompt 230 (spec 10D AI-11) - the four retrieval tools of the read-only MCP server, driven as a real MCP client drives them (SDK Client, Electron in node mode on
// the built out/main/mcp.js), on SYNTHETIC libraries in a temp folder (never a user's):
//  1. search_library: the SAME rows, in the same order, as the app's own searchLibrary (7.1.10) for several queries (AND, case, Greek folding, kinds); paging of 60
//     folders; the Recycle Bin excluded; bad arguments refused;
//  2. get_quantification_table: every value equals the app's getQuantResults (the Quantify table) once the cache is filled, incl. the loading-control columns of a
//     set; a stale region (and a stale Background) reads `not computed - ...`, every derived value too, `stale: true`; nothing is measured (the region stays stale);
//  3. get_figure_text: for figures whose caches exist the legend and methods text EQUAL the ones a real passport export of the figure writes (writePassportOnly on a
//     COPY of the library); with the statistics cache removed, the parts that need it read `not available without opening the figure in BlotStudio`;
//  4. find_by_antibody: antibody text, product code, both, Greek folding, the whole record, its image and figures; the Recycle Bin excluded.
//   npm run build && npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-mcp-tools.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { randomUUID } from 'node:crypto'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { searchLibrary } from '../src/main/db/librarySearchRepository'
import { createQuantRegion, getQuantResults } from '../src/main/db/quantificationRepository'
import { writePassportOnly } from '../src/main/passport/exportWithPassport'
import { STORED_STATS_ALGO_VERSION } from '../src/main/passport/collectStoredFacts'
import { IMAGE_STATS_ALGO_VERSION } from '../src/main/import/imageStats'
import { buildQuantColumns } from '../src/shared/quantTable'
import { NOT_AVAILABLE_TEXT } from '../src/shared/passport/legendText'
import type { LibrarySearchKind } from '../src/shared/librarySearchTypes'
import type { PassportJson } from '../src/shared/passport/passportTypes'
import { BUILT_SERVER, MSG, startServer, writeSettings, type ServerSession } from './helpers/mcpHarness'
import { buildMcpFixture, copyLibrary, type McpFixture } from './helpers/mcpFixture'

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
const NOT_COMPUTED = 'not computed - open the image in Quantify once'
const PKG_VERSION = (JSON.parse(fs.readFileSync('package.json', 'utf8')) as { version: string }).version

async function json(s: ServerSession, name: string, args: Record<string, unknown>): Promise<J> {
  const r = await s.call(name, args)
  if (r.isError || !r.json) throw new Error(`${name} ${JSON.stringify(args)} -> ${r.text}`)
  return r.json as J
}

// every page of a paged tool
async function allPages(s: ServerSession, name: string, args: Record<string, unknown>, list: string): Promise<J[]> {
  const out: J[] = []
  let cursor: string | null = null
  for (let i = 0; i < 20; i++) {
    const page = await json(s, name, cursor ? { ...args, cursor } : args)
    out.push(...(page[list] as J[]))
    cursor = page.nextCursor as string | null
    if (!cursor) break
  }
  return out
}

function withDb<T>(library: string, work: (db: Database.Database) => T): T {
  const db = new Database(path.join(library, 'project.sqlite'))
  try {
    db.pragma('foreign_keys = ON')
    return work(db)
  } finally {
    db.close()
  }
}

async function searchChecks(s: ServerSession, fx: McpFixture): Promise<void> {
  log.push('1. search_library')
  // a Greek protein name and a second antibody record, set on the library before the server starts reading it
  withDb(fx.library, (db) => {
    db.prepare("UPDATE annotations SET protein_name = 'α-Tubulin' WHERE id = ?").run(fx.crops.actin)
    db.prepare("INSERT INTO crop_antibodies (annotation_id, antibody, product_code, dilution, supplier, updated_at) VALUES (?, 'anti-β-actin', 'AB-8227', '1:5000', 'Abcam', ?)").run(fx.crops.actin, new Date().toISOString())
  })
  const queries: Array<[string, LibrarySearchKind[] | null]> = [
    ['Phospho', null],
    ['erk', ['crops']],
    ['ALPHA tubulin', null],
    ['β actin', null],
    ['batch', ['folders']],
    ['figure', null],
    ['2000 erk', null],
    ['reviewer', null]
  ]
  const app = withDb(fx.library, (db) => queries.map(([q, kinds]) => searchLibrary(db, { q, kinds: kinds ?? ['imagesAndSets', 'folders', 'figures', 'crops', 'figureText'], limit: 100000 })))
  for (let i = 0; i < queries.length; i++) {
    const [q, kinds] = queries[i]
    const rows = await allPages(s, 'search_library', kinds ? { query: q, kinds } : { query: q }, 'results')
    const ours = rows.map((r) => `${r.kind}:${r.id}:${ut(r.name)}:${ut(r.folderPath)}:${r.matchedIn?.field}:${ut(r.matchedIn?.snippet)}`)
    const theirs = app[i].rows.map((r) => `${r.kind}:${r.id}:${r.title}:${r.path}:${r.matchedField}:${r.snippet}`)
    check(ours.length === theirs.length && ours.every((x, k) => x === theirs[k]), `"${q}"${kinds ? ` kinds ${kinds.join(',')}` : ''}: the app's own ${theirs.length} rows in the app's order`, `${ours.slice(0, 2).join(' | ')} vs ${theirs.slice(0, 2).join(' | ')}`)
  }
  check(app[1].rows.some((r) => r.id === fx.crops.phospho), '"erk" finds the Phospho crop (antibody record)')
  check(app[2].rows.some((r) => r.id === fx.crops.actin && r.matchedField === 'protein name'), '"ALPHA tubulin" finds α-Tubulin (Greek folded, case ignored, AND)')
  check(app[4].rows.length === 60, '"batch" kinds folders: 60 folders')
  check(app[7].rows.length === 0, '"reviewer": Figure 3 (in the Recycle Bin) is not found')
  const first = await json(s, 'search_library', { query: 'batch', kinds: ['folders'] })
  check(first.results.length === 50 && first.total === 60 && typeof first.nextCursor === 'string' && first.totalsByKind.folders === 60, 'paging: 50 of 60 with a cursor, totals by kind')
  const second = await json(s, 'search_library', { query: 'batch', kinds: ['folders'], cursor: first.nextCursor })
  check(second.results.length === 10 && second.nextCursor === null, 'paging: the second page holds the last 10')
  const crossed = await s.call('search_library', { query: 'phospho', cursor: first.nextCursor })
  check(crossed.isError && crossed.text === MSG.badCursor, 'a cursor of another query is refused', crossed.text)
  for (const [args, what] of [[{}, 'no query'], [{ query: '   ' }, 'a blank query'], [{ query: 'x', kinds: ['pixels'] }, 'an unknown kind'], [{ query: 'x', kinds: 'crops' }, 'kinds not a list']] as const) {
    const r = await s.call('search_library', args as Record<string, unknown>)
    check(r.isError && !/[A-Za-z]:\\/.test(r.text), `${what}: refused with a plain message`, r.text)
  }
  const hit = (await json(s, 'search_library', { query: 'erk', kinds: ['crops'] })).results[0] as J
  log.push(`  fields search_library: ${Object.keys(await json(s, 'search_library', { query: 'erk', kinds: ['crops'] })).join(', ')}; a result: ${JSON.stringify(hit)}`)
  check(hit && ut(hit.name) !== null && ut(hit.folderPath) !== null && typeof hit.matchedIn?.field === 'string' && ut(hit.matchedIn?.snippet) !== null, 'a result: kind, id, name / folder path / snippet as userText, matched-in field', JSON.stringify(hit).slice(0, 200))
}

function expectedTable(rows: Awaited<ReturnType<typeof getQuantResults>>): Array<Record<string, string>> {
  const columns = buildQuantColumns(rows)
  return rows.map((row) => Object.fromEntries(columns.map((c) => [c.header, c.copyValue(row)])))
}

// the server's value as the app's clipboard text (full precision, blank for a dash)
const asCopy = (v: unknown): string => (v === null ? '' : String(v))

async function quantChecks(root: string, fx: McpFixture, ud: string): Promise<void> {
  log.push('2. get_quantification_table')
  // a copy with the two images in a set, Actin the loading control with six lanes and a Background (test setup through the app's own repository)
  const lib = copyLibrary(fx.library, path.join(root, 'Quant copy'))
  const now = new Date().toISOString()
  let appRows!: Awaited<ReturnType<typeof getQuantResults>>
  let plainRows!: Awaited<ReturnType<typeof getQuantResults>>
  {
    const db = openOrCreateProjectDatabase(lib)
    try {
      plainRows = await getQuantResults(db, lib, fx.images.phospho) // fills the cache (the app's own lazy write)
      const setId = randomUUID()
      db.prepare("INSERT INTO filesystem_items (id, parent_id, type, name, is_archived, sort_order, created_at, last_edited_at) VALUES (?, NULL, 'imageSet', 'ERK set', 0, 0, ?, ?)").run(setId, now, now)
      db.prepare("UPDATE images SET image_set_id = ?, channel_slot = 'C1', quant_is_control = 1 WHERE id = ?").run(setId, fx.images.actin)
      db.prepare("UPDATE images SET image_set_id = ?, channel_slot = 'C2' WHERE id = ?").run(setId, fx.images.phospho)
      const laneW = 100
      createQuantRegion(db, { imageId: fx.images.actin, role: 'background', tool: 'rectangle', geometry: { x: 4, y: 4, width: 40, height: 30, rotationDeg: 0 } })
      for (let i = 0; i < 6; i++) createQuantRegion(db, { imageId: fx.images.actin, role: 'signal', tool: 'rectangle', geometry: { x: i * laneW + 12, y: 78, width: laneW - 24, height: 64, rotationDeg: 0 } })
      await getQuantResults(db, lib, fx.images.phospho)
      appRows = await getQuantResults(db, lib, fx.images.phospho) // every region fresh now: the table the app shows
    } finally {
      db.close()
    }
  }
  const s = await startServer({ userData: ud, library: lib })
  try {
    let t = await json(s, 'get_quantification_table', { imageId: fx.images.phospho })
    const want = expectedTable(appRows)
    const columns = buildQuantColumns(appRows).map((c) => c.header)
    check(JSON.stringify(t.columns) === JSON.stringify(columns), `columns as the Quantify table: ${columns.join(' | ')}`, JSON.stringify(t.columns))
    check(columns.includes('Control value') && columns.includes('Normalised') && columns.includes('Channel'), 'the set has a loading control: Channel, Control value, Normalised shown')
    const got = (t.rows as J[]).map((r) => Object.fromEntries(columns.map((h) => [h, asCopy(r[h])])))
    const same = got.length === want.length && got.every((r, i) => columns.every((h) => r[h] === want[i][h]))
    check(same && t.stale === false && t.total === appRows.length, `every value of ${want.length} rows x ${columns.length} columns equals the app's (saved values, full precision)`, `${JSON.stringify(got[0])} vs ${JSON.stringify(want[0])}`)
    check((t.rows as J[]).some((r) => typeof r['Normalised'] === 'number'), 'normalised values present (from the control channel cache)')
    check(ut(t.image?.name)?.startsWith('Phospho') === true, 'the image name as userText')
    log.push(`  fields get_quantification_table: ${Object.keys(t).join(', ')}; row 1: ${JSON.stringify((t.rows as J[])[0])}`)

    // a region changed in the app (stale): its numbers and every derived value read not computed; raw values of fresh regions stay
    const lane2 = withDb(lib, (db) => (db.prepare("SELECT id FROM quantification_regions WHERE image_id = ? AND entry_number = 2").get(fx.images.phospho) as { id: string }).id)
    withDb(lib, (db) => db.prepare('UPDATE quantification_regions SET results_stale = 1 WHERE id = ?').run(lane2))
    t = await json(s, 'get_quantification_table', { imageId: fx.images.phospho })
    const r1 = (t.rows as J[]).find((r) => r.Entry === '1')!
    const r2 = (t.rows as J[]).find((r) => r.Entry === '2')!
    check(t.stale === true && typeof t.note === 'string' && t.note.includes(NOT_COMPUTED), 'one stale region: stale true and the AI-11 note', JSON.stringify(t.note))
    check(r2['Raw Integrated Density'] === NOT_COMPUTED && r2['Area'] === NOT_COMPUTED && r2['Background Subtracted Value'] === NOT_COMPUTED, 'the stale region: its values read not computed')
    check(asCopy(r1['Raw Integrated Density']) === want[0]['Raw Integrated Density'] && asCopy(r1['Background Subtracted Value']) === want[0]['Background Subtracted Value'], 'a fresh region: raw and background-subtracted values still returned')
    check(['Scaled BS (0-1)', 'Control value', 'Normalised', 'Scaled Normalised (0-1)'].every((h) => (t.rows as J[]).every((r) => r[h] === NOT_COMPUTED)), 'every derived value (scaled, control, normalised) reads not computed')
    const still = withDb(lib, (db) => (db.prepare('SELECT results_stale AS s FROM quantification_regions WHERE id = ?').get(lane2) as { s: number }).s)
    check(still === 1, 'the server measured nothing: the region is still stale')
    // a stale Background: every Signal row's background-subtracted value is not computed
    withDb(lib, (db) => {
      db.prepare('UPDATE quantification_regions SET results_stale = 0 WHERE id = ?').run(lane2)
      db.prepare("UPDATE quantification_regions SET results_stale = 1 WHERE image_id = ? AND role = 'background'").run(fx.images.phospho)
    })
    t = await json(s, 'get_quantification_table', { imageId: fx.images.phospho })
    check((t.rows as J[]).filter((r) => r.Type === 'Signal').every((r) => r['Background Subtracted Value'] === NOT_COMPUTED && typeof r['Raw Integrated Density'] === 'number'), 'a stale Background: Signal raw values returned, background-subtracted not computed')
    // a stale region on the CONTROL channel makes the normalised values not computed
    withDb(lib, (db) => {
      db.prepare("UPDATE quantification_regions SET results_stale = 0 WHERE image_id = ? AND role = 'background'").run(fx.images.phospho)
      db.prepare("UPDATE quantification_regions SET results_stale = 1 WHERE image_id = ? AND entry_number = 1").run(fx.images.actin)
    })
    t = await json(s, 'get_quantification_table', { imageId: fx.images.phospho })
    check(t.stale === true && (t.rows as J[]).every((r) => r['Normalised'] === NOT_COMPUTED) && (t.rows as J[]).some((r) => typeof r['Raw Integrated Density'] === 'number'), 'a stale control-channel region: normalised not computed, own raw values returned')
    const none = await json(s, 'get_quantification_table', { imageId: fx.images.actin })
    check(Array.isArray(none.rows) && none.rows.length === 7 && (none.rows as J[]).every((r) => typeof r.Channel === 'string' && r.Channel.includes('(LC)')), 'the control channel itself: its rows, Channel marked (LC)', JSON.stringify(none.rows?.[0]))
    const miss = await s.call('get_quantification_table', { imageId: 'nope' })
    check(miss.isError && /no live image/i.test(miss.text), 'an unknown image id is refused', miss.text)
  } finally {
    await s.close()
  }
  check(plainRows.length === 7, 'fixture: the Phospho image has six lanes and a Background')
}

async function figureTextChecks(root: string, fx: McpFixture, ud: string): Promise<void> {
  log.push('3. get_figure_text')
  check(STORED_STATS_ALGO_VERSION === IMAGE_STATS_ALGO_VERSION, `the stored-statistics algorithm the server trusts (${STORED_STATS_ALGO_VERSION}) is the app's (${IMAGE_STATS_ALGO_VERSION})`)
  // a copy with Figure 3 (both images) back out of the Recycle Bin: two figures, three panels
  const lib = copyLibrary(fx.library, path.join(root, 'Text copy'))
  withDb(lib, (db) => db.prepare('UPDATE filesystem_items SET parent_id = NULL WHERE id = ?').run(fx.figures.review))
  const statsRows = withDb(lib, (db) => (db.prepare('SELECT COUNT(*) AS n FROM image_stats').get() as { n: number }).n)
  check(statsRows === 2, `fixture: both images have stored statistics (${statsRows})`)
  const s = await startServer({ userData: ud, library: lib })
  const served: Record<string, J> = {}
  try {
    for (const id of [fx.figures.chart, fx.figures.review]) served[id] = await json(s, 'get_figure_text', { figureId: id })
    const r = await s.call('get_figure_text', { figureId: 'nope' })
    check(r.isError && /no live figure/i.test(r.text), 'an unknown figure id is refused', r.text)
  } finally {
    await s.close()
  }
  // the real export path on a COPY of that copy (it reads pixels and may fill caches)
  const exportLib = copyLibrary(lib, path.join(root, 'Export copy'))
  const out = path.join(root, 'passports')
  fs.mkdirSync(out, { recursive: true })
  const db = openOrCreateProjectDatabase(exportLib)
  try {
    for (const id of [fx.figures.chart, fx.figures.review]) {
      const folder = path.join(out, id)
      fs.mkdirSync(folder)
      const o = await writePassportOnly(db, exportLib, { panelId: id, folder, layout: null, failedCropCells: 0, sourceChangedSinceLock: false, appVersion: PKG_VERSION })
      if (o.state !== 'written') {
        check(false, `the real passport export of ${id} was written`, JSON.stringify(o))
        continue
      }
      const passport = JSON.parse(fs.readFileSync(path.join(folder, o.folderName, 'passport.json'), 'utf8')) as PassportJson
      const got = served[id]
      check(got.legendText === passport.legend.legendText, `${ut(got.figure?.title)}: the legend equals the passport export's`, `\n      server: ${JSON.stringify(got.legendText)}\n      export: ${JSON.stringify(passport.legend.legendText)}`)
      check(got.methodsText === passport.legend.methodsText, `${ut(got.figure?.title)}: the methods sentence equals the passport export's`, `\n      server: ${JSON.stringify(got.methodsText)}\n      export: ${JSON.stringify(passport.legend.methodsText)}`)
      check(got.complete === true && Array.isArray(got.notAvailable) && got.notAvailable.length === 0, `${ut(got.figure?.title)}: complete (every fact stored)`)
    }
  } finally {
    db.close()
  }
  log.push(`  fields get_figure_text: ${Object.keys(served[fx.figures.review]).join(', ')}; Figure 3: ${JSON.stringify(served[fx.figures.review])}`)
  check(/^P1/.test(served[fx.figures.review].legendText) && served[fx.figures.review].legendText.includes('P2'), 'Figure 3 has two panels in its legend', served[fx.figures.review].legendText)

  // the statistics cache missing, and a display migration pending: those parts are not available; nothing is computed or written
  const bare = copyLibrary(lib, path.join(root, 'Bare copy'))
  withDb(bare, (db) => {
    db.prepare('DELETE FROM image_stats WHERE image_id = ?').run(fx.images.phospho)
    db.prepare('UPDATE images SET display_migrated = 0 WHERE id = ?').run(fx.images.actin)
  })
  const s2 = await startServer({ userData: ud, library: bare })
  try {
    const a = await json(s2, 'get_figure_text', { figureId: fx.figures.chart })
    check(a.complete === false && a.legendText.includes(`display window ${NOT_AVAILABLE_TEXT}`) && a.legendText.includes(`greyscale or colour ${NOT_AVAILABLE_TEXT}`), 'statistics missing: the display window and colour parts read not available', a.legendText)
    check((a.notAvailable as string[]).some((x) => x.startsWith('display window')) && a.methodsText === served[fx.figures.chart].methodsText, 'notAvailable lists them; the methods sentence is unchanged', JSON.stringify(a.notAvailable))
    const b = await json(s2, 'get_figure_text', { figureId: fx.figures.review })
    const actinPanel = (b.legendText as string).split('\n').find((l: string) => l.includes(NOT_AVAILABLE_TEXT))
    check(b.complete === false && actinPanel !== undefined, 'a pending display migration: the display part reads not available', b.legendText)
  } finally {
    await s2.close()
  }
  const after = withDb(bare, (db) => ({
    stats: (db.prepare('SELECT COUNT(*) AS n FROM image_stats WHERE image_id = ?').get(fx.images.phospho) as { n: number }).n,
    migrated: (db.prepare('SELECT display_migrated AS m FROM images WHERE id = ?').get(fx.images.actin) as { m: number }).m
  }))
  check(after.stats === 0 && after.migrated === 0, 'the server filled no statistics cache and ran no display migration')
}

async function antibodyChecks(s: ServerSession, fx: McpFixture): Promise<void> {
  log.push('4. find_by_antibody')
  let r = await json(s, 'find_by_antibody', { antibody: 'ERK' })
  const c = (r.crops as J[])[0]
  log.push(`  fields find_by_antibody: ${Object.keys(r).join(', ')}; a crop: ${JSON.stringify(c)}`)
  check(r.total === 1 && c?.cropId === fx.crops.phospho, '"ERK": the Phospho crop', JSON.stringify(r).slice(0, 200))
  check(ut(c?.antibody?.antibody) === 'anti-ERK1/2' && ut(c?.antibody?.productCode) === 'sc-514302' && ut(c?.antibody?.dilution) === '1:2000' && ut(c?.antibody?.supplier) === 'Santa Cruz', 'the whole record as userText (antibody, product code, dilution, supplier)')
  check(c?.image?.id === fx.images.phospho && ut(c?.image?.folderPath) === '' && (c?.figuresUsingIt as J[]).map((f) => f.id).join() === fx.figures.chart, 'its image (folder path) and the live figures using it (not the Recycle Bin one)', JSON.stringify(c?.figuresUsingIt))
  r = await json(s, 'find_by_antibody', { productCode: 'SC-514' })
  check(r.total === 1 && (r.crops as J[])[0].cropId === fx.crops.phospho, 'product code, any case: found')
  r = await json(s, 'find_by_antibody', { antibody: 'erk', productCode: 'ab-8227' })
  check(r.total === 0, 'both given: both must match (none)')
  r = await json(s, 'find_by_antibody', { antibody: 'beta-ACTIN' })
  check(r.total === 1 && (r.crops as J[])[0].cropId === fx.crops.actin, '"beta-ACTIN" finds anti-β-actin (Greek folded)')
  r = await json(s, 'find_by_antibody', { antibody: 'anti' })
  check(r.total === 2, '"anti": both records')
  const bad = await s.call('find_by_antibody', {})
  check(bad.isError, 'no antibody and no product code: refused', bad.text)
}

async function run(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `${process.env['BS_TEMP_PREFIX'] ?? 'bs'}-mcp-tools-`))
  try {
    check(fs.existsSync(BUILT_SERVER), 'out/main/mcp.js exists (npm run build)')
    const fx = await buildMcpFixture(root)
    const ud = path.join(root, 'ud-mcp')
    writeSettings(ud, { lastOpenedLibraryPath: fx.library, aiAccessEnabled: true })
    const s = await startServer({ userData: ud })
    try {
      await searchChecks(s, fx)
      await antibodyChecks(s, fx)
      check(s.transportErrors.length === 0, 'no transport error', s.transportErrors.join(' | '))
    } finally {
      await s.close()
    }
    await quantChecks(root, fx, ud)
    await figureTextChecks(root, fx, ud)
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
  console.log(failures === 0 ? 'verify-mcp-tools: all checks passed' : `verify-mcp-tools: ${failures} FAILED`)
  if (process.env['BS_VERIFY_LOG']) fs.writeFileSync(process.env['BS_VERIFY_LOG'], log.join('\n') + '\n')
  app.exit(failures === 0 ? 0 : 1)
}

app.on('window-all-closed', () => undefined)
void app.whenReady().then(main)
