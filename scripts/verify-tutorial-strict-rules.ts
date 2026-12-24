// Prompt 204 (spec Rev 298 TU-17, TU-18, TU-20, TU-23) - the strict tutorial's pure rules, checked without Electron:
//   - TU-23: the card goes bottom right, then bottom left, top right, top left, the first that overlaps none of the boxes to avoid (padded 16 px); when none fits, the least overlap;
//   - TU-20: the arrow is drawn only when its line is at least 24 px and its end is not under the card;
//   - TU-17: the ladder panel opens beside the blot, to the right when it fits, away from lane 1;
//   - TU-20: every action step of every tour has a done rule (the step moves on by itself), an `expect` list (the presses it accepts) and no stale step;
//   - the tool list counter: opening the shape list is a done result of its own.
//   Prompt 210 (spec Rev 300 TU-29, TU-31, TU-32): the dotted arrow to a start ring ends 8 px outside the ring, aimed at its centre; to a box, 8 px outside the box;
//   the zoom pill is live but shaded; callout labels sit beside their targets, clear of the card, the targets and each other, inside the window; every callout
//   a tour declares has a label of at most 40 characters.
import { arrowToBox, arrowToCircle, arrowVisible, ARROW_GAP_PX, cardCornerFor, placeCalloutLabels, type Rect } from '../src/renderer/src/components/tutorial/tutorialCardPlacement'
import { boxesOverlap, ladderPanelSpot } from '../src/renderer/src/components/canvas/ladderPanelPlacement'
import { progressDone, type TutorialProgress } from '../src/shared/tutorialProgress'
import { TUTORIAL_ALWAYS_ALLOWED, TUTORIAL_CALLOUT_MAX_CHARS, TUTORIAL_FLOWS, TUTORIAL_EXPECT_RADIUS } from '../src/shared/tutorialSteps'

let failures = 0
function check(cond: boolean, label: string): void {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

const viewport = { width: 1280, height: 800 }
const card = { width: 320, height: 200 }

// TU-23: a control in the bottom right sends the card to the bottom left
const brControl = { left: 1000, top: 600, width: 260, height: 180 }
const cornerA = cardCornerFor(card, viewport, [brControl])
check(cornerA.corner === 'bl', 'TU-23: a control in the bottom right puts the card bottom left')
check(cornerA.left === 16 && cornerA.top === 800 - 200 - 16, 'TU-23: the bottom-left card is padded 16 px from the window edges')
// a control at the bottom left and nothing else: bottom right first
const blControl = { left: 16, top: 600, width: 260, height: 180 }
check(cardCornerFor(card, viewport, [blControl]).corner === 'br', 'TU-23: the first corner (bottom right) is used when nothing is in the way')
// a control covering the whole window: the least overlap is chosen (no corner is free)
const whole = { left: 0, top: 0, width: 1280, height: 800 }
const least = cardCornerFor(card, viewport, [whole])
check(['br', 'bl', 'tr', 'tl'].includes(least.corner), 'TU-23: with no free corner the card still gets a corner (least overlap)')
// a control that covers the bottom-right and the bottom-left: top right
const bottomRow = { left: 0, top: 560, width: 1280, height: 240 }
check(cardCornerFor(card, viewport, [bottomRow]).corner === 'tr', 'TU-23: a control across the bottom goes to the top right')

// TU-20: the arrow rule
const longArrow = { x1: 100, y1: 100, x2: 300, y2: 300 }
check(arrowVisible(longArrow, { left: 900, top: 600, width: 300, height: 180 }), 'TU-20: a long arrow whose end is away from the card is drawn')
check(!arrowVisible({ x1: 100, y1: 100, x2: 110, y2: 110 }, { left: 900, top: 600, width: 300, height: 180 }), 'TU-20: a line shorter than 24 px is not drawn')
check(!arrowVisible({ x1: 100, y1: 100, x2: 200, y2: 200 }, { left: 150, top: 150, width: 300, height: 300 }), 'TU-20: an arrow whose end is under the card is not drawn')

// TU-17 AMENDED (Prompt 212, spec Rev 300): the ladder panel opens LEFT of the image and never over its box; it narrows to 280 px, then opens below
const roomy = ladderPanelSpot({ image: { left: 500, top: 80, width: 600, height: 500 }, window: { width: 1280, height: 800 }, panel: { width: 360, height: 300 } })
check(roomy.side === 'left' && roomy.width === 360 && roomy.x + 360 <= 500 - 12, 'TU-17: with room, the panel opens left of the image at its full width')
const narrow = ladderPanelSpot({ image: { left: 306, top: 176, width: 739, height: 493 }, window: { width: 1280, height: 800 }, panel: { width: 360, height: 670 } })
check(narrow.side === 'left' && narrow.width >= 280 && narrow.width < 360 && narrow.x >= 8 && narrow.x + narrow.width <= 306 - 12, `TU-17: at 1280 x 800 (image at 306 px) the list narrows and stays left of the image (${JSON.stringify(narrow)})`)
check(!boxesOverlap({ left: narrow.x, top: narrow.y, width: narrow.width, height: 670 }, { left: 306, top: 176, width: 739, height: 493 }), 'TU-17: the narrowed panel does not overlap the image box')
const none = ladderPanelSpot({ image: { left: 200, top: 100, width: 700, height: 400 }, window: { width: 1100, height: 750 }, panel: { width: 360, height: 300 } })
check(none.side === 'below' && none.y >= 100 + 400 && none.maxHeight !== null && none.y + none.maxHeight <= 750, `TU-17: with under 280 px left of the image, the panel opens below it, its height limited to the room there (${JSON.stringify(none)})`)

// TU-20: the progress rules
const from: TutorialProgress = {
  importedNames: [],
  cropCount: 0,
  proteinName: '',
  filledCells: 0,
  saves: 0,
  toolLists: 0
} as unknown as TutorialProgress
const to = { ...from, toolLists: 1 } as TutorialProgress
check(progressDone({ kind: 'toolList' }, from, to), 'TU-20: opening the shape list is a done result (the toolList counter moves)')
check(!progressDone({ kind: 'toolList' }, from, from), 'TU-20: no shape list opened is not done')

// TU-18 / TU-20: every action step of every tour is strict: a done rule, and the presses it accepts (`expect`), with a radius
for (const flow of TUTORIAL_FLOWS) {
  flow.steps.forEach((s, i) => {
    const label = `${flow.id} step ${i + 1} (${s.id})`
    if (s.cardOnly) {
      check(s.expect === undefined && s.done === undefined, `TU-20: ${label} is card-only: no presses, no done rule`)
      return
    }
    // Prompt 211 (TU-33): the basics' last step (`Finish`) has callouts and ends the tour with `›`; a done rule would end it as soon as the menu opened
    const endsByHand = s.callouts !== undefined && s.callouts.length > 0 && i === flow.steps.length - 1
    check(s.done !== undefined || endsByHand, `TU-20: ${label} moves on by itself (it has a done rule), or is a last callouts step ended with the next button`)
    check(Array.isArray(s.expect) && s.expect.length > 0, `TU-18: ${label} accepts only its expected presses (an expect list)`)
  })
}
check(TUTORIAL_EXPECT_RADIUS === 24, 'TU-18: an expected press counts within 24 px (DEFAULT)')

// ---------- Prompt 210 ----------
// TU-29: the arrow to a start ring (centre 700,300, radius 24) from a card at the bottom left: aimed at the centre, its head 8 px outside the ring's edge
const cardBox: Rect = { left: 16, top: 584, width: 340, height: 200 }
const toRing = arrowToCircle(cardBox, { x: 700, y: 300 }, 24)
check(toRing !== null && Math.abs(Math.hypot(toRing.x2 - 700, toRing.y2 - 300) - (24 + ARROW_GAP_PX)) < 1e-6, `TU-29: the head stops ${ARROW_GAP_PX} px outside the ring (${toRing ? Math.hypot(toRing.x2 - 700, toRing.y2 - 300).toFixed(2) : 'none'})`)
if (toRing) {
  const cross = (toRing.x2 - toRing.x1) * (300 - toRing.y1) - (toRing.y2 - toRing.y1) * (700 - toRing.x1)
  check(Math.abs(cross) < 1e-6, 'TU-29: the arrow is aimed at the centre of the ring (the centre is on its line)')
  check(toRing.y1 === cardBox.top && toRing.x1 >= cardBox.left && toRing.x1 <= cardBox.left + cardBox.width, 'TU-29: the arrow starts on the edge of the card nearest the ring')
  check(arrowVisible(toRing, cardBox), 'TU-20: that arrow has a visible line')
}
check(arrowToCircle(cardBox, { x: 100, y: 650 }, 24) === null, 'TU-29: no arrow to a ring under the card')
check(arrowToCircle({ left: 0, top: 0, width: 100, height: 100 }, { x: 120, y: 50 }, 24) === null, 'TU-20: no arrow when the ring is closer than its gap (no head without a line)')
const toBox = arrowToBox(cardBox, { left: 600, top: 100, width: 200, height: 100 })
check(toBox !== null && toBox.y2 === 100 + 100 + ARROW_GAP_PX && toBox.x2 >= 600 - ARROW_GAP_PX && toBox.x2 <= 800 + ARROW_GAP_PX, `TU-29: the arrow to a control stops ${ARROW_GAP_PX} px outside its box (${JSON.stringify(toBox)})`)
// TU-31: the zoom pill stays live (Fit in a small window) and is shaded (the real-app test reads the dim); it is the one always-live zone
check(TUTORIAL_ALWAYS_ALLOWED.length === 1 && TUTORIAL_ALWAYS_ALLOWED[0] === 'view-controls', 'TU-31: the fit / zoom pill (`view-controls`) is the one always-live zone (shaded, not a hole)')
// TU-32: three callouts in a row near the top left; the labels sit beside their targets, inside the window, clear of the card, the targets and each other
const targets: Rect[] = [
  { left: 10, top: 80, width: 200, height: 30 },
  { left: 10, top: 120, width: 200, height: 30 },
  { left: 10, top: 160, width: 200, height: 30 },
  { left: 1180, top: 400, width: 90, height: 30 }
]
const sizes = targets.map(() => ({ width: 150, height: 22 }))
const labelCard: Rect = { left: 924, top: 584, width: 340, height: 200 }
const labels = placeCalloutLabels(targets, sizes, labelCard, viewport)
const overlap = (a: Rect, b: Rect): boolean => a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height
check(labels.length === 4, 'TU-32: one label per callout')
check(labels.every((l) => l.left >= 0 && l.top >= 0 && l.left + l.width <= viewport.width && l.top + l.height <= viewport.height), 'TU-32: every label is inside the window')
check(labels.every((l) => !overlap(l, labelCard)), 'TU-32: no label is under the card')
check(labels.every((l) => targets.every((t) => !overlap(l, t))), 'TU-32: no label covers a target')
check(labels.every((l, i) => labels.every((m, j) => i === j || !overlap(l, m))), 'TU-32: no two labels overlap')
check(labels.every((l, i) => Math.min(Math.abs(l.left - (targets[i].left + targets[i].width)), Math.abs(l.left + l.width - targets[i].left), Math.abs(l.top - (targets[i].top + targets[i].height)), Math.abs(l.top + l.height - targets[i].top)) <= 8.5), 'TU-32: each label is beside its own target (8 px gap)')
check(labels[3].left + labels[3].width <= targets[3].left, 'TU-32: a target at the right edge gets its label on its left (inside the window)')
for (const flow of TUTORIAL_FLOWS) for (const st of flow.steps) for (const c of st.callouts ?? []) check(c.label.length > 0 && c.label.length <= TUTORIAL_CALLOUT_MAX_CHARS, `TU-32: ${flow.id}/${st.id}: the callout "${c.label}" is at most ${TUTORIAL_CALLOUT_MAX_CHARS} characters`)

console.log(failures === 0 ? 'verify-tutorial-strict-rules: all checks passed' : `verify-tutorial-strict-rules: ${failures} FAILED`)
if (failures > 0) process.exit(1)
