// Prompt 189 (WM-1, WM-2), rebuilt by Prompt 197 (WM-3, WM-4) - the workflow map on the empty canvas. Three kinds of check, said plainly: (1) MODEL: the three boxes, the Review box
// and the rule for what the empty centre shows (no image / image / review package), run for real; (2) NO HIDE: the Settings switch and `Hide this` are gone, and nothing in the renderer
// reads `showWorkflowMap` any more; (3) SOURCE: the component, its CSS, the box actions, App and Settings are read as text (nothing in the renderer is rendered here; the drawn result is
// in visual-workflow-map). Plain Node, no Electron.
// Prompt 322 (spec Rev 343 WN-1): the welcome page REPLACES the empty canvas, so App no longer shows the map (nor the review package's plain message): the App checks now say so.
// The component, its CSS, its actions and the shared model are kept unused and still checked here (an open question for the planner: retire them or reuse them).
//   npm run verify -- --only workflow-map
import { readdirSync, readFileSync } from 'node:fs'
import {
  WORKFLOW_BOXES,
  WORKFLOW_PRIMARY_LABEL,
  WORKFLOW_REVIEW,
  WORKFLOW_SECONDARY_LABEL,
  WORKFLOW_WRAP_BELOW_PX,
  emptyCanvasView,
  type WorkflowDestination
} from '../src/shared/workflowMap'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const read = (file: string): string => readFileSync(file, 'utf8')

function modelChecks(): void {
  assert(JSON.stringify(WORKFLOW_BOXES.map((b) => b.name)) === JSON.stringify(['Prepare', 'Assemble', 'Gallery']), 'three boxes, one per tab, in order')
  assert(WORKFLOW_REVIEW.name === 'Review' && WORKFLOW_REVIEW.destination === 'review', 'the Review box is the next step after the row')
  assert(JSON.stringify(WORKFLOW_BOXES.map((b) => b.destination)) === JSON.stringify(['importAndLabel', 'myFigures', 'gallery']), 'targets: Prepare, Assemble, Gallery (stored ids importAndLabel / myFigures / gallery)')
  const all = [...WORKFLOW_BOXES, WORKFLOW_REVIEW]
  assert(new Set(all.map((b) => b.id)).size === all.length, 'unique ids')
  // Prompt 316 (TB-1): the three tab boxes carry the welcome mock's one-line texts (up to 60 characters, they wrap inside the box); Review keeps its short line
  assert(JSON.stringify(WORKFLOW_BOXES.map((b) => b.line)) === JSON.stringify(['Crop scans, mark kDa sizes and quantify the bands.', 'Drop crops into a grid. Labels follow. Then Finish to save.', 'Search, compare and star every finished figure.']), 'TB-1: the three one-line texts of the contract')
  assert(all.every((b) => b.line.length > 0 && b.line.length <= 60), 'each box has one short line')
  assert(WORKFLOW_PRIMARY_LABEL === 'Start the tutorial' && WORKFLOW_SECONDARY_LABEL === 'Import images', 'the one primary and the one secondary button are worded as specified')
  assert(WORKFLOW_WRAP_BELOW_PX === 640, 'the stack rule is below 640 px of centre width')
  assert(emptyCanvasView({ hasImage: false, viewOnly: false }) === 'map', 'no image in a library: the map')
  assert(emptyCanvasView({ hasImage: false, viewOnly: false }) === 'map', 'the map cannot be hidden: it is the same answer every time')
  assert(emptyCanvasView({ hasImage: true, viewOnly: false }) === 'canvas', 'an image is open: the canvas, no map')
  assert(emptyCanvasView({ hasImage: false, viewOnly: true }) === 'plain', 'a review package (view only) keeps the plain message')
  assert(emptyCanvasView({ hasImage: true, viewOnly: true }) === 'canvas', 'a review package with an image: the canvas')
}

function sourceChecks(): void {
  const tsx = read('src/renderer/src/components/canvas/WorkflowMap.tsx')
  const css = read('src/renderer/src/components/canvas/WorkflowMap.css')
  const actions = read('src/renderer/src/components/canvas/workflowMapActions.ts')
  const app_ = read('src/renderer/src/App.tsx')
  // Prompt 343: the pages of the Settings window are files of their own
  const settings = ['SettingsModal.tsx', ...readdirSync('src/renderer/src/components/settings').map((f) => `settings/${f}`)].map((f) => read(`src/renderer/src/components/${f}`)).join('\n')

  // no hide anywhere (WM-4)
  for (const [name, text] of [
    ['WorkflowMap.tsx', tsx],
    ['WorkflowMap.css', css],
    ['workflowMapActions.ts', actions],
    ['App.tsx', app_],
    ['the Settings window', settings]
  ] as const) {
    assert(!/Hide this|onHide|WORKFLOW_HIDE|setShowWorkflowMap|useShowWorkflowMap|state\/workflowMap|showWorkflowMap|bs-workflow-map__hide/.test(text), `${name} has no hide and does not read the setting`)
  }
  // the shared file keeps only the stored-shape normaliser that main's settings reader uses; the shared rule for the empty centre never reads it
  const shared = read('src/shared/workflowMap.ts')
  assert(!/Hide this|onHide/.test(shared) && /export function emptyCanvasView\(input: \{ hasImage: boolean; viewOnly: boolean \}\)/.test(shared), 'the shared rule has no hide and takes no setting')
  assert(!/Show the workflow map/.test(settings), 'Settings has no workflow map switch')

  // component: the boxes are real buttons made from the one list, plus Review; one primary button; no image; inline SVG arrows
  assert(tsx.includes('WORKFLOW_BOXES.map') && /<button[^>]*onClick=\{\(\) => onStep\(box\)\}/.test(tsx), 'every box is a <button> calling onStep with its box')
  assert(tsx.includes('onStep(WORKFLOW_REVIEW)') && tsx.includes('bs-workflow-map__box--next'), 'Review is a button of its own, styled as the next step')
  assert((tsx.match(/className="bs-btn bs-btn--primary bs-empty-action"/g) ?? []).length === 1, 'exactly one primary button')
  assert((tsx.match(/bs-empty-action--secondary/g) ?? []).length === 1 && tsx.includes('WORKFLOW_SECONDARY_LABEL') && tsx.includes('WORKFLOW_PRIMARY_LABEL'), 'one secondary button')
  assert(tsx.includes('onClick={onStartTutorial}') && tsx.includes('onClick={onImport}'), 'primary starts the tutorial, secondary imports')
  assert(!/<img|\.png|\.jpe?g|\.gif|url\(/.test(tsx + css), 'no image file or url for the diagram (inline SVG only)')
  assert(tsx.includes('<svg') && tsx.includes('aria-hidden="true"'), 'arrows are inline SVG and hidden from assistive tech (each box has its own name)')

  // css: tokens only, one stroke weight, no animation, stacks below the wrap width, focus ring, scrolls inside its box
  assert(!/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/.test(css), 'no raw colours: tokens only')
  assert(!/transition|animation|@keyframes|transform/.test(css), 'no animation and no transform')
  const spacing = [...css.matchAll(/^\s*(?:padding|margin|gap|row-gap|column-gap)[a-z-]*:\s*([^;]+);/gm)].map((m) => m[1])
  assert(spacing.length > 0 && spacing.every((v) => v.split(/\s+/).every((part) => part === '0' || part.startsWith('var(--bs-space-') || part === '6px' || part === '10px')), 'padding, margin and gap use the spacing tokens')
  const strokes = [...css.matchAll(/(?:stroke-width|border(?:-top)?)\s*:\s*([^;]+);/g)].map((m) => m[1])
  assert(strokes.length > 0 && strokes.every((v) => v.includes('var(--bs-workflow-stroke)') || v.includes('none') || v.includes('0')) && /--bs-workflow-stroke:\s*2px/.test(css), 'one stroke weight for the boxes and the arrows')
  assert(css.includes(`@container (max-width: ${WORKFLOW_WRAP_BELOW_PX - 1}px)`) && css.includes('flex-direction: column') && /\.bs-workflow-map__arrow--down\s*\{[^}]*display:\s*block/.test(css), `narrow: below ${WORKFLOW_WRAP_BELOW_PX}px of centre width the boxes stack with arrows pointing down`)
  assert(css.includes('container-type: inline-size'), 'the stack follows the centre width, not the window')
  assert(css.includes(':focus-visible') && css.includes('var(--bs-focus)'), 'a visible focus ring')
  assert(/\.bs-workflow-map \{[^}]*max-height:\s*100%[^}]*overflow:\s*auto/.test(css), 'the map scrolls inside its box; it never grows the layout')
  assert(/\.bs-workflow-map__box--next\s*\{[^}]*border-style:\s*dashed/.test(css), 'Review is a dashed outline (lighter)')

  // actions: every destination is handled; the zones it focuses already exist; nothing is written
  for (const d of [...WORKFLOW_BOXES, WORKFLOW_REVIEW].map((b) => b.destination) as WorkflowDestination[]) assert(actions.includes(`case '${d}':`), `an action for ${d}`)
  assert(actions.includes('satisfies never'), 'a destination without an action does not compile')
  assert(read('src/renderer/src/components/fileNav/ImportStrip.tsx').includes('data-tutorial="import-strip"'), 'the Import strip zone exists')
  assert(read('src/renderer/src/components/figures/FigureGridCanvas.tsx').includes('data-tutorial="export-figure"'), 'the Finish zone exists')
  assert(actions.includes("setActiveTab('uploadAndLabel')") && actions.includes("setActiveTab('myFigures')") && actions.includes("setActiveTab('gallery')") && actions.includes("focusZone('export-figure')"), 'Import and Label, My Figures, Gallery and Review (Finish) are opened')
  // Prompt 203 (WM-5): Review reads the figure list (a read-only IPC call); no box action writes anything
  assert(!/mutate|runMutation|writeSettings|filesystem\.(createFolder|rename|archive|move)/.test(actions), 'the box actions never write anything (Review only reads the figure list)')

  // Prompt 322 (WN-1): with no image presented (and no missing stored file) App shows the welcome page in the canvas, in a library and in a review package; no map, no plain message
  assert(/const welcomeInCanvas = !presentedCanvas && !storedMissingImage/.test(app_) && /\{welcomeInCanvas && <WelcomePage viewOnly=\{viewOnly\} actions=\{welcomeActions\} \/>\}/.test(app_), 'WN-1: the welcome page while no image is presented')
  assert(!/<WorkflowMap|emptyCanvasView\(|Select an image on the left or import one\./.test(app_), 'WN-1: App renders neither the workflow map nor the plain message any more')
  assert(app_.includes('onHelp={openTutorial}') && !/tutorial\.start\(/.test(read('src/renderer/src/components/welcome/WelcomePage.tsx')), 'the title bar `?` keeps the picker, and the welcome page\'s Start the tutorial asks first (no direct tutorial.start)')
}

try {
  modelChecks()
  sourceChecks()
  console.log('verify-workflow-map: all checks passed')
} catch (error) {
  console.error(error)
  process.exit(1)
}
