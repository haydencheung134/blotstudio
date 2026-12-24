// Prompt 266 (spec Rev 323 SG-3, SG-4, SG-6) - suggested changes in the REAL built app (a development run) on the synthetic MCP library in a temp folder. Suggestions are made by a
// real MCP client through the built server (suggest_changes), so the file is the one the server writes. Then, in the app:
//  - the title bar shows a calm `Suggestions (3)` (the title bar's plain button look; not orange, not the accent fill); its panel has one row per suggestion: what, the item, old -> new,
//    the reason as quoted plain text (no link), Accept / Reject, Accept all / Reject all; text 12 px or larger, 4.5:1, nothing cut off;
//  - Accept one: the change is in the library; the title bar's Undo takes it back; the accepted suggestion left the file;
//  - Accept all (two left) = ONE undo step: one Undo takes both back;
//  - a human edit after the suggestion -> `Changed since it was suggested`, its Accept disabled;
//  - a figure locked after the suggestion (Prompt 271, B-9): the row reads `Locked since it was suggested`, its Accept is disabled and the name is unchanged; a NEW suggestion
//    for the locked figure is refused by the server with `This item is locked; suggestions are not accepted for it.`;
//  - Reject removes the row and the suggestion from the file, and changes nothing;
//  - an item that no longer exists: its suggestion is dropped with `1 suggestion was for items that no longer exist.`;
//  - SG-6: the tick off keeps the waiting suggestions (the button stays).
// The test spawns its own child (the app needs its user-data folder set before it is ready).
//   npm run build && npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-visual-suggestions.js
import { app } from 'electron'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildMcpFixture, type McpFixture } from './helpers/mcpFixture'
import { buildProblem, drawnTextProblems, launchRealApp, prepareRealApp, type RealApp } from './helpers/realApp'
import { startServer, writeSettings, type ServerSession } from './helpers/mcpHarness'
import { suggestionsFilePath } from '../src/main/mcp/suggestionStore'

const isChild = process.env['BS_SG_CHILD'] === '1'
const lines: string[] = []
let failures = 0
function check(ok: boolean, what: string, detail = ''): void {
  lines.push(`  ${ok ? 'ok  ' : 'FAIL'} ${what}${!ok && detail ? `: ${detail}` : ''}`)
  if (!ok) failures++
}

type J = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

const fsName = (a: RealApp, id: string): Promise<string | null> => a.js<string | null>(`window.api.filesystem.list().then((rows) => rows.find((r) => r.id === ${JSON.stringify(id)})?.name ?? null)`)
const cropOf = (a: RealApp, imageId: string, cropId: string): Promise<J | null> =>
  a.js<J | null>(`window.api.annotations.list(${JSON.stringify(imageId)}).then((rows) => rows.find((r) => r.id === ${JSON.stringify(cropId)}) ?? null)`)
const figureTags = (a: RealApp, id: string): Promise<string[]> => a.js<string[]>(`window.api.figurePanels.getTagNames(${JSON.stringify(id)})`)
const buttonText = (a: RealApp): Promise<string> => a.js<string>(`document.querySelector('.bs-ai-suggestions-btn')?.textContent ?? ''`)
const rowIds = (a: RealApp): Promise<string[]> => a.js<string[]>(`[...document.querySelectorAll('.bs-ai-suggestions-row')].map((r) => r.getAttribute('data-suggestion-id'))`)
const rowText = (a: RealApp, id: string): Promise<string> => a.js<string>(`document.querySelector('[data-suggestion-id="${id}"]')?.innerText ?? ''`)
const rowButton = (a: RealApp, id: string, label: string): Promise<boolean> =>
  a.clickEl(`(b) => b.textContent.trim() === ${JSON.stringify(label)} && b.closest('[data-suggestion-id="${id}"]') !== null`, '.bs-ai-suggestions button')
const fileIds = (ud: string, library: string): string[] => {
  try {
    return (JSON.parse(fs.readFileSync(suggestionsFilePath(ud, library), 'utf8')) as { suggestions: Array<{ id: string }> }).suggestions.map((s) => s.id)
  } catch {
    return []
  }
}

async function openPanel(a: RealApp): Promise<boolean> {
  if (await a.js<boolean>(`document.querySelector('.bs-ai-suggestions') !== null`)) return true
  await a.clickEl(`(b) => b.classList.contains('bs-ai-suggestions-btn')`, 'button')
  return a.waitFor(`document.querySelectorAll('.bs-ai-suggestions-row').length > 0 || document.querySelector('.bs-ai-suggestions-dropped') !== null`, 6000)
}
async function closePanel(a: RealApp): Promise<void> {
  await a.clickEl(`(b) => b.getAttribute('aria-label') === 'Close'`, '.bs-ai-suggestions button')
  await a.waitFor(`document.querySelector('.bs-ai-suggestions') === null`, 3000)
}
const undo = (a: RealApp): Promise<boolean> => a.clickEl(`(b) => b.getAttribute('aria-label') === 'Undo'`, 'header button')

async function suggest(s: ServerSession, suggestions: J[]): Promise<string> {
  const r = await s.call('suggest_changes', { suggestions })
  return r.text
}

async function child(): Promise<void> {
  const root = process.env['BS_SG_ROOT'] ?? ''
  const fx = JSON.parse(process.env['BS_SG_FX'] ?? '{}') as McpFixture
  const ud = path.join(root, 'ud-normal')
  prepareRealApp(ud)
  await app.whenReady()
  let server: ServerSession | null = null
  try {
    const a = await launchRealApp(root)
    await a.size(1280, 800)
    server = await startServer({ userData: ud })
    const R = 'clearer for the paper'
    // ---- three suggestions -> `Suggestions (3)`
    const t1 = await suggest(server, [
      { kind: 'rename', targetId: fx.images.actin, value: 'Actin loading control', reason: R },
      { kind: 'set_notes', targetId: fx.crops.actin, value: 'exposure 30 s', reason: 'notes "with quotes" and <b>no html</b> https://example.com' },
      { kind: 'add_tag', targetId: fx.figures.chart, value: 'final', reason: R }
    ])
    check(/3 suggestions are waiting for you in BlotStudio\./.test(t1), 'the server stored three suggestions', t1.slice(0, 200))
    check(await a.waitFor(`document.querySelector('.bs-ai-suggestions-btn')?.textContent === 'Suggestions (3)'`, 9000), 'the title bar shows `Suggestions (3)`', await buttonText(a))
    const look = await a.js<J>(`(() => { const b = document.querySelector('.bs-ai-suggestions-btn'); const h = document.querySelector('header button[aria-label="Undo"]'); const s = getComputedStyle(b), t = getComputedStyle(h); return { bg: s.backgroundColor, hbg: t.backgroundColor, color: s.color, hcolor: t.color, border: s.borderColor, hborder: t.borderColor, size: parseFloat(s.fontSize) } })()`)
    const [r, g, bl] = (look.bg.match(/\d+(\.\d+)?/g) ?? []).map(Number)
    const orange = r > 200 && g > 90 && g < 190 && bl < 90
    check(look.bg === look.hbg && look.color === look.hcolor && look.border === look.hborder && !orange && look.size >= 12, 'the button is calm: the title bar\'s plain button look (not orange, no accent fill), 12 px or larger', JSON.stringify(look))
    check(await openPanel(a), 'the panel opens')
    const ids = await rowIds(a)
    check(ids.length === 3, 'one row per suggestion', String(ids.length))
    const panelText = await a.js<string>(`document.querySelector('.bs-ai-suggestions')?.innerText ?? ''`)
    check(['Accept all', 'Reject all', 'Rename image', 'Set notes of crop', 'Add tag to figure', 'Actin loading control', 'final'].every((t) => panelText.includes(t)), 'rows read what, the item, old -> new; Accept all / Reject all on top', panelText.slice(0, 400))
    const reason = await a.js<J>(`(() => { const q = [...document.querySelectorAll('.bs-ai-suggestions-reason')].find((x) => x.textContent.includes('no html')); return q ? { tag: q.tagName, text: q.textContent, links: document.querySelectorAll('.bs-ai-suggestions a').length, b: q.querySelector('b') !== null, color: getComputedStyle(q).color, main: getComputedStyle(q.closest('.bs-ai-suggestions-main')).color } : null })()`)
    check(reason?.tag === 'Q' && reason?.text.includes('<b>no html</b>') && reason?.links === 0 && reason?.b === false && reason?.color !== reason?.main, 'the reason is quoted data in secondary text: plain text, no link, no markup', JSON.stringify(reason))
    const each = await a.js<boolean>(`[...document.querySelectorAll('.bs-ai-suggestions-row')].every((r) => [...r.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Accept') && [...r.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Reject'))`)
    check(each, 'every row has Accept and Reject')
    const problems = (await drawnTextProblems(a, '.bs-ai-suggestions')).filter((p) => !p.includes('is not inside the window'))
    check(problems.length === 0, 'the panel: text 12 px or larger, 4.5:1, nothing cut off', problems.slice(0, 3).join(' | '))
    if (process.env['QA_SHOTS']) await a.shot(path.join(process.env['QA_SHOTS'], 'suggestions-panel-1280x800.png'))

    // ---- Accept one; Undo takes it back
    const renameRow = (await Promise.all(ids.map(async (id) => [id, await rowText(a, id)] as const))).find(([, t]) => t.includes('Rename image'))![0]
    check(await rowButton(a, renameRow, 'Accept'), 'Accept on the rename row')
    check(await a.waitFor(`window.api.filesystem.list().then((rows) => rows.find((r) => r.id === ${JSON.stringify(fx.images.actin)})?.name === 'Actin loading control')`, 6000), 'accepted: the image has the new name in the library', String(await fsName(a, fx.images.actin)))
    check((await rowIds(a)).length === 2 && !fileIds(ud, fx.library).includes(renameRow) && (await buttonText(a)) === 'Suggestions (2)', 'the accepted suggestion left the panel and the file; the button reads `Suggestions (2)`', await buttonText(a))
    await closePanel(a)
    check(await undo(a), 'the title bar Undo')
    check(await a.waitFor(`window.api.filesystem.list().then((rows) => rows.find((r) => r.id === ${JSON.stringify(fx.images.actin)})?.name !== 'Actin loading control')`, 6000), 'Undo takes the accepted rename back (an ordinary edit in the history)', String(await fsName(a, fx.images.actin)))

    // ---- Accept all = one undo
    const notesBefore = (await cropOf(a, fx.images.actin, fx.crops.actin))?.notes
    check(await openPanel(a), 'the panel opens again')
    await a.clickEl(`(b) => b.textContent.trim() === 'Accept all'`, '.bs-ai-suggestions button')
    const both = await a.waitFor(
      `Promise.all([window.api.annotations.list(${JSON.stringify(fx.images.actin)}), window.api.figurePanels.getTagNames(${JSON.stringify(fx.figures.chart)})]).then(([c, t]) => c.find((r) => r.id === ${JSON.stringify(fx.crops.actin)})?.notes === 'exposure 30 s' && t.includes('final'))`,
      6000
    )
    check(both && fileIds(ud, fx.library).length === 0, 'Accept all: both changes are in the library and the file is empty', JSON.stringify(fileIds(ud, fx.library)))
    check(await a.waitFor(`document.querySelector('.bs-ai-suggestions-btn') === null || document.querySelector('.bs-ai-suggestions-row') === null`, 4000), 'no rows left')
    await closePanel(a)
    check(await a.waitFor(`document.querySelector('.bs-ai-suggestions-btn') === null`, 6000), 'no suggestions waiting: the button is gone')
    await undo(a)
    const afterUndo = await a.waitFor(
      `Promise.all([window.api.annotations.list(${JSON.stringify(fx.images.actin)}), window.api.figurePanels.getTagNames(${JSON.stringify(fx.figures.chart)})]).then(([c, t]) => c.find((r) => r.id === ${JSON.stringify(fx.crops.actin)})?.notes === ${JSON.stringify(notesBefore ?? '')} && !t.includes('final'))`,
      6000
    )
    check(afterUndo, '`Accept all` is ONE undo step: one Undo takes both back', JSON.stringify([(await cropOf(a, fx.images.actin, fx.crops.actin))?.notes, await figureTags(a, fx.figures.chart)]))

    // ---- changed since; locked figure; reject; dropped
    const t2 = await suggest(server, [
      { kind: 'rename', targetId: fx.folders.paper, value: 'Paper 1 (final)', reason: R },
      { kind: 'rename', targetId: fx.figures.chart, value: 'Figure 2 - locked', reason: R },
      { kind: 'rename', targetId: fx.images.phospho, value: 'Phospho (rejected)', reason: R },
      { kind: 'set_protein_name', targetId: fx.crops.phospho, value: 'pERK', reason: R }
    ])
    check(/4 suggestions are waiting/.test(t2), 'four more suggestions stored', t2.slice(0, 200))
    // a human edit after the suggestion, a lock, and the Phospho image's crop gone with its image
    await a.js(`window.api.filesystem.rename(${JSON.stringify(fx.folders.paper)}, 'Paper One')`)
    const locked = await a.js<J>(`window.api.figurePanels.lock(${JSON.stringify(fx.figures.chart)})`)
    check(locked?.ok !== false && (await a.js<boolean>(`window.api.figurePanels.isLocked(${JSON.stringify(fx.figures.chart)})`)), 'the chart figure is locked (the human Lock)', JSON.stringify(locked))
    check(await a.waitFor(`document.querySelector('.bs-ai-suggestions-btn')?.textContent === 'Suggestions (4)'`, 9000), 'the title bar shows `Suggestions (4)`', await buttonText(a))
    check(await openPanel(a), 'the panel opens')
    const rows2 = await Promise.all((await rowIds(a)).map(async (id) => [id, await rowText(a, id)] as const))
    const rowWith = (t: string): string => rows2.find(([, x]) => x.includes(t))?.[0] ?? ''
    const changedRow = rowWith('Paper 1 (final)')
    check(Boolean(changedRow) && (await rowText(a, changedRow)).includes('Changed since it was suggested'), 'a human edit after the suggestion: `Changed since it was suggested`', await rowText(a, changedRow))
    check(await a.js<boolean>(`[...document.querySelectorAll('[data-suggestion-id="${changedRow}"] button')].find((b) => b.textContent.trim() === 'Accept')?.disabled === true`), 'its Accept is disabled')
    // Prompt 271 (B-9): a lock means the assistant keeps its hands off
    const lockedRow = rowWith('Figure 2 - locked')
    const lockedText = await rowText(a, lockedRow)
    check(Boolean(lockedRow) && lockedText.includes('Locked since it was suggested') && !lockedText.includes('Changed since it was suggested'), 'a figure locked after the suggestion: the row reads `Locked since it was suggested`', lockedText)
    check(await a.js<boolean>(`[...document.querySelectorAll('[data-suggestion-id="${lockedRow}"] button')].find((b) => b.textContent.trim() === 'Accept')?.disabled === true`), 'its Accept is disabled')
    const lockedProblems = (await drawnTextProblems(a, `[data-suggestion-id="${lockedRow}"]`)).filter((p) => !p.includes('is not inside the window'))
    check(lockedProblems.length === 0, 'the locked row: text 12 px or larger, 4.5:1, nothing cut off', lockedProblems.slice(0, 3).join(' | '))
    if (process.env['QA_SHOTS']) await a.shot(path.join(process.env['QA_SHOTS'], 'suggestions-locked-row-1280x800.png'))
    const acceptAllBefore = await a.js<boolean>(`[...document.querySelectorAll('.bs-ai-suggestions button')].find((b) => b.textContent.trim() === 'Accept all')?.disabled === false`)
    check(acceptAllBefore, 'Accept all stays usable for the other rows')
    const chartName = await fsName(a, fx.figures.chart)
    check(chartName !== 'Figure 2 - locked', 'the locked figure keeps its name', String(chartName))
    const refusedNew = await suggest(server, [{ kind: 'add_tag', targetId: fx.figures.chart, value: 'later', reason: R }])
    check(refusedNew.includes('This item is locked; suggestions are not accepted for it.'), 'a NEW suggestion for the locked figure is refused by the server with the locked text', refusedNew.slice(0, 200))
    const rejectRow = rowWith('Phospho (rejected)')
    const nameBefore = await fsName(a, fx.images.phospho)
    await rowButton(a, rejectRow, 'Reject')
    check(!(await rowIds(a)).includes(rejectRow) && !fileIds(ud, fx.library).includes(rejectRow) && (await fsName(a, fx.images.phospho)) === nameBefore, 'Reject removes the row and the suggestion from the file; nothing changes')
    await closePanel(a)
    // the Phospho image goes to the Recycle Bin: its crop's suggestion is for an item that no longer exists
    await a.js(`window.api.filesystem.archive(${JSON.stringify(fx.images.phospho)})`)
    check(await openPanel(a), 'the panel opens')
    const dropped = await a.js<string>(`document.querySelector('.bs-ai-suggestions-dropped')?.textContent ?? ''`)
    check(dropped === '1 suggestion was for items that no longer exist.', 'a suggestion whose item no longer exists is dropped with its line', dropped)
    check((await rowIds(a)).length === 2 && fileIds(ud, fx.library).length === 2, 'only the changed and the locked suggestions are left (in the panel and the file)', JSON.stringify(fileIds(ud, fx.library)))
    await closePanel(a)

    // ---- SG-6: the tick off keeps the waiting one
    await a.js(`window.api.fileNav.writeSettings({ aiSuggestEnabled: false })`)
    await a.sleep(3500)
    check((await buttonText(a)) === 'Suggestions (2)' && fileIds(ud, fx.library).length === 2, 'SG-6: the tick off keeps the waiting suggestions (still `Suggestions (2)`)', await buttonText(a))
  } catch (error) {
    check(false, 'the run failed', error instanceof Error ? error.stack ?? error.message : String(error))
  } finally {
    await server?.close().catch(() => undefined)
  }
  fs.writeFileSync(process.env['BS_SG_OUT'] ?? '', lines.join('\n') + '\n')
  app.exit(failures === 0 ? 0 : 1)
}

async function parent(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `${process.env['BS_TEMP_PREFIX'] ?? 'bs'}-266-sg-`))
  try {
    const fx = await buildMcpFixture(root)
    const ud = path.join(root, 'ud-normal')
    const seeded = JSON.parse(fs.readFileSync(path.join(ud, 'settings.json'), 'utf8')) as Record<string, unknown>
    writeSettings(ud, { ...seeded, aiAccessEnabled: true, aiAllow: {}, aiSuggestEnabled: true })
    const out = path.join(root, 'child.txt')
    const env: NodeJS.ProcessEnv = { ...process.env, BS_SG_CHILD: '1', BS_SG_ROOT: root, BS_SG_FX: JSON.stringify(fx), BS_SG_OUT: out }
    delete env['ELECTRON_RUN_AS_NODE']
    const run = spawnSync(process.execPath, [process.argv[1]], { env, cwd: path.resolve('.'), windowsHide: true, timeout: 240000, stdio: 'ignore' })
    if (fs.existsSync(out)) {
      const text = fs.readFileSync(out, 'utf8').trimEnd()
      lines.push(text)
      failures += text.split('\n').filter((l) => l.includes('FAIL')).length
    } else check(false, 'the app run wrote no result', `exit ${run.status}`)
  } finally {
    try {
      fs.rmSync(root, { recursive: true, force: true })
    } catch {
      // a lock on the temp folder
    }
  }
}

app.on('window-all-closed', () => undefined)
if (isChild) void child()
else {
  void app.whenReady().then(async () => {
    try {
      await parent()
    } catch (error) {
      check(false, 'the run failed', error instanceof Error ? error.stack ?? error.message : String(error))
    }
    console.log(lines.join('\n'))
    console.log(failures === 0 ? 'verify-visual-suggestions: all checks passed' : `verify-visual-suggestions: ${failures} FAILED`)
    if (process.env['BS_VERIFY_LOG']) fs.writeFileSync(process.env['BS_VERIFY_LOG'], lines.join('\n') + '\n')
    app.exit(failures === 0 ? 0 : 1)
  })
}
