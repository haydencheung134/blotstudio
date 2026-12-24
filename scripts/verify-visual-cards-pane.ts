// Prompt 208 (CB-5, TP-6) - in the REAL built app, the LEFT crop pane of My Figures with the slider on Cards (id largeCards), 10 crops on a synthetic library in a temp folder (five long names, two with tags,
// three with no name). At a 1280 x 800 and a non-maximised 1100 x 750 window, and at the pane's default width (220 px), its narrowest (160 px, the pane's minWidth) and 230 px (the user's picture), measured on the DRAWN boxes:
//   - every card shows its name in one line inside the card (ellipsis + the full name as hover title when it is cut), its tags (or `+N`) inside the card, and nothing of the card's content is clipped by the card;
//   - the crops with no name read `Unlabelled entry N` (muted);
//   - the list scrolls to the last card: the 10th card is in view at the end, the footer reads `of 10` and ends at 10 (the footer counts the VISIBLE cards, so at the end it reads `Showing a-10 of 10`).
// QA_SHOTS_208=<folder>: also save the pane (top and scrolled to the end) at each window size. Needs `npm run build` first.
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (process.env['QA_LOG']) fs.appendFileSync(process.env['QA_LOG'], `${cond ? 'ok  ' : 'FAIL'} ${label}
`)
  if (!cond) failures++
}
const SHOTS = process.env['QA_SHOTS_208'] ?? ''

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-208-cards-'))
prepareRealApp(path.join(root, 'ud-normal'))

interface Box { left: number; right: number; top: number; bottom: number; width: number; height: number }
interface CardMeasure {
  card: Box
  clipped: boolean
  text: Box | null
  name: (Box & { sw: number; cw: number; text: string; title: string; unlabelled: boolean; colour: string }) | null
  tags: Array<Box & { text: string; more: boolean }>
}

const BOX = `const box = (el) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height } }`
const MEASURE = `(() => { ${BOX}; return [...document.querySelectorAll('.bs-pane--crop-browser .bs-crop-browser-item--largeCards')].map((card) => {
  const name = card.querySelector('.bs-crop-browser-item-name')
  const text = card.querySelector('.bs-crop-browser-card-text')
  return {
    card: box(card),
    clipped: card.scrollHeight > card.clientHeight + 0.5, // the hidden tag-measuring row is wider than the card on purpose, so only the height is read here (the visible boxes are checked one by one)
    text: text ? box(text) : null,
    name: name ? { ...box(name), sw: name.scrollWidth, cw: name.clientWidth, text: name.textContent || '', title: name.getAttribute('title') || '', unlabelled: name.classList.contains('bs-crop-browser-item-name--unlabelled'), colour: getComputedStyle(name).color } : null,
    tags: [...card.querySelectorAll('.bs-crop-browser-card-tags .bs-crop-browser-card-tag')].map((t) => ({ ...box(t), text: t.textContent || '', more: t.classList.contains('bs-crop-browser-card-tag--more') }))
  }
}) })()`
const SCROLL_BOX = `(() => { ${BOX}; const el = document.querySelector('.bs-pane--crop-browser .bs-crop-browser-scroll'); return el ? { ...box(el), scrollTop: el.scrollTop, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight } : null })()`
const PANE_BOX = `(() => { ${BOX}; const el = document.querySelector('.bs-pane--crop-browser'); return el ? box(el) : null })()`
const FOOTER = `(document.querySelector('.bs-pane--crop-browser .bs-crop-browser-indicator')?.textContent || '')`

// the pane's width is its inline style (CollapsibleResizablePane keeps it in state; the divider drag only sets that number), so the test sets it directly: a real mouse drag through sendInputEvent hung the run
async function setPaneWidth(a: RealApp, target: number): Promise<number> {
  await a.js(`(() => { const el = document.querySelector('.bs-pane--crop-browser'); if (el) el.style.width = '${target}px' })()`)
  await a.sleep(600)
  return (await a.js<Box | null>(PANE_BOX))?.width ?? -1
}

function checkCards(tag: string, cards: CardMeasure[]): void {
  for (const [i, c] of cards.entries()) {
    const label = `${tag} card ${i + 1}`
    const n = c.name
    check(n !== null && c.text !== null, `${label}: it has a name line and a text strip`)
    if (!n || !c.text) continue
    check(n.left >= c.card.left - 0.5 && n.right <= c.card.right + 0.5 && n.top >= c.card.top - 0.5 && n.bottom <= c.card.bottom + 0.5, `${label}: the name box is inside the card`)
    check(n.height >= 12 && n.height <= 24, `${label}: the name is one line (height ${n.height.toFixed(1)})`)
    check(n.sw <= n.cw + 0.5 || (n.title === n.text && n.title !== ''), `${label}: the name fits, or is cut with an ellipsis and carries its full name as the hover title (scrollWidth ${n.sw}, clientWidth ${n.cw})`)
    check(n.title === n.text, `${label}: the hover title is the whole name (${n.text})`)
    check(c.text.bottom <= c.card.bottom + 0.5, `${label}: the text strip ends inside the card`)
    check(!c.clipped, `${label}: the card clips nothing of its content`)
    check(c.tags.every((t) => t.left >= c.card.left - 0.5 && t.right <= c.card.right + 0.5 && t.top >= c.card.top - 0.5 && t.bottom <= c.card.bottom + 0.5), `${label}: its tags (${c.tags.map((t) => t.text).join(' | ')}) are inside the card`)
    if (n.text.startsWith('Unlabelled')) check(/^Unlabelled entry \d+$/.test(n.text) && n.unlabelled, `${label}: the nameless crop reads "${n.text}" (muted class)`)
  }
}

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  await buildFixture(root, undefined, { cardTags: true, manyCrops: true })
  const a = await launchRealApp(root)
  await a.size(1280, 800)
  await a.clickEl(`(b) => (b.textContent || '').trim() === 'My Figures'`, '.bs-topbar-tab, button')
  check(await a.waitFor(`document.querySelector('.bs-pane--crop-browser .bs-crop-view-labels')`, 8000), 'My Figures shows the left crop pane with the view control')
  await a.clickEl(`(b) => (b.textContent || '').trim() === 'Cards'`, '.bs-pane--crop-browser .bs-crop-view-labels button')
  check(await a.waitFor(`document.querySelectorAll('.bs-pane--crop-browser .bs-crop-browser-item--largeCards').length >= 2`, 8000), 'the Cards view lists crops')
  await a.sleep(800)

  const windows: Array<[number, number]> = [[1280, 800], [1100, 750]]
  for (const [w, h] of windows) {
    await a.size(w, h)
    for (const target of [220, 160, 230]) {
      const paneW = await setPaneWidth(a, target)
      check(Math.abs(paneW - target) < 1.5, `${w} x ${h}: the pane is ${target} px wide (${paneW})`)
      const tag = `${w} x ${h}, pane ${target}:`
      // back to the top of the list: the first page only, then every page
      await a.js(`(() => { const el = document.querySelector('.bs-pane--crop-browser .bs-crop-browser-scroll'); if (el) el.scrollTop = 0 })()`)
      await a.sleep(500)
      const shotName = (kind: string): string => path.join(SHOTS, `pane-${w}x${h}-${target}-${kind}.png`)
      const saveShot = async (kind: string): Promise<void> => {
        if (SHOTS === '') return
        const pane = await a.js<Box | null>(PANE_BOX)
        if (pane) await a.shot(shotName(kind), { x: Math.floor(pane.left), y: Math.floor(pane.top), width: Math.ceil(pane.width), height: Math.ceil(pane.height) })
      }
      await saveShot('top')
      checkCards(`${tag} top`, await a.js<CardMeasure[]>(MEASURE))
      // scroll to the end: further pages load as the end comes into view
      let cards: CardMeasure[] = []
      for (let i = 0; i < 20; i++) {
        await a.js(`(() => { const el = document.querySelector('.bs-pane--crop-browser .bs-crop-browser-scroll'); if (el) el.scrollTop = el.scrollHeight })()`)
        await a.sleep(500)
        cards = await a.js<CardMeasure[]>(MEASURE)
        const sb = await a.js<{ scrollTop: number; scrollHeight: number; clientHeight: number } | null>(SCROLL_BOX)
        if (cards.length >= 10 && sb && sb.scrollTop + sb.clientHeight >= sb.scrollHeight - 1) break
      }
      check(cards.length === 10, `${tag} all 10 cards are loaded after scrolling to the end (${cards.length})`)
      const sb = await a.js<(Box & { scrollTop: number; scrollHeight: number; clientHeight: number }) | null>(SCROLL_BOX)
      const last = cards[cards.length - 1]
      check(sb !== null && last !== undefined && last.card.bottom <= sb.bottom + 1 && last.card.top < sb.bottom, `${tag} the 10th card is in view at the end (card bottom ${last?.card.bottom.toFixed(0)}, list bottom ${sb?.bottom.toFixed(0)})`)
      const footer = await a.js<string>(FOOTER)
      check(/^Showing \d+-10 of 10$/.test(footer), `${tag} the footer reads "${footer}"`)
      await saveShot('end')
      checkCards(`${tag} end`, cards)
      const unl = cards.filter((c) => c.name?.text.startsWith('Unlabelled entry')).length
      check(unl === 3, `${tag} three crops read "Unlabelled entry N" (${unl})`)
      check(cards.filter((c) => c.tags.length > 0).length >= 2, `${tag} two crops show tags`)
    }
  }

  // the other crop-browser views at the narrowest pane: each row / card shows its name inside itself, a nameless crop reads `Unlabelled entry N`, and the list scrolls to the 10th crop
  await a.size(1100, 750)
  await setPaneWidth(a, 160)
  for (const view of ['Grid', 'List', 'Details']) {
    await a.clickEl(`(b) => (b.textContent || '').trim() === '${view}'`, '.bs-pane--crop-browser .bs-crop-view-labels button')
    await a.sleep(800)
    let rows = 0
    for (let i = 0; i < 20 && rows < 10; i++) {
      await a.js(`(() => { const el = document.querySelector('.bs-pane--crop-browser .bs-crop-browser-scroll'); if (el) el.scrollTop = el.scrollHeight })()`)
      await a.sleep(500)
      rows = await a.js<number>(`document.querySelectorAll('.bs-pane--crop-browser .bs-crop-browser-item').length`)
    }
    const items = await a.js<Array<{ item: Box; name: (Box & { text: string; title: string }) | null; vclip: boolean }>>(`(() => { ${BOX}; return [...document.querySelectorAll('.bs-pane--crop-browser .bs-crop-browser-item')].map((it) => { const n = it.querySelector('.bs-crop-browser-item-name'); return { item: box(it), name: n ? { ...box(n), text: n.textContent || '', title: n.getAttribute('title') || '' } : null, vclip: it.scrollHeight > it.clientHeight + 0.5 } }) })()`)
    const tag = `${view}, pane 160:`
    check(items.length === 10, `${tag} all 10 crops are listed after scrolling to the end (${items.length})`)
    check(items.every((x) => x.name !== null && x.name.top >= x.item.top - 0.5 && x.name.bottom <= x.item.bottom + 0.5 && !x.vclip), `${tag} every name is inside its row or card and nothing is cut by it`)
    check(items.every((x) => x.name !== null && x.name.title === x.name.text), `${tag} every name carries its full text as the hover title`)
    check(items.filter((x) => /^Unlabelled entry \d+$/.test(x.name?.text ?? '')).length === 3, `${tag} three crops read "Unlabelled entry N"`)
    const foot = await a.js<string>(FOOTER)
    check(/^Showing \d+-10 of 10$/.test(foot), `${tag} the footer reads "${foot}"`)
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
  console.log(failures === 0 ? 'verify-visual-cards-pane: all checks passed' : `verify-visual-cards-pane: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

// a watchdog: the log is printed before the runner's timeout can kill the run
setTimeout(() => {
  console.log(log.join('\n'))
  console.log('verify-visual-cards-pane: FAILED - the run took too long (watchdog 200 s)')
  app.exit(1)
}, 200000)
void app.whenReady().then(main)
