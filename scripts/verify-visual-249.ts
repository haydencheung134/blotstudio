// Prompt 249 (spec Rev 315 AI-23, DG-1, DG-2, BD-1, BD-2) in the REAL built app on a SYNTHETIC library in a temp folder (never a user's):
//   (a) Settings > AI assistants: the `Claude Code: press Copy command ...` line and its `Copy command` button show only with Claude Desktop picked, under each of the five apps;
//   (b) drag-over highlight: in the image browser an image over an image set shows the drop-ok outline, a folder over a set shows the refused look, the outline is gone on leave, on
//       drop and when the drag ends (what Esc does); in My Figures a figure over a folder shows drop-ok, a folder over its own child folder shows the refused look, same endings.
//       The drags are real HTML5 drag events (dragstart / dragover / dragleave / drop / dragend) fired on the rows with one shared DataTransfer, so the app's own handlers run;
//   (c) Borders on an L-shaped Ctrl-click selection and on two separate rectangles: Outside, Inside, All, Top and None give the edges of the spec (read from the stored cell borders),
//       and one Undo restores all of them; a single rectangle still gives today's result (the shared planner is also checked directly).
// Pictures go to qa-shots/249/ (BS249_SHOTS overrides) with index.md. Needs `npm run build` first.
//   npm run verify -- --lane 249 --only visual-249 --timeout 300
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, clickSettingsSwitch, closeSettings, launchRealApp, prepareRealApp, type RealApp, showSettingsPage } from './helpers/realApp'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { commitImport } from '../src/main/import/importPipeline'
import { sha256Stream } from '../src/main/import/hash'
import { createFolder, moveItem, renameItem } from '../src/main/db/filesystemRepository'
import { handleImageOnImageDrop } from '../src/main/db/imageSetRepository'
import { createBlankPanel, getPanelWithContents, mergeCells } from '../src/main/db/figurePanelRepository'
import { planBorderPreset, planBorderPresetForSelection, type BorderPresetKey } from '../src/shared/figureBorders'
import { isLayoutVisible } from '../src/shared/figureLayout'

const SHOTS = process.env['BS249_SHOTS'] ?? path.resolve('qa-shots/249')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-249-visual-'))
prepareRealApp(path.join(root, 'ud-normal'))

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string, detail = ''): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}${!cond && detail ? `: ${detail}` : ''}`)
  if (!cond) failures++
}
const shots: string[] = []
async function shotOf(a: RealApp, name: string, selector: string, caption: string, pad = 8): Promise<void> {
  const rect = await a.js<{ x: number; y: number; width: number; height: number } | null>(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; const b = e.getBoundingClientRect(); return { x: Math.max(0, Math.floor(b.left) - ${pad}), y: Math.max(0, Math.floor(b.top) - ${pad}), width: Math.min(window.innerWidth, Math.ceil(b.width) + ${2 * pad}), height: Math.min(window.innerHeight, Math.ceil(b.height) + ${2 * pad}) } })()`)
  await a.shot(path.join(SHOTS, name), rect ?? undefined)
  shots.push(`- \`${name}\`: ${caption}`)
}

const FOLDER_PLAIN = 'Plain folder'
const SET_NAME = 'Untitled image set 1'
const PARENT = 'Parent folder'
const CHILD = 'Child folder'
const TARGET = 'Target folder'
const FIG = 'Figure 3 - For the reviewer'
const BORDERS_FIG = 'Borders test'
const GEOMETRY_FIG = 'Borders geometry'

// ---- (a) Settings --------------------------------------------------------------------------------------------------------------------------------------------------------------
const APPS: Array<[string, string]> = [['claude', 'Claude Desktop'], ['codex', 'Codex and ChatGPT'], ['copilot', 'GitHub Copilot'], ['cursor', 'Cursor'], ['gemini', 'Gemini CLI']]
async function settingsPart(a: RealApp): Promise<void> {
  log.push('(a) Settings > AI assistants')
  await a.clickEl(`(b) => b.getAttribute('aria-label') === 'Settings'`, 'button')
  check(await a.waitFor(`document.querySelector('.bs-settings-modal') !== null`, 8000), 'Settings opens')
  await showSettingsPage(a, 'AI assistants')
  await clickSettingsSwitch(a, 'Let AI assistants read my libraries') // Prompt 343 (ST-11): the rest of the page shows only while access is on
  await a.js(`document.getElementById('bs-settings-ai')?.scrollIntoView({ block: 'start' })`)
  await a.sleep(400)
  for (const [id, label] of APPS) {
    await a.js(`(() => { const s = document.querySelector('#bs-settings-ai select.bs-ai-target'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(id)}); s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
    await a.sleep(400)
    const state = await a.js<{ line: boolean; button: boolean; others: string[] }>(`(() => { const t = document.getElementById('bs-settings-ai').innerText; const btns = [...document.querySelectorAll('#bs-settings-ai button')].map((b) => b.getAttribute('aria-label') ?? b.textContent.trim()); return { line: t.includes('Claude Code: press Copy command and paste it in a terminal.'), button: btns.includes('Copy command'), others: btns.filter((b) => /^(Add to|Copy)/.test(b)) } })()`)
    const wantIt = id === 'claude'
    check(state.line === wantIt && state.button === wantIt, `${label}: the Claude Code line ${wantIt ? 'and its Copy command button are shown' : 'and its Copy command button are gone'}`, JSON.stringify(state))
    check(state.others.some((b) => b.startsWith('Add to')) && state.others.includes('Copy configuration'), `${label}: Add to <app> and Copy configuration are still there (${state.others.join(' | ')})`)
    if (id === 'claude' || id === 'codex') {
      await a.js(`document.querySelector('#bs-settings-ai .bs-ai-code')?.scrollIntoView({ block: 'center' })`)
      await shotOf(a, `settings-${id}.png`, '#bs-settings-ai', `Settings > AI assistants with ${label} picked: the Claude Code line is ${wantIt ? 'shown' : 'absent'}`, 4)
    }
  }
  await closeSettings(a)
}

// ---- (b) drag-over --------------------------------------------------------------------------------------------------------------------------------------------------------------
const DRAG_JS = (srcExpr: string, tgtExpr: string, steps: string[]): string => `(() => {
  const src = ${srcExpr}
  const tgt = ${tgtExpr}
  window.__dt = window.__dt && ${JSON.stringify(steps[0] !== 'start')} ? window.__dt : new DataTransfer()
  const steps = ${JSON.stringify(steps)}
  const fire = (type, el) => { const b = el.getBoundingClientRect(); el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: window.__dt, clientX: b.left + 60, clientY: b.top + 14 })) }
  for (const s of steps) {
    if (s === 'start') fire('dragstart', src)
    else if (s === 'over') fire('dragover', tgt)
    else if (s === 'leave') fire('dragleave', tgt)
    else if (s === 'drop') fire('drop', tgt)
    else if (s === 'end') fire('dragend', src)
  }
  return true
})()`
const treeRow = (name: string): string => `[...document.querySelectorAll('.bs-tree-row[data-tree-name]')].find((e) => e.getAttribute('data-tree-name') === ${JSON.stringify(name)})`
const listRow = (name: string): string => `[...document.querySelectorAll('.bs-panel-list-row')].find((r) => (r.querySelector('.bs-tree-cell--name')?.textContent || '').trim().startsWith(${JSON.stringify(name)}))`
const look = (a: RealApp, rowExpr: string): Promise<string> =>
  a.js<string>(`(() => { const e = ${rowExpr}; if (!e) return 'missing'; const c = e.className; return c.includes('drop-ok') ? 'ok' : c.includes('drop-rejected') ? 'refused' : 'none' })()`)
const drag = (a: RealApp, src: string, tgt: string, steps: string[]): Promise<boolean> => a.js<boolean>(DRAG_JS(src, tgt, steps))
// continue the SAME drag (same DataTransfer) with more steps
const dragMore = (a: RealApp, src: string, tgt: string, steps: string[]): Promise<boolean> => a.js<boolean>(DRAG_JS(src, tgt, steps))

async function imageBrowserPart(a: RealApp): Promise<void> {
  log.push('(b1) image browser: an image set under a dragged image (DG-1)')
  await a.clickEl(`b => b.getAttribute('data-tutorial') === 'tab-uploadAndLabel' || (b.textContent || '').trim() === 'Prepare'`)
  check(await a.waitFor(`${treeRow(SET_NAME)} && ${treeRow('Extra scan.png')} && ${treeRow(FOLDER_PLAIN)}`, 15000), 'the tree lists the set, the loose image and the folder')
  const set = treeRow(SET_NAME)
  const extra = treeRow('Extra scan.png')
  const folder = treeRow(FOLDER_PLAIN)
  // the folder keeps working as before
  await drag(a, extra, folder, ['start', 'over'])
  check((await look(a, folder)) === 'ok', 'an image over a folder: the drop-ok outline (as before)')
  await dragMore(a, extra, folder, ['leave', 'end'])
  check((await look(a, folder)) === 'none', 'the folder outline is gone after the drag ends')
  // an image over a set
  await drag(a, extra, set, ['start', 'over'])
  check((await look(a, set)) === 'ok', 'an image over an image set: the drop-ok outline')
  await shotOf(a, 'image-set-drop-ok.png', '.bs-tree-scroll-content', 'an image dragged over an image set: the set row has the folder\'s drop-ok outline', 4)
  await dragMore(a, extra, set, ['leave'])
  check((await look(a, set)) === 'none', 'the set outline is gone when the pointer leaves')
  await dragMore(a, extra, set, ['over', 'end'])
  check((await look(a, set)) === 'none', 'the set outline is gone when the drag ends (Esc)')
  // a folder over the set: the drop does nothing, so the refused look
  await drag(a, folder, set, ['start', 'over'])
  check((await look(a, set)) === 'refused', 'a folder over an image set: the refused look')
  await shotOf(a, 'image-set-refused.png', '.bs-tree-scroll-content', 'a folder dragged over an image set: the refused look', 4)
  await dragMore(a, folder, set, ['leave', 'end'])
  // Prompt 261 (Rev 322 Q-7): a folder over an image row shows the refused look (its drop does nothing); an image over an image row is unchanged (drop-ok)
  await drag(a, folder, extra, ['start', 'over'])
  check((await look(a, extra)) === 'refused', 'Q-7: a folder over an image row: the refused look')
  await shotOf(a, 'image-row-refused.png', '.bs-tree-scroll-content', 'Prompt 261 (Q-7): a folder dragged over an image row: the refused look', 4)
  await dragMore(a, folder, extra, ['leave', 'end'])
  check((await look(a, extra)) === 'none', 'Q-7: the refused look is gone after the drag ends')
  await drag(a, set, extra, ['start', 'over'])
  check((await look(a, extra)) === 'refused', 'Prompt 270 (A-2): an image set over an image row: the refused look too (a set cannot go inside an image)')
  await dragMore(a, set, extra, ['leave', 'end'])
  // the drop adds the image to the set
  const membersBefore = await a.js<number>(`(async () => { const rows = await window.api.filesystem.list(); const id = rows.find((r) => r.name === ${JSON.stringify(SET_NAME)})?.id; return (await window.api.imageSet.getMembers(id)).length })()`)
  await drag(a, extra, set, ['start'])
  await a.sleep(300)
  await dragMore(a, extra, set, ['over'])
  await a.sleep(300)
  await dragMore(a, extra, set, ['drop'])
  check((await look(a, set)) === 'none', 'the set outline is gone after the drop')
  await a.sleep(800)
  const membersAfter = await a.js<number>(`(async () => { const rows = await window.api.filesystem.list(); const id = rows.find((r) => r.name === ${JSON.stringify(SET_NAME)})?.id; return (await window.api.imageSet.getMembers(id)).length })()`)
  check(membersBefore === 2 && membersAfter === 3, `the drop adds the image to the set (${membersBefore} -> ${membersAfter} members)`)
}

async function myFiguresPart(a: RealApp): Promise<void> {
  log.push('(b2) My Figures: a folder under a dragged figure / folder (DG-2)')
  await a.clickEl(`b => (b.textContent || '').trim() === 'Assemble'`)
  check(await a.waitFor(`${listRow(TARGET)} && ${listRow(FIG)} && ${listRow(PARENT)}`, 15000), 'My Figures lists the figure and the folders')
  const fig = listRow(FIG)
  const target = listRow(TARGET)
  await drag(a, fig, target, ['start', 'over'])
  check((await look(a, target)) === 'ok', 'a figure over a folder: the drop-ok outline')
  await shotOf(a, 'figures-folder-drop-ok.png', '.bs-panel-list-scroll', 'My Figures: a figure dragged over a folder, the same outline as the image browser', 4)
  await dragMore(a, fig, target, ['leave'])
  check((await look(a, target)) === 'none', 'the outline is gone when the pointer leaves')
  await dragMore(a, fig, target, ['over', 'end'])
  check((await look(a, target)) === 'none', 'the outline is gone when the drag ends (Esc)')
  // open Parent so its child is listed, then drag Parent over its own child
  await a.js(`(() => { const e = ${listRow(PARENT)}; e.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })) })()`)
  check(await a.waitFor(listRow(CHILD), 6000), 'the parent folder opens and lists its child folder')
  const parent = listRow(PARENT)
  const child = listRow(CHILD)
  await drag(a, parent, child, ['start', 'over'])
  check((await look(a, child)) === 'refused', 'a folder over its own child folder: the refused look')
  await shotOf(a, 'figures-folder-refused.png', '.bs-panel-list-scroll', 'My Figures: a folder dragged over its own child folder: the refused look', 4)
  await dragMore(a, parent, child, ['leave', 'end'])
  check((await look(a, child)) === 'none', 'the refused outline is gone after the drag ends')
  await drag(a, parent, parent, ['start', 'over'])
  check((await look(a, parent)) === 'refused', 'a folder over itself: the refused look')
  await dragMore(a, parent, parent, ['end'])
  // drop: figure moves into the target folder and the outline is gone
  await drag(a, fig, target, ['start', 'over', 'drop'])
  check((await look(a, target)) === 'none', 'the outline is gone after the drop')
  await a.sleep(800)
  const moved = await a.js<boolean>(`(async () => { const rows = await window.api.filesystem.list(); const t = rows.find((r) => r.name === ${JSON.stringify(TARGET)}); const f = rows.find((r) => r.name === ${JSON.stringify(FIG)}); return Boolean(t && f && f.parent_id === t.id) })()`)
  check(moved, 'the drop still moves the figure into the folder')
}

// ---- (c) Borders ----------------------------------------------------------------------------------------------------------------------------------------------------------------
type Cell = [number, number]
async function openFigure(a: RealApp, name: string): Promise<boolean> {
  const ok = await a.js<boolean>(`(() => { const e = ${listRow(name)}; if (!e) return false; e.querySelector('.bs-tree-cell--name').click(); return true })()`)
  await a.sleep(2200)
  return ok
}
const press = (a: RealApp, type: 'mouseDown' | 'mouseUp', x: number, y: number, modifiers: Array<'control'>): void => {
  a.win.webContents.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1, modifiers })
}
async function click(a: RealApp, x: number, y: number, modifiers: Array<'control'> = []): Promise<void> {
  press(a, 'mouseDown', x, y, modifiers)
  press(a, 'mouseUp', x, y, modifiers)
  await a.sleep(250)
}
interface Box { left: number; top: number; width: number; height: number }
// stored borders of every cell of the open figure: "row,col" -> the edges that are on (letters t l b r), read from the database through the app's own API
const STORED = (panelName: string): string => `(async () => {
  const rows = await window.api.filesystem.list()
  const id = rows.find((r) => r.name === ${JSON.stringify(panelName)})?.id
  const c = await window.api.figurePanels.get(id)
  const idx = new Map(c.rows.map((r, i) => [r.id, i]))
  const out = {}
  for (const cell of c.cells) {
    const b = JSON.parse(cell.style_json || '{}').borders || {}
    let s = ''
    for (const [k, l] of [['top', 't'], ['left', 'l'], ['bottom', 'b'], ['right', 'r']]) if (b[k] && b[k].lengthPct > 0) s += l
    if (s) out[idx.get(cell.row_id) + ',' + cell.column_start] = s
  }
  return out
})()`
const stored = (a: RealApp, name: string): Promise<Record<string, string>> => a.js<Record<string, string>>(STORED(name))
const same = (x: Record<string, string>, y: Record<string, string>): boolean => {
  const norm = (o: Record<string, string>): string => JSON.stringify(Object.entries(o).map(([k, v]) => [k, [...v].sort().join('')]).sort())
  return norm(x) === norm(y)
}
async function presetBtn(a: RealApp, label: string): Promise<boolean> {
  for (let i = 0; i < 3; i++) {
    if (await a.js<boolean>(`Boolean(document.querySelector('.bs-figure-grid-borders-presets'))`)) break
    await a.clickEl(`(b) => b.getAttribute('aria-label') === 'Borders'`, '.bs-figure-grid-borders-wrap button')
    await a.sleep(300)
  }
  return a.clickEl(`(b) => b.getAttribute('aria-label') === ${JSON.stringify(label)}`, '.bs-figure-grid-borders-presets button')
}
const undo = async (a: RealApp): Promise<void> => {
  a.win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Z', modifiers: ['control'] })
  a.win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Z', modifiers: ['control'] })
  await a.sleep(700)
}

async function bordersPart(a: RealApp): Promise<void> {
  log.push('(c) Borders on a discontinuous selection')
  check(await openFigure(a, GEOMETRY_FIG), `the figure "${GEOMETRY_FIG}" opens`)
  const m = await a.js<Box | null>(`window.__BS_TUTORIAL_AREA_BOX ? window.__BS_TUTORIAL_AREA_BOX('merged-cell') : null`)
  check(m !== null, 'the grid is on screen (the merged cell measures the lanes and the row height)')
  if (!m) return
  const lane = m.width / 3
  const at = (r: number, c: number): [number, number] => [m.left + lane * (c - 1 + 0.5), m.top + m.height * (r - 1 + 0.5)]
  check(await openFigure(a, BORDERS_FIG), `the figure "${BORDERS_FIG}" opens`)
  const none: Record<string, string> = {}
  const cases: Array<{ name: string; picks: Cell[]; expected: Partial<Record<BorderPresetKey, Record<string, string>>> }> = [
    {
      name: 'L-shaped',
      picks: [[1, 1], [2, 1], [2, 2]],
      expected: {
        outside: { '1,1': 'tlr', '2,1': 'lb', '2,2': 'tbr' },
        inside: { '1,1': 'b', '2,1': 'tr', '2,2': 'l' },
        all: { '1,1': 'tlbr', '2,1': 'tlbr', '2,2': 'tlbr' },
        top: { '1,1': 't', '2,2': 't' },
        none: none
      }
    },
    {
      name: 'two separate rectangles',
      picks: [[1, 1], [1, 2], [3, 2], [3, 3]],
      expected: {
        outside: { '1,1': 'tlb', '1,2': 'tbr', '3,2': 'tlb', '3,3': 'tbr' },
        inside: { '1,1': 'r', '1,2': 'l', '3,2': 'r', '3,3': 'l' },
        all: { '1,1': 'tlbr', '1,2': 'tlbr', '3,2': 'tlbr', '3,3': 'tlbr' },
        top: { '1,1': 't', '1,2': 't', '3,2': 't', '3,3': 't' },
        none: none
      }
    }
  ]
  for (const k of cases) {
    log.push(`  ${k.name} selection`)
    // select: a plain click, then Ctrl-clicks
    const [first, ...rest] = k.picks
    await click(a, ...at(first[0], first[1]))
    for (const c of rest) await click(a, ...at(c[0], c[1]), ['control'])
    const enabled = await a.js<boolean>(`(() => { const b = [...document.querySelectorAll('.bs-figure-grid-borders-wrap button')].find((x) => x.getAttribute('aria-label') === 'Borders'); return Boolean(b) && !b.disabled })()`)
    check(enabled, `${k.name}: Borders ▾ is available for this selection`)
    // start from a clean state: every edge cleared
    await presetBtn(a, 'None')
    await a.sleep(700)
    check(same(await stored(a, BORDERS_FIG), none), `${k.name}: None leaves no edges`)
    for (const preset of ['outside', 'inside', 'all', 'top'] as const) {
      const label = preset[0].toUpperCase() + preset.slice(1)
      const pressed = await presetBtn(a, label)
      await a.sleep(800)
      const got = await stored(a, BORDERS_FIG)
      check(pressed && same(got, k.expected[preset]!), `${k.name}: ${label} gives the expected edges`, JSON.stringify(got))
      if (preset === 'outside') await shotOf(a, `borders-${k.name.startsWith('L') ? 'l-shape' : 'two-rects'}-outside.png`, '.bs-figure-grid-canvas', `${k.name} selection, Outside applied`, 4)
      await undo(a)
      check(same(await stored(a, BORDERS_FIG), none), `${k.name}: one Undo restores every edge after ${label}`, JSON.stringify(await stored(a, BORDERS_FIG)))
    }
    // None after All clears every edge of the selected cells
    await presetBtn(a, 'All')
    await a.sleep(700)
    const all = await stored(a, BORDERS_FIG)
    await presetBtn(a, 'None')
    await a.sleep(700)
    check(same(all, k.expected.all!) && same(await stored(a, BORDERS_FIG), none), `${k.name}: All then None clears every edge of the selected cells`)
    await undo(a)
    check(same(await stored(a, BORDERS_FIG), k.expected.all!), `${k.name}: one Undo of None brings All back`)
    await undo(a)
    // deselect for the next case
    await a.js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
  }
}

// a single rectangle gives exactly today's result: the shared rectangle planner is unchanged, and the new planner agrees with it on a plain rectangle
function plannerPart(libraryDb: ReturnType<typeof openOrCreateProjectDatabase>): void {
  log.push('(c2) a single rectangle (BD-2)')
  const id = createBlankPanel(libraryDb, { parentId: null, title: 'Planner check', numLanes: 3, notes: '', tagNames: [] }).id
  const c = getPanelWithContents(libraryDb, id)!
  const rowIndex = new Map(c.rows.map((r, i) => [r.id, i]))
  const groups = new Map(c.groups.map((g) => [g.id, g]))
  const visible = c.cells.filter((x) => isLayoutVisible(x, groups))
  const pick = (r0: number, r1: number, c0: number, c1: number) => visible.filter((x) => rowIndex.get(x.row_id)! >= r0 && rowIndex.get(x.row_id)! <= r1 && x.column_start >= c0 && x.column_start <= c1).map((cell) => ({ cell, rowIndex: rowIndex.get(cell.row_id)! }))
  const sel = pick(1, 2, 1, 3)
  for (const preset of ['outside', 'inside', 'all', 'top', 'bottom', 'left', 'right', 'none'] as const) {
    const a = planBorderPreset(preset, sel, visible, (x) => rowIndex.get(x.row_id) ?? -1)
    const b = planBorderPresetForSelection(preset, sel)
    const fmt = (p: typeof a): string => JSON.stringify(p.map((x) => [x.cell.id, ['top', 'left', 'bottom', 'right'].map((e) => (x.edges as Record<string, string>)[e] ?? '-')]).sort())
    check(a.length > 0 && fmt(a) === fmt(b), `a 2 x 3 rectangle: ${preset} is the same from the rectangle planner and the selection planner`, `${a.length} / ${b.length} cells; ${fmt(a).slice(0, 120)} | ${fmt(b).slice(0, 120)}`)
  }
}

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  const fixture = await buildFixture(root)
  const lib = fixture.library
  const db = openOrCreateProjectDatabase(lib)
  try {
    // three images (two become a set), a plain folder, folders for My Figures, and two figures for the Borders part
    const ids: string[] = []
    for (const [i, name] of ['Set A', 'Set B', 'Extra scan'].entries()) {
      const file = path.join(root, `${name}.png`)
      await sharp({ create: { width: 200, height: 100, channels: 3, background: { r: 40 + i * 60, g: 90, b: 140 } } }).png().toFile(file)
      const r = await commitImport(db, lib, [{ path: file, fileSizeBytes: fs.statSync(file).size, hash: await sha256Stream(file), mimeType: 'image/png' }], null)
      ids.push(r.imageIds[0])
    }
    const made = handleImageOnImageDrop(db, ids[0], ids[1])
    if (!made.ok) throw new Error('the image set was not made')
    const mk = (name: string, parent: string | null): string => {
      const f = createFolder(db, parent)
      renameItem(db, f.id, name)
      return f.id
    }
    mk(FOLDER_PLAIN, null)
    mk(TARGET, null)
    const parent = mk(PARENT, null)
    const child = mk(CHILD, null)
    moveItem(db, child, parent)
    for (const title of [GEOMETRY_FIG, BORDERS_FIG]) {
      const pid = createBlankPanel(db, { parentId: null, title, numLanes: 3, notes: '', tagNames: [] }).id
      db.prepare('UPDATE figure_cells SET column_span = 1, cell_group_id = NULL WHERE cell_group_id IN (SELECT id FROM cell_groups WHERE panel_id = ?)').run(pid)
      db.prepare('DELETE FROM cell_groups WHERE panel_id = ?').run(pid)
      if (title === GEOMETRY_FIG) {
        const cc = getPanelWithContents(db, pid)!
        const cell = (r: number, c: number): string => cc.cells.find((x) => x.row_id === cc.rows[r].id && x.column_start === c)!.id
        mergeCells(db, pid, [cell(1, 1), cell(1, 2), cell(1, 3)])
      }
    }
    plannerPart(db)
  } finally {
    db.close()
  }
  const a = await launchRealApp(root)
  await a.size(1280, 800)
  await settingsPart(a)
  await imageBrowserPart(a)
  await myFiguresPart(a)
  await bordersPart(a)
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  if (shots.length > 0) {
    fs.mkdirSync(SHOTS, { recursive: true })
    fs.writeFileSync(path.join(SHOTS, 'index.md'), `# Prompt 249 - Claude Code line only under Claude Desktop, drag-over highlight in both browsers, Borders on any selection\n\nMade by scripts/verify-visual-249.ts on a synthetic library (a temp folder).\n\n${shots.join('\n')}\n`)
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-visual-249: all checks passed' : `verify-visual-249: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder: it is in the OS temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
