// Prompt 305 (spec Rev 338 RS-1, RS-3, RS-4) - in the REAL built app, on the synthetic QA library in a temp folder (never a user's): Quantify on the sample blot
// `Phospho-ERK 20 min` (six Signal entries), the rows put into three groups with the row menu's `Set group…` (multi-select, one dialog each), then: the Group
// column, the `Statistics` section with its two tables (exact headings), the Quantify chart in `Show: Groups` (DEFAULT) with one dot per replicate and at least
// one significance bracket, `Error bars: SD | SEM`, chart text 12 px or larger, and one undo step per `Set group`. Screenshot in out-scripts-305 only.
// Needs `npm run build` first.   npm run verify -- --lane 305 --only visual-quant-stats --timeout 300
import { app } from 'electron'
import Database from 'better-sqlite3'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { projectDbPath } from '../src/main/db/connection'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

const IMAGE_NAME = 'Phospho-ERK 20 min'
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-305-stats-'))
prepareRealApp(path.join(root, 'ud-normal'))
const SHOTS = path.resolve('out-scripts-305')

const ROW = (name: string): string =>
  `[...document.querySelectorAll('.bs-tree-row')].find((x) => ((x.querySelector('.bs-tree-name') || x.querySelector('.bs-tree-cell--name') || {}).textContent || '').startsWith(${JSON.stringify(name)}))`
const altKey = (digit: '1'): string => `window.dispatchEvent(new KeyboardEvent('keydown', { key: '${digit}', code: 'Digit${digit}', altKey: true, bubbles: true }))`
const SIGNAL_ROWS = `[...document.querySelectorAll('.bs-quant-table tbody tr')].filter((tr) => tr.querySelector('.bs-quant-table__handle'))`

async function setGroup(a: RealApp, rowIndexes: number[], name: string): Promise<boolean> {
  // plain click on the first, Ctrl+click on the rest, then the row menu on the last
  await a.js(`(() => {
    const rows = ${SIGNAL_ROWS}
    const idx = ${JSON.stringify(rowIndexes)}
    idx.forEach((i, k) => rows[i].dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: k > 0 })))
  })()`)
  await a.sleep(400) // the selection re-renders before the menu opens
  await a.js(`(() => {
    const rows = ${SIGNAL_ROWS}
    const idx = ${JSON.stringify(rowIndexes)}
    const last = rows[idx[idx.length - 1]].getBoundingClientRect()
    rows[idx[idx.length - 1]].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: last.left + 20, clientY: last.top + 5 }))
  })()`)
  await a.sleep(400)
  const clicked = await a.js<boolean>(`(() => { const b = [...document.querySelectorAll('.bs-context-menu .bs-context-menu-item')].find((x) => (x.textContent || '').trim() === 'Set group…'); if (!b) return false; b.click(); return true })()`)
  if (!clicked) return false
  if (!(await a.waitFor(`document.querySelector('input[aria-label="Group name"]')`, 4000))) return false
  await a.js(`(() => {
    const input = document.querySelector('input[aria-label="Group name"]')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(name)})
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
  await a.sleep(150)
  await a.js(`(() => { const b = [...document.querySelectorAll('.bs-quant-group-dialog button')].find((x) => (x.textContent || '').trim() === 'Set group'); b && b.click() })()`)
  await a.sleep(900)
  return true
}

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  const fixture = await buildFixture(root)
  const readDb = (): Database.Database => new Database(projectDbPath(fixture.library), { readonly: true, fileMustExist: true })
  const groups = (): string[] => {
    const db = readDb()
    try {
      return (
        db
          .prepare("SELECT group_name AS g FROM quantification_regions WHERE role = 'signal' AND image_id = (SELECT id FROM images WHERE original_filename = ?) ORDER BY entry_number")
          .all(`${IMAGE_NAME}.png`) as Array<{ g: string | null }>
      ).map((r) => r.g ?? '')
    } finally {
      db.close()
    }
  }
  const steps = (): number => {
    const db = readDb()
    try {
      return (db.prepare('SELECT COUNT(DISTINCT command_seq) AS n FROM history').get() as { n: number }).n
    } finally {
      db.close()
    }
  }

  const a = await launchRealApp(root)
  await a.size(1440, 900)
  check(await a.waitFor(`document.querySelector('.bs-tree-row')`), 'the navigator lists the library')
  await a.js(`(() => { (${ROW(IMAGE_NAME)}).click() })()`)
  check(await a.waitFor(`document.querySelector('.bs-crop-overlay-canvas') && document.querySelector('.bs-crop-overlay-canvas').offsetParent`, 8000), 'the sample blot is open')
  await a.sleep(600)
  await a.js(altKey('1'))
  check(await a.waitFor(`${SIGNAL_ROWS}.length === 6`, 8000), 'Quantify: six Signal entries in the table')
  const headers = await a.js<string[]>(`[...document.querySelectorAll('.bs-quant-table thead th')].map((th) => (th.textContent || '').trim())`)
  check(headers[1] === 'Entry' && headers[2] === 'Group', `the Group column right after Entry (${headers.slice(0, 4).join(' | ')})`)
  check(await a.js<boolean>(`[...document.querySelectorAll('.bs-quant-stats')].some((s) => (s.textContent || '').includes('Set group'))`), 'before any group: the Statistics section says how to mark replicates')

  const before = steps()
  check(await setGroup(a, [0, 1], 'Control'), 'Set group… on lanes 1-2: Control')
  check(await setGroup(a, [3, 4], 'Treated'), 'Set group… on lanes 4-5: Treated')
  check(await setGroup(a, [2, 5], 'Other'), 'Set group… on lanes 3 and 6: Other')
  await a.sleep(1200)
  check(groups().join() === 'Control,Control,Other,Treated,Treated,Other', `stored groups ${groups().join()}`)
  check(steps() - before === 3, `one undo step per Set group (${steps() - before})`)
  const cells = await a.js<string[]>(`${SIGNAL_ROWS}.map((tr) => (tr.children[2].textContent || '').trim())`)
  check(cells.join() === 'Control,Control,Other,Treated,Treated,Other', `the Group cells (${cells.join()})`)

  check(await a.waitFor(`document.querySelector('.bs-quant-stats table[aria-label="Comparisons"]')`, 8000), 'the Statistics section shows the comparisons')
  const statsText = await a.js<{ heading: string; groupHead: string[]; compHead: string[]; rows: string[][] }>(`(() => {
    const s = document.querySelector('.bs-quant-stats')
    const head = (t) => [...t.querySelectorAll('thead th')].map((th) => (th.textContent || '').trim())
    const g = s.querySelector('table[aria-label="Groups"]')
    const c = s.querySelector('table[aria-label="Comparisons"]')
    return { heading: (s.querySelector('.bs-quant-stats__heading').textContent || '').trim(), groupHead: head(g), compHead: head(c), rows: [...c.querySelectorAll('tbody tr')].map((tr) => [...tr.children].map((td) => (td.textContent || '').trim())) }
  })()`)
  check(statsText.heading === 'Statistics', 'the section heading `Statistics`')
  check(statsText.groupHead.join('|') === 'Group|n|Mean|SD|SEM', `the group table headings (${statsText.groupHead.join(' | ')})`)
  check(statsText.compHead.join('|') === 'Comparison|Test|p|Significance', `the comparisons headings (${statsText.compHead.join(' | ')})`)
  check(statsText.rows.length === 3 && statsText.rows.every((r) => r[1] === "Tukey's HSD") && statsText.rows.some((r) => r[0] === 'Control vs Treated'), `three Tukey pairs (${statsText.rows.map((r) => r.join(' ')).join('; ')})`)
  const ctrlVsTreated = statsText.rows.find((r) => r[0] === 'Control vs Treated')
  check(ctrlVsTreated !== undefined && ctrlVsTreated[3] !== 'ns', `Control vs Treated is significant (${ctrlVsTreated?.join(' ')})`)

  check(await a.waitFor(`document.querySelector('.bs-quant-group-chart')`, 6000), 'the Quantify chart shows Groups (DEFAULT with n >= 2)')
  const chart = await a.js<{ dots: number; bars: number; brackets: number; minFont: number; labels: string[]; pressed: string[] }>(`(() => {
    const svg = document.querySelector('.bs-quant-group-chart')
    const fonts = [...svg.querySelectorAll('text')].map((t) => parseFloat(getComputedStyle(t).fontSize))
    return {
      dots: svg.querySelectorAll('circle').length,
      bars: svg.querySelectorAll('rect').length,
      brackets: svg.querySelectorAll('line[data-role="bracket"]').length / 3,
      minFont: Math.min(...fonts),
      labels: [...svg.querySelectorAll('text[data-role="xlabel"]')].map((t) => t.textContent),
      pressed: [...document.querySelectorAll('.bs-quant-chart__modes [aria-pressed="true"]')].map((b) => (b.textContent || '').trim())
    }
  })()`)
  check(chart.bars === 3 && chart.labels.join() === 'Control,Other,Treated', `one bar per group, in first-use order (${chart.bars}: ${chart.labels.join(', ')})`)
  check(chart.dots === 6, `every replicate is a dot (${chart.dots})`)
  check(chart.brackets >= 1, `significance brackets above the bars (${chart.brackets})`)
  check(chart.minFont >= 12, `chart text 12 px or larger (${chart.minFont})`)
  check(chart.pressed.join() === 'Groups,SD', `Show: Groups and Error bars: SD pressed (${chart.pressed.join(', ')})`)
  fs.mkdirSync(SHOTS, { recursive: true })
  await a.shot(path.join(SHOTS, 'visual-quant-stats.png'))
  await a.clickEl(`b => (b.textContent || '').trim() === 'SEM'`, '.bs-quant-chart__modes button')
  await a.sleep(500)
  check((await a.js<string[]>(`[...document.querySelectorAll('.bs-quant-chart__modes [aria-pressed="true"]')].map((b) => (b.textContent || '').trim())`)).includes('SEM'), 'Error bars: SEM')
  await a.clickEl(`b => (b.textContent || '').trim() === 'Lanes'`, '.bs-quant-chart__modes button')
  await a.sleep(500)
  check(await a.js<boolean>(`!document.querySelector('.bs-quant-group-chart') && Boolean(document.querySelector('.bs-quant-bargraph'))`), 'Show: Lanes brings the lane bars back')
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-visual-quant-stats: all checks passed' : `verify-visual-quant-stats: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
