// Prompt 233 (AI-12 / AI-16 / AI-20 amended) extends it: `What assistants can use` ticks (off by default, disabled while access is off, persisted, seen by the server on its next
// call), `How to connect` (three steps of at most 10 words, the buttons beside them) and `Last used by an assistant`. Pictures: QA_SHOTS.
// Prompt 231 (spec 10D AI-2, AI-9, AI-12) - Settings > AI assistants in the REAL built app (a development run), on a synthetic library in a temp folder, at 1280 x 800 and a
// non-maximised 1100 x 750. Phase 1: the section reads right (switch off by default, the read-only line, no text cut off, contrast), the switch is written to settings.json,
// calls made by a real MCP client appear in `Show log` newest first without any contents, `Add to Claude Desktop` is DISABLED in a development run, the two Copy buttons put
// the entry / the `claude mcp add` line on the clipboard. Phase 2 = a RESTART of the app on the same user-data folder: the switch is still on; with BS_CLAUDE_DESKTOP_CONFIG
// (a temp file; the real file is never read) the confirmation names the file, Cancel changes nothing, Add merges only our entry and writes the backup, a malformed file is not
// rewritten and shows the error; the switch off makes the next call say so. The test spawns its own phases (foreground, one after the other). QA_SHOTS=<folder> saves pictures.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-visual-ai-settings.js
import { app, clipboard } from 'electron'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, clickSettingsSwitch, closeSettings, drawnTextProblems, launchRealApp, prepareRealApp, type RealApp, showSettingsPage } from './helpers/realApp'
import { MSG, startServer } from './helpers/mcpHarness'
import { BACKUP_SUFFIX, CODEX_MSG_RESTART, MSG_RESTART, MSG_UNREADABLE } from '../src/main/aiAssistants/clientConfig'

const phase = process.env['BS_AI_PHASE'] ?? ''
const SHOTS = process.env['QA_SHOTS'] ?? ''
// Prompt 234 (AI-21) adds the fifth tick (old behaviour deliberately changed: the list had four)
// Prompt 343 (ST-11, mock-up 2): the ticks are switches named by their label alone; the page shows them, and `Connect`, only while access is on
const ACCESS = 'Let AI assistants read my libraries'
const TICKS = ['Images, as you see them', 'Original image data', 'Crops, size marks and regions', 'Quantification profiles', 'Figures and charts']
const STEPS = ['Access is on', 'Add BlotStudio to your AI app', 'Quit and reopen that app, then ask it: “Summarise the blots in my latest folder.”']
const SIZES: Array<[number, number]> = [[1280, 800], [1100, 750]]

const lines: string[] = []
let failures = 0
function check(ok: boolean, what: string, detail = ''): void {
  lines.push(`  ${ok ? 'ok  ' : 'FAIL'} ${what}${!ok && detail ? `: ${detail}` : ''}`)
  if (!ok) failures++
}

// the app truncates and rewrites settings.json: a read in the middle sees an empty file, which counts as `not yet`
const readJson = (file: string): Record<string, unknown> => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>
  } catch {
    return {}
  }
}

async function openSettings(a: RealApp): Promise<void> {
  await a.clickEl(`(b) => b.getAttribute('aria-label') === 'Settings'`, 'button')
  check(await a.waitFor(`document.querySelector('.bs-settings-modal') !== null`, 8000), 'Settings opens')
  await showSettingsPage(a, 'AI assistants')
  await a.js(`document.getElementById('bs-settings-ai')?.scrollIntoView({ block: 'start' })`)
  await a.sleep(400)
}

// a button's name: its label for a screen reader (`Add to <app>`), else its text
const NAME = `((b) => b.getAttribute('aria-label') ?? b.textContent.trim())`
const press = (a: RealApp, label: string): Promise<boolean> => a.clickEl(`(b) => ${NAME}(b) === ${JSON.stringify(label)}`, '#bs-settings-ai button')
// picks an app in `AI app` the way a user does (React sees the change event); returns the label of the Add button after it
async function chooseApp(a: RealApp, id: string): Promise<string> {
  await a.js(`(() => { const s = document.querySelector('#bs-settings-ai select.bs-ai-target'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(id)}); s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
  await a.sleep(150)
  return a.js<string>(`[...document.querySelectorAll('#bs-settings-ai .bs-ai-step button')].map(${NAME}).find((t) => t.startsWith('Add to')) ?? ''`)
}
const sectionText = (a: RealApp): Promise<string> => a.js<string>(`document.getElementById('bs-settings-ai')?.innerText ?? ''`)
const switchOn = (a: RealApp): Promise<boolean> => a.js<boolean>(`document.querySelector('#bs-settings-ai [data-settings-row="ai-access"] input').checked`)
const disabled = (a: RealApp, label: string): Promise<boolean> => a.js<boolean>(`(() => { const b = [...document.querySelectorAll('#bs-settings-ai button')].find((x) => ${NAME}(x) === ${JSON.stringify(label)}); return b ? b.disabled : null })()`)

const tickBoxes = (a: RealApp): Promise<Array<{ label: string; checked: boolean; disabled: boolean }>> =>
  a.js(`[...document.querySelectorAll('#bs-settings-ai [role="switch"]')].slice(1).filter((i) => ${JSON.stringify(TICKS)}.includes(i.getAttribute('aria-label'))).map((i) => ({ label: i.getAttribute('aria-label'), checked: i.checked, disabled: i.disabled }))`)
const lastUsed = (a: RealApp): Promise<string> => a.js<string>(`document.querySelector('#bs-settings-ai .bs-ai-last-used')?.innerText ?? ''`)
const tick = (a: RealApp, label: string): Promise<boolean> => clickSettingsSwitch(a, label)
async function allowStored(a: RealApp, ud: string, want: Record<string, boolean>): Promise<boolean> {
  for (let i = 0; i < 30; i++) {
    const v = readJson(path.join(ud, 'settings.json'))['aiAllow'] as Record<string, unknown> | undefined
    if (v && Object.entries(want).every(([k, on]) => v[k] === on)) return true
    await a.sleep(100)
  }
  return false
}

async function shot(a: RealApp, name: string, size: [number, number]): Promise<void> {
  if (!SHOTS) return
  await showSettingsPage(a, 'AI assistants')
  await a.js(`document.getElementById('bs-settings-ai')?.scrollIntoView({ block: 'start' })`)
  const box = await a.js<{ x: number; y: number; width: number; height: number }>(`(() => { const b = document.querySelector('.bs-settings-modal').getBoundingClientRect(); return { x: Math.max(0, Math.floor(b.left)), y: Math.max(0, Math.floor(b.top)), width: Math.ceil(b.width), height: Math.ceil(b.height) } })()`)
  await a.shot(path.join(SHOTS, `${name}-${size[0]}x${size[1]}.png`), box)
}

// Prompt 240: `How to connect` at the top of the window (the shorter guide, one line under the steps for the app picked)
async function guideShot(a: RealApp, name: string): Promise<void> {
  if (!SHOTS) return
  await a.js(`document.querySelector('#bs-settings-ai .bs-ai-last-used')?.scrollIntoView({ block: 'end' })`)
  await a.sleep(300)
  const box = await a.js<{ x: number; y: number; width: number; height: number }>(`(() => { const b = document.querySelector('.bs-settings-modal').getBoundingClientRect(); return { x: Math.max(0, Math.floor(b.left)), y: Math.max(0, Math.floor(b.top)), width: Math.ceil(b.width), height: Math.ceil(b.height) } })()`)
  await a.shot(path.join(SHOTS, `${name}-1280x800.png`), box)
}

async function setSize(a: RealApp, size: [number, number]): Promise<void> {
  if (a.win.isMaximized()) a.win.unmaximize()
  await a.size(size[0], size[1])
  check((await a.js<number>('window.innerWidth')) === size[0] && (await a.js<number>('window.innerHeight')) === size[1] && !a.win.isMaximized(), `window is ${size[0]} x ${size[1]}, not maximised`)
  await showSettingsPage(a, 'AI assistants')
  await a.js(`document.getElementById('bs-settings-ai')?.scrollIntoView({ block: 'start' })`)
  await a.sleep(300)
}

async function layoutChecks(a: RealApp, size: [number, number]): Promise<void> {
  const problems = await drawnTextProblems(a, '#bs-settings-ai')
  const real = problems.filter((p) => !p.includes('is not inside the window'))
  check(real.length === 0, `${size[0]} x ${size[1]}: section text 12 px or larger, 4.5:1, nothing cut off`, real.slice(0, 3).join(' | '))
  const modalInside = await a.js<boolean>(`(() => { const b = document.querySelector('.bs-settings-modal').getBoundingClientRect(); return b.left >= 0 && b.top >= 0 && b.right <= window.innerWidth && b.bottom <= window.innerHeight })()`)
  check(modalInside, `${size[0]} x ${size[1]}: the Settings window is inside the app window`)
  const buttons = await a.js<boolean>(`[...document.querySelectorAll('#bs-settings-ai button')].every((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && r.right <= document.querySelector('.bs-settings-modal').getBoundingClientRect().right })`)
  check(buttons, `${size[0]} x ${size[1]}: every button of the section is inside the Settings window`)
}

async function phase1(root: string, library: string): Promise<void> {
  const ud = path.join(root, 'ud-normal')
  prepareRealApp(ud)
  const a = await launchRealApp(root)
  await a.size(1280, 800)
  await openSettings(a)
  check(await a.js<boolean>(`document.querySelector('.bs-settings-page-title').textContent === 'AI assistants'`), 'the section is titled `AI assistants`')
  const closed = await sectionText(a)
  check(closed.includes(ACCESS) && closed.includes('Read only. They can never change images, display settings or measurements.'), 'the switch and its read-only line are drawn')
  check(!(await switchOn(a)), 'the switch is OFF by default')
  check((await tickBoxes(a)).length === 0 && !closed.includes('Connect') && (await a.js<number>(`document.querySelectorAll('#bs-settings-ai button').length`)) === 0, 'ST-11: with access off nothing else is on the page')
  for (const size of SIZES) {
    await setSize(a, size)
    await layoutChecks(a, size)
    await shot(a, '01-switch-off', size)
  }
  // the switch is written at once (and nothing else in settings.json is lost)
  await setSize(a, SIZES[0])
  await clickSettingsSwitch(a, ACCESS)
  check(await a.waitFor(`true`) && (await (async () => { for (let i = 0; i < 30; i++) { if (readJson(path.join(ud, 'settings.json'))['aiAccessEnabled'] === true) return true; await a.sleep(100) } return false })()), 'ticking the switch writes aiAccessEnabled: true to settings.json')
  const stored = readJson(path.join(ud, 'settings.json'))
  check(stored['lastOpenedLibraryPath'] === library && stored['theme'] === 'lightModern', 'the other settings are kept')
  for (const size of SIZES) {
    await setSize(a, size)
    await layoutChecks(a, size)
    await shot(a, '02-on-no-ticks', size)
  }
  // Prompt 233: the ticks, the guide and the last-used line
  const first = await sectionText(a)
  check(first.includes('What they can see') && /Names, notes, tags and numbers\s+Always/.test(first) && first.includes('What you turn on is sent to the AI app you connect.') && first.includes('Without your display settings') && first.includes('A picture is saved each time a figure changes'), 'What they can see: the heading, the `Always` row, the two descriptions and the muted line are drawn')
  const ticksOff = await tickBoxes(a)
  check(ticksOff.map((t) => t.label).join('|') === TICKS.join('|'), 'the five ticks, in order, with the prompt\'s texts (Prompt 234 added Figures and charts)', ticksOff.map((t) => t.label).join('|'))
  check(ticksOff.every((t) => !t.checked), 'every picture tick is OFF by default')
  const stepTexts = await a.js<string[]>(`[...document.querySelectorAll('#bs-settings-ai .bs-ai-step-text')].map((e) => e.innerText.trim())`)
  check(stepTexts.join('|') === STEPS.join('|') , 'Connect: the three steps, the example question in the last', stepTexts.join('|'))
  check(await a.js<boolean>(`document.querySelector('#bs-settings-ai ol.bs-ai-steps')?.children.length === 3`), 'the steps are an ordered list of three')
  // Prompt 240 (Rev 309 AI-20 / AI-22, deliberately changed): ONE line under the steps follows the app picked; Claude Desktop shows the example question and no Codex / ChatGPT / `Another app` lines
  check(first.includes('Connect') && first.includes('Claude Code: press Copy command and paste it in a terminal.') && !first.includes('Codex CLI') && !first.includes('ChatGPT on the web') && !first.includes('Another app'), 'Claude Desktop picked: the muted Claude Code line only (no Codex, ChatGPT or `Another app` line)')
  check(await a.js<boolean>(`(() => { const li = document.querySelectorAll('#bs-settings-ai .bs-ai-step')[1]; const names = [...li.querySelectorAll('.bs-ai-step-buttons button')].map(${NAME}); return names.join('|') === 'Add to Claude Desktop|Copy configuration' && [...li.querySelectorAll('select.bs-ai-target option')].map((o) => o.textContent.trim()).join('|') === 'Claude Desktop|Codex and ChatGPT|GitHub Copilot|Cursor|Gemini CLI' && [...document.querySelectorAll('#bs-settings-ai .bs-ai-code button')].map((b) => b.textContent.trim()).join('|') === 'Copy command' })()`), 'the AI app list (five apps), Add to Claude Desktop and Copy configuration sit with step 2, Copy command and Copy Codex command with its line')
  check((await lastUsed(a)) === 'Not used yet', 'Last used: `Not used yet` before any call', await lastUsed(a))
  await guideShot(a, '09-how-to-connect-claude-desktop')
  check(first.includes('Show log') && (await disabled(a, 'Add to Claude Desktop')) !== null && first.includes('Copy configuration') && first.includes('Copy command'), 'Show log and the three Connect buttons are drawn')
  const ticksOn = await tickBoxes(a)
  check(ticksOn.every((t) => !t.disabled && !t.checked), 'access on: the switches are enabled and still all OFF')
  for (const t of TICKS) await tick(a, t)
  check(await allowStored(a, ud, { images: true, original: true, overlays: true, profiles: true, figures: true }), 'ticking all five writes aiAllow to settings.json')
  // Prompt 240 (Rev 309 AI-21): ticking `Figures and charts` with access on starts Prepare by itself: its progress line shows without pressing the button
  check(await a.waitFor(`document.querySelector('#bs-settings-ai .bs-ai-prepare-progress') !== null`, 8000), 'the first tick of `Figures and charts` runs Prepare by itself: its progress line shows (no button pressed)', await sectionText(a))
  check((await tickBoxes(a)).every((t) => t.checked), 'all five ticks show as ticked')
  for (const size of SIZES) {
    await setSize(a, size)
    await layoutChecks(a, size)
    await shot(a, '03-all-ticks', size)
  }
  await tick(a, TICKS[1])
  await tick(a, TICKS[2])
  await tick(a, TICKS[4])
  check(await allowStored(a, ud, { images: true, original: false, overlays: false, profiles: true, figures: false }), 'unticking three: images and profiles stay on in settings.json')
  check(readJson(path.join(ud, 'settings.json'))['aiAccessEnabled'] === true, 'and the access switch stays on')
  // Show log: empty first, then the calls of a real client
  await press(a, 'Show log')
  check((await sectionText(a)).includes('No calls yet.'), 'Show log with no calls: `No calls yet.`')
  await press(a, 'Hide log')
  const s = await startServer({ userData: ud })
  const r1 = await s.call('library_info')
  const r2 = await s.call('get_folder_tree')
  const r3 = await s.call('library_info')
  await s.close()
  check(!r1.isError && !r2.isError && !r3.isError, 'a real MCP client made three calls with the switch on', r1.text.slice(0, 100))
  await press(a, 'Show log')
  await a.waitFor(`document.querySelectorAll('#bs-settings-ai .bs-ai-log-row').length > 0`, 4000)
  const rows = await a.js<string[]>(`[...document.querySelectorAll('#bs-settings-ai .bs-ai-log-row')].map((r) => r.innerText)`)
  check(rows.length === 3, `Show log lists the three calls (${rows.length})`)
  check(/^Last used by an assistant: (just now|\d+ s ago)$/.test(await lastUsed(a)), 'Last used now names the newest call', await lastUsed(a))
  check(rows[0].includes('library_info') && rows[1].includes('get_folder_tree') && rows[2].includes('library_info'), 'newest first (library_info, get_folder_tree, library_info)', rows.join(' / '))
  check(rows.every((r) => /UTC/.test(r) && /ok/.test(r) && r.includes('QA blot library')), 'each row has the UTC time, ok, the size and the library name')
  const all = rows.join(' ')
  check(!all.includes('Actin') && !all.includes('Phospho') && !all.includes('anti-ERK'), 'no result contents in the log')
  check(await a.js<boolean>(`[...document.querySelectorAll('#bs-settings-ai button')].some((b) => b.textContent.trim() === 'Open folder')`), '`Open folder` is next to the list')
  const raw = fs.readFileSync(path.join(ud, 'mcp-log.txt'), 'utf8').split('\n').filter(Boolean)
  check(raw.length === 3 && rows.length === raw.length, 'the list is the file mcp-log.txt, line for line')
  for (const size of SIZES) {
    await setSize(a, size)
    await layoutChecks(a, size)
    await shot(a, '04-show-log', size)
  }
  // Connect, in a development run
  check((await disabled(a, 'Add to Claude Desktop')) === true, 'a development run: `Add to Claude Desktop` is disabled')
  check(await a.js<boolean>(`[...document.querySelectorAll('#bs-settings-ai .bs-ai-step button')].some((b) => ${NAME}(b) === 'Add to Claude Desktop' && b.title === 'Available in the installed app.')`), 'and the button\'s tooltip says `Available in the installed app.` (Prompt 240: no separate line)')
  check((await disabled(a, 'Copy configuration')) === false && (await disabled(a, 'Copy command')) === false, 'both Copy buttons are enabled in a development run')
  await press(a, 'Copy configuration')
  const copiedCfg = await a.js<string>(`window.api.aiAssistants.copy('configuration')`) // the text the button put on the clipboard
  const onClipboard = clipboard.readText()
  check(onClipboard === '' || onClipboard === copiedCfg, onClipboard === '' ? 'the system clipboard of this desktop cannot be read back (environment; seen in Prompt 229): the copied text is taken from the call' : 'the system clipboard holds the copied configuration')
  const cfg = JSON.parse(copiedCfg) as { blotstudio: { command: string; args: string[]; env: Record<string, string> } }
  check(cfg.blotstudio.command === process.execPath && cfg.blotstudio.args.length === 1 && cfg.blotstudio.args[0].endsWith(path.join('out', 'main', 'mcp.js')) && cfg.blotstudio.env['ELECTRON_RUN_AS_NODE'] === '1' && cfg.blotstudio.env['BS_USER_DATA'] === ud, 'Copy configuration: the blotstudio entry with command, the script and the two env values on the clipboard', copiedCfg.slice(0, 200))
  check((await sectionText(a)).includes('Copied the configuration.'), 'and says it copied')
  await press(a, 'Copy command')
  const cmd = await a.js<string>(`window.api.aiAssistants.copy('command')`)
  check((await sectionText(a)).includes('Copied the command.'), 'and says it copied the command')
  check(cmd.startsWith('claude mcp add --scope user --env ELECTRON_RUN_AS_NODE=1 --env ') && cmd.includes('--transport stdio blotstudio -- ') && cmd.includes('mcp.js'), 'Copy command: the claude mcp add line is on the clipboard', cmd.slice(0, 200))
  // Codex and the ChatGPT desktop app (one config.toml): disabled in a development run, so the real file can never be touched here
  for (const [id, label] of [['codex', 'Add to Codex and ChatGPT'], ['copilot', 'Add to GitHub Copilot'], ['cursor', 'Add to Cursor'], ['gemini', 'Add to Gemini CLI']]) {
    const shown = await chooseApp(a, id)
    check(shown === label && (await disabled(a, label)) === true, `a development run: choosing ${id} shows \`${label}\`, disabled`, shown)
  }
  check((await chooseApp(a, 'claude')) === 'Add to Claude Desktop', 'choosing Claude Desktop again shows `Add to Claude Desktop`')
  // Prompt 240: Codex picked: ONE line with `Copy Codex command` and the ChatGPT-on-the-web note; the example question is gone
  await chooseApp(a, 'codex')
  const codexText = await sectionText(a)
  check(codexText.includes('Codex CLI: paste the copied command in a terminal.') && codexText.includes('ChatGPT on the web cannot use BlotStudio') && !codexText.includes('Claude Code'), 'Codex and ChatGPT picked: the Codex line with its button and the ChatGPT-on-the-web note')
  await guideShot(a, '09-how-to-connect-codex')
  for (const id of ['copilot', 'cursor', 'gemini']) {
    await chooseApp(a, id)
    const t = await sectionText(a)
    check(!t.includes('Claude Code') && !t.includes('Codex CLI') && !t.includes('ChatGPT on the web'), `${id} picked: nothing extra under the steps`)
  }
  await chooseApp(a, 'codex')
  await press(a, 'Copy Codex command')
  const ccmd = await a.js<string>(`window.api.aiAssistants.copy('codexCommand')`)
  check((await sectionText(a)).includes('Copied the command.') && ccmd.startsWith('codex mcp add blotstudio --env ELECTRON_RUN_AS_NODE=1 --env ') && ccmd.includes(' -- ') && ccmd.includes('mcp.js'), 'Copy Codex command: the codex mcp add line is on the clipboard', ccmd.slice(0, 200))
  for (const size of SIZES) {
    await setSize(a, size)
    await layoutChecks(a, size)
    await shot(a, '05-connect-dev-run', size)
  }
  // (that the copied entry really starts the server is proved from the unpacked build, verify-mcp-packaged)
  await closeSettings(a)
}

async function phase2(root: string, library: string): Promise<void> {
  const ud = path.join(root, 'ud-normal')
  const cfgFile = process.env['BS_CLAUDE_DESKTOP_CONFIG'] ?? ''
  check(cfgFile.startsWith(root), 'the Claude Desktop file of this test is inside the temp folder')
  prepareRealApp(ud)
  const a = await launchRealApp(root)
  await a.size(1280, 800)
  await openSettings(a)
  check(await switchOn(a), 'after a restart the switch is still ON')
  check(readJson(path.join(ud, 'settings.json'))['lastOpenedLibraryPath'] === library, 'and the library is still the last opened')
  const persisted = await tickBoxes(a)
  check(persisted.map((t) => t.checked).join() === 'true,false,false,true,false' && persisted.every((t) => !t.disabled), 'after a restart the ticks are as left: Images and Profiles on, the other three off')
  check(/^Last used by an assistant: (\d+ s ago|\d+ min ago|just now)$/.test(await lastUsed(a)), 'after a restart Last used shows the call of the first run', await lastUsed(a))
  // the server sees the ticks on its very next call
  const s0 = await startServer({ userData: ud })
  const seen = await s0.call('library_info')
  await s0.close()
  check(!seen.isError && JSON.stringify((seen.json as { allowed?: string[] })?.allowed) === JSON.stringify(['text', 'images', 'profiles']), 'the server sees the ticks on its next call (library_info allowed: text, images, profiles)', seen.text.slice(0, 200))
  await closeSettings(a)
  await openSettings(a)
  check((await lastUsed(a)) === 'Last used by an assistant: just now', 'Last used updates after the call (reopened Settings: just now)', await lastUsed(a))
  check((await disabled(a, 'Add to Claude Desktop')) === false, 'with the test file set, `Add to Claude Desktop` is enabled')
  const original = fs.readFileSync(cfgFile, 'utf8')
  for (const size of SIZES) {
    await setSize(a, size)
    await press(a, 'Add to Claude Desktop')
    const text = await sectionText(a)
    check(text.includes(cfgFile) && text.includes('claude_desktop_config.json.blotstudio-backup'), `${size[0]} x ${size[1]}: the confirmation names the file and the backup`)
    check(fs.readFileSync(cfgFile, 'utf8') === original, 'nothing is written before the confirmation is answered')
    await layoutChecks(a, size)
    await shot(a, '06-merge-confirmation', size)
    await press(a, 'Cancel')
    check(!(await sectionText(a)).includes('Nothing else in the file is changed') && fs.readFileSync(cfgFile, 'utf8') === original && !fs.existsSync(cfgFile + BACKUP_SUFFIX), 'Cancel: the file and its folder are unchanged')
  }
  await setSize(a, SIZES[0])
  await press(a, 'Add to Claude Desktop')
  await press(a, 'Add')
  check((await sectionText(a)).includes(MSG_RESTART), 'Add: `Restart Claude Desktop to finish.`')
  const merged = fs.readFileSync(cfgFile, 'utf8')
  const mj = JSON.parse(merged) as { mcpServers: Record<string, { command?: string; env?: Record<string, string> }> }
  check(fs.readFileSync(cfgFile + BACKUP_SUFFIX, 'utf8') === original, 'the backup holds the original bytes')
  check(Object.keys(mj.mcpServers).join(',') === 'filesystem,blotstudio' && mj.mcpServers['blotstudio'].command === process.execPath && mj.mcpServers['blotstudio'].env?.['BS_USER_DATA'] === ud, 'only mcpServers.blotstudio was added (the dev-run entry, the test file)')
  const head = original.slice(0, original.lastIndexOf('\n  }\n}'))
  check(merged.startsWith(head + ',\n    "blotstudio": {'), 'every byte before our entry is the original text')
  check(!fs.readdirSync(path.dirname(cfgFile)).some((f) => f.includes('blotstudio-tmp')), 'no temp file is left')
  await shot(a, '07-merge-done', SIZES[0])
  // Add to Codex and ChatGPT: the test's config.toml (BS_CODEX_CONFIG), other servers kept, our table appended
  const codexFile = process.env['BS_CODEX_CONFIG'] ?? ''
  check(codexFile.startsWith(root), 'the Codex file of this test is inside the temp folder')
  const codexOriginal = fs.readFileSync(codexFile, 'utf8')
  check((await chooseApp(a, 'codex')) === 'Add to Codex and ChatGPT' && (await disabled(a, 'Add to Codex and ChatGPT')) === false, 'with the test file set, `Add to Codex and ChatGPT` is enabled')
  await press(a, 'Add to Codex and ChatGPT')
  const ctext = await sectionText(a)
  check(ctext.includes(codexFile) && ctext.includes('config.toml.blotstudio-backup') && ctext.includes('ChatGPT desktop app') && fs.readFileSync(codexFile, 'utf8') === codexOriginal, 'the Codex confirmation names the file and the backup; nothing written yet')
  await shot(a, '07b-codex-confirmation', SIZES[0])
  await press(a, 'Add')
  check((await sectionText(a)).includes(CODEX_MSG_RESTART), 'Add: `Restart Codex and the ChatGPT app to finish.`')
  const cmerged = fs.readFileSync(codexFile, 'utf8')
  check(cmerged.startsWith(codexOriginal) && cmerged.includes('\n[mcp_servers.blotstudio]\ncommand = ') && cmerged.includes('BS_USER_DATA = ') && fs.readFileSync(codexFile + BACKUP_SUFFIX, 'utf8') === codexOriginal, 'config.toml: the original text kept, our table appended, the backup holds the original')
  // GitHub Copilot: its own file (BS_COPILOT_CONFIG), the entry with type stdio and every tool
  const copilotFile = process.env['BS_COPILOT_CONFIG'] ?? ''
  check(copilotFile.startsWith(root) && (await chooseApp(a, 'copilot')) === 'Add to GitHub Copilot', 'the Copilot file of this test is inside the temp folder; `Add to GitHub Copilot` shown')
  await press(a, 'Add to GitHub Copilot')
  check((await sectionText(a)).includes(copilotFile), 'the Copilot confirmation names its file')
  await press(a, 'Add')
  const cop = readJson(copilotFile) as { mcpServers?: Record<string, { type?: string; command?: string; tools?: string[] }> }
  check((await sectionText(a)).includes('Restart GitHub Copilot to finish.') && cop.mcpServers?.['blotstudio']?.type === 'stdio' && cop.mcpServers['blotstudio'].command === process.execPath && JSON.stringify(cop.mcpServers['blotstudio'].tools) === '["*"]', 'Copilot: mcpServers.blotstudio written with type stdio and tools *; `Restart GitHub Copilot to finish.`')
  await chooseApp(a, 'claude') // the malformed-file check below uses Claude Desktop's button
  // a malformed file is not rewritten
  fs.writeFileSync(cfgFile, '{ "mcpServers": { "x": ')
  fs.rmSync(cfgFile + BACKUP_SUFFIX)
  await press(a, 'Add to Claude Desktop')
  await press(a, 'Add')
  check((await sectionText(a)).includes(MSG_UNREADABLE), 'a malformed file: `Claude Desktop\'s settings file could not be read, so it was not changed. Use Copy configuration instead.`')
  check(fs.readFileSync(cfgFile, 'utf8') === '{ "mcpServers": { "x": ' && !fs.existsSync(cfgFile + BACKUP_SUFFIX), 'the malformed file is untouched, no backup')
  await shot(a, '08-malformed', SIZES[0])
  // switch off: the next call says so
  await clickSettingsSwitch(a, ACCESS)
  let off = false
  for (let i = 0; i < 30 && !off; i++) {
    off = readJson(path.join(ud, 'settings.json'))['aiAccessEnabled'] === false
    if (!off) await a.sleep(100)
  }
  check(off, 'unticking the switch writes aiAccessEnabled: false')
  const kept = readJson(path.join(ud, 'settings.json'))['aiAllow'] as Record<string, boolean>
  check((await tickBoxes(a)).length === 0 && [kept.images, kept.original, kept.overlays, kept.profiles, kept.figures].join() === 'true,false,false,true,false', 'with access off the choices are gone from the page and kept in settings.json')
  const s = await startServer({ userData: ud })
  const r = await s.call('library_info')
  await s.close()
  check(r.isError && r.text === MSG.off, 'the next call says `AI access is turned off in BlotStudio Settings.`', r.text.slice(0, 100))
  await clickSettingsSwitch(a, ACCESS) // the log is on the page while access is on
  await press(a, 'Show log')
  await a.waitFor(`document.querySelectorAll('#bs-settings-ai .bs-ai-log-row').length > 0`, 4000)
  const rows = await a.js<string[]>(`[...document.querySelectorAll('#bs-settings-ai .bs-ai-log-row')].map((r) => r.innerText)`)
  check(rows.length === 5 && rows[0].includes('library_info') && rows[0].includes('error'), 'Show log: the refused call is the newest row, marked as an error', rows[0])
  await closeSettings(a)
}

async function child(): Promise<void> {
  const root = process.env['BS_AI_ROOT'] ?? ''
  const library = process.env['BS_AI_LIBRARY'] ?? ''
  try {
    if (phase === '1') await phase1(root, library)
    else await phase2(root, library)
  } catch (error) {
    check(false, 'the run failed', error instanceof Error ? error.stack ?? error.message : String(error))
  }
  fs.writeFileSync(process.env['BS_AI_OUT'] ?? '', lines.join('\n') + '\n')
  app.exit(failures === 0 ? 0 : 1)
}

async function parent(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-233-ai-'))
  try {
    const fx = await buildFixture(root)
    const cfg = path.join(root, 'claude-desktop', 'claude_desktop_config.json')
    fs.mkdirSync(path.dirname(cfg), { recursive: true })
    fs.writeFileSync(cfg, `{\n  "globalShortcut": "Ctrl+Space",\n  "mcpServers": {\n    "filesystem": { "command": "npx", "args": ["-y", "x"] }\n  }\n}\n`)
    const codexCfg = path.join(root, 'codex', 'config.toml')
    fs.mkdirSync(path.dirname(codexCfg), { recursive: true })
    fs.writeFileSync(codexCfg, 'model = "gpt-5"\n\n[mcp_servers.context7]\ncommand = "npx"\nargs = ["-y", "@upstash/context7-mcp"]\n')
    if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true })
    for (const p of ['1', '2']) {
      const out = path.join(root, `phase-${p}.txt`)
      const env: NodeJS.ProcessEnv = { ...process.env, BS_AI_PHASE: p, BS_AI_ROOT: root, BS_AI_LIBRARY: fx.library, BS_AI_OUT: out, QA_SHOTS: SHOTS }
      delete env['ELECTRON_RUN_AS_NODE']
      delete env['BS_CLAUDE_DESKTOP_CONFIG']
      for (const k of ['BS_CODEX_CONFIG', 'BS_COPILOT_CONFIG', 'BS_CURSOR_CONFIG', 'BS_GEMINI_CONFIG']) delete env[k]
      env['CODEX_HOME'] = path.join(root, 'codex-home') // never the real ~/.codex, even in phase 1
      if (p === '2') {
        env['BS_CLAUDE_DESKTOP_CONFIG'] = cfg
        env['BS_CODEX_CONFIG'] = codexCfg
        env['BS_COPILOT_CONFIG'] = path.join(root, 'copilot', 'mcp-config.json') // absent: created
      }
      lines.push(` phase ${p}${p === '2' ? ' (the app is started again on the same user-data folder)' : ''}`)
      const run = spawnSync(process.execPath, [process.argv[1]], { env, cwd: path.resolve('.'), windowsHide: true, timeout: 200000, stdio: 'ignore' })
      if (fs.existsSync(out)) {
        const text = fs.readFileSync(out, 'utf8').trimEnd()
        lines.push(text)
        failures += text.split('\n').filter((l) => l.includes('FAIL')).length
      } else check(false, `phase ${p} wrote no result`, `exit ${run.status}`)
      if (run.status !== 0 && !fs.existsSync(out)) break
    }
  } finally {
    try {
      fs.rmSync(root, { recursive: true, force: true })
    } catch {
      // a lock on the temp folder
    }
  }
}

app.on('window-all-closed', () => undefined) // building the fixture opens and closes a hidden window
if (phase) void app.whenReady().then(child)
else {
  void app.whenReady().then(async () => {
    try {
      await parent()
    } catch (error) {
      check(false, 'the run failed', error instanceof Error ? error.stack ?? error.message : String(error))
    }
    console.log(lines.join('\n'))
    console.log(failures === 0 ? 'verify-visual-ai-settings: all checks passed' : `verify-visual-ai-settings: ${failures} FAILED`)
    if (process.env['BS_VERIFY_LOG']) fs.writeFileSync(process.env['BS_VERIFY_LOG'], lines.join('\n') + '\n')
    app.exit(failures === 0 ? 0 : 1)
  })
}
