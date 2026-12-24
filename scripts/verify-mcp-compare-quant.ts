// Prompt 265 (spec Rev 323 CQ-1; 10D AI-4, AI-11, AI-14) - `compare_quantification`, driven as a real MCP client drives it on a SYNTHETIC library (helpers/mcpFigureFixture; the
// saved quantification values are written by test-setup SQL so every number is known):
//  - Phospho and Actin (no loading control, same polarity, both with a Background region, 4 lanes with known raw values): the aligned table lane by lane (entry, raw, background-subtracted,
//    control, normalised, saturation `not stored per band`), the method of each image, `comparable`, and the mean / sample SD per lane (given only because the lanes and the method match);
//  - Set 700 (control Set 800) against Phospho (no control): `not directly comparable: only some of the images are normalised to a loading control`, no mean / SD;
//  - a different polarity (Actin inverted): `not directly comparable` names the polarity; a missing Background region names the subtraction;
//  - a stale region reads `not computed - open the image in Quantify once`; refusals (one image, a duplicate, a Recycle Bin image, an unknown id); read-only proof (AI-14).
//   npm run build && npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-mcp-compare-quant.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import Database from 'better-sqlite3'
import { BUILT_SERVER, hashTree, MSG, startServer, treeDifferences, writeSettings, type ServerSession } from './helpers/mcpHarness'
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
const near = (a: unknown, b: number): boolean => typeof a === 'number' && Math.abs(a - b) < 1e-9 * Math.max(1, Math.abs(b))

async function run(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `${process.env['BS_TEMP_PREFIX'] ?? 'bs'}-mcp-compare-`))
  try {
    check(fs.existsSync(BUILT_SERVER), 'out/main/mcp.js exists (npm run build)')
    const fx = await buildFigureFixture(root)
    const phospho = fx.images.phospho
    const actin = fx.images.actin
    const set700 = fx.img.set700
    const set800 = fx.img.set800
    // known saved values: lane i (1..4) raw = base + 400 i, pixel count 100, background mean 10 x 50 px: background-subtracted = raw - 10 x 100
    const RAW: Record<string, number[]> = { phospho: [2000, 2400, 2800, 3200], actin: [3000, 3300, 3600, 3900], set700: [5000, 5000, 5000, 5000], set800: [2000, 2500, 3000, 3500] }
    const db = new Database(path.join(fx.library, 'project.sqlite'))
    const now = new Date().toISOString()
    const geometry = JSON.stringify({ x: 10, y: 10, width: 20, height: 20, rotationDeg: 0 })
    const put = (imageId: string, raws: number[], background = true): void => {
      db.prepare('DELETE FROM quantification_regions WHERE image_id = ?').run(imageId)
      const ins = db.prepare(
        `INSERT INTO quantification_regions (id, image_id, role, tool, geometry_json, entry_number, created_at, last_edited_at, raw_integrated_density, pixel_count, mean_per_pixel, results_stale, non_finite_count)
         VALUES (?, ?, ?, 'rectangle', ?, ?, ?, ?, ?, ?, ?, 0, 0)`
      )
      raws.forEach((raw, i) => ins.run(randomUUID(), imageId, 'signal', geometry, i + 1, `2026-12-20T10:00:0${i}Z`, now, raw, 100, raw / 100))
      if (background) ins.run(randomUUID(), imageId, 'background', geometry, null, '2026-12-20T10:00:09Z', now, 500, 50, 10)
    }
    put(phospho, RAW['phospho'])
    put(actin, RAW['actin'])
    put(set700, RAW['set700'])
    put(set800, RAW['set800'])
    db.prepare('UPDATE images SET quant_is_control = 1 WHERE id = ?').run(set800)
    db.prepare('UPDATE images SET quant_is_control = 0 WHERE id = ?').run(set700)
    db.close()
    const edit = (work: (d: Database.Database) => void): void => {
      const d = new Database(path.join(fx.library, 'project.sqlite'))
      try {
        work(d)
      } finally {
        d.close()
      }
    }

    const ud = path.join(root, 'ud-mcp')
    writeSettings(ud, { lastOpenedLibraryPath: fx.library, aiAccessEnabled: true, aiAllow: {} })
    const s: ServerSession = await startServer({ userData: ud })
    let baseline = hashTree(fx.library)
    let calls = 0
    const notReadOnly: string[] = []
    const readOnly = async (what: string): Promise<void> => {
      calls++
      const diffs = treeDifferences(baseline, hashTree(fx.library))
      const changes = await s.lastTotalChanges()
      if (diffs.length > 0 || changes !== 0) notReadOnly.push(`${what}: ${diffs.join(', ')} total_changes ${changes}`)
    }
    const compare = async (imageIds: string[], what: string): Promise<{ isError: boolean; text: string; j: J }> => {
      const r = await s.call('compare_quantification', { imageIds })
      await readOnly(what)
      return { isError: r.isError, text: r.text, j: (r.json ?? {}) as J }
    }
    try {
      const tools = await s.listTools()
      const def = tools.find((t) => t.name === 'compare_quantification')
      check(Boolean(def) && (def?.description ?? '').endsWith(MSG.userTextSentence) && /not directly comparable/.test(def?.description ?? ''), 'tools/list: compare_quantification and its description')

      // ---- two images, same method: the aligned table
      let c = await compare([phospho, actin], 'phospho vs actin')
      check(!c.isError && c.j.comparable === true && c.j.notComparable === null && c.j.laneCount === 4, 'Phospho vs Actin: comparable, 4 lanes', c.text.slice(0, 300))
      const rows = (c.j.table ?? []) as J[]
      check(rows.length === 4 && rows.every((r, i) => r.lane === i + 1 && r.cells.length === 2), 'one row per lane, one cell per image, in the order asked')
      let ok = true
      for (let i = 0; i < 4; i++) {
        const [p, a] = rows[i].cells
        ok = ok && p.imageId === phospho && a.imageId === actin && p.entry === String(i + 1) && near(p.rawIntegratedDensity, RAW['phospho'][i]) && near(p.backgroundSubtracted, RAW['phospho'][i] - 1000) && near(a.rawIntegratedDensity, RAW['actin'][i]) && near(a.backgroundSubtracted, RAW['actin'][i] - 1000)
        ok = ok && p.controlValue === null && p.normalised === null && p.saturated === 'not stored per band'
      }
      check(ok, 'every lane: raw, background-subtracted (raw - 10 x 100), no control, saturation `not stored per band`')
      check(((c.j.images ?? []) as J[]).every((m) => /Background region/.test(m.method.value) && m.method.loadingControl.startsWith('none') && /bright bands/.test(m.method.polarity)), 'the method of each image: background subtraction, no loading control, polarity')
      const lanes = (c.j.statistics?.lanes ?? []) as J[]
      const m1 = (RAW['phospho'][0] - 1000 + RAW['actin'][0] - 1000) / 2
      const sd1 = Math.abs(RAW['phospho'][0] - RAW['actin'][0]) / Math.SQRT2
      check(lanes.length === 4 && near(lanes[0].mean, m1) && near(lanes[0].sd, sd1) && lanes[0].n === 2 && /sample SD/.test(c.j.statistics.note), 'mean and sample SD per lane, labelled, because the lanes and the method match', JSON.stringify(lanes[0]))
      log.push(`    (example, shortened) ${JSON.stringify({ images: c.j.images?.[0]?.method, row: rows[0], comparable: c.j.comparable }).slice(0, 900)}`)

      // ---- control used and its value; the control image itself
      c = await compare([set700, set800], 'set 700 vs set 800')
      const r700 = ((c.j.table ?? []) as J[])[0]?.cells?.[0]
      check(!c.isError && c.j.comparable === true && r700?.controlValue !== null && typeof r700?.controlValue === 'number' && typeof r700?.normalised === 'number', 'Set 700 (control Set 800): the control value and the normalised value per lane', JSON.stringify(r700))
      check(near(r700?.controlValue, RAW['set800'][0] - 1000) && near(r700?.normalised, (RAW['set700'][0] - 1000) / (RAW['set800'][0] - 1000)), 'normalised = background-subtracted value / the control\'s value in the same lane', JSON.stringify(r700))
      const meth = ((c.j.images ?? []) as J[])[0]?.method
      check(meth?.loadingControl?.channel !== undefined && meth?.loadingControl?.isThisImage === false && ((c.j.images ?? []) as J[])[1]?.method?.loadingControl?.isThisImage === true, 'the control used is named, and the control image says it is its own control')
      check(((c.j.statistics?.lanes ?? []) as J[]).length === 4 && /background-subtracted/.test(c.j.statistics.lanes[0].of), 'one of the two is the control itself (no normalised value): the mean / SD are of the background-subtracted values')

      // ---- not comparable: control against no control
      c = await compare([phospho, set700], 'control vs none')
      check(!c.isError && c.j.comparable === false && /^not directly comparable: /.test(c.j.notComparable) && /loading control/.test(c.j.notComparable), 'one image normalised, one not: `not directly comparable: only some ... loading control`', String(c.j.notComparable))
      check(((c.j.statistics?.lanes ?? []) as J[]).length === 0 && /No mean or SD/.test(c.j.statistics?.note ?? ''), 'then no mean or SD is given')
      check(c.j.table.length === 4, 'the table is still given, lane by lane')

      // ---- polarity and background
      edit((d) => d.prepare('UPDATE images SET quant_inverted = 1 WHERE id = ?').run(actin))
      baseline = hashTree(fx.library)
      c = await compare([phospho, actin], 'polarity')
      check(c.j.comparable === false && /polarity differs/.test(c.j.notComparable), 'a different polarity: `not directly comparable: the polarity differs ...`', String(c.j.notComparable))
      edit((d) => {
        d.prepare('UPDATE images SET quant_inverted = 0 WHERE id = ?').run(actin)
        d.prepare("DELETE FROM quantification_regions WHERE image_id = ? AND role = 'background'").run(actin)
      })
      baseline = hashTree(fx.library)
      c = await compare([phospho, actin], 'background')
      check(c.j.comparable === false && /Background region/.test(c.j.notComparable), 'only one image has a Background region: the subtraction differs, named', String(c.j.notComparable))
      const noBg = ((c.j.table ?? []) as J[])[0]?.cells?.[1]
      check(noBg?.backgroundSubtracted === null, 'without a Background region the background-subtracted value is empty (as Quantify shows a dash)', JSON.stringify(noBg))
      // different lane counts are aligned by position, a missing lane is said
      edit((d) => {
        d.prepare("UPDATE quantification_regions SET results_stale = 1 WHERE image_id = ? AND entry_number = 2").run(phospho)
        d.prepare("DELETE FROM quantification_regions WHERE image_id = ? AND entry_number = 4").run(set700)
      })
      baseline = hashTree(fx.library)
      c = await compare([phospho, set700], 'stale and uneven')
      const lane2 = ((c.j.table ?? []) as J[])[1]?.cells?.[0]
      check(lane2?.rawIntegratedDensity === 'not computed - open the image in Quantify once' && lane2?.normalised === 'not computed - open the image in Quantify once', 'a stale region reads `not computed - open the image in Quantify once`', JSON.stringify(lane2))
      const lane4 = ((c.j.table ?? []) as J[])[3]?.cells?.[1]
      check(lane4?.entry === null && /no lane here/.test(lane4?.note ?? ''), 'an image with fewer lanes: `this image has no lane here`', JSON.stringify(lane4))
      // ---- refusals
      for (const [ids, what] of [
        [[phospho], 'one image'],
        [[phospho, phospho], 'the same image twice'],
        [[phospho, fx.img.lamin, actin, set700, set800, fx.img.ponceau, fx.img.floatA, fx.img.wide, fx.img.busy], 'nine images'],
        [[phospho, 'no-such-image'], 'an unknown id'],
        [[phospho, fx.crops.phospho], 'a crop id']
      ] as const) {
        const e = await compare([...ids], what)
        check(e.isError && !/[A-Za-z]:\\/.test(e.text), `${what}: refused with a plain message`, e.text)
      }
      const noList = await s.call('compare_quantification', {})
      await readOnly('no list')
      check(noList.isError, 'imageIds is required')
      check(calls >= 12 && notReadOnly.length === 0, `read-only proof (AI-14): the library folder byte-identical and total_changes() 0 after each of ${calls} calls`, notReadOnly.slice(0, 3).join('; '))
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
  console.log(failures === 0 ? 'verify-mcp-compare-quant: all checks passed' : `verify-mcp-compare-quant: ${failures} FAILED`)
  if (process.env['BS_VERIFY_LOG']) fs.writeFileSync(process.env['BS_VERIFY_LOG'], log.join('\n') + '\n')
  app.exit(failures === 0 ? 0 : 1)
}

app.on('window-all-closed', () => undefined)
void app.whenReady().then(main)
