// Prompt 305 (spec Rev 338 RS-1, RS-2, RS-5) - replicate groups against a real temporary library (real PNGs, real history), never a user's: `Set group` on
// several entries is ONE undo step named `Set group`; Background rows never get a group; the result rows and the suggestions carry the names; the statistics use
// the table's final values; `Add another blot` pools by name (case-insensitive, trimmed); a control group divides each value by the control mean ON THE SAME
// IMAGE; the passport facts (statistics record, pooled images, legend sentence via `Copy legend text`) and the Copy table text (Group column + both tables).
// The app settings are redirected to a temporary userData folder first (the per-image view lives there).
//   npm run verify -- --lane 305 --only quant-groups-db --timeout 300
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { redo, undo } from '../src/main/db/mutate'
import { createQuantRegion, getQuantResults, getQuantStatistics, listQuantifiedImages, quantFinalValue, quantGroupSuggestions, setQuantGroups } from '../src/main/db/quantificationRepository'
import { nameHistoryCommand, type NamedHistoryRow } from '../src/main/db/historyNames'
import { createBlankPanel } from '../src/main/db/figurePanelRepository'
import { figureLegendText } from '../src/main/passport/exportWithPassport'
import { imageStatisticsFacts } from '../src/main/passport/collectFacts'
import { writeSettingsPartial } from '../src/main/settings/appSettings'
import { addCrop, importOne } from './helpers/passportLibrary'
import { tableToTsvWithClipping } from '../src/shared/quantTable'
import { statisticsCsvLines, welchTTest } from '../src/shared/quantStats'
import type { QuantResultRow } from '../src/shared/quantificationTypes'

// before anything reads the settings (settingsPath() asks app.getPath at each call)
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-305-ud-'))
app.setPath('userData', userData)

const log: string[] = []
let failures = 0
function check(cond: unknown, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const W = 120
const H = 40

// left part (x < 80) = 200, right part = 100: a Signal rectangle of w x 10 in the left part has BSV (200 - 100) * w * 10 against a Background on the right
async function blot(file: string, signal: number): Promise<void> {
  const raw = Buffer.alloc(W * H)
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) raw[y * W + x] = x < 80 ? signal : 100
  fs.writeFileSync(file, await sharp(raw, { raw: { width: W, height: H, channels: 1 } }).png().toBuffer())
}

async function run(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-305-groups-'))
  const files = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-305-groups-src-'))
  const db = openOrCreateProjectDatabase(root)
  try {
    await blot(path.join(files, 'blot one.png'), 200)
    await blot(path.join(files, 'blot two.png'), 150)
    const img1 = await importOne(db, root, path.join(files, 'blot one.png'), 'image/png')
    const img2 = await importOne(db, root, path.join(files, 'blot two.png'), 'image/png')
    const rect = (x: number, width: number) => ({ x, y: 2, width, height: 10, rotationDeg: 0 })
    const signals = (imageId: string, widths: number[]): string[] => {
      let x = 0
      return widths.map((w) => {
        const id = createQuantRegion(db, { imageId, role: 'signal', tool: 'rectangle', geometry: rect(x, w) }).region.id
        x += w + 1
        return id
      })
    }
    // blot 1: Ctrl 2, 2, 3 wide / Drug 5, 6, 6 wide; blot 2 (signal 150): Ctrl 4, 4 / drug 8, 9
    const s1 = signals(img1, [2, 2, 3, 5, 6, 6])
    const bg1 = createQuantRegion(db, { imageId: img1, role: 'background', tool: 'rectangle', geometry: { x: 90, y: 2, width: 20, height: 20, rotationDeg: 0 } }).region.id
    const s2 = signals(img2, [4, 4, 8, 9])
    createQuantRegion(db, { imageId: img2, role: 'background', tool: 'rectangle', geometry: { x: 90, y: 2, width: 20, height: 20, rotationDeg: 0 } })

    log.push('1. Set group: one undo step, `Set group`, Background skipped')
    const steps = (): number => (db.prepare('SELECT COUNT(DISTINCT command_seq) AS n FROM history').get() as { n: number }).n
    const before = steps()
    setQuantGroups(db, [s1[0], s1[1], s1[2], bg1], 'Ctrl')
    check(steps() === before + 1, 'four rows (one a Background) -> one undo step')
    const lastSeq = (db.prepare('SELECT MAX(command_seq) AS s FROM history').get() as { s: number }).s
    const rows = db.prepare('SELECT table_name, before_json, after_json FROM history WHERE command_seq = ?').all(lastSeq) as NamedHistoryRow[]
    check(nameHistoryCommand(rows) === 'Set group' && rows.length === 3, `history name ${nameHistoryCommand(rows)}, ${rows.length} rows (the Background is not written)`)
    const groupOf = (id: string): string | null => (db.prepare('SELECT group_name AS g FROM quantification_regions WHERE id = ?').get(id) as { g: string | null }).g
    check(groupOf(bg1) === null, 'the Background row has no group')
    setQuantGroups(db, [s1[3], s1[4], s1[5]], '  Drug  ')
    check(groupOf(s1[3]) === 'Drug', 'the name is stored trimmed')
    const n2 = steps()
    setQuantGroups(db, [s1[3], s1[4], s1[5]], 'Drug')
    check(steps() === n2, 'setting the same name again writes nothing (no empty undo step)')
    undo(db)
    check(groupOf(s1[3]) === null && groupOf(s1[0]) === 'Ctrl', 'Undo removes the Drug group only')
    redo(db)
    check(groupOf(s1[5]) === 'Drug', 'Redo sets it again')
    setQuantGroups(db, [s1[5]], '')
    check(groupOf(s1[5]) === null, 'an empty name clears the group')
    undo(db)

    log.push('2. results, suggestions, the table text')
    const r1 = await getQuantResults(db, root, img1)
    check(r1.filter((r) => r.role === 'signal').map((r) => r.groupName).join() === 'Ctrl,Ctrl,Ctrl,Drug,Drug,Drug' && r1.find((r) => r.role === 'background')?.groupName === undefined, 'result rows carry the group (Signal only)')
    setQuantGroups(db, [s2[0], s2[1]], 'ctrl')
    setQuantGroups(db, [s2[2], s2[3]], 'DRUG ')
    const sug = quantGroupSuggestions(db, img2)
    check(sug.image.join() === 'ctrl,DRUG' && sug.library.length === 0, `suggestions: this image first (${sug.image.join()}), the library's other names joined case-insensitively (${sug.library.join()})`)
    const sug3 = quantGroupSuggestions(db, img1)
    check(sug3.image.join() === 'Ctrl,Drug', 'suggestions of blot one')
    const tsv = tableToTsvWithClipping(r1, null).split('\n')
    check(tsv[0].split('\t')[1] === 'Group' && tsv[1].split('\t')[1] === 'Ctrl', 'Copy table: the Group column right after Entry')
    const q = listQuantifiedImages(db)
    check(q.length === 2 && q.every((i) => i.groupedCount === i.signalCount), 'the blots `Add another blot…` offers')

    log.push('3. statistics: final values, pooling, control group')
    const bsv = (rows: QuantResultRow[], group: string): number[] => rows.filter((r) => r.role === 'signal' && r.groupName === group).map((r) => quantFinalValue(r) as number)
    const ctrl1 = bsv(r1, 'Ctrl')
    const drug1 = bsv(r1, 'Drug')
    check(ctrl1.join() === '2000,2000,3000' && drug1.join() === '5000,6000,6000', `final values are the background-subtracted values (${ctrl1.join()} / ${drug1.join()})`)
    const one = await getQuantStatistics(db, root, [img1], null)
    const ref = welchTTest(ctrl1, drug1)
    check(one.test === 'welch' && Math.abs(one.comparisons[0].p - ref.p) < 1e-15 && one.groups[0].n === 3, `one blot: Welch p ${one.comparisons[0].p}`)
    const pooled = await getQuantStatistics(db, root, [img1, img2], null)
    check(pooled.groups.length === 2 && pooled.groups[0].n === 5 && pooled.groups[1].n === 5, 'two blots pool by name (Ctrl + ctrl, Drug + DRUG)')
    const r2 = await getQuantResults(db, root, img2)
    const c2 = bsv(r2, 'ctrl')
    check(c2.join() === '2000,2000', `blot two's control values (${c2.join()})`)
    const norm = await getQuantStatistics(db, root, [img1, img2], 'Ctrl')
    const ctrlG = norm.groups.find((g) => g.name === 'Ctrl')
    const drugG = norm.groups.find((g) => g.name === 'Drug')
    const want = [5000, 6000, 6000].map((v) => v / (7000 / 3))
    const drug2 = r2.filter((r) => r.role === 'signal' && (r.groupName ?? '').trim().toLowerCase() === 'drug').map((r) => (quantFinalValue(r) as number) / 2000)
    check(ctrlG !== undefined && Math.abs((ctrlG.mean ?? 0) - 1) < 1e-12 && ctrlG.n === 5, 'control group: the control itself has mean 1 (n 5)')
    check(drugG !== undefined && drugG.values.length === 5 && drugG.values.every((v, i) => Math.abs(v - [...want, ...drug2][i]) < 1e-12), 'each value / the control mean of ITS image (blot one 7000 / 3, blot two 2000)')

    log.push('4. passport facts, Copy legend text, CSV tables')
    check((await imageStatisticsFacts(db, root, img1))?.record.pooledImages.join() === img1, 'no saved view: the image alone, no control')
    await writeSettingsPartial({ quantStats: { [img1]: { controlGroup: 'Ctrl', extraImageIds: [img2], show: null, errorBars: 'sem', showNs: false } } })
    const facts = await imageStatisticsFacts(db, root, img1)
    check(facts !== null && facts.record.controlGroup === 'Ctrl' && facts.record.pooledImages.join() === `${img1},${img2}` && facts.errorBars === 'sem', 'the saved view: control group, pooled images, SEM')
    check(facts !== null && facts.record.test === 'welch' && facts.record.groups.length === 2 && facts.record.comparisons[0].stars.length > 0 && !('values' in facts.record.groups[0]), 'the record shape (groups, test, comparisons, controlGroup, pooledImages)')
    const fig = createBlankPanel(db, { parentId: null, title: 'Fig Q', numLanes: 3, notes: '', tagNames: [] }).id
    addCrop(db, fig, 0, img1, { x: 0, y: 0, width: 60, height: 20, rotationDeg: 0 })
    const legend = await figureLegendText(db, root, fig, null, '0.0.0')
    check(legend.includes("Bars show mean ± SEM of n = 5 replicates; Welch's t-test."), 'Copy legend text: the statistics sentence')
    const csv = statisticsCsvLines(norm)
    check(csv[1] === 'Statistics' && csv[2] === 'Group,n,Mean,SD,SEM' && csv.includes('Comparison,Test,p,Significance') && csv.some((l) => l.startsWith("Ctrl vs Drug,Welch's t-test,")), 'the CSV tables after the rows')
    const tab = statisticsCsvLines(norm, '\t')
    check(tab[2] === 'Group\tn\tMean\tSD\tSEM', 'the same tables tab-separated for Copy table')
  } finally {
    db.close()
    for (const d of [root, files, userData]) {
      try {
        fs.rmSync(d, { recursive: true, force: true })
      } catch {
        // left in the temp folder
      }
    }
  }
}

void app.whenReady().then(async () => {
  try {
    await run()
  } catch (error) {
    failures++
    log.push(`  FAIL threw: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`)
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-quant-groups-db: all checks passed' : `verify-quant-groups-db: ${failures} FAILED`)
  app.exit(failures === 0 ? 0 : 1)
})
