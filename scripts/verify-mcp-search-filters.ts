// Prompt 265 (spec Rev 323 SF-1; 10D AI-4, AI-11, AI-14) - the FACTS filters of `search_library`, driven as a real MCP client drives it on a SYNTHETIC library
// (helpers/mcpFigureFixture + test-setup SQL on the temp copy: a second instrument and date on Lamin, a Greek antibody, a locked figure and a locked crop):
//  - each filter alone (kind, instrument, acquiredFrom / acquiredTo, bitDepth, antibody Greek-folded, usedInFigure, locked, hasQuantification, inFolder) against the answer
//    computed independently with plain SQL; combinations with AND (filter + filter, filter + text query); filters alone (no query) list items; paging as before;
//  - an unknown filter / argument -> an error naming the allowed ones; bad dates, bit depth and folder ids refused; no query and no filter refused as before;
//  - no private field or absolute path outside userText; read-only proof (AI-14): the library folder byte-identical and total_changes() 0 after every call.
//   npm run build && npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-mcp-search-filters.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import Database from 'better-sqlite3'
import { BUILT_SERVER, hashTree, startServer, stringsOutsideUserText, treeDifferences, writeSettings, type ServerSession } from './helpers/mcpHarness'
import { SENTINEL } from './helpers/mcpFixture'
import { buildFigureFixture } from './helpers/mcpFigureFixture'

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
const same = (a: string[], b: string[]): boolean => a.length === b.length && [...a].sort().every((x, i) => x === [...b].sort()[i])

async function run(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `${process.env['BS_TEMP_PREFIX'] ?? 'bs'}-mcp-filters-`))
  try {
    check(fs.existsSync(BUILT_SERVER), 'out/main/mcp.js exists (npm run build)')
    const fx = await buildFigureFixture(root)
    const q = new Database(path.join(fx.library, 'project.sqlite'))
    const sql = (text: string, ...params: unknown[]): J[] => q.prepare(text).all(...params) as J[]
    try {
      q.pragma('foreign_keys = ON')
      const now = new Date().toISOString()
      const acq = randomUUID()
      q.prepare(
        `INSERT INTO acquisitions (id, source_kind, instrument_vendor, instrument_model, acquired_at, scan_user, scan_comment, raw_metadata_text, imported_at)
         VALUES (?, 'channel-folder', 'Bio-Rad', 'ChemiDoc MP', '2026-11-05T09:30:00+01:00', ?, ?, ?, ?)`
      ).run(acq, SENTINEL.scanUser, SENTINEL.scanComment, SENTINEL.rawMetadata, now)
      q.prepare('UPDATE images SET acquisition_id = ? WHERE id = ?').run(acq, fx.img.lamin)
      q.prepare("INSERT OR REPLACE INTO crop_antibodies (annotation_id, antibody, product_code, dilution, supplier, updated_at) VALUES (?, 'anti-β-Lamin B1', 'ab16048', '1:2000', 'Abcam', ?)").run(fx.crop.lamin, now)
      q.prepare('UPDATE figure_panels SET locked_at = ? WHERE id = ?').run(now, fx.figures.chart)
      q.prepare('UPDATE annotations SET is_locked = 1 WHERE id = ?').run(fx.crops.actin)
    } catch (e) {
      q.close()
      throw e
    }
    // the independent expectations (plain SQL, written for this test)
    const liveFigure = "f.type IN ('figurePanel','figurePanelTemplate') AND f.is_archived = 0 AND (f.parent_id IS NULL OR f.parent_id NOT IN (SELECT id FROM filesystem_items WHERE is_archived = 1))"
    const ids = (rows: J[]): string[] => rows.map((r) => r['id'] as string)
    const imagesOf = (where: string, ...p: unknown[]): string[] => ids(sql(`SELECT i.id FROM images i JOIN filesystem_items f ON f.id = i.id LEFT JOIN acquisitions a ON a.id = i.acquisition_id WHERE f.is_archived = 0 AND i.image_set_id IS NULL AND ${where}`, ...p))
    const cropsOfImages = (imageIds: string[]): string[] => ids(sql(`SELECT id FROM annotations WHERE is_orphaned = 0 AND image_id IN (${imageIds.map(() => '?').join(',') || "''"})`, ...imageIds))
    const usedCrops = ids(sql(`SELECT DISTINCT c.crop_annotation_id AS id FROM figure_cells c JOIN figure_rows r ON r.id = c.row_id JOIN filesystem_items f ON f.id = r.panel_id WHERE c.crop_annotation_id IS NOT NULL AND ${liveFigure}`))
    const allCrops = ids(sql('SELECT a.id FROM annotations a JOIN filesystem_items f ON f.id = a.image_id WHERE a.is_orphaned = 0 AND f.is_archived = 0 AND (f.parent_id IS NULL OR f.parent_id NOT IN (SELECT id FROM filesystem_items WHERE is_archived = 1))'))
    const quantImages = ids(sql('SELECT DISTINCT image_id AS id FROM quantification_regions'))
    const ushort = imagesOf("i.pixel_format = 'ushort'")
    const odyssey = imagesOf('a.instrument_model LIKE ?', '%odyssey%')
    const odysseyCrops = cropsOfImages(odyssey)
    const ushortCrops = cropsOfImages(ushort)
    const standalone = imagesOf('1 = 1')
    q.close()

    const ud = path.join(root, 'ud-mcp')
    writeSettings(ud, { lastOpenedLibraryPath: fx.library, aiAccessEnabled: true, aiAllow: {} })
    const s: ServerSession = await startServer({ userData: ud })
    const baseline = hashTree(fx.library)
    let calls = 0
    const notReadOnly: string[] = []
    const readOnly = async (what: string): Promise<void> => {
      calls++
      const diffs = treeDifferences(baseline, hashTree(fx.library))
      const changes = await s.lastTotalChanges()
      if (diffs.length > 0 || changes !== 0) notReadOnly.push(`${what}: ${diffs.join(', ')} total_changes ${changes}`)
    }
    const all = async (args: Record<string, unknown>, what: string): Promise<J[]> => {
      const out: J[] = []
      let cursor: string | null = null
      for (let i = 0; i < 10; i++) {
        const r = await s.call('search_library', cursor ? { ...args, cursor } : args)
        await readOnly(`${what} page ${i + 1}`)
        if (r.isError) throw new Error(`${what}: ${r.text}`)
        out.push(...((r.json as J).results as J[]))
        cursor = (r.json as J).nextCursor
        if (!cursor) break
      }
      return out
    }
    const idsOf = (rows: J[], kind?: string): string[] => rows.filter((r) => kind === undefined || r.kind === kind).map((r) => r.id as string)
    const outsideAll: string[] = []
    try {
      const tools = await s.listTools()
      const def = tools.find((t) => t.name === 'search_library')
      check(/instrument/.test(def?.description ?? '') && /inFolder/.test(def?.description ?? '') && /usedInFigure/.test(def?.description ?? ''), 'tools/list: search_library describes the filters')
      // ---- one filter at a time
      let r = await all({ instrument: 'odyssey' }, 'instrument')
      check(same(idsOf(r, 'image'), odyssey) && same(idsOf(r, 'crop'), odysseyCrops) && idsOf(r, 'image').length === 1, 'instrument "odyssey" (model, contains, any case): the Phospho image and its crops', JSON.stringify(r.map((x) => x.kind)))
      check(!r.some((x) => x.kind === 'folder'), 'a folder has no instrument: left out')
      r = await all({ instrument: 'bio-rad', kind: 'image' }, 'instrument vendor')
      check(same(idsOf(r), [fx.img.lamin]), 'instrument "bio-rad" (vendor) + kind image: the Lamin image only')
      r = await all({ acquiredFrom: '2026-11-04' }, 'acquiredFrom')
      check(idsOf(r, 'image').join() === fx.img.lamin && !idsOf(r).includes(fx.images.phospho), 'acquiredFrom 2026-11-04: Lamin (11-05) only, not Phospho (11-03)')
      r = await all({ acquiredFrom: '2026-11-03', acquiredTo: '2026-11-03', kind: 'image' }, 'acquired between')
      check(same(idsOf(r), [fx.images.phospho]), 'acquired between 2026-11-03 and 2026-11-03 (inclusive): Phospho')
      r = await all({ acquiredTo: '2026-11-02', kind: 'image' }, 'acquiredTo')
      check(r.length === 0, 'acquiredTo 2026-11-02: nothing')
      r = await all({ bitDepth: 16, kind: 'image' }, 'bitDepth')
      check(same(idsOf(r), ushort) && ushort.includes(fx.img.lamin), `bitDepth 16 + kind image: the ${ushort.length} 16-bit standalone image(s)`, JSON.stringify([idsOf(r), ushort]))
      r = await all({ bitDepth: 16, kind: 'crop' }, 'bitDepth crop')
      check(same(idsOf(r), ushortCrops), 'bitDepth 16 + kind crop: the crops of those images')
      r = await all({ antibody: 'Β-LAMIN' }, 'antibody')
      check(same(idsOf(r, 'crop'), [fx.crop.lamin]), 'antibody "Β-LAMIN" (Greek capital beta) finds "anti-β-Lamin B1" (Greek folded, any case): the Lamin crop', JSON.stringify(idsOf(r)))
      check(idsOf(r, 'figure').includes(fx.layoutFigure) && idsOf(r, 'image').includes(fx.img.lamin), 'a figure and an image holding such a crop come with it')
      r = await all({ usedInFigure: true, kind: 'crop' }, 'usedInFigure')
      check(same(idsOf(r), usedCrops), `usedInFigure true + crop: the ${usedCrops.length} crops in live figures`, JSON.stringify([idsOf(r).length, usedCrops.length]))
      r = await all({ usedInFigure: false, kind: 'crop' }, 'not usedInFigure')
      check(same(idsOf(r), allCrops.filter((c) => !usedCrops.includes(c))) && r.length > 0, 'usedInFigure false + crop: the other live crops')
      r = await all({ locked: true }, 'locked')
      check(same(idsOf(r), [fx.figures.chart, fx.crops.actin]) || (same(idsOf(r, 'figure'), [fx.figures.chart]) && same(idsOf(r, 'crop'), [fx.crops.actin])), 'locked true: the locked figure and the locked crop (images are never locked)', JSON.stringify(r.map((x) => [x.kind, x.id])))
      r = await all({ locked: false, kind: 'figure' }, 'unlocked figures')
      check(idsOf(r).includes(fx.layoutFigure) && !idsOf(r).includes(fx.figures.chart), 'locked false + kind figure: the unlocked figures')
      r = await all({ hasQuantification: true, kind: 'image' }, 'hasQuantification')
      check(same(idsOf(r), quantImages.filter((i) => standalone.includes(i))), `hasQuantification true + image: the ${quantImages.length} image(s) with regions`, JSON.stringify([idsOf(r), quantImages]))
      r = await all({ hasQuantification: false, kind: 'image' }, 'no quantification')
      check(r.length > 0 && !idsOf(r).includes(fx.images.phospho), 'hasQuantification false + image: the others')
      r = await all({ inFolder: fx.folders.paper, kind: 'figure' }, 'inFolder')
      check(idsOf(r).includes(fx.figures.chart) && idsOf(r).includes(fx.layoutFigure), 'inFolder "Paper 1" (with subfolders) + kind figure: the figures in Paper 1 / Figures')
      r = await all({ inFolder: fx.folders.many, kind: 'figure' }, 'inFolder other')
      check(r.length === 0, 'inFolder "Many" + kind figure: none')
      r = await all({ inFolder: fx.folders.figures }, 'inFolder figures')
      check(idsOf(r).includes(fx.figures.chart) && idsOf(r, 'folder').length === 0, 'inFolder "Figures": its figure, no folder')
      r = await all({ kind: 'folder' }, 'kind folder')
      check(r.length >= 62 && r.every((x) => x.kind === 'folder'), `kind folder (no query): ${r.length} folders, paged`)
      const first = (await s.call('search_library', { kind: 'folder' })).json as J
      await readOnly('paging')
      check(first.results.length === 50 && typeof first.nextCursor === 'string' && first.totalsByKind.folders === first.total, 'paging as before: 50 per page, a cursor, totals by kind')
      // ---- AND with each other and with the query
      r = await all({ hasQuantification: true, instrument: 'odyssey', bitDepth: 8, kind: 'image' }, 'four filters')
      check(same(idsOf(r), [fx.images.phospho]), 'instrument + bitDepth + hasQuantification + kind combine with AND: Phospho')
      r = await all({ hasQuantification: true, instrument: 'bio-rad', kind: 'image' }, 'conflicting filters')
      check(r.length === 0, 'conflicting filters: nothing')
      r = await all({ query: 'figure', locked: true }, 'query + locked')
      check(same(idsOf(r, 'figure'), [fx.figures.chart]) && r.every((x) => x.matchedIn && typeof x.matchedIn.field === 'string'), 'text query "figure" + locked true: the locked figure, with its match', JSON.stringify(r.map((x) => [x.kind, x.id])))
      r = await all({ query: 'phospho', usedInFigure: true }, 'query + used')
      check(r.length > 0 && r.every((x) => x.kind === 'crop' || x.kind === 'image' || x.kind === 'figure' || x.kind === 'figureText'), 'text query + usedInFigure true: the matches that are used in figures')
      const plain = await all({ query: 'phospho' }, 'query alone')
      check(plain.length >= r.length, 'a filter only ever narrows the text query')
      // ---- refusals
      for (const [args, what, mention] of [
        [{ query: 'x', colour: 'red' }, 'an unknown filter', 'instrument'],
        [{ query: 'x', colour: 'red' }, 'an unknown filter names inFolder too', 'inFolder'],
        [{ acquiredFrom: 'yesterday' }, 'a bad date', 'date'],
        [{ acquiredFrom: '2026-12-01', acquiredTo: '2026-11-01' }, 'dates the wrong way round', 'acquiredFrom'],
        [{ bitDepth: 12 }, 'a bad bit depth', 'bitDepth'],
        [{ locked: 'yes' }, 'a non-boolean flag', 'true or false'],
        [{ kind: 'pixels' }, 'an unknown kind', 'kind'],
        [{ inFolder: fx.images.phospho }, 'inFolder with an image id', 'inFolder'],
        [{}, 'neither query nor filter', 'query']
      ] as const) {
        const e = await s.call('search_library', args as Record<string, unknown>)
        await readOnly(what)
        check(e.isError && e.text.includes(mention) && !/[A-Za-z]:\\/.test(e.text), `${what}: refused naming "${mention}"`, e.text)
      }
      // ---- privacy over the answers
      for (const args of [{ instrument: 'bio-rad' }, { hasQuantification: true }, { kind: 'crop' }]) {
        const res = await s.call('search_library', args)
        outsideAll.push(res.text, ...stringsOutsideUserText(res.json))
      }
      check(!Object.values(SENTINEL).some((v) => outsideAll.some((t) => t.includes(v) && v !== SENTINEL.entryName)), 'no private acquisition field in any answer')
      check(!outsideAll.some((t) => /[A-Za-z]:\\\\/.test(JSON.stringify(t)) && t.includes(root)), 'no absolute path in any answer')
      check(calls >= 30 && notReadOnly.length === 0, `read-only proof (AI-14): the library folder byte-identical and total_changes() 0 after each of ${calls} calls`, notReadOnly.slice(0, 3).join('; '))
    } finally {
      await s.close()
    }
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
  console.log(failures === 0 ? 'verify-mcp-search-filters: all checks passed' : `verify-mcp-search-filters: ${failures} FAILED`)
  if (process.env['BS_VERIFY_LOG']) fs.writeFileSync(process.env['BS_VERIFY_LOG'], log.join('\n') + '\n')
  app.exit(failures === 0 ? 0 : 1)
}

app.on('window-all-closed', () => undefined)
void app.whenReady().then(main)
