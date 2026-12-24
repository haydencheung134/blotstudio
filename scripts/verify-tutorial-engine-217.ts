// Prompt 217 (spec Rev 301 TU-39..TU-47) - the tutorial engine's pure parts, run for real (plain Node, no Electron):
//   - TU-45: the UI-only demo actions: `openMenu` is one menu segment that stays open to the demo's end; `contextMenu` is a move, a RIGHT press and release and the
//     menu of that place (open to the end); `hoverRow` is a move and a rest with the row's hover look; points after a menu opened are not checked before a play
//     (the menu's items do not exist yet), the context menu's own place is;
//   - TU-47: `apply` is a checkpoint segment; demoIsShowcase / demoAppliesBy; every canonical kind is a showcase state;
//   - TU-39: The basics' Finish step accepts a press on `Finish` (the main part, which opens the list) and its demo presses there; Reviewing's package demo opens the list
//     and moves to `Create review package`; Files and folders' source demo right-clicks the crop card;
//   - TU-40: callout labels are placed CALLOUT_LABEL_GAP_PX from their targets (room for the arrow from the label).
//   npm run verify -- --only tutorial-engine-217
import { placeCalloutLabels, CALLOUT_LABEL_GAP_PX, LABEL_GAP_PX } from '../src/renderer/src/components/tutorial/tutorialCardPlacement'
import {
  demoAppliesBy,
  demoDurationMs,
  demoIsShowcase,
  demoPoints,
  demoSegments,
  demoStateAt,
  DEMO_APPLY_MS,
  DEMO_MENU_OPEN_MS,
  DEMO_RIGHT_PRESS,
  type DemoAction,
  type DemoPoint
} from '../src/shared/tutorialDemo'
import { TUTORIAL_CANONICALS, TUTORIAL_FLOWS } from '../src/shared/tutorialSteps'

let count = 0
function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    console.error(`FAIL ${message}`)
    process.exit(1)
  }
  count++
}

const p = (zone: string, selector?: string): DemoPoint => ({ zone, selector })
const resolve = (point: DemoPoint): { x: number; y: number } => ({ x: point.zone.length * 10, y: (point.selector ?? '').length })
const origin = { x: 0, y: 0 }

function menuChecks(): void {
  const menu: DemoAction[] = [{ do: 'move', to: p('export-figure', '.arrow') }, { do: 'click' }, { do: 'openMenu', menu: 'finish' }, { do: 'move', to: p('create-package') }, { do: 'click' }]
  const segs = demoSegments(menu)
  const m = segs.find((s) => s.kind === 'menu')
  assert(m && m.end - m.start === DEMO_MENU_OPEN_MS, 'openMenu is one menu segment of DEMO_MENU_OPEN_MS')
  const end = demoDurationMs(segs)
  assert(demoStateAt(segs, m.start - 1, origin, resolve, 12).menu == null, 'before openMenu no menu is open')
  assert(demoStateAt(segs, m.end + 1, origin, resolve, 12).menu === 'finish' && demoStateAt(segs, end - 1, origin, resolve, 12).menu === 'finish', 'after openMenu the Finish list stays open to the demo\'s end')
  assert(demoPoints(menu).map((x) => x.zone).join(',') === 'export-figure', 'a point after the menu opened (its item) is not checked before a play')

  const ctx: DemoAction[] = [{ do: 'contextMenu', at: p('crop-browser', '.card') }, { do: 'move', to: p('document', '.bs-context-menu-item') }, { do: 'click' }]
  const cs = demoSegments(ctx)
  assert(cs.slice(0, 4).map((s) => s.kind).join(',') === 'move,press,release,context', 'contextMenu is a move, a press, a release and the menu')
  const press = cs[1]
  assert(press.kind === 'press' && press.key === DEMO_RIGHT_PRESS, `its press is a right press (key cap ${DEMO_RIGHT_PRESS})`)
  const c = cs[3]
  assert(demoStateAt(cs, c.end + 1, origin, resolve, 12).contextAt?.zone === 'crop-browser' && demoStateAt(cs, demoDurationMs(cs) - 1, origin, resolve, 12).contextAt?.zone === 'crop-browser', 'the right-click menu stays open to the demo\'s end')
  assert(demoPoints(ctx).map((x) => x.zone).join(',') === 'crop-browser', 'the context menu\'s place is checked, its item is not')

  const hov: DemoAction[] = [{ do: 'hoverRow', row: p('picker', '.row'), ms: 400 }]
  const hs = demoSegments(hov)
  assert(hs.map((s) => s.kind).join(',') === 'move,hoverRow', 'hoverRow is a move and a rest on the row')
  assert(demoStateAt(hs, hs[1].start + 1, origin, resolve, 12).hoverRow?.selector === '.row', 'the row has its hover look while the cursor rests')
}

function showcaseChecks(): void {
  const demo: DemoAction[] = [{ do: 'pause', ms: 400 }, { do: 'apply', state: 'basicsCrop' }, { do: 'pause', ms: 1200 }]
  const segs = demoSegments(demo)
  const a = segs[1]
  assert(a.kind === 'apply' && a.end - a.start === DEMO_APPLY_MS && a.state === 'basicsCrop', 'apply is one checkpoint segment of DEMO_APPLY_MS')
  assert(demoIsShowcase(demo) && !demoIsShowcase([{ do: 'click' }]) && !demoIsShowcase(undefined), 'a showcase demo is one that applies a state')
  assert(demoAppliesBy(segs, a.start - 1).length === 0 && demoAppliesBy(segs, a.start).length === 1 && demoAppliesBy(segs, 99999)[0].state === 'basicsCrop', 'the checkpoint is passed at its start')
  assert(TUTORIAL_CANONICALS.length === 18 && new Set(TUTORIAL_CANONICALS).size === 18, 'eighteen canonical kinds (Prompt 226 quantTwo; the showcase states; Prompt 218 added basicsEntry; Prompt 220 quantInvert, ladderFigure, ladderFigureHandle)')
  const used = new Set(TUTORIAL_FLOWS.flatMap((f) => f.steps.map((s) => s.canonical)).filter((k) => k !== undefined))
  assert([...used].every((k) => TUTORIAL_CANONICALS.includes(k)), 'every step\'s canonical is a showcase state')
}

function stepChecks(): void {
  const step = (flow: string, id: string) => TUTORIAL_FLOWS.find((f) => f.id === flow)?.steps.find((s) => s.id === id)
  const fin = step('basics', 'export')
  assert(fin?.expect?.[0]?.selector === '.bs-figure-grid-finish-main' && fin.expect[0].opens === 'finish', 'The basics\' Finish step accepts a press on Finish (main) that opens the list')
  assert(fin.expect.some((e) => e.selector === '.bs-figure-grid-finish-arrow'), '... and a press on ▾ still counts')
  assert(fin.demo?.[0]?.do === 'move' && fin.demo[0].to.selector === '.bs-figure-grid-finish-main' && fin.demo.some((x) => x.do === 'openMenu'), 'its demo presses Finish and opens the list')
  const pkg = step('reviewing', 'package')
  assert(pkg?.demo?.some((x) => x.do === 'openMenu') && pkg.demo.some((x) => x.do === 'move' && x.to.zone === 'create-package'), 'Reviewing\'s package demo opens Finish ▾ and moves to Create review package')
  const src = step('files', 'sourceCrop') // Prompt 219 (TU-50): the old `source` step is now three; the crop card is the last
  assert(src?.demo?.[0]?.do === 'contextMenu', 'Files and folders\' source demo right-clicks the crop card')
}

function calloutChecks(): void {
  const target = { left: 400, top: 300, width: 40, height: 20 }
  const size = { width: 120, height: 24 }
  const view = { width: 1280, height: 800 }
  const near = placeCalloutLabels([target], [size], null, view)[0]
  const far = placeCalloutLabels([target], [size], null, view, CALLOUT_LABEL_GAP_PX)[0]
  const gap = (r: { left: number; top: number; width: number; height: number }): number =>
    Math.max(target.left - (r.left + r.width), r.left - (target.left + target.width), target.top - (r.top + r.height), r.top - (target.top + target.height))
  assert(Math.abs(gap(near) - LABEL_GAP_PX) < 0.5, `the default gap is ${LABEL_GAP_PX} px (${gap(near)})`)
  assert(Math.abs(gap(far) - CALLOUT_LABEL_GAP_PX) < 0.5, `a callout label is ${CALLOUT_LABEL_GAP_PX} px from its target, room for its arrow (${gap(far)})`)
}

menuChecks()
showcaseChecks()
stepChecks()
calloutChecks()
console.log(`verify-tutorial-engine-217: all ${count} checks passed`)
