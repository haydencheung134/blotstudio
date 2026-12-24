// Prompt 306 (spec Rev 338 AF-1, AF-4; 10D AI-1, AI-7, AI-14) - `suggest_figure`, driven as a real MCP client drives it (SDK Client, Electron in node mode on the built
// out/main/mcp.js) on the SYNTHETIC MCP library (helpers/mcpFixture):
//  - tools/list: suggest_figure, its description tells the steps (view_image, rects in the picture's pixels, labels as cells) and ends with the AI-5 sentence;
//  - the gate: access off -> the AI-2 text; the `Suggest changes` tick off -> its text; nothing stored;
//  - a valid proposal (text cells with runs / symbol / rotation, merges, borders with a bracket, new panels from rects, a reused crop, a sample key) is stored as ONE
//    suggestion of kind new_figure with the picture's content hash; a newer call for the same picture and name replaces it; another name adds one;
//  - each kind of bad item refuses the whole call with a message naming it, and nothing is stored (grid limits, merges outside / overlapping, a cell inside a merge or on a
//    panel, a panel crossing a merge, a rect outside the image, an unknown or Recycle Bin crop, a locked crop, long texts, an unknown symbol, a bad colour, unknown fields,
//    wrong colWidths, a bad edge, bracket 0, 61 panels, an empty figure);
//  - limits: 41 rows, 41 columns, more than 500 waiting;
//  - the call log records suggest_figure like every tool (AF-4); read-only proof (AI-14): the library folder byte-identical and total_changes() 0 after every call.
//   npm run build && npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-mcp-suggest-figure.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { BUILT_SERVER, hashTree, MSG, startServer, treeDifferences, writeSettings, type ServerSession } from './helpers/mcpHarness'
import { buildMcpFixture } from './helpers/mcpFixture'
import { suggestionsFilePath, updateSuggestions } from '../src/main/mcp/suggestionStore'
import type { AnyStoredSuggestion, StoredFigureSuggestion } from '../src/shared/aiSuggestionTypes'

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
const OFF_SUGGEST = 'Suggesting changes is turned off in BlotStudio Settings > AI assistants.'

async function run(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `${process.env['BS_TEMP_PREFIX'] ?? 'bs'}-mcp-suggest-figure-`))
  try {
    check(fs.existsSync(BUILT_SERVER), 'out/main/mcp.js exists (npm run build)')
    const fx = await buildMcpFixture(root)
    const ro = new Database(path.join(fx.library, 'project.sqlite'), { readonly: true })
    const pic = ro.prepare('SELECT pixel_width AS w, pixel_height AS h, content_hash AS hash FROM images WHERE id = ?').get(fx.images.actin) as { w: number; h: number; hash: string }
    ro.close()
    const ud = path.join(root, 'ud-mcp')
    fs.mkdirSync(ud, { recursive: true })
    const file = suggestionsFilePath(ud, fx.library)
    const stored = (): AnyStoredSuggestion[] => {
      try {
        return (JSON.parse(fs.readFileSync(file, 'utf8')) as { suggestions: AnyStoredSuggestion[] }).suggestions
      } catch {
        return []
      }
    }
    writeSettings(ud, { lastOpenedLibraryPath: fx.library, aiAccessEnabled: false, aiAllow: {} })
    const s: ServerSession = await startServer({ userData: ud })
    let baseline = hashTree(fx.library)
    let calls = 0
    const notReadOnly: string[] = []
    const call = async (what: string, args: J): Promise<{ isError: boolean; text: string; json: J | null }> => {
      const r = (await s.call('suggest_figure', args)) as { isError: boolean; text: string; json: J | null }
      calls++
      const diffs = treeDifferences(baseline, hashTree(fx.library))
      const changes = await s.lastTotalChanges()
      if (diffs.length > 0 || (changes !== null && changes !== 0)) notReadOnly.push(`${what}: ${diffs.join(', ')} total_changes ${changes}`)
      return r
    }
    const W = pic.w
    const H = pic.h
    const good = (over: J = {}): J => ({
      name: 'Figure 1 (converted)',
      imageId: fx.images.actin,
      rows: 4,
      cols: 4,
      colWidths: [60, 40, 40, 60],
      rowHeights: [null, null, 30, null],
      cells: [
        { row: 1, col: 2, text: 'Control', rotation: -45, align: 'left' },
        { row: 1, col: 3, runs: [{ text: 'LPS' }, { text: '30', sub: true }, { text: ' min', bold: true, colour: '#cc0000' }] },
        { row: 2, col: 1, text: '42 kDa', align: 'right' },
        { row: 3, col: 4, text: 'β-actin', symbol: 'pointer-left' },
        { row: 4, col: 1, symbol: 'asterisk' }
      ],
      merges: [{ row: 1, col: 4, rowSpan: 2, colSpan: 1 }],
      borders: [{ row: 1, col: 2, edges: ['bottom'], bracket: 4 }, { row: 2, col: 2, edges: 'all' }],
      panels: [
        { row: 2, col: 2, colSpan: 2, cropName: 'Actin blot', protein: 'β-actin', source: { imageId: fx.images.actin, rect: { x: 0, y: 0, width: Math.floor(W / 2), height: Math.floor(H / 3) } } },
        { row: 3, col: 2, colSpan: 2, cropName: 'Reused', source: { cropId: fx.crops.phospho } }
      ],
      sampleKey: [{ code: '1', description: 'Control' }],
      reason: 'The old figure 1 rebuilt from its picture.',
      ...over
    })
    try {
      const tools = await s.listTools()
      const def = tools.find((t) => t.name === 'suggest_figure')
      const d = def?.description ?? ''
      check(Boolean(def) && d.endsWith(MSG.userTextSentence) && /view_image/.test(d) && /rect \{x, y, width, height\} in THAT picture's pixels/.test(d) && /every text label as a cell/i.test(d) && /Nothing changes until the user accepts/.test(d), 'tools/list: suggest_figure; the description tells the steps (view_image, rects in the picture\'s pixels, labels as cells); AI-5 sentence last', d.slice(0, 300))

      // ---- the gate
      const off = await call('access off', good())
      check(off.isError && off.text === MSG.off, 'access off: the AI-2 text', off.text)
      writeSettings(ud, { lastOpenedLibraryPath: fx.library, aiAccessEnabled: true, aiAllow: {} })
      const tickOff = await call('tick off', good())
      check(tickOff.isError && tickOff.text === OFF_SUGGEST, 'tick off: the Suggest changes text', tickOff.text)
      check(!fs.existsSync(file), 'nothing stored while off')
      writeSettings(ud, { lastOpenedLibraryPath: fx.library, aiAccessEnabled: true, aiAllow: {}, aiSuggestEnabled: true })

      // ---- a valid proposal
      const ok = await call('valid', good())
      check(!ok.isError && ok.json?.message === '1 suggestion is waiting for you in BlotStudio.' && ok.json?.stored === 1 && ok.json?.figure?.panels === 2, 'a valid proposal is stored: "1 suggestion is waiting for you in BlotStudio."', ok.text.slice(0, 300))
      const one = stored()[0] as StoredFigureSuggestion | undefined
      check(stored().length === 1 && one?.kind === 'new_figure' && one.targetId === fx.images.actin && one.targetKind === 'image' && one.current === pic.hash, 'stored as ONE suggestion of kind new_figure on the picture, with its content hash', JSON.stringify(one ?? null).slice(0, 300))
      const v = one?.value
      check(
        !!v && v.rows === 4 && v.cols === 4 && v.cells.length === 5 && v.merges.length === 1 && v.borders.length === 2 && v.borders[1].edges.join(',') === 'top,right,bottom,left' && v.panels.length === 2 && v.sampleKey?.length === 1 && v.cells[1].runs?.[2].colour === '#cc0000',
        'the value keeps the contract shape (cells with runs / symbol, merges, borders with edges, panels, sampleKey)',
        JSON.stringify(v ?? null).slice(0, 400)
      )
      check(one?.reason === 'The old figure 1 rebuilt from its picture.', 'the reason is stored')
      const again = await call('same picture and name', good({ reason: 'second try' }))
      check(!again.isError && stored().length === 1 && stored()[0].reason === 'second try', 'a newer call for the same picture and name replaces the waiting one', again.text.slice(0, 200))
      const other = await call('another name', good({ name: 'Figure 2 (converted)' }))
      check(!other.isError && stored().length === 2 && other.json?.waiting === 2, 'a call with another name adds a second waiting suggestion (one call = one figure)', other.text.slice(0, 200))

      // ---- each kind of bad item refuses the whole call, naming it
      const cell = (c: J): J => good({ cells: [c] })
      const panelWith = (p: J): J => good({ panels: [p] })
      const rectPanel = (rect: J): J => panelWith({ row: 2, col: 2, cropName: 'X', source: { imageId: fx.images.actin, rect } })
      const bad: Array<[string, J, RegExp]> = [
        ['41 rows', good({ rows: 41 }), /rows: rows must be from 1 to 40/],
        ['41 columns', good({ cols: 41 }), /cols: cols must be from 1 to 40/],
        ['0 columns', good({ cols: 0 }), /cols must be from 1 to 40/],
        ['no such picture', good({ imageId: 'nope' }), /imageId: no live image/],
        ['a figure as the picture', good({ imageId: fx.figures.chart }), /imageId: no live image/],
        ['colWidths of the wrong length', good({ colWidths: [40, 40] }), /colWidths has 2 entries; the figure has 4 columns/],
        ['a too narrow column', good({ colWidths: [1, 40, 40, 40] }), /colWidths\[0\] must be from 4/],
        ['a merge outside the grid', good({ merges: [{ row: 4, col: 4, rowSpan: 2, colSpan: 1 }] }), /merges\[0\]: rowSpan must be from 1 to 1/],
        ['overlapping merges', good({ merges: [{ row: 1, col: 1, rowSpan: 2, colSpan: 2 }, { row: 2, col: 2, rowSpan: 2, colSpan: 2 }] }), /merges\[1\]: R2C2:R3C3 overlaps the merge R1C1:R2C2/],
        ['a one-cell merge', good({ merges: [{ row: 1, col: 1, rowSpan: 1, colSpan: 1 }] }), /merges\[0\]: a merge covers at least two cells/],
        ['a cell inside a merge', cell({ row: 2, col: 4, text: 'x' }), /cells\[0\] \(R2C4\): it is inside the merge R1C4:R2C4; put its text in R1C4/],
        ['a cell on a panel', cell({ row: 2, col: 3, text: 'x' }), /cells\[0\] \(R2C3\): it is a blot panel's cell \(R2C2:R2C3\)/],
        ['two cells in one place', good({ cells: [{ row: 1, col: 1, text: 'a' }, { row: 1, col: 1, text: 'b' }] }), /cells\[1\] \(R1C1\): two cells at the same place/],
        ['a cell outside the grid', cell({ row: 5, col: 1, text: 'x' }), /cells\[0\] \(R5C1\): the cell row must be from 1 to 4/],
        ['a long text', cell({ row: 1, col: 1, text: 'x'.repeat(201) }), /longer than 200 characters/],
        ['text and runs', cell({ row: 1, col: 1, text: 'a', runs: [{ text: 'b' }] }), /give text or runs, not both/],
        ['an unknown symbol', cell({ row: 1, col: 1, symbol: 'arrow' }), /symbol must be one of: pointer-right, pointer-left/],
        ['a bad colour', cell({ row: 1, col: 1, runs: [{ text: 'a', colour: 'red' }] }), /colour must be #rrggbb/],
        ['an empty cell', cell({ row: 1, col: 1, text: '  ' }), /the cell has no text/],
        ['a rotation out of range', cell({ row: 1, col: 1, text: 'a', rotation: 270 }), /rotation must be from -180 to 180/],
        ['an unknown cell field', cell({ row: 1, col: 1, text: 'a', fontSize: 30 }), /a cell has no field "fontSize"/],
        ['an unknown top field', good({ apply: true }), /suggest_figure has no field "apply"/],
        ['a rect outside the image', rectPanel({ x: W - 10, y: 0, width: 20, height: 10 }), new RegExp(`panels\\[0\\]: rect \\{x ${W - 10}, y 0, width 20, height 10\\} is not inside the image \\(${W} x ${H} px\\)`)],
        ['a negative rect', rectPanel({ x: -1, y: 0, width: 20, height: 10 }), /rect.x must be from 0/],
        ['a tiny rect', rectPanel({ x: 0, y: 0, width: 1, height: 10 }), /rect.width must be from 2/],
        ['an unknown crop', panelWith({ row: 2, col: 2, cropName: 'X', source: { cropId: 'nope' } }), /panels\[0\]: source.cropId: no live crop/],
        ['a panel crossing a merge', panelWith({ row: 2, col: 3, colSpan: 2, cropName: 'X', source: { cropId: fx.crops.actin } }), /panels\[0\]: R2C3:R2C4 (starts inside|cuts across) the merge R1C4:R2C4/],
        ['overlapping panels', good({ panels: [good().panels[0], { row: 2, col: 3, cropName: 'Y', source: { cropId: fx.crops.actin } }] }), /panels\[1\]: R2C3 overlaps the panel at R2C2:R2C3/],
        ['a panel without a name', panelWith({ row: 2, col: 2, cropName: '', source: { cropId: fx.crops.actin } }), /cropName cannot be empty/],
        ['a bad edge', good({ borders: [{ row: 1, col: 1, edges: ['middle'] }] }), /borders\[0\]: edges: "middle" is not top, right, bottom or left/],
        ['bracket 0', good({ borders: [{ row: 1, col: 1, edges: ['top'], bracket: 0 }] }), /bracket must not be 0/],
        ['a border inside a merge', good({ borders: [{ row: 2, col: 4, edges: ['top'] }] }), /borders\[0\]: R2C4 is inside the merge R1C4:R2C4/],
        ['61 panels', good({ rows: 40, cols: 40, colWidths: undefined, rowHeights: undefined, merges: [], cells: [], borders: [], panels: Array.from({ length: 61 }, (_, i) => ({ row: 1 + Math.floor(i / 40), col: 1 + (i % 40), cropName: `P${i}`, source: { cropId: fx.crops.actin } })) }), /panels: panels has 61 entries; at most 60/],
        ['an empty figure', good({ cells: [], panels: [], merges: [], borders: [], sampleKey: undefined }), /the figure is empty/],
        ['a sample key on one column', good({ cols: 1, colWidths: undefined, cells: [], merges: [], borders: [], panels: [{ row: 1, col: 1, cropName: 'A', source: { cropId: fx.crops.actin } }] }), /sampleKey: a sample key needs a figure of at least 2 columns/],
        ['no reason', good({ reason: undefined }), /reason: reason must be a text/]
      ]
      const before = fs.readFileSync(file, 'utf8')
      const badOut: string[] = []
      for (const [what, args, re] of bad) {
        const r = await call(what, JSON.parse(JSON.stringify(args)) as J)
        if (!r.isError || !/^Nothing was stored\./.test(r.text) || !re.test(r.text)) badOut.push(`${what}: ${r.text.slice(0, 220)}`)
      }
      check(badOut.length === 0, `${bad.length} kinds of bad item each refuse the whole call ("Nothing was stored. <item>: <why>")`, badOut.join(' | '))
      check(fs.readFileSync(file, 'utf8') === before, 'nothing was stored by a refused call')
      const many = await call('several bad', good({ cells: [{ row: 9, col: 1, text: 'a' }, { row: 1, col: 9, text: 'b' }], merges: [{ row: 1, col: 1, rowSpan: 1, colSpan: 1 }] }))
      check(many.isError && /merges\[0\]/.test(many.text) && /cells\[0\] \(R9C1\)/.test(many.text) && /cells\[1\] \(R1C9\)/.test(many.text), 'several bad items are all named in one message', many.text.slice(0, 300))

      // ---- a locked crop refuses, as suggest_changes does (B-9)
      const w = new Database(path.join(fx.library, 'project.sqlite'))
      try {
        w.prepare('UPDATE annotations SET is_locked = 1 WHERE id = ?').run(fx.crops.phospho)
      } finally {
        w.close()
      }
      baseline = hashTree(fx.library)
      const locked = await call('locked crop', good())
      check(locked.isError && /panels\[1\]: source.cropId: that crop is locked; suggestions are not accepted for it\./.test(locked.text), 'a locked crop as a panel source refuses the call', locked.text.slice(0, 200))

      // ---- the waiting limit counts a figure as one suggestion
      updateSuggestions(ud, fx.library, (cur) => ({
        next: [...cur, ...Array.from({ length: 500 - cur.length }, (_, i) => ({ id: `fill-${i}`, kind: 'add_tag' as const, targetId: fx.images.actin, targetKind: 'image' as const, value: `t${i}`, reason: 'fill', current: false, createdAt: new Date().toISOString() }))],
        result: 0
      }))
      const full = await call('500 waiting', good({ name: 'Figure 3', panels: [good().panels[0]] }))
      check(full.isError && /At most 500 suggestions can wait for one library/.test(full.text) && stored().length === 500, 'with 500 waiting, a new figure is refused (it counts as one suggestion)', full.text.slice(0, 200))
      const replace = await call('replace at 500', good({ panels: [good().panels[0]] }))
      check(!replace.isError && stored().length === 500, 'at 500 waiting, replacing the waiting figure of the same picture and name still works', replace.text.slice(0, 200))

      // ---- AF-4: the call log records the tool like the others; the read-only proof
      const logText = fs.readFileSync(path.join(ud, 'mcp-log.txt'), 'utf8')
      const lines = logText.split('\n').filter((l) => l.split('\t')[1] === 'suggest_figure')
      check(lines.length === calls && lines.some((l) => l.split('\t')[2] === 'ok') && lines.some((l) => l.split('\t')[2] === 'bad-suggestion') && lines.some((l) => l.split('\t')[2] === 'suggest-off') && !logText.includes('Figure 1 (converted)'), `the call log has one line per suggest_figure call (${calls}), with its outcome and never the arguments' text`, `${lines.length} lines`)
      check(calls >= 40 && notReadOnly.length === 0, `read-only proof (AI-14): the library folder byte-identical and total_changes() 0 after each of ${calls} calls`, notReadOnly.join('; '))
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
  console.log(failures === 0 ? 'verify-mcp-suggest-figure: all checks passed' : `verify-mcp-suggest-figure: ${failures} FAILED`)
  if (process.env['BS_VERIFY_LOG']) fs.writeFileSync(process.env['BS_VERIFY_LOG'], log.join('\n') + '\n')
  app.exit(failures === 0 ? 0 : 1)
}

app.on('window-all-closed', () => undefined)
void app.whenReady().then(main)
