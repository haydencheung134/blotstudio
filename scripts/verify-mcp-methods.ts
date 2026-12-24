// Prompt 265 (spec Rev 323 MT-1; 10D AI-4, AI-5, AI-14) - `get_figure_methods`, driven as a real MCP client drives it (SDK Client, Electron in node mode on the built out/main/mcp.js)
// on a SYNTHETIC library (helpers/mcpFigureFixture: Figure 4 - Layout with panel A = Phospho crop and panel B = Lamin 16-bit crop, a chart), plus test-setup SQL on the temp copy:
//  - two antibody records (Phospho's from the fixture; Lamin's with NO supplier), two instruments (LI-COR Odyssey CLx; Bio-Rad ChemiDoc MP on Lamin), different acquisition dates,
//    private sentinels in both acquisitions (scan_user / scan_comment / raw_metadata_text) that must never come back;
//  - one display change (Lamin: its Min / Max / Gamma), none on Phospho; a mirrored source on Lamin; an exposure settings line on Lamin only;
//  - every fact present, `not recorded` where empty (supplier, Phospho's exposure settings), panels from different blots (the column R3 / R5), the chart's quantification;
//  - privacy: no sentinel anywhere, no absolute path outside userText; a Recycle Bin figure is refused; the text permission is enough; read-only proof (AI-14).
//   npm run build && npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-mcp-methods.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import Database from 'better-sqlite3'
import { BUILT_SERVER, hashTree, MSG, startServer, stringsOutsideUserText, treeDifferences, writeSettings, type ServerSession } from './helpers/mcpHarness'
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
const ut = (v: unknown): unknown => (v && typeof v === 'object' ? (v as J).userText : v)

async function run(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `${process.env['BS_TEMP_PREFIX'] ?? 'bs'}-mcp-methods-`))
  try {
    check(fs.existsSync(BUILT_SERVER), 'out/main/mcp.js exists (npm run build)')
    const fx = await buildFigureFixture(root)
    const db = new Database(path.join(fx.library, 'project.sqlite'))
    try {
      db.pragma('foreign_keys = ON')
      const now = new Date().toISOString()
      // Lamin: second antibody (no supplier), second instrument, an exposure line, mirrored source
      db.prepare("INSERT OR REPLACE INTO crop_antibodies (annotation_id, antibody, product_code, dilution, supplier, updated_at) VALUES (?, 'anti-Lamin B1', 'ab16048', '1:2000', '', ?)").run(fx.crop.lamin, now)
      const acq = randomUUID()
      db.prepare(
        `INSERT INTO acquisitions (id, source_kind, instrument_vendor, instrument_model, acquired_at, scan_user, scan_comment, raw_metadata_text, imported_at)
         VALUES (?, 'channel-folder', 'Bio-Rad', 'ChemiDoc MP', '2026-11-05T09:30:00+01:00', ?, ?, ?, ?)`
      ).run(acq, SENTINEL.scanUser, SENTINEL.scanComment, SENTINEL.rawMetadata, now)
      db.prepare("UPDATE images SET acquisition_id = ?, acq_settings_text = 'exposure 30 s, high sensitivity', orientation = 4 WHERE id = ?").run(acq, fx.img.lamin)
    } finally {
      db.close()
    }
    const ud = path.join(root, 'ud-mcp')
    writeSettings(ud, { lastOpenedLibraryPath: fx.library, aiAccessEnabled: true, aiAllow: {} }) // text only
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
    try {
      const tools = await s.listTools()
      const def = tools.find((t) => t.name === 'get_figure_methods')
      check(Boolean(def) && (def?.description ?? '').endsWith(MSG.userTextSentence) && /not recorded/.test(def?.description ?? '') && /ONLY what these facts say/i.test(def?.description ?? ''), 'tools/list: get_figure_methods; its description says to write only what the facts say and to name what is missing')
      const r = await s.call('get_figure_methods', { figureId: fx.layoutFigure })
      await readOnly('get_figure_methods')
      const j = (r.json ?? {}) as J
      check(!r.isError, 'get_figure_methods answers with only the text permission', r.text.slice(0, 300))
      log.push(`    (example, shortened) ${JSON.stringify({ figure: j.figure, panel: { ...(j.panels?.[1] ?? {}), sourceImage: undefined }, summary: { instruments: j.summary?.instruments, differentBlots: j.summary?.differentBlots } }).slice(0, 1500)}`)
      const panels = (j.panels ?? []) as J[]
      const a = panels.find((p) => p.panelRef === 'R3C2')
      const b = panels.find((p) => p.panelRef === 'R5C2')
      check(j.figure?.title?.userText === 'Figure 4 - Layout' && j.panelCount === 2 && Boolean(a) && Boolean(b), 'figure title (userText) and two panels R3C2 and R5C2', JSON.stringify(j.figure))
      // antibodies
      check(typeof ut(a?.antibody?.antibody) === 'string' && ut(a?.antibody?.antibody) !== 'not recorded' && a?.antibody?.host === 'not recorded' && a?.antibody?.clone === 'not recorded', 'panel A: the antibody record as stored (host, clone not separate: not recorded)', JSON.stringify(a?.antibody))
      check(ut(b?.antibody?.antibody) === 'anti-Lamin B1' && ut(b?.antibody?.catalogueNumber) === 'ab16048' && ut(b?.antibody?.dilution) === '1:2000', 'panel B: antibody, catalogue number and dilution as stored', JSON.stringify(b?.antibody))
      check(b?.antibody?.supplier === 'not recorded' && (b?.notRecorded ?? []).includes('supplier'), 'panel B: the empty supplier reads `not recorded` and is listed', JSON.stringify(b?.notRecorded))
      check((j.summary?.antibodies ?? []).length === 2, 'summary: two distinct antibodies', JSON.stringify(j.summary?.antibodies).slice(0, 300))
      // instruments and dates
      check(ut(a?.instrument?.vendor) === 'LI-COR' && ut(a?.instrument?.model) === 'Odyssey CLx' && a?.instrument?.acquiredAt === '2026-11-03T10:00:00+01:00', 'panel A: instrument vendor / model and acquisition date', JSON.stringify(a?.instrument))
      check(ut(b?.instrument?.vendor) === 'Bio-Rad' && ut(b?.instrument?.model) === 'ChemiDoc MP' && b?.instrument?.acquiredAt === '2026-11-05T09:30:00+01:00', 'panel B: the second instrument and date', JSON.stringify(b?.instrument))
      check((j.summary?.instruments ?? []).length === 2 && j.summary?.acquisitionDates?.first === '2026-11-03' && j.summary?.acquisitionDates?.last === '2026-11-05', 'summary: two instruments; dates 2026-11-03 to 2026-11-05')
      check(ut(a?.instrument?.name) === 'not recorded' && ut(a?.instrument?.software) === 'not recorded', 'an unstored instrument name / software reads `not recorded`')
      // channel, exposure, bit depth
      check(ut(a?.channel?.label) === '685Ex-720Em' && ut(b?.channel?.exposureSettings) === 'exposure 30 s, high sensitivity' && a?.channel?.exposureSettings === 'not recorded', 'channel label, exposure line (B) and a missing exposure line (A: not recorded)', JSON.stringify([a?.channel, b?.channel?.exposureSettings]))
      check(a?.bitDepth === 8 && b?.bitDepth === 16 && (j.summary?.bitDepths ?? []).length === 2, 'bit depth 8 (A) and 16 (B), both in the summary', JSON.stringify(j.summary?.bitDepths))
      // display and orientation
      const changed = (j.summary?.displayChanges ?? []) as J[]
      check(Array.isArray(changed) && changed.some((c) => c.panelRef === 'R5C2' && c.changes.some((x: string) => /^Gamma/.test(x))) && changed.some((c) => c.panelRef === 'R3C2' && c.changes.length === 1), 'summary: panel B has Min / Max and Gamma; panel A only Min / Max', JSON.stringify(j.summary?.displayChanges))
      check(typeof a?.displayChanges === 'string' && /^linear Min \/ Max only/.test(a.displayChanges) && Array.isArray(b?.displayChanges) && b.displayChanges.length === 2, 'panel A: `linear Min / Max only`; panel B lists Min / Max and Gamma', JSON.stringify([a?.displayChanges, b?.displayChanges]))
      check(b?.orientation?.mirroredHorizontally === true && a?.orientation?.mirroredHorizontally === false && ((j.summary?.orientation ?? []) as J[]).some?.((o) => o.panelRef === 'R5C2'), 'a mirrored source is reported for panel B only', JSON.stringify(j.summary?.orientation))
      // different blots in one column
      const blots = (j.summary?.differentBlots ?? []) as J[]
      check(Array.isArray(blots) && blots.some((x) => x.kind === 'column' && x.panels.includes('R3C2') && x.panels.includes('R5C2') && x.note === 'panels from different blots'), 'panels from different blots (A over B in the same columns)', JSON.stringify(blots))
      // quantification of the chart
      const q = (j.summary?.quantification ?? []) as J[]
      check(Array.isArray(q) && q.length === 1 && typeof q[0].plotted === 'string' && q[0].polarity !== undefined, 'the chart: what is plotted, its control and polarity', JSON.stringify(q))
      // privacy
      const sentinels = [SENTINEL.scanUser, SENTINEL.scanComment, SENTINEL.rawMetadata].filter((v) => r.text.includes(v))
      check(sentinels.length === 0, 'no private acquisition field (scan_user / scan_comment / raw_metadata_text) in the result', sentinels.join(', '))
      const outside = stringsOutsideUserText(j)
      check(!outside.some((t) => /[A-Za-z]:\\|[/]Users[/]/.test(t)) && !outside.some((t) => t.includes(root)), 'no absolute path outside userText')
      // refusals
      const binned = await s.call('get_figure_methods', { figureId: fx.figures.review })
      await readOnly('Recycle Bin figure')
      check(binned.isError && /Recycle Bin/.test(binned.text), 'a Recycle Bin figure is refused', binned.text)
      const crop = await s.call('get_figure_methods', { figureId: fx.crops.phospho })
      await readOnly('a crop id')
      check(crop.isError, 'a crop id is not a figure: refused')
      const none = await s.call('get_figure_methods', {})
      await readOnly('no figureId')
      check(none.isError, 'figureId is required')
      // a figure with no antibody for one of its crops: `not recorded` and listed
      const other = await s.call('get_figure_methods', { figureId: fx.figures.chart })
      await readOnly('the chart figure')
      check(!other.isError && Array.isArray((other.json as J)?.notRecorded), 'another figure answers; gaps are listed in notRecorded', other.text.slice(0, 200))
      check(calls >= 5 && notReadOnly.length === 0, `read-only proof (AI-14): the library folder byte-identical and total_changes() 0 after each of ${calls} calls`, notReadOnly.join('; '))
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
  console.log(failures === 0 ? 'verify-mcp-methods: all checks passed' : `verify-mcp-methods: ${failures} FAILED`)
  if (process.env['BS_VERIFY_LOG']) fs.writeFileSync(process.env['BS_VERIFY_LOG'], log.join('\n') + '\n')
  app.exit(failures === 0 ? 0 : 1)
}

app.on('window-all-closed', () => undefined)
void app.whenReady().then(main)
