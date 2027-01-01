// Prompt 337 (spec Rev 354 LC-1..LC-5) - Settings > Ladders and the shorter ladder list, in the REAL built app on a synthetic library. Three phases, each its own Electron process:
//   1. the default 10 in the ladder list, its end and its link (cursor in the search field); the table: 34 rows, sorting by every heading, the searches, the types, the preview;
//      ticks (the open list follows at once, the ladder in use stays, none ticked, the reset); light and dark, default and narrow window: nothing cut off, one scroller;
//   2. the app started again: the ticks are still there; an unknown id is ignored; the reset stores nothing;
//   3. the ladder tour with its ladder unticked: the list has it, without the way to Settings, and the ticks stay as they are.
// BS337_SHOTS=<folder>: also save pictures.  Needs `npm run build` first.   npm run verify -- --only settings-ladders
import { app } from 'electron'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { SAMPLE_LADDER_NAME } from '../src/shared/tutorialSample'
import { buildFixture } from './helpers/qaFixture'
import { chooseLadder, clickOn, holdFocus, ladderDrawing, listedLadders, openImage, PANEL, press, setTheme, showLadderType, takeLadderTool } from './helpers/ladderKit'
import { buildProblem, clickSettingsChoice, closeSettings, drawnTextProblems, launchRealApp, prepareRealApp, showSettingsPage, type RealApp } from './helpers/realApp'

const SHOTS = process.env['BS337_SHOTS'] ?? ''
const phase = process.env['BS337_PHASE'] ?? ''
const lines: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  lines.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}
const DEFAULTS = ['Precision Plus All Blue', 'Precision Plus Dual Color', 'Precision Plus Kaleidoscope', 'Chameleon Duo Pre-stained', 'Blue Prestained, Broad Range', 'Color Prestained, Broad Range', 'Unstained, Broad Range', '1 kb DNA Ladder', '1 kb Plus DNA Ladder', '100 bp DNA Ladder']
const NONE_FOUND = 'No ladder matches. Try a maker, a size such as 100 bp, or a product code.'
const PAGE = '#bs-settings-ladders'
const SEARCH = `${PAGE} input[type=search]`

interface Row { name: string; maker: string; code: string; type: string; sizes: string; on: boolean; selected: boolean }
const rows = (a: RealApp): Promise<Row[]> =>
  a.js<Row[]>(`[...document.querySelectorAll('${PAGE} tbody tr')].map((r) => { const c = [...r.cells].map((x) => x.textContent); return { name: c[2], maker: c[3], code: c[4], type: c[5], sizes: c[6], on: r.querySelector('input').checked, selected: r.querySelector('[aria-current]') !== null } })`)
const count = (a: RealApp): Promise<string> => a.js<string>(`document.querySelector('.bs-ladder-settings__count').textContent`)
const LIST = '.bs-ladder-picker:not(.bs-motion-ghost)'
const listed = listedLadders
const listEnd = (a: RealApp): Promise<string> => a.js<string>(`document.querySelector('${LIST} .bs-ladder-picker-settings small')?.textContent ?? ''`)
const preview = (a: RealApp): Promise<string> => a.js<string>(`document.querySelector('.bs-ladder-preview__name')?.textContent ?? ''`)
const tick = async (a: RealApp, name: string): Promise<void> => {
  await a.js(`[...document.querySelectorAll('${PAGE} tbody tr')].find((r) => r.cells[2].textContent === ${JSON.stringify(name)}).querySelector('input').click()`)
  await a.sleep(200)
}
const search = async (a: RealApp, text: string): Promise<Row[]> => {
  await a.js(`(() => { const i = document.querySelector('${SEARCH}'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(text)}); i.dispatchEvent(new Event('input', { bubbles: true })) })()`)
  await a.sleep(150)
  return rows(a)
}
const storedLadders = (userData: string): string[] | null | undefined => (JSON.parse(fs.readFileSync(path.join(userData, 'settings.json'), 'utf8').replace(/^\uFEFF/, '')) as { shownLadders?: string[] | null }).shownLadders
const same = (x: readonly string[], y: readonly string[]): boolean => [...x].sort().join('|') === [...y].sort().join('|')

async function sorting(a: RealApp): Promise<void> {
  const text = (x: string, y: string): number => x.localeCompare(y, undefined, { numeric: true })
  const largest = (r: Row): number => {
    const m = /to ([0-9.]+) (\S+)$/.exec(r.sizes)
    return m ? Number(m[1]) * (m[2] === 'kb' ? 1000 : 1) : NaN
  }
  const group = (r: Row): number => ['Protein', 'DNA', 'RNA'].indexOf(r.type.split(',')[0])
  const by: Record<string, (x: Row, y: Row) => number> = {
    Show: (x, y) => Number(y.on) - Number(x.on),
    Ladder: (x, y) => text(x.name, y.name),
    Maker: (x, y) => text(x.maker, y.maker),
    Code: (x, y) => text(x.code, y.code),
    Type: (x, y) => group(x) - group(y) || text(x.type, y.type),
    Sizes: (x, y) => largest(x) - largest(y)
  }
  const inOrder = (all: Row[], compare: (x: Row, y: Row) => number): boolean => all.length === 34 && all.every((r, i) => i === 0 || compare(all[i - 1], r) <= 0)
  const rest = (x: Row, y: Row): number => group(x) - group(y) || text(x.maker, y.maker) || text(x.name, y.name)
  check(inOrder(await rows(a), rest), 'LC-1: the first order is protein, DNA, RNA, then maker, then name')
  check(await a.js<boolean>(`document.querySelectorAll('${PAGE} th[aria-sort]').length === 0`), 'LC-1: no heading says it sorts yet')
  const headings = await a.js<string[]>(`[...document.querySelectorAll('${PAGE} th button')].map((b) => b.firstChild.textContent)`)
  check(headings.join() === Object.keys(by).join(), `LC-1: the headings are ${headings.join(', ')}`)
  for (const heading of headings) {
    for (const [direction, arrow, sign] of [['ascending', '↑', 1], ['descending', '↓', -1]] as const) {
      await a.clickEl(`(b) => b.firstChild.textContent === ${JSON.stringify(heading)}`, `${PAGE} th button`)
      const said = await a.js<string[]>(`[...document.querySelectorAll('${PAGE} th[aria-sort]')].map((t) => t.getAttribute('aria-sort') + ' ' + t.textContent)`)
      check(said.join() === `${direction} ${heading}${arrow}`, `LC-1: ${heading}: the heading says ${direction} with its arrow (${said.join()})`)
      check(inOrder(await rows(a), (x, y) => by[heading](x, y) * sign || rest(x, y)), `LC-1: ${heading}: the rows are in ${direction} order, equal ones in the first order`)
    }
  }
}

async function look(a: RealApp): Promise<void> {
  for (const theme of ['lightModern', 'darkModern']) {
    await setTheme(a, theme)
    for (const [w, h, hasPreview] of [[1280, 800, true], [1100, 750, true], [800, 600, false]] as const) {
      const at = `${theme} ${w} x ${h}`
      await a.size(w, h)
      const s = await a.js<{ body: boolean; table: boolean; wide: boolean; head: boolean; preview: boolean; column: boolean }>(`(async () => {
        const body = document.querySelector('.bs-settings-body'), t = document.querySelector('.bs-ladder-table'), p = document.querySelector('.bs-ladder-preview'), c = document.querySelector('.bs-ladder-preview__column')
        t.scrollTop = 600; await new Promise((r) => setTimeout(r, 100))
        const head = Math.abs(t.querySelector('th').getBoundingClientRect().top - t.getBoundingClientRect().top) <= 1.5 && t.scrollTop > 0
        const out = { body: body.scrollHeight <= body.clientHeight, table: t.scrollHeight > t.clientHeight, wide: t.scrollWidth <= t.clientWidth && body.scrollWidth <= body.clientWidth, head, preview: p.offsetParent !== null, column: c.scrollWidth <= c.clientWidth }
        t.scrollTop = 0
        return out
      })()`)
      check(s.body && s.table, `${at}: the table scrolls, the page does not`)
      check(s.head, `${at}: the headings stay in view while the table scrolls`)
      check(s.wide && s.column, `${at}: the table and the preview are not cut off`)
      check(s.preview === hasPreview, `${at}: the preview is ${hasPreview ? 'beside the table' : 'gone, the table has the room'}`)
      const problems = (await drawnTextProblems(a, '.bs-settings-body')).filter((x) => !x.includes('is not inside the window'))
      check(problems.length === 0, `${at}: text 12 px or larger, 4.5:1, not cut off (${problems.join('; ') || 'no problem'})`)
      if (SHOTS) await a.shot(path.join(SHOTS, `page-${theme}-${w}.png`))
      if (!hasPreview || theme !== 'lightModern') continue
      // R-3 (Prompt 346): every ladder's preview is in proportion and whole
      const seen = await a.js<Array<{ id: string; cut: boolean; lane: number; w: number; h: number; src: string }>>(`(async () => {
        const out = []
        for (const row of document.querySelectorAll('.bs-ladder-table tr[data-ladder]')) {
          row.click(); await new Promise((r) => setTimeout(r, 60))
          const c = document.querySelector('.bs-ladder-preview__column'), lane = c.querySelector('.bs-ladder-lane').getBoundingClientRect(), img = c.querySelector('.bs-ladder-lane img'), g = img.getBoundingClientRect()
          out.push({ id: row.dataset.ladder, cut: c.scrollWidth > c.clientWidth || lane.right > c.getBoundingClientRect().left + c.clientWidth, lane: lane.width, w: g.width, h: g.height, src: img.src })
        }
        document.querySelector('.bs-ladder-table tr[data-ladder]').click()
        return out
      })()`)
      const bad = seen.filter((p) => p.cut || Math.abs(p.w - p.h * ladderDrawing(p.src).ratio) > 0.5 || Math.abs(p.lane - p.w * (1 - 2 * Math.max(0.0375, ladderDrawing(p.src).outlineX))) > 1).map((p) => `${p.id} ${p.lane} px`)
      check(seen.length === 34 && bad.length === 0, `${at}: R-3: the preview of every ladder is in proportion and fits its room (${bad.join('; ') || 'all'})`)
    }
  }
  await setTheme(a, 'lightModern')
  await a.size(1280, 800)
}

async function phase1(): Promise<void> {
  const root = process.env['BS337_ROOT'] ?? ''
  const userData = path.join(root, 'ud-normal')
  prepareRealApp(userData)
  await app.whenReady()
  const a = await launchRealApp(root)
  await a.size(1280, 800)
  check(await openImage(a, 'Phospho-ERK 20 min'), 'an image is open')
  await holdFocus(a)

  // the list on its own (no ladder chosen yet)
  await takeLadderTool(a)
  const first = await listed(a)
  check(same(first, DEFAULTS), `LC-2: a new profile lists the default 10 (${first.join('; ')})`)
  check((await listEnd(a)) === '10 of 34 shown', `LC-3: the list ends with the numbers (${await listEnd(a)})`)
  await showLadderType(a, 'rna')
  const end = await a.js<{ last: boolean; inView: boolean; none: string }>(`(() => { const l = document.querySelector('${LIST}'), e = l.querySelector('.bs-ladder-picker-settings'), b = e.getBoundingClientRect(), c = l.getBoundingClientRect(); return { last: l.lastElementChild === e, inView: b.top >= c.top && b.bottom <= c.bottom + 0.5, none: l.querySelector('.bs-ladder-picker-none')?.textContent ?? '' } })()`)
  check(end.last && end.inView && end.none === 'No RNA ladders chosen', `LC-3, FX-5: the way to Settings is last and in view; a type without ladders says so (${end.none})`)
  await showLadderType(a, 'protein')
  const listText = await drawnTextProblems(a, LIST)
  check(listText.length === 0, `LC-3: the list's texts read well (${listText.join('; ') || 'no problem'})`)
  if (SHOTS) {
    await a.shot(path.join(SHOTS, 'list-light.png'))
    await setTheme(a, 'darkModern')
    await a.shot(path.join(SHOTS, 'list-dark.png'))
    await setTheme(a, 'lightModern')
  }
  await clickOn(a, '.bs-ladder-picker-settings', 600)
  const opened = await a.js<{ list: boolean; page: string; focus: boolean }>(`({ list: document.querySelector('${LIST}') !== null, page: document.querySelector('.bs-settings-nav [aria-selected="true"]')?.textContent ?? '', focus: document.activeElement === document.querySelector('${SEARCH}') })`)
  check(!opened.list && opened.page === 'Ladders' && opened.focus, `LC-3: the link closes the list and opens the page with the cursor in the search field (${JSON.stringify(opened)})`)

  // the table
  const all = await rows(a)
  check(all.length === 34, `LC-1: 34 rows (${all.length})`)
  check(same(all.filter((r) => r.on).map((r) => r.name), DEFAULTS), 'LC-2: the ten are ticked')
  check((await count(a)) === 'Ticked ladders show in the ladder list. 10 of 34 ticked.', `LC-1: the line under the tools (${await count(a)})`)
  check(all.filter((r) => r.maker === 'Thermo Fisher (Invitrogen)').map((r) => r.code).sort().join() === 'LC5602,LC5615,LC5625,LC5688,LC5699', 'LC-5: the five Invitrogen ladders name both makers')
  await look(a)
  await sorting(a)

  // search and types
  for (const [query, ok] of [
    ['100bp', (r: Row) => /100 bp/.test(r.name)],
    ['100 BP', (r: Row) => /100 bp/.test(r.name)],
    ['invitrogen', (r: Row) => r.maker.includes('Invitrogen')],
    ['sm0243', (r: Row) => r.code === 'SM0243'],
    ['bio rad dna', (r: Row) => r.maker === 'Bio-Rad' && r.type === 'DNA']
  ] as const) {
    const hits = await search(a, query)
    check(same(hits.map((r) => r.code), all.filter(ok).map((r) => r.code)) && hits.length > 0, `LC-1: \`${query}\` finds ${hits.length}: ${hits.map((r) => r.name).join('; ')}`)
    check((await preview(a)) === hits.find((r) => r.selected)?.name, `LC-1: \`${query}\`: the preview shows a found ladder (${await preview(a)})`)
  }
  check((await search(a, 'zebra')).length === 0 && (await a.js<string>(`document.querySelector('.bs-ladder-table__none')?.textContent ?? ''`)) === NONE_FOUND, 'LC-1: nothing found says what to try')
  if (SHOTS) await a.shot(path.join(SHOTS, 'none-found.png'))
  await search(a, '')
  for (const [label, n] of [['Protein', 16], ['DNA', 16], ['RNA', 2], ['All', 34]] as const) {
    await clickSettingsChoice(a, 'Type', label)
    const got = await rows(a)
    check(got.length === n && got.every((r) => label === 'All' || r.type.startsWith(label)), `LC-1: ${label} shows ${got.length} ladders`)
  }

  // the preview follows the row, not the tick
  await clickOn(a, `${PAGE} tr[data-ladder="bio-rad-kaleidoscope"] td:nth-child(6)`, 300)
  if ((await preview(a)) !== 'Precision Plus Kaleidoscope') await a.js(`document.querySelector('${PAGE} tr[data-ladder="bio-rad-kaleidoscope"]').click()`)
  check((await preview(a)) === 'Precision Plus Kaleidoscope', `LC-1: a click on a row shows its preview (${await preview(a)})`)
  await a.js(`document.querySelector('${PAGE} tr[data-ladder="thermo-riboruler-high-range"] .bs-ladder-table__name').focus()`)
  await press(a, 'Enter')
  const sizes = await a.js<number>(`document.querySelectorAll('.bs-ladder-preview .bs-ladder-value').length`)
  check((await preview(a)) === 'RiboRuler High Range' && sizes > 5, `LC-1: with the keyboard too (${await preview(a)}, ${sizes} sizes)`)
  await tick(a, 'RiboRuler High Range')
  await tick(a, 'Precision Plus Dual Color')
  check((await preview(a)) === 'RiboRuler High Range', 'LC-1: a tick does not change the selected row')
  check((await count(a)).includes('10 of 34 ticked'), 'LC-1: one off, one on: still 10')
  await closeSettings(a)
  const wanted = [...DEFAULTS.filter((n) => n !== 'Precision Plus Dual Color'), 'RiboRuler High Range']
  await takeLadderTool(a)
  check(same(await listed(a), wanted), `LC-2: the list has the changed ticks (${(await listed(a)).join('; ')})`)

  // the ladder window with its list open: changes show at once
  check(await chooseLadder(a, 'RiboRuler High Range'), 'a newly ticked ladder can be chosen')
  await clickOn(a, `${PANEL} .bs-ladder-title-picker`, 400)
  await showSettingsPage(a, 'Ladders')
  await tick(a, 'RiboRuler High Range')
  check((await listed(a)).includes('RiboRuler High Range') && (await listEnd(a)) === '10 of 34 shown', `LC-2: the ladder in use stays in the list when it is unticked (${await listEnd(a)})`)
  await tick(a, 'HiMark Unstained')
  check((await listed(a)).includes('HiMark Unstained'), 'LC-2: a tick shows in the open list at once')
  await a.js(`document.querySelector('${LIST} [data-type="protein"]').click()`) // the list lies under the Settings window here
  await a.sleep(100)
  check((await a.js<string>(`[...document.querySelectorAll('${LIST} .bs-ladder-picker-row')].find((r) => r.textContent.startsWith('HiMark'))?.querySelector('small')?.textContent ?? ''`)) === 'Thermo Fisher (Invitrogen)', 'LC-5: the list names both makers')
  for (const r of await rows(a)) if (r.on) await tick(a, r.name)
  check((await count(a)).includes(' 0 of 34 ticked.'), `LC-2: every ladder can be unticked (${await count(a)})`)
  check((await listed(a)).join() === 'RiboRuler High Range' && (await listEnd(a)) === '1 of 34 shown' && (await a.js<boolean>(`document.querySelector('${LIST} .bs-ladder-picker-none')?.textContent === 'No Protein ladders chosen'`)), `LC-2: none ticked: the list says so above its link, and keeps the ladder in use (${await listEnd(a)})`)
  await a.sleep(400)
  check(JSON.stringify(storedLadders(userData)) === '[]', `LC-2: none ticked is stored (${JSON.stringify(storedLadders(userData))})`)
  if (SHOTS) {
    await closeSettings(a)
    await a.shot(path.join(SHOTS, 'list-none.png'))
    await showSettingsPage(a, 'Ladders')
  }
  await a.clickEl(`(b) => b.textContent === 'Use the default 10'`, `${PAGE} button`)
  check(same((await rows(a)).filter((r) => r.on).map((r) => r.name), DEFAULTS), 'LC-2: the reset ticks the default 10')
  await a.sleep(400)
  check(storedLadders(userData) === null, 'LC-2: after the reset nothing is stored')
  // many ticks one after the other, without waiting: the last state is stored
  await a.js(`for (const id of ['neb-1kb', 'neb-100bp', 'neb-1kb-plus', 'thermo-generuler-50bp']) document.querySelector('${PAGE} tr[data-ladder="' + id + '"] input').click()`)
  await a.sleep(1000)
  const kept = storedLadders(userData) ?? []
  check(kept.length === 8 && kept.includes('thermo-generuler-50bp') && !kept.includes('neb-1kb-plus'), `LC-2: quick ticks are all stored (${kept.join()})`)
  await closeSettings(a)
  // the link from the window: the window stays, its list closes, the focus comes back to its title
  if (!(await a.js<boolean>(`document.querySelector('${LIST}') !== null`))) await clickOn(a, `${PANEL} .bs-ladder-title-picker`, 400)
  await a.js(`document.querySelector('${LIST} .bs-ladder-picker-settings').click()`)
  await a.sleep(500)
  check(await a.js<boolean>(`document.querySelector('${LIST}') === null && document.querySelector('${PANEL}') !== null && document.activeElement === document.querySelector('${SEARCH}')`), 'LC-3: from the ladder window: its list closes, the window stays, the cursor is in the search field')
  await press(a, 'Escape')
  await a.sleep(300)
  check(await a.js<boolean>(`document.activeElement?.classList.contains('bs-ladder-title-picker') === true`), 'LC-3: closing Settings puts the focus back on the window\'s title')
}

async function phase2(): Promise<void> {
  const root = process.env['BS337_ROOT'] ?? ''
  const userData = path.join(root, 'ud-normal')
  const file = path.join(userData, 'settings.json')
  const settings = JSON.parse(fs.readFileSync(file, 'utf8')) as { shownLadders: string[] }
  fs.writeFileSync(file, JSON.stringify({ ...settings, shownLadders: [...settings.shownLadders, 'a-ladder-of-a-later-version'] }))
  prepareRealApp(userData)
  await app.whenReady()
  const a = await launchRealApp(root)
  const wanted = [...DEFAULTS.filter((n) => !/^1/.test(n)), 'GeneRuler 50 bp', 'RiboRuler High Range'] // the last one is not ticked: it is the ladder in use, remembered since phase 1
  await a.size(1280, 800)
  check(await openImage(a, 'Phospho-ERK 20 min'), 'an image is open')
  await holdFocus(a)
  await takeLadderTool(a)
  await clickOn(a, `${PANEL} .bs-ladder-title-picker`)
  check(await a.waitFor(`document.querySelector('${LIST}') !== null`, 5000), 'the ladder list opens')
  check(same(await listed(a), wanted) && (await listEnd(a)) === '9 of 34 shown', `LC-2: after a restart the ticks are there, an unknown id is ignored (${(await listed(a)).join('; ')}; ${await listEnd(a)})`)
  await showSettingsPage(a, 'Ladders')
  check((await count(a)).includes(' 8 of 34 ticked.'), `LC-2: and on the page (${await count(a)})`)
}

async function phase3(): Promise<void> {
  const { tutorialRoot, kicker, realClickPast, settle } = await import('./helpers/tutorialReworkKit').then(async (kit) => ({ ...kit, settle: (await import('./helpers/tutorial225Kit')).settleStep }))
  const { root, userData } = tutorialRoot('bs-337-tour-', 'ladder', 0)
  const file = path.join(userData, 'settings.json')
  const settings = fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf8')) as object) : {}
  fs.writeFileSync(file, JSON.stringify({ ...settings, shownLadders: ['neb-1kb'] }))
  prepareRealApp(userData)
  await app.whenReady()
  const a = await launchRealApp(root)
  check(await a.waitFor(`(document.querySelector('.bs-tutorial-card-kicker')?.textContent ?? '').startsWith('Step 1 of')`, 30000), 'the ladder tour starts')
  await settle(a)
  check(await realClickPast(a, '[data-tutorial="mw-marker"] .bs-tool-picker__entry'), 'its first step is done')
  check(await a.waitFor(`document.querySelector('${LIST}') !== null`, 15000), 'the ladder list opens')
  check((await a.js<string>(`[...document.querySelectorAll('${LIST} .bs-ladder-picker-row__name')].map((e) => e.firstChild.textContent).join()`)) === SAMPLE_LADDER_NAME && (await a.js<string>(`document.querySelector('${LIST} [data-type][aria-checked="true"]').textContent`)) === 'Protein', `LC-2: the tour's ladder is in the list though it is not ticked, and the list opens on its type`)
  check(await a.js<boolean>(`document.querySelector('.bs-ladder-picker-settings') === null`), 'LC-3: no way out to Settings during a tour')
  await settle(a)
  await realClickPast(a, '.bs-ladder-picker-row')
  check(await a.waitFor(kicker(3, await a.js<number>(`Number((document.querySelector('.bs-tutorial-card-kicker')?.textContent ?? '').split(' of ')[1])`)), 15000), 'choosing it moves the tour on')
  await a.sleep(400)
  check(JSON.stringify(storedLadders(userData)) === '["neb-1kb"]', 'LC-2: the tour leaves the ticks as they were')
  fs.writeFileSync(path.join(process.env['BS337_ROOT'] ?? '', 'tour-root.txt'), root)
}

async function child(): Promise<void> {
  try {
    await (phase === '1' ? phase1 : phase === '2' ? phase2 : phase3)()
  } catch (error) {
    check(false, `phase ${phase} failed: ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
  }
  fs.writeFileSync(process.env['BS337_OUT'] ?? '', lines.join('\n') + '\n')
  app.exit(0)
}

function removeFolder(folder: string): void {
  try {
    fs.rmSync(folder, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
}

async function parent(): Promise<void> {
  const problem = buildProblem()
  if (problem) return check(false, problem)
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-337-ladders-'))
  try {
    await buildFixture(root)
    if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true })
    for (const p of ['1', '2', '3']) {
      const out = path.join(root, `phase-${p}.txt`)
      const env: NodeJS.ProcessEnv = { ...process.env, BS337_PHASE: p, BS337_ROOT: root, BS337_OUT: out }
      delete env['ELECTRON_RUN_AS_NODE']
      const run = spawnSync(process.execPath, [process.argv[1]], { env, cwd: path.resolve('.'), windowsHide: true, timeout: 150000, stdio: 'ignore' })
      lines.push(` phase ${p}`)
      if (fs.existsSync(out)) {
        const text = fs.readFileSync(out, 'utf8').trimEnd()
        lines.push(text)
        failures += text.split('\n').filter((l) => l.startsWith('  FAIL')).length
      } else check(false, `phase ${p} wrote no result (exit ${run.status})`)
    }
    const tour = path.join(root, 'tour-root.txt')
    if (fs.existsSync(tour)) removeFolder(fs.readFileSync(tour, 'utf8'))
  } finally {
    removeFolder(root)
  }
}

app.on('window-all-closed', () => undefined)
if (phase) void child()
else {
  void app.whenReady().then(async () => {
    try {
      await parent()
    } catch (error) {
      check(false, `the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    }
    console.log(lines.join('\n'))
    console.log(failures === 0 ? 'verify-settings-ladders: all checks passed' : `verify-settings-ladders: ${failures} FAILED`)
    app.exit(failures === 0 ? 0 : 1)
  })
}
