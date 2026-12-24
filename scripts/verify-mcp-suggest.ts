// Prompt 266 (spec Rev 323 SG-1, SG-2, SG-5, SG-6; 10D AI-1, AI-7, AI-14) - `suggest_changes`, driven as a real MCP client drives it (SDK Client, Electron in node mode on the built
// out/main/mcp.js) on the SYNTHETIC MCP library (helpers/mcpFixture):
//  - off texts: access off -> the AI-2 text; access on, tick off -> `Suggesting changes is turned off ...`; library_info lists `suggest` only with the tick;
//  - every allowed kind is stored in <userData>/ai-suggestions/<library key>.json with its target's CURRENT value (rename image / crop / figure / folder, notes, add / remove tag,
//    entry / protein name, antibody fields, new folder, move item); the result says `<n> suggestions are waiting for you in BlotStudio.`;
//  - refused: every Never item of AI-1 as a kind (crop geometry, MW marks, display, orientation, regions, Bands / control, import, delete, Recycle Bin, Replace, bake, unlock,
//    pixels), a kind on the wrong item, bad values (empty name, too long, a tag the item has, a Recycle Bin target, a folder into itself, an unknown field); one bad suggestion
//    stores nothing; limits (51 in one call; over 500 waiting);
//  - SG-6: waiting suggestions stay when the tick or access goes off;
//  - Prompt 271 (B-9): a locked crop and a locked figure refuse suggestions with `This item is locked; suggestions are not accepted for it.`;
//  - Prompt 271 (B-11): two writer PROCESSES race 50 times on one suggestions file through updateSuggestions (one removes as Accept does, one adds as suggest_changes
//    does): nothing is lost and no lock file is left; a stale lock (older than 10 s) is taken over;
//  - read-only proof (AI-14): the library folder byte-identical and total_changes() 0 after every call; the file is never inside the library.
//   npm run build && npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-mcp-suggest.js
import { app } from 'electron'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { BUILT_SERVER, hashTree, MSG, startServer, treeDifferences, writeSettings, type ServerSession } from './helpers/mcpHarness'
import { buildMcpFixture, SENTINEL } from './helpers/mcpFixture'
import { readSuggestions, suggestionsFilePath, updateSuggestions } from '../src/main/mcp/suggestionStore'
import Database from 'better-sqlite3'
import type { StoredSuggestion } from '../src/shared/aiSuggestionTypes'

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
// SG-5: the Never list of AI-1, each tried as a kind
const NEVER_KINDS = ['set_crop_geometry', 'move_crop', 'resize_crop', 'set_mw_marks', 'move_mw_mark', 'set_display', 'set_min_max', 'set_gamma', 'invert', 'auto_display', 'rotate', 'flip', 'set_orientation', 'set_regions', 'add_region', 'set_bands', 'set_control', 'import', 'delete', 'delete_item', 'move_to_recycle_bin', 'empty_recycle_bin', 'restore', 'replace_image', 'bake', 'save_as_new_image', 'unlock', 'unlock_figure', 'set_pixels', 'edit_pixels']

async function run(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `${process.env['BS_TEMP_PREFIX'] ?? 'bs'}-mcp-suggest-`))
  try {
    check(fs.existsSync(BUILT_SERVER), 'out/main/mcp.js exists (npm run build)')
    const fx = await buildMcpFixture(root)
    const ud = path.join(root, 'ud-mcp')
    const file = suggestionsFilePath(ud, fx.library)
    const stored = (): StoredSuggestion[] => {
      try {
        return (JSON.parse(fs.readFileSync(file, 'utf8')) as { suggestions: StoredSuggestion[] }).suggestions
      } catch {
        return []
      }
    }
    check(path.relative(fx.library, file).startsWith('..'), 'the suggestions file is outside the library folder', file)
    check(path.dirname(file) === path.join(ud, 'ai-suggestions'), 'the file is <userData>/ai-suggestions/<library key>.json', file)
    writeSettings(ud, { lastOpenedLibraryPath: fx.library, aiAccessEnabled: false, aiAllow: {} })
    const s: ServerSession = await startServer({ userData: ud })
    let baseline = hashTree(fx.library)
    let calls = 0
    const notReadOnly: string[] = []
    const readOnly = async (what: string): Promise<void> => {
      calls++
      const diffs = treeDifferences(baseline, hashTree(fx.library))
      const changes = await s.lastTotalChanges()
      if (diffs.length > 0 || (changes !== null && changes !== 0)) notReadOnly.push(`${what}: ${diffs.join(', ')} total_changes ${changes}`)
    }
    const call = async (what: string, suggestions: unknown): Promise<{ isError: boolean; text: string; json: J | null }> => {
      const r = await s.call('suggest_changes', { suggestions })
      await readOnly(what)
      return r as { isError: boolean; text: string; json: J | null }
    }
    const one = (kind: string, targetId: string | null, value: unknown, reason = 'tidier name for the paper'): J => ({ kind, targetId, value, reason })
    try {
      const tools = await s.listTools()
      const def = tools.find((t) => t.name === 'suggest_changes')
      check(Boolean(def) && (def?.description ?? '').endsWith(MSG.userTextSentence) && /Nothing changes until the user accepts/.test(def?.description ?? ''), 'tools/list: suggest_changes; it says nothing changes until the user accepts; AI-5 sentence last')

      // ---- SG-1 / SG-6 off texts
      const off = await call('access off', [one('rename', fx.images.actin, 'Actin 2')])
      check(off.isError && off.text === MSG.off, 'access off: the AI-2 text', off.text)
      writeSettings(ud, { lastOpenedLibraryPath: fx.library, aiAccessEnabled: true, aiAllow: {} })
      const tickOff = await call('tick off', [one('rename', fx.images.actin, 'Actin 2')])
      check(tickOff.isError && tickOff.text === OFF_SUGGEST, `access on, tick off: "${OFF_SUGGEST}"`, tickOff.text)
      const info0 = await s.call('library_info', {})
      await readOnly('library_info')
      check(JSON.stringify((info0.json as J)?.allowed) === '["text"]', 'library_info: `suggest` is not listed while the tick is off', JSON.stringify((info0.json as J)?.allowed))
      check(!fs.existsSync(file), 'nothing stored while off')
      writeSettings(ud, { lastOpenedLibraryPath: fx.library, aiAccessEnabled: true, aiAllow: {}, aiSuggestEnabled: true })
      const info1 = await s.call('library_info', {})
      await readOnly('library_info')
      check(JSON.stringify((info1.json as J)?.allowed) === '["text","suggest"]', 'library_info lists `suggest` with the tick on', JSON.stringify((info1.json as J)?.allowed))

      // ---- SG-2 every allowed kind, with its current value
      const all = [
        one('rename', fx.images.actin, 'Actin loading control'),
        one('rename', fx.crops.actin, 'beta-actin'),
        one('rename', fx.figures.chart, 'Figure 2 - final'),
        one('rename', fx.folders.paper, 'Paper 1 (submitted)'),
        one('set_notes', fx.crops.actin, 'exposure 30 s'),
        one('set_notes', fx.figures.chart, 'for reviewer 2'),
        one('add_tag', fx.images.phospho, 'pERK'),
        one('remove_tag', fx.crops.phospho, SENTINEL.tag),
        one('add_tag', fx.folders.paper, 'paper-1'),
        one('add_tag', fx.figures.chart, 'final'),
        one('set_entry_name', fx.crops.phospho, 'pERK1/2'),
        one('set_protein_name', fx.crops.actin, 'β-actin'),
        one('set_antibody', fx.crops.actin, { antibody: 'anti-beta-actin', dilution: '1:5000' }),
        one('new_folder', fx.folders.paper, 'Supplementary'),
        one('new_folder', null, 'Archive 2026'),
        one('move_item', fx.figures.chart, fx.folders.paper),
        one('move_item', fx.images.phospho, fx.folders.many)
      ]
      const ok = await call('every allowed kind', all)
      check(!ok.isError && ok.json?.message === `${all.length} suggestions are waiting for you in BlotStudio.` && ok.json?.stored === all.length, `every allowed kind accepted for the user: "${all.length} suggestions are waiting for you in BlotStudio."`, ok.text.slice(0, 400))
      const list = stored()
      check(list.length === all.length, `the file holds ${all.length} suggestions`, String(list.length))
      const find = (kind: string, target: string | null): StoredSuggestion | undefined => list.find((x) => x.kind === kind && x.targetId === target)
      const kindsSeen = new Set(list.map((x) => x.kind))
      check(['rename', 'set_notes', 'add_tag', 'remove_tag', 'set_entry_name', 'set_protein_name', 'set_antibody', 'new_folder', 'move_item'].every((k) => kindsSeen.has(k as StoredSuggestion['kind'])), 'all nine kinds are stored', [...kindsSeen].join(','))
      check(find('rename', fx.images.actin)?.current === 'Actin' || String(find('rename', fx.images.actin)?.current).startsWith('Actin'), 'rename image: current = the image name now', JSON.stringify(find('rename', fx.images.actin)?.current))
      check(find('rename', fx.crops.actin)?.targetKind === 'crop' && typeof find('rename', fx.crops.actin)?.current === 'string', 'rename crop: target kind crop, current = its entry name', JSON.stringify(find('rename', fx.crops.actin)))
      check(find('rename', fx.figures.chart)?.targetKind === 'figure' && find('rename', fx.folders.paper)?.current === 'Paper 1', 'rename figure / folder: kinds and current names', JSON.stringify([find('rename', fx.figures.chart)?.current, find('rename', fx.folders.paper)?.current]))
      check(find('set_notes', fx.figures.chart)?.current === SENTINEL.figureNote, 'set notes of a figure: current = its notes now')
      check(find('remove_tag', fx.crops.phospho)?.current === true && find('add_tag', fx.images.phospho)?.current === false, 'tags: current = whether the item has the tag')
      check(find('set_entry_name', fx.crops.phospho)?.current === SENTINEL.entryName, 'set entry name: current = the entry name now')
      const ab = find('set_antibody', fx.crops.actin)
      check(Boolean(ab) && typeof (ab?.current as J)?.antibody === 'string' && (ab?.value as J)?.dilution === '1:5000', 'set antibody: the fields asked for, current = the whole record', JSON.stringify(ab))
      check(find('new_folder', null)?.targetKind === 'top' && find('new_folder', fx.folders.paper)?.targetKind === 'folder', 'new folder: at the top level and in a folder')
      check(find('move_item', fx.figures.chart)?.current === fx.folders.figures && find('move_item', fx.images.phospho)?.value === fx.folders.many && find('move_item', fx.images.phospho)?.current === null, 'move item: current = its folder now (null = the top level)')
      check(list.every((x) => x.reason === 'tidier name for the paper' && /^\d{4}-\d\d-\d\dT/.test(x.createdAt) && typeof x.id === 'string'), 'each has an id, the reason and the time')
      log.push(`    (example, shortened) ${JSON.stringify({ format: 1, suggestions: list.slice(0, 2).concat(list.filter((x) => x.kind === 'set_antibody')) }).slice(0, 900)}`)

      // a newer suggestion for the same item and kind replaces the waiting one
      const again = await call('replace', [one('rename', fx.images.actin, 'Actin (loading)')])
      check(!again.isError && stored().length === all.length && stored().filter((x) => x.kind === 'rename' && x.targetId === fx.images.actin).length === 1 && stored().find((x) => x.kind === 'rename' && x.targetId === fx.images.actin)?.value === 'Actin (loading)', 'a newer suggestion of the same kind for the same item replaces the waiting one', again.text)

      // ---- SG-5 the Never list: every one refused, with the allowed list
      const neverBad: string[] = []
      for (const kind of NEVER_KINDS) {
        const r = await call(`never ${kind}`, [one(kind, fx.crops.actin, 'x')])
        if (!r.isError || !r.text.includes('cannot be suggested. Allowed kinds: rename, set_notes, add_tag, remove_tag, set_entry_name, set_protein_name, set_antibody, new_folder, move_item.')) neverBad.push(`${kind}: ${r.text.slice(0, 120)}`)
      }
      check(neverBad.length === 0, `every Never item of AI-1 (${NEVER_KINDS.length} kinds: geometry, MW marks, display, orientation, regions, Bands / control, import, delete, Recycle Bin, Replace, bake, unlock, pixels) is refused with the allowed list`, neverBad.join('; '))
      check(stored().length === all.length, 'nothing was stored by a refused call')

      // ---- values checked as a human edit
      const bad: Array<[string, J, RegExp]> = [
        ['empty name', one('rename', fx.images.actin, '   '), /cannot be empty/],
        ['too long name', one('rename', fx.images.actin, 'x'.repeat(201)), /longer than 200/],
        ['notes on an image', one('set_notes', fx.images.actin, 'n'), /cannot be used on an image/],
        ['entry name of a figure', one('set_entry_name', fx.figures.chart, 'n'), /cannot be used on a figure/],
        ['a tag the item has', one('add_tag', fx.crops.phospho, SENTINEL.tag), /changes nothing/],
        ['removing a tag it lacks', one('remove_tag', fx.images.actin, 'nope'), /changes nothing/],
        ['the same name', one('rename', fx.folders.paper, 'Paper 1'), /changes nothing/],
        ['a Recycle Bin item', one('rename', fx.figures.review, 'x'), /Recycle Bin/],
        ['an unknown id', one('rename', 'no-such-id', 'x'), /no live item/],
        ['a folder into its subfolder', one('move_item', fx.folders.paper, fx.folders.figures), /Can't move a folder into itself/],
        ['a move into a non-folder', one('move_item', fx.images.actin, fx.images.phospho), /no live folder/],
        ['an unknown antibody field', one('set_antibody', fx.crops.actin, { host: 'rabbit' }), /no field "host"/],
        ['no reason', { kind: 'rename', targetId: fx.images.actin, value: 'A' }, /reason must be a text/],
        ['an extra field', { ...one('rename', fx.images.actin, 'A'), apply: true }, /unknown field "apply"/]
      ]
      const badOut: string[] = []
      for (const [what, sug, re] of bad) {
        const r = await call(what, [sug])
        if (!r.isError || !re.test(r.text)) badOut.push(`${what}: ${r.text.slice(0, 160)}`)
      }
      check(badOut.length === 0, `${bad.length} bad values refused as a human edit would be (empty / long names, wrong item kind, no change, Recycle Bin, folder into itself, unknown fields)`, badOut.join('; '))
      const mixed = await call('one bad among good', [one('rename', fx.images.phospho, 'Phospho blot'), one('rename', fx.images.actin, '')])
      check(mixed.isError && /^Nothing was stored\. Suggestion 2:/.test(mixed.text) && stored().length === all.length, 'one bad suggestion refuses the whole call (Nothing was stored. Suggestion 2: ...)', mixed.text)

      // ---- limits
      const fifty1 = Array.from({ length: 51 }, (_, i) => one('new_folder', null, `F${i}`))
      const tooMany = await call('51 in one call', fifty1)
      check(tooMany.isError && /At most 50 suggestions per call/.test(tooMany.text), 'over 50 in one call: refused', tooMany.text)
      let filled = stored().length
      let refusedAt = ''
      for (let batch = 0; batch < 12 && !refusedAt; batch++) {
        const r = await call(`fill ${batch}`, Array.from({ length: 50 }, (_, i) => one('new_folder', null, `Batch folder ${batch}-${i}`)))
        if (r.isError) refusedAt = r.text
        else filled = stored().length
      }
      check(/At most 500 suggestions can wait for one library/.test(refusedAt) && filled <= 500 && stored().length === filled, `over 500 waiting: refused (stopped at ${filled})`, refusedAt)

      // ---- SG-6 off again keeps the waiting ones
      const before = fs.readFileSync(file, 'utf8')
      writeSettings(ud, { lastOpenedLibraryPath: fx.library, aiAccessEnabled: true, aiAllow: {}, aiSuggestEnabled: false })
      const off2 = await call('tick off again', [one('rename', fx.images.actin, 'later')])
      writeSettings(ud, { lastOpenedLibraryPath: fx.library, aiAccessEnabled: false, aiAllow: {}, aiSuggestEnabled: true })
      const off3 = await call('access off again', [one('rename', fx.images.actin, 'later')])
      check(off2.text === OFF_SUGGEST && off3.text === MSG.off && fs.readFileSync(file, 'utf8') === before, 'SG-6: off again refuses new suggestions and keeps the waiting ones as they are')

      // ---- Prompt 271 (B-9): a locked crop and a locked figure refuse suggestions
      const w = new Database(path.join(fx.library, 'project.sqlite'))
      try {
        w.prepare('UPDATE annotations SET is_locked = 1 WHERE id = ?').run(fx.crops.actin)
        w.prepare('UPDATE figure_panels SET locked_at = ? WHERE id = ?').run(new Date().toISOString(), fx.figures.chart)
      } finally {
        w.close()
      }
      baseline = hashTree(fx.library)
      writeSettings(ud, { lastOpenedLibraryPath: fx.library, aiAccessEnabled: true, aiAllow: {}, aiSuggestEnabled: true })
      const LOCKED = 'This item is locked; suggestions are not accepted for it.'
      const fileBefore = fs.readFileSync(file, 'utf8')
      const lockedCrop = await call('locked crop', [one('set_notes', fx.crops.actin, 'later notes')])
      const lockedFigure = await call('locked figure', [one('add_tag', fx.figures.chart, 'later')])
      const lockedMove = await call('locked figure move', [one('move_item', fx.figures.chart, null)])
      check(lockedCrop.isError && lockedCrop.text.includes(LOCKED) && lockedFigure.isError && lockedFigure.text.includes(LOCKED) && lockedMove.isError && lockedMove.text.includes(LOCKED) && fs.readFileSync(file, 'utf8') === fileBefore, `B-9: a locked crop and a locked figure refuse suggestions: "${LOCKED}"; nothing stored`, [lockedCrop.text, lockedFigure.text, lockedMove.text].join(' | ').slice(0, 400))

      check(calls >= 40 && notReadOnly.length === 0, `read-only proof (AI-14): the library folder byte-identical and total_changes() 0 after each of ${calls} calls`, notReadOnly.join('; '))
    } finally {
      await s.close()
    }
    await raceCheck(root, fx.library)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
}

// Prompt 271 (B-11): two writer processes on one file, 50 writes each, started together. Writer A removes the 50 seeded suggestions one by one (as Accept does), writer B adds
// 50 new ones (as suggest_changes does). Without the lock and the fresh read, a write of one would overwrite the other's (lost removals or lost additions).
const WORKER = `
const store = require(process.env.BS_STORE)
const ud = process.env.BS_UD, lib = process.env.BS_LIB, role = process.env.BS_ROLE, startAt = Number(process.env.BS_START)
while (Date.now() < startAt) {}
for (let i = 0; i < 50; i++) {
  if (role === 'accept') store.updateSuggestions(ud, lib, (cur) => ({ next: cur.filter((s) => s.id !== 'seed-' + i), result: 0 }))
  else store.updateSuggestions(ud, lib, (cur) => ({ next: [...cur, { id: 'new-' + i, kind: 'add_tag', targetId: 't', targetKind: 'image', value: 'x' + i, reason: 'race', current: false, createdAt: new Date().toISOString() }], result: 0 }))
}
`
async function raceCheck(root: string, library: string): Promise<void> {
  const ud = path.join(root, 'ud-race')
  const seed = (id: string): StoredSuggestion => ({ id, kind: 'add_tag', targetId: 't', targetKind: 'image', value: id, reason: 'race', current: false, createdAt: new Date().toISOString() })
  const store = path.join(__dirname, '..', 'src', 'main', 'mcp', 'suggestionStore.js')
  let lost = ''
  let worst = 0
  for (let round = 0; round < 3 && !lost; round++) {
    updateSuggestions(ud, library, () => ({ next: Array.from({ length: 50 }, (_, i) => seed(`seed-${i}`)), result: 0 }))
    const startAt = Date.now() + 1500
    const runOne = (role: string): Promise<number | null> =>
      new Promise((resolve) => {
        const env: NodeJS.ProcessEnv = { ...process.env, ELECTRON_RUN_AS_NODE: '1', BS_STORE: store, BS_UD: ud, BS_LIB: library, BS_ROLE: role, BS_START: String(startAt) }
        const c = spawn(process.execPath, ['-e', WORKER], { env, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
        let err = ''
        c.stderr?.on('data', (d: Buffer) => (err += d.toString()))
        c.on('exit', (code) => {
          if (code !== 0) lost = lost || `worker ${role} exit ${code}: ${err.slice(0, 300)}`
          resolve(code)
        })
      })
    const t0 = Date.now()
    await Promise.all([runOne('accept'), runOne('suggest')])
    worst = Math.max(worst, Date.now() - t0)
    const ids = readSuggestions(ud, library).map((s) => s.id)
    const seedsLeft = ids.filter((id) => id.startsWith('seed-')).length
    const added = new Set(ids.filter((id) => id.startsWith('new-')))
    if (!lost && (seedsLeft !== 0 || added.size !== 50 || ids.length !== 50)) lost = `round ${round + 1}: ${seedsLeft} accepted suggestions came back, ${50 - added.size} new ones lost (${ids.length} in the file)`
    if (fs.existsSync(`${suggestionsFilePath(ud, library)}.lock`)) lost = lost || 'a lock file was left behind'
    updateSuggestions(ud, library, () => ({ next: [], result: 0 }))
  }
  check(lost === '', 'B-11: two writer processes racing 50 times each (Accept removing, suggest_changes adding), 3 rounds: nothing lost, no lock file left', lost)
  log.push(`    (race: the slowest round took ${worst} ms including the 1.5 s start barrier)`)
  // a lock left by a writer that died: taken over once it is older than 10 s
  const lock = `${suggestionsFilePath(ud, library)}.lock`
  fs.writeFileSync(lock, '99999 dead\n')
  const old = new Date(Date.now() - 20_000)
  fs.utimesSync(lock, old, old)
  const t1 = Date.now()
  updateSuggestions(ud, library, () => ({ next: [seed('after-stale')], result: 0 }))
  check(Date.now() - t1 < 2000 && readSuggestions(ud, library).some((x) => x.id === 'after-stale') && !fs.existsSync(lock), 'B-11: a stale lock (older than 10 s) is taken over at once; the write goes through and the lock is removed', `${Date.now() - t1} ms`)
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-mcp-suggest: all checks passed' : `verify-mcp-suggest: ${failures} FAILED`)
  if (process.env['BS_VERIFY_LOG']) fs.writeFileSync(process.env['BS_VERIFY_LOG'], log.join('\n') + '\n')
  app.exit(failures === 0 ? 0 : 1)
}

app.on('window-all-closed', () => undefined)
void app.whenReady().then(main)
