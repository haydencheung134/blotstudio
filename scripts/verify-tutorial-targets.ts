// Prompt 200 (spec Rev 297 TU-12..TU-14) - every tour's names are real, checked by a scan of the renderer source:
//   - each step's `target` and every name in its `allow` list is a `data-tutorial` value somewhere in src/renderer/src (a card-only step has neither);
//   - each demo zone is a `data-tutorial` value or an area a component registers (registerDemoArea), so a demo never skips silently;
//   - each step's prepare is handled by the overlay (a `case` for it), and the ladder picture is the sample's third picture;
//   - the tour list is data-driven: the picker reads TUTORIAL_FLOWS, not a typed list.
// Prompt 262 (E-1 / T-1): the checks of the retired verify-tutorial-spotlight that no other test made moved here:
//   - the supported-types line equals the importer's lists (with and without the experimental switch), never lists the refusal-only `.g2i`, names every offered
//     instrument format and a synthetic-only one only with the switch on; only the basics' import step shows it; no file type is typed by hand in the step text;
//     the overlay builds the line from the main process's offered extensions and starts the spotlight with its holes; the always-live names are marked;
//   - in the REAL built app (Electron, the tutorial's sample library in a temp folder, the user's library never touched): the import step's card shows exactly that
//     line; while the spotlight is on, Escape and Tab reach the app, the wheel reaches an off-target control, and a shortcut with nothing focused (Ctrl+O) and a press on
//     an off-target control do not. Needs `npm run build` first.
//   npm run verify -- --only tutorial-targets
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { demoPoints } from '../src/shared/tutorialDemo'
import { TUTORIAL_ALWAYS_ALLOWED, TUTORIAL_FLOWS, TUTORIAL_LADDER_FILE, TUTORIAL_QUANT_KEYS, type TutorialPrepare } from '../src/shared/tutorialSteps'
import { SAMPLE_LADDER_INDEX } from '../src/shared/tutorialSample'
import { SETTINGS_PAGES, settingsTabTarget } from '../src/shared/settingsPages'
import { IMAGE_EXTENSION_LIST, REFUSAL_ONLY_EXTENSIONS, SCAN_ARCHIVE_EXTENSIONS, supportedTypesLine } from '../src/shared/fileNavTypes'
import { offeredInstrumentExtensions } from '../src/main/import/formatAcquisition'
import { INSTRUMENT_FORMATS } from '../src/main/import/formats/registry'
import { buildProblem, launchRealApp, prepareRealApp } from './helpers/realApp'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

function walk(dir: string, out: string[]): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p, out)
    else if (/\.tsx?$/.test(e.name)) out.push(p)
  }
  return out
}

const sources = walk(path.resolve('src/renderer/src'), []).map((f) => fs.readFileSync(f, 'utf8'))
const all = sources.join('\n')
// a literal `data-tutorial="name"`, or one set from an expression that names it (`data-tutorial={x ? 'name' : undefined}`), or a panel's `tutorialName="name"`
const markedLiteral = (name: string): boolean => all.includes(`data-tutorial="${name}"`) || all.includes(`tutorialName="${name}"`) || new RegExp(`data-tutorial=\\{[^}]*'${name}'`).test(all)
// Prompt 250: the Settings list entries get their names from settingsTabTarget(page id), one per entry of SETTINGS_PAGES, so they count as marked when the modal uses it
const settingsTabNames = all.includes('data-tutorial={settingsTabTarget(p.id)}') ? new Set(SETTINGS_PAGES.map((p) => settingsTabTarget(p.id))) : new Set<string>()
const marked = (name: string): boolean => markedLiteral(name) || settingsTabNames.has(name)
const registered = (name: string): boolean => all.includes(`registerDemoArea('${name}'`)
const overlay = fs.readFileSync(path.resolve('src/renderer/src/components/tutorial/TutorialOverlay.tsx'), 'utf8')

function targetChecks(): number {
  let n = 0
  for (const flow of TUTORIAL_FLOWS) {
    for (const step of flow.steps) {
      if (step.target !== '') {
        assert(marked(step.target), `${flow.id}/${step.id}: the target \`${step.target}\` is marked in the renderer`)
        n++
      }
      for (const name of step.allow) {
        if (name === TUTORIAL_QUANT_KEYS) continue // Prompt 201: a key permission (Alt+1 / Alt+2), not an element
        assert(marked(name), `${flow.id}/${step.id}: the live region \`${name}\` is marked in the renderer`)
        n++
      }
      for (const point of demoPoints(step.demo ?? [])) {
        assert(marked(point.zone) || registered(point.zone), `${flow.id}/${step.id}: the demo zone \`${point.zone}\` is marked or registered`)
        n++
      }
      const prepare: TutorialPrepare = step.prepare
      assert(overlay.includes(`case '${prepare}':`), `${flow.id}/${step.id}: the overlay handles the prepare \`${prepare}\``)
      n++
    }
  }
  // Prompt 262 (from tutorial-spotlight): the always-live names (empty since TU-31) are marked too
  for (const name of TUTORIAL_ALWAYS_ALLOWED) {
    assert(marked(name), `the always-live region \`${name}\` is marked in the renderer`)
    n++
  }
  return n
}

// the sample library builds the ladder picture from its own spec (read as text: the module needs the Electron build of the database, which plain Node cannot load)
function sampleChecks(): void {
  // Prompt 216: the specs (and the pixel drawing) moved to samplePixels.ts, which has no database in it
  const library = fs.readFileSync(path.resolve('src/main/tutorial/samplePixels.ts'), 'utf8')
  assert(library.includes(`'${TUTORIAL_LADDER_FILE}'`) && library.includes('ladderAt: SAMPLE_LADDER_BAND_FRACTIONS'), 'the ladder picture is in SAMPLE_IMPORTED with its ladder lane')
  assert(SAMPLE_LADDER_INDEX === 2 && library.indexOf(`'${TUTORIAL_LADDER_FILE}'`) > library.indexOf("'Sample blot B (target).png'"), 'the ladder picture is the third imported picture')
  assert(sources.some((s) => s.includes('TUTORIAL_FLOWS.map((f) =>')), 'the tour picker reads TUTORIAL_FLOWS')
}

// Prompt 262 (E-1 / T-1): the supported-types line and the spotlight's wiring (moved from verify-tutorial-spotlight part 1)
function supportedLineChecks(): number {
  let n = 0
  for (const experimental of [false, true]) {
    const offered = offeredInstrumentExtensions(experimental)
    const line = supportedTypesLine(offered)
    const shown = line.replace(/^Supported: /, '').split(' ')
    const want = [...IMAGE_EXTENSION_LIST, ...SCAN_ARCHIVE_EXTENSIONS, ...offered.filter((e) => !(REFUSAL_ONLY_EXTENSIONS as readonly string[]).includes(e))].map((e) => `.${e}`)
    assert(line.startsWith('Supported: ') && JSON.stringify(shown) === JSON.stringify([...new Set(want)]), `experimental ${experimental}: the supported-types line is exactly the importer's lists (${line})`)
    assert(!shown.includes('.g2i'), `experimental ${experimental}: the refusal-only .g2i is not listed as supported`)
    for (const ext of ['jpg', 'jpeg', 'png', 'tif', 'tiff', 'zip']) assert(shown.includes(`.${ext}`), `experimental ${experimental}: .${ext} is listed`)
    n += 3
  }
  const confirmed = INSTRUMENT_FORMATS.filter((f) => f.confidence !== 'SYNTHETIC-ONLY').flatMap((f) => f.extensions)
  const line = supportedTypesLine(offeredInstrumentExtensions(false))
  assert(confirmed.every((e) => line.includes(`.${e}`)), `every offered instrument format shows (${confirmed.join(' ')})`)
  const synthetic = INSTRUMENT_FORMATS.filter((f) => f.confidence === 'SYNTHETIC-ONLY').flatMap((f) => f.extensions).filter((e) => !confirmed.includes(e))
  const lineOn = supportedTypesLine(offeredInstrumentExtensions(true))
  assert(synthetic.every((e) => !line.split(' ').includes(`.${e}`) && lineOn.split(' ').includes(`.${e}`)), `a synthetic-only format (${synthetic.join(' ') || 'none'}) shows only while the experimental switch is on`)
  assert(/supportedTypesLine\(ext\.instrument\)/.test(overlay) && /importExtensions\(\)/.test(overlay) && /step\.supportedTypes && supported/.test(overlay), 'the card shows the line from the main process\'s offered extensions')
  const showing = TUTORIAL_FLOWS.flatMap((f) => f.steps.filter((s) => s.supportedTypes).map((s) => `${f.id}/${s.id}`))
  assert(showing.join() === 'basics/import', `only the basics' import step shows the line (${showing.join()})`)
  assert(!/\.scn|\.1sc|\.mscn/.test(fs.readFileSync(path.resolve('src/shared/tutorialSteps.ts'), 'utf8')), 'no file type is typed by hand in the step text')
  assert(/startSpotlightBlocking/.test(overlay) && /spotlightHoles/.test(overlay), 'the overlay starts the spotlight and draws its holes')
  return n + 6
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-262-targets-'))
const userData = path.join(root, 'ud')
prepareRealApp(userData)
// the pending start a Start writes: the basics tour at its import step (index 1), no import folder to put back
fs.mkdirSync(path.join(userData, 'tutorial'), { recursive: true })
fs.writeFileSync(path.join(userData, 'tutorial', 'open.json'), JSON.stringify({ step: 1, flow: 'basics', lastAccessedFolder: null }), 'utf8')

interface Reached {
  escape: boolean
  tab: boolean
  ctrlO: boolean
  wheel: boolean
  press: boolean
}

async function realAppChecks(): Promise<number> {
  const problem = buildProblem()
  assert(problem === null, problem ?? '')
  const a = await launchRealApp(root)
  const basics = TUTORIAL_FLOWS.find((f) => f.id === 'basics')
  assert(basics, 'the basics tour exists')
  const kicker = `Step 2 of ${basics.steps.length}`
  assert(await a.waitFor(`(document.querySelector('.bs-tutorial-card-kicker')?.textContent ?? '') === ${JSON.stringify(kicker)}`, 20000), `real app: the tour opens at its import step (${kicker})`)
  assert(await a.waitFor(`!!document.querySelector('.bs-tutorial-card-types')`, 15000), 'real app: the import step\'s card shows a supported-types line')
  const shown = await a.js<string>(`(document.querySelector('.bs-tutorial-card-types')?.textContent ?? '').trim()`)
  const want = supportedTypesLine(offeredInstrumentExtensions(false))
  assert(shown === want, `real app: the card's line is the importer's (got "${shown}", want "${want}")`)
  // the spotlight is on: what reaches the app (a listener on the element the event is sent to runs only when the spotlight let it through)
  const reached = await a.js<Reached>(`(() => {
    const off = document.querySelector('button[aria-label="Settings"]')
    if (!off) return null
    const r = off.getBoundingClientRect()
    const reach = (target, make) => { let got = false; const on = () => { got = true }; const ev = make(); target.addEventListener(ev.type, on); target.dispatchEvent(ev); target.removeEventListener(ev.type, on); return got }
    const key = (init) => () => new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur()
    return {
      escape: reach(document.body, key({ key: 'Escape' })),
      tab: reach(document.body, key({ key: 'Tab' })),
      ctrlO: reach(document.body, key({ key: 'o', ctrlKey: true })),
      wheel: reach(off, () => new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 100, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 })),
      press: reach(off, () => new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }))
    }
  })()`)
  assert(reached, 'real app: the title bar\'s Settings button (an off-target control) is on screen')
  assert(!reached.press, 'real app: a press on an off-target control does not reach it (the spotlight is on)')
  assert(!reached.ctrlO, 'real app: a shortcut with nothing focused (Ctrl+O) is blocked')
  assert(reached.escape && reached.tab, `real app: Escape and Tab are never blocked (Escape ${reached.escape}, Tab ${reached.tab})`)
  assert(reached.wheel, 'real app: the wheel is never blocked, even over an off-target control')
  return 7
}

void app.whenReady().then(async () => {
  let code = 0
  try {
    const n = targetChecks()
    sampleChecks()
    const m = supportedLineChecks()
    const r = await realAppChecks()
    console.log(`verify-tutorial-targets: all checks passed (${n} names and zones, ${m} supported-line and wiring checks, ${r} real-app checks)`)
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    code = 1
  }
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a file the app still holds; the temp folder is left for the OS
  }
  app.exit(code)
})
