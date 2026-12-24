// Prompt 203 (CB-2, CB-3, CB-4) - in the REAL built app, the crop browser's Cards view (id largeCards) on a synthetic library in a temp folder, at 1280 x 800 and at 900 x 800
// (DEFAULTED: the app sets no minimum window width; 900 px is the narrowest width the other title-bar checks use). Measured on the drawn boxes:
//   - each card's name is one line inside the card (no overflow, its full name as the hover title);
//   - each card's tags are inside the card (or the `+N` badge is), and the tag row does not overflow; the full tag list is its hover title;
//   - the crop with no name reads `Unlabelled entry 1` (muted) and nothing is stored under that name (CB-3);
//   - the name's left edge equals the picture's left edge within 0.5 px (CB-4).
// CB_SHOTS=<folder>: also save the cards at each width (not part of the checks). Needs `npm run build` first.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-visual-cards-words.js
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
const SHOTS = process.env['CB_SHOTS'] ?? ''

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-203-cards-'))
prepareRealApp(path.join(root, 'ud-normal'))

interface Box { left: number; right: number; top: number; bottom: number; width: number; height: number }
interface CardMeasure {
  card: Box
  thumb: Box | null
  name: (Box & { sw: number; cw: number; text: string; title: string; unlabelled: boolean }) | null
  rowTitle: string
  rowSw: number
  rowCw: number
  tags: Array<Box & { text: string; more: boolean }>
}

// one measure per card of the page: every box is read from the DRAWN layout (getBoundingClientRect), never from the CSS text
const MEASURE = `(() => [...document.querySelectorAll('.bs-crop-browser-item--largeCards')].map((card) => {
  const box = (el) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height } }
  const name = card.querySelector('.bs-crop-browser-item-name')
  const thumb = card.querySelector('.bs-crop-browser-card-thumb')
  const row = card.querySelector('.bs-crop-browser-card-tags')
  return {
    card: box(card),
    thumb: thumb ? box(thumb) : null,
    name: name ? { ...box(name), sw: name.scrollWidth, cw: name.clientWidth, text: name.textContent || '', title: name.getAttribute('title') || '', unlabelled: name.classList.contains('bs-crop-browser-item-name--unlabelled') } : null,
    rowTitle: row ? row.getAttribute('title') || '' : '',
    rowSw: row ? row.scrollWidth : 0,
    rowCw: row ? row.clientWidth : 0,
    tags: [...card.querySelectorAll('.bs-crop-browser-card-tags .bs-crop-browser-card-tag')].map((t) => ({ ...box(t), text: t.textContent || '', more: t.classList.contains('bs-crop-browser-card-tag--more') }))
  }
}))()`

async function measureCards(a: RealApp): Promise<CardMeasure[]> {
  return a.js<CardMeasure[]>(MEASURE)
}

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  const fixture = await buildFixture(root, undefined, { cardTags: true })
  const readDb = (): Database.Database => new Database(projectDbPath(fixture.library), { readonly: true, fileMustExist: true })

  const a = await launchRealApp(root)
  await a.size(1280, 800)
  await a.clickEl(`(b) => (b.textContent || '').trim() === 'My Figures'`, '.bs-topbar-tab, button')
  check(await a.waitFor(`document.querySelector('.bs-crop-view-labels')`, 8000), 'My Figures shows the crop view control')
  await a.clickEl(`(b) => (b.textContent || '').trim() === 'Cards'`, '.bs-crop-view-labels button')
  check(await a.waitFor(`document.querySelectorAll('.bs-crop-browser-item--largeCards').length >= 2`, 8000), 'the Cards view lists the two crops')
  await a.sleep(600)

  for (const width of [1280, 900]) {
    await a.size(width, 800)
    await a.sleep(500)
    const cards = await measureCards(a)
    check(cards.length >= 2, `${width} px: two cards are drawn (${cards.length})`)
    const named = cards.find((c) => c.name !== null && !c.name.unlabelled)
    const unlabelled = cards.find((c) => c.name !== null && c.name.unlabelled)
    check(named !== undefined && named.name?.text === 'Actin loading control', `${width} px: the named card reads its entry name (${named?.name?.text})`)
    check(unlabelled !== undefined && unlabelled.name?.text === 'Unlabelled entry 1', `${width} px: the crop with no name reads "Unlabelled entry 1" (${unlabelled?.name?.text})`)
    for (const [label, c] of [['named', named], ['unlabelled', unlabelled]] as const) {
      if (!c || !c.name) continue
      const card = c.card
      check(c.name.sw <= c.name.cw && c.name.height <= 22, `${width} px ${label}: the name is one line and does not overflow (scrollWidth ${c.name.sw} <= clientWidth ${c.name.cw}, height ${c.name.height.toFixed(1)})`)
      check(c.name.left >= card.left - 0.5 && c.name.right <= card.right + 0.5, `${width} px ${label}: the name is inside the card`)
      check(c.name.title === c.name.text, `${width} px ${label}: the name's hover title is the full name`)
      const inside = c.tags.every((t) => t.left >= card.left - 0.5 && t.right <= card.right + 0.5 && t.top >= card.top && t.bottom <= card.bottom)
      check(c.tags.length > 0 && inside, `${width} px ${label}: its tags (or +N) are drawn inside the card (${c.tags.map((t) => t.text).join(' | ')})`)
      check(c.rowSw <= c.rowCw + 0.5, `${width} px ${label}: the tag row does not overflow (scrollWidth ${c.rowSw} <= clientWidth ${c.rowCw})`)
      const tagsInTitle = c.rowTitle !== '' && c.tags.filter((t) => !t.more).every((t) => c.rowTitle.split(', ').includes(t.text))
      check(tagsInTitle, `${width} px ${label}: the row's hover title holds every tag ("${c.rowTitle}")`)
      check(c.thumb !== null && Math.abs(c.name.left - c.thumb.left) <= 0.5, `${width} px ${label}: the name and the picture share one left edge (${c.name.left.toFixed(2)} / ${c.thumb ? c.thumb.left.toFixed(2) : 'none'})`)
    }
    if (SHOTS !== '') {
      fs.mkdirSync(SHOTS, { recursive: true })
      const region = await a.js<Box | null>(`(() => { const el = document.querySelector('.bs-crop-browser-scroll'); if (!el) return null; const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height } })()`)
      if (region && region.width > 0) await a.shot(path.join(SHOTS, `cards-${width}.png`), { x: Math.floor(region.left), y: Math.floor(region.top), width: Math.ceil(region.width), height: Math.ceil(region.height) })
    }
  }

  // CB-3: display only - nothing is stored under the generated name
  const db = readDb()
  try {
    const stored = (db.prepare("SELECT COUNT(*) AS n FROM annotations WHERE entry_name LIKE 'Unlabelled%' OR protein_name LIKE 'Unlabelled%' OR name LIKE 'Unlabelled%'").get() as { n: number }).n
    check(stored === 0, `the generated name is not stored (${stored} rows hold it)`)
  } finally {
    db.close()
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
  console.log(failures === 0 ? 'verify-visual-cards-words: all checks passed' : `verify-visual-cards-words: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
