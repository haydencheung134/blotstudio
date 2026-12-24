// Prompt 224 (spec Rev 302 TU-56, TU-57) - the press points of a tutorial step, in the order the user makes them (pure, so the node test reads the same list the card
// draws). Moved here from TutorialOverlay (Prompt 217, TU-39), with two changes: the demo's presses come first, in the demo's order, so the numbers of a multi-press step
// (1, 2, 3) follow what the user does; and an action step whose demo and expected presses name no point (a hover demo, a key-only step) gets one on its first expected
// control, so EVERY action step shows a start circle.
// Prompt 227 (spec Rev 302 TU-67, P-6): each point keeps its NUMBER in the step's whole list (`n`), and a point whose expected press is not live now is `hidden`: one already
// made (an ordered press that was accepted, a `beforeFill` press once the fill is written) and one not yet live (an `afterFill` press before the fill). So the ladder's placed
// marks lose their circles, and `Done` shows its own number 3 once the fill is written. `circle` = an expected press the user asked to see as a CIRCLE even on a row of text
// (the ladder row, TU-67): it is never turned into a ring round the row.
import { demoGuide, type DemoAction, type DemoPoint } from './tutorialDemo'
import { TUTORIAL_EXPECT_RADIUS, type TutorialExpect, type TutorialStep } from './tutorialSteps'

export interface TutorialPressPoint {
  point: DemoPoint
  r: number
  start: boolean // the press that starts a drag (the TU-18 start ring)
  n: number // Prompt 227: its number in the step's whole list (1, 2, 3 ...)
  hidden: boolean // Prompt 227: its press is made already, or not live yet (it draws nothing)
  circle: boolean // Prompt 227: a circle even over text
}

// the live state of a step's ordered and filled presses (TutorialOverlay: `ordered` accepted presses, the fill written)
export interface TutorialPressState {
  filled: boolean
  ordered: number
}

const samePoint = (a: DemoPoint, b: DemoPoint): boolean => JSON.stringify(a) === JSON.stringify(b)
// the expected press a point belongs to: the entry whose `at` is the point, or (an entry with no `at`) whose zone and element the point names
function entryOf(point: DemoPoint, expect: readonly TutorialExpect[]): TutorialExpect | undefined {
  return (
    expect.find((e) => e.at !== undefined && samePoint(e.at, point)) ??
    expect.find((e) => e.at === undefined && point.x === undefined && point.y === undefined && (e.zone ?? 'document') === point.zone && e.selector === point.selector)
  )
}
function hiddenNow(e: TutorialExpect | undefined, state: TutorialPressState | undefined): boolean {
  if (!e || !state) return false
  if (e.beforeFill === true && state.filled) return true
  if (e.afterFill === true && !state.filled) return true
  return e.order !== undefined && e.order < state.ordered
}

export function tutorialPressPoints(step: TutorialStep, expect: readonly TutorialExpect[] | undefined, demo: readonly DemoAction[] | undefined, state?: TutorialPressState): TutorialPressPoint[] {
  if (step.cardOnly === true) return []
  const all = expect ?? []
  const raw: Array<{ point: DemoPoint; r: number; start: boolean }> = []
  const guide = demo ? demoGuide(demo) : null
  for (const p of guide?.presses ?? []) raw.push({ point: p, r: TUTORIAL_EXPECT_RADIUS, start: false })
  for (const e of all) if (e.at && e.quiet !== true) raw.push({ point: e.at, r: e.radius ?? TUTORIAL_EXPECT_RADIUS, start: e.drag === true })
  if (guide && guide.presses.length === 0 && (demo ?? []).some((a) => a.do === 'type')) {
    const own = all.find((e) => e.zone === step.target && e.at === undefined)
    if (own && own.zone) raw.push({ point: { zone: own.zone, selector: own.selector }, r: TUTORIAL_EXPECT_RADIUS, start: false })
  }
  if (raw.length === 0) {
    const first = all.find((e) => e.zone !== undefined || e.selector !== undefined)
    if (first) raw.push({ point: { zone: first.zone ?? 'document', selector: first.selector }, r: TUTORIAL_EXPECT_RADIUS, start: false })
  }
  // one point per place named (a demo press and the expected press at the same point are one circle; a drag start keeps its start ring)
  const out: TutorialPressPoint[] = []
  for (const p of raw) {
    const had = out.find((o) => samePoint(o.point, p.point))
    if (had) {
      if (p.start) had.start = true
      continue
    }
    const e = entryOf(p.point, all)
    out.push({ ...p, n: out.length + 1, hidden: hiddenNow(e, state), circle: e?.circle === true })
  }
  return out
}
