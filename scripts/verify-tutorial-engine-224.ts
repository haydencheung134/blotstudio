// Prompt 224 (spec Rev 302 TU-55..TU-59, TU-68) - the tutorial engine's round-4 rules over every step of every tour, run for real (plain Node, no Electron):
//   - TU-55: a step's text has at most TUTORIAL_WORD_LIMIT (25) words. Until Prompt 228 sets TUTORIAL_WORD_LIMIT_STRICT, the steps over it are listed as WARNINGS;
//   - TU-57: every action step has a press point (its start circle); every name the text puts in backticks is listed in the step's `shows` (the card's own `‹ › Next Hide`
//     aside), and every `shows` entry names a backticked name of the text;
//   - TU-68: every step has `expect`, or is card-only (it refuses every press outside the card), or declares `freePresses` with a reason;
//   - TU-56: a multi-press step's press points come in the demo's order (The basics' import: the file row, then `Import`);
//   - TU-59: the demo starts 500 ms after its control is found; the next step starts 600 ms after done.
//   npm run verify -- --only tutorial-engine-224
import { DEMO_START_DELAY_MS } from '../src/shared/tutorialDemo'
import { TUTORIAL_DONE_HOLD_MS } from '../src/shared/tutorialProgress'
import { tutorialPressPoints } from '../src/shared/tutorialMarks'
import {
  TUTORIAL_CARD_NAMES,
  TUTORIAL_FLOWS,
  TUTORIAL_HINT_CARD,
  TUTORIAL_IMPORT_FILE,
  TUTORIAL_WORD_LIMIT,
  TUTORIAL_WORD_LIMIT_STRICT,
  TUTORIAL_WORD_LIMIT_STRICT_TOURS,
  tutorialStepHasAction,
  tutorialTextNames,
  tutorialWordCount
} from '../src/shared/tutorialSteps'

let failures = 0
let count = 0
function check(cond: boolean, label: string): void {
  count++
  if (!cond) {
    failures++
    console.log(`FAIL ${label}`)
  }
}

// the word count itself
check(tutorialWordCount('Click `Quantify` in the toolbar.') === 5, 'a backticked name counts as its words')
check(tutorialWordCount('`‹` and `›` move (or Alt+1).') === 4, 'a word is a run with a letter or digit (‹ › alone are not words)')
check(TUTORIAL_WORD_LIMIT === 25, 'TU-55: the word limit is 25 (DEFAULT)')

const over: string[] = []
const overStrict: string[] = []
for (const flow of TUTORIAL_FLOWS) {
  for (const [i, step] of flow.steps.entries()) {
    const at = `${flow.id} step ${i + 1} (${step.id})`
    const words = tutorialWordCount(step.text)
    if (words > TUTORIAL_WORD_LIMIT) (TUTORIAL_WORD_LIMIT_STRICT_TOURS.includes(flow.id) ? overStrict : over).push(`${at}: ${words} words`)
    // TU-68: the step's input is decided by its expected presses, or it takes none (card-only), or it names its free presses and why
    const free = step.freePresses
    check(step.expect !== undefined || step.cardOnly === true || (free !== undefined && free.zones.length > 0 && free.reason.trim().length > 10), `${at}: TU-68: the step has \`expect\`, is card-only or declares \`freePresses\` with a reason`)
    if (free) check(step.cardOnly === true, `${at}: TU-68: \`freePresses\` is only on a card-only step`)
    // TU-57: every action step has a start circle
    if (tutorialStepHasAction(step)) {
      const points = tutorialPressPoints(step, step.expect, step.demo)
      check(points.length > 0, `${at}: TU-57: the action step has a press point (its start circle)`)
    }
    // TU-57: every backticked name has a `shows` entry, and every entry names one
    const names = tutorialTextNames(step.text).filter((n) => !TUTORIAL_CARD_NAMES.includes(n))
    const shows = step.shows ?? []
    const missing = names.filter((n) => !shows.some((s) => s.name === n))
    check(missing.length === 0, `${at}: TU-57: every name the text shows is listed in \`shows\` (missing: ${missing.join(', ') || 'none'})`)
    const stray = shows.filter((s) => !names.includes(s.name)).map((s) => s.name)
    check(stray.length === 0, `${at}: TU-57: every \`shows\` entry is named in the text (not named: ${stray.join(', ') || 'none'})`)
  }
}
// Prompt 225 (TU-63, TU-64): The basics and Drawing regions are strict now
check(overStrict.length === 0, `TU-55: every step of ${TUTORIAL_WORD_LIMIT_STRICT_TOURS.join(' and ')} has at most ${TUTORIAL_WORD_LIMIT} words (over: ${overStrict.join('; ')})`)
if (TUTORIAL_WORD_LIMIT_STRICT) check(over.length === 0, `TU-55: every step has at most ${TUTORIAL_WORD_LIMIT} words (over: ${over.join('; ')})`)
else for (const line of over) console.log(`WARNING TU-55 (not strict until Prompt 228): ${line}`)

// TU-56: the press points follow the demo's order
const basics = TUTORIAL_FLOWS.find((f) => f.id === 'basics')!
const importStep = basics.steps.find((s) => s.id === 'import')!
const pts = tutorialPressPoints(importStep, importStep.expect, importStep.demo)
check(pts.length === 2 && (pts[0].point.selector ?? '').includes(TUTORIAL_IMPORT_FILE) && (pts[1].point.selector ?? '').includes('bs-filenav-btn--primary'), 'TU-56: The basics import: 1 = the file row, 2 = `Import`')
const crop = basics.steps.find((s) => s.id === 'crop')!
const cropPts = tutorialPressPoints(crop, crop.expect, crop.demo)
check(cropPts.length >= 3 && cropPts.slice(0, 3).every((p) => p.point.zone === 'image-canvas') && cropPts[1].point.y !== cropPts[0].point.y, 'TU-56 / TU-63: The basics crop: 1 = the press (start), 2 = the release, 3 = the click that sets the width')
// TU-63: the figure step: a start circle (1) on the crop card and an end circle (2) on the merged middle cell
const figureStep = basics.steps.find((s) => s.id === 'figure')!
const figurePts = tutorialPressPoints(figureStep, figureStep.expect, figureStep.demo)
check(figurePts.length >= 2 && figurePts[0].point.zone === 'crop-browser' && figurePts[1].point.zone === 'merged-cell', 'TU-63: The basics figure: 1 = the crop card, 2 = the merged middle cell')
// a hover-only demo (Drawing regions' shapes) still gets a start circle on its control
const shapes = TUTORIAL_FLOWS.find((f) => f.id === 'drawing')!.steps.find((s) => s.id === 'shapes')!
check(tutorialPressPoints(shapes, shapes.expect, shapes.demo)[0]?.point.zone === 'crop-tool', 'TU-57: a hover demo gets its start circle on `Crop`')
check(tutorialPressPoints(basics.steps[0], basics.steps[0].expect, basics.steps[0].demo).length === 0, 'a card-only step has no press circle')

// TU-59 and the card-only hint
check(DEMO_START_DELAY_MS === 500, 'TU-59: the demo starts 500 ms after its control is found')
check(TUTORIAL_DONE_HOLD_MS === 600, 'TU-59: the next step starts 600 ms after done')
check(TUTORIAL_HINT_CARD === 'Nothing to press here: use Next', 'TU-68: the card-only hint')

const steps = TUTORIAL_FLOWS.reduce((n, f) => n + f.steps.length, 0)
console.log(`verify-tutorial-engine-224: ${count} checks over ${steps} steps of ${TUTORIAL_FLOWS.length} tours; ${over.length} step(s) over ${TUTORIAL_WORD_LIMIT} words (${TUTORIAL_WORD_LIMIT_STRICT ? 'strict' : 'warnings'})`)
if (failures > 0) {
  console.log(`${failures} FAIL`)
  process.exit(1)
}
console.log('PASS')
