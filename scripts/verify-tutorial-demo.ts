// Prompt 199 (spec Rev 297 TU-11) - the tutorial's demonstration cursor, its pure model, run for real (plain Node, no Electron):
//   - every basics step with a demo: the actions are well formed, the whole demo is at most DEMO_MAX_MS, the crop drag covers blot B's band (0.3 of the height,
//     band half-width 0.0125; see src/main/tutorial/sampleLibrary.ts SAMPLE_IMPORTED[1]);
//   - the timeline: a click is press then release; a move eases (0 to 1, 700 ms); a press shrinks the cursor to 90 % with a closing ring; a release grows the ring;
//     a drag's trail follows its path; typed text is a caption, Tab / Enter a key cap; a demo ends (null) after its duration;
//   - a point that cannot be resolved is reported (the demo then skips silently); the reduced-motion version shows each press point in turn, static ring;
//   - the stop rule: the real pointer moved more than 4 px, a press or a key stops it; a move of 4 px or less does not.
//   Prompt 205 (TU-21): a drag is ONE held press (pressed and ring closed at every sample of the drag); a demo that starts with a press or drag starts at its point
//     (no travel, fades in); a shape drag draws its shape (thick line, rectangle, 2-Line Area width, handle edit), holds 1 s after its commit and fades 300 ms;
//     a picker's list opens while a demo rests on it (hover) and closes when the demo picks a row; the reduced-motion version ends on the finished shape.
//   Prompt 210 (spec Rev 300 TU-24, TU-26, TU-28): every timed part is x DEMO_SPEED (1.25) of its base (the timings below are written as base x S); a run is
//     three plays 700 ms apart, starting 1000 ms after the control is found; a pointer move never stops a demo, a press or a non-modifier key does; the guide
//     (dotted paths and press points) of every drag demo, the 2-Line Area in two parts.
//   npm run verify -- --only tutorial-demo
import { sampleBandHalfHeight, sampleLaneCentre, samplePoint, sampleRowSpan, sampleRowY, SAMPLE_ROWS_B, SAMPLE_SPARE } from '../src/shared/tutorialSample'
import {
  cursorAt,
  demoDurationMs,
  demoMissingPoint,
  demoSegments,
  demoStateAt,
  demoStopsOn,
  DEMO_BASE_MS,
  DEMO_MAX_MS,
  DEMO_PLAYS,
  DEMO_PRESS_SCALE,
  DEMO_REDUCED_FINAL_MS,
  DEMO_REDUCED_HOLD_MS,
  DEMO_REST_MS,
  DEMO_SPEED,
  DEMO_START_DELAY_MS,
  demoGuide,
  demoHasDrag,
  demoRunAt,
  demoRunTotalMs,
  DEMO_SHAPE_FADE_MS,
  DEMO_SHAPE_HOLD_MS,
  DEMO_SHAPE_TAIL_MS,
  easeInOut,
  pressPoints,
  reducedFinalFrame,
  reducedFrameAt,
  reducedHoldAt,
  reducedHoldFrames,
  reducedHoldTotalMs,
  type DemoAction,
  type DemoPoint,
  type Pt
} from '../src/shared/tutorialDemo'
import { TUTORIAL_FLOWS } from '../src/shared/tutorialSteps'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const near = (a: number, b: number, eps = 0.5): boolean => Math.abs(a - b) <= eps
const S = DEMO_SPEED // Prompt 210 (TU-24): 25 % slower

// a fake layout: a point named by its zone; `box:x` resolves to (x, 0); anything else is missing
const resolve = (p: DemoPoint): Pt | null => {
  if (p.zone.startsWith('box')) return { x: Number(p.zone.slice(3)), y: 0 }
  if (p.zone === 'missing') return null
  return { x: 0, y: 0 }
}

function basicsDemoChecks(): number {
  let count = 0
  for (const flow of TUTORIAL_FLOWS) {
    for (const step of flow.steps) {
      if (!step.demo) continue
      const segments = demoSegments(step.demo)
      const total = demoDurationMs(segments)
      assert(step.demo.length > 0 && total > 0, `${flow.id}/${step.id}: a demo has actions`)
      assert(total <= DEMO_MAX_MS, `${flow.id}/${step.id}: the demo is at most ${DEMO_MAX_MS} ms (it is ${total})`)
      for (const action of step.demo) {
        assert(['move', 'press', 'release', 'click', 'drag', 'hover', 'pick', 'type', 'suggest', 'pause', 'openMenu', 'contextMenu', 'hoverRow', 'apply', 'scroll'].includes(action.do), `${flow.id}/${step.id}: a known action`) // Prompt 219 (TU-50): + scroll (the files tour's sort demo)
        // Prompt 205: a demo drag is one press; a press before a drag is a second press (the adjust and turn demos must not have one)
        if (action.do === 'drag') assert(!(step.demo.indexOf(action) > 0 && step.demo[step.demo.indexOf(action) - 1].do === 'press'), `${flow.id}/${step.id}: no press before a drag`)
      }
      count++
    }
  }
  const basics = TUTORIAL_FLOWS.find((f) => f.id === 'basics')
  assert(basics !== undefined, 'the basics tour exists')
  const demoOf = (id: string): readonly DemoAction[] => basics!.steps.find((s) => s.id === id)?.demo ?? []
  for (const id of ['import', 'crop', 'label', 'figure', 'export']) assert(demoOf(id).length > 0, `basics/${id} has a demo`)
  // Prompt 200: every step of the reviewing and ladder tours has a demo, except a card-only step (Prompt 212, TU-35: the ladder's last step is a card with callouts)
  for (const flow of TUTORIAL_FLOWS.filter((f) => f.id === 'reviewing' || f.id === 'ladder')) {
    for (const step of flow.steps) assert((step.demo?.length ?? 0) > 0 || step.target === '' || step.cardOnly === true, `${flow.id}/${step.id} has a demo`) // Prompt 220 (TU-52): the crop card lost its callouts, so a card-only step needs neither
  }
  const crop = demoOf('crop').find((a) => a.do === 'drag')
  assert(crop !== undefined && crop.do === 'drag', 'the crop demo drags')
  if (crop && crop.do === 'drag') {
    // Prompt 225 (TU-63): the demo draws a 2-Line Area: PRESS at dot 1, drag and RELEASE at dot 2 (a line through the band centres of the first row of blot B, tilted and smiling), then
    // move to dot 3 (beside dot 2: the width) and click
    const cropSteps = demoOf('crop')
    const afterDrag = cropSteps[cropSteps.findIndex((a) => a.do === 'drag') + 1]
    assert(afterDrag !== undefined && afterDrag.do === 'move' && cropSteps[cropSteps.findIndex((a) => a.do === 'drag') + 2]?.do === 'click', 'the crop demo moves to the width point and clicks after its drag (2-Line Area)')
    assert(crop.shape === 'twoLineRect' && crop.endMark === true, 'the crop demo draws a 2-Line Area and numbers its release')
    const row = SAMPLE_ROWS_B[0]
    const blot = (v: number | undefined): number => ((v ?? 0.5) - 0.25) / 0.5 // the picture fraction -> the blot fraction
    const x0 = blot(crop.from.x)
    const x1 = blot(crop.to.x)
    const y0 = blot(crop.from.y)
    const y1 = blot(crop.to.y)
    for (let lane = 0; lane < 8; lane++) {
      const x = sampleLaneCentre(lane)
      const yLine = y0 + ((x - x0) / (x1 - x0)) * (y1 - y0)
      assert(Math.abs(yLine - sampleRowY(row, x)) <= sampleBandHalfHeight(row), `the crop line runs through the band of lane ${lane + 1} (line ${yLine.toFixed(3)}, band centre ${sampleRowY(row, x).toFixed(3)})`)
    }
    const widthY = afterDrag !== undefined && afterDrag.do === 'move' && 'y' in afterDrag.to ? blot(afterDrag.to.y) : 0.5
    assert(widthY > y1, 'dot 3 (the width click) lies below dot 2')
    const span = sampleRowSpan()
    const left = Math.min(crop.from.x ?? 0.5, crop.to.x ?? 0.5)
    const right = Math.max(crop.from.x ?? 0.5, crop.to.x ?? 0.5)
    assert(left <= samplePoint(span.from - SAMPLE_SPARE) + 0.004 && right >= samplePoint(span.to + SAMPLE_SPARE) - 0.004, `the crop drag spans every lane's band, ends included, with 2 % to spare (${left}..${right})`)
  }
  count += 3
  return count
}

function timelineChecks(): number {
  let count = 0
  const origin = { x: 0, y: 0 }
  // a click: press 0-150 ms, release 150-400 ms (base; x S since Prompt 210)
  const click = demoSegments([{ do: 'click' }])
  assert(click.length === 2 && click[0].kind === 'press' && click[1].kind === 'release', 'a click is a press then a release')
  assert(demoDurationMs(click) === 400 * S, 'a click lasts 400 ms x 1.25')
  const pressStart = cursorAt(click, 0, origin, resolve)
  assert(pressStart !== null && pressStart.scale === 1 && pressStart.ring?.phase === 'closing', 'press starts at full size with the ring closing')
  const pressMid = cursorAt(click, 75 * S, origin, resolve)
  assert(pressMid !== null && near(pressMid.scale, 0.95, 0.01), 'press halfway: the cursor is at 95 %')
  const pressed = cursorAt(click, 150 * S, origin, resolve)
  assert(pressed !== null && near(pressed.scale, DEMO_PRESS_SCALE, 0.001) && pressed.ring?.phase === 'opening', 'after the press the cursor is at 90 % and the ring opens on release')
  const released = cursorAt(click, 400 * S - 1, origin, resolve)
  assert(released !== null && near(released.scale, 1, 0.02) && (released.ring?.progress ?? 0) > 0.9, 'release ends at 100 % size with the ring grown')
  assert(cursorAt(click, 400 * S, origin, resolve) === null, 'the demo is over at its duration')
  count += 6

  // a move eases in and out over 700 ms
  const move = demoSegments([{ do: 'move', to: { zone: 'box100' } }])
  assert(demoDurationMs(move) === 700 * S, 'a move lasts 700 ms x 1.25')
  assert(near(easeInOut(0.5), 0.5, 1e-9) && easeInOut(0) === 0 && easeInOut(1) === 1, 'easing runs 0 to 1, halfway at 0.5')
  const halfway = cursorAt(move, 350 * S, origin, resolve)
  assert(halfway !== null && near(halfway.x, 50, 0.01) && halfway.ring === null, 'a move halfway is halfway (x 50), no ring')
  const slow = demoSegments([{ do: 'move', to: { zone: 'box100' }, ms: 1000 }])
  assert(demoDurationMs(slow) === 1000 * S, 'a move may set its own duration (scaled like the rest)')
  count += 4

  // a drag: move to `from`, press, draw through `via` to `to`, release; the trail follows the path
  // a leading zero-length pause: the drag is not the demo's first action (a demo that starts with a drag starts at its point; tested below)
  const drag = demoSegments([{ do: 'pause', ms: 0 }, { do: 'drag', from: { zone: 'box0' }, to: { zone: 'box100' }, via: [{ zone: 'box50' }] }])
  assert(drag.map((s) => s.kind).slice(1).join(',') === 'move,press,drag,release', 'a drag is move, press, drag, release')
  assert(demoDurationMs(drag) === (700 + 150 + 900 + 250) * S, 'a drag lasts 2000 ms x 1.25')
  const dragMid = cursorAt(drag, (700 + 150 + 450) * S, origin, resolve)
  assert(dragMid !== null && dragMid.trail !== null && dragMid.trail.length >= 2 && dragMid.trailOpacity > 0, 'a drag draws a trail while pressed')
  assert(dragMid !== null && near(dragMid.x, 50, 0.5), 'the drag is halfway along its path at half time')
  const afterDrag = cursorAt(drag, (700 + 150 + 900 + 100) * S, origin, resolve)
  assert(afterDrag !== null && afterDrag.trail !== null && afterDrag.trailOpacity > 0 && afterDrag.trailOpacity < 0.6, 'the trail fades during the release')
  count += 4

  // typed text: a caption; a key name is a key cap
  const typed = demoSegments([{ do: 'type', text: 'GAP' }, { do: 'type', text: 'Tab' }])
  const caption = cursorAt(typed, 100, origin, resolve)
  assert(caption !== null && caption.caption === 'GAP' && caption.keycap === null, 'typed text shows as a caption')
  const keycap = cursorAt(typed, 700 * S, origin, resolve)
  assert(keycap !== null && keycap.keycap === 'Tab' && keycap.caption === null, 'Tab shows as a key cap')
  count += 2

  // Prompt 211 (TU-33): `suggest` types the text, then the field's suggestion list for it is open until a pick closes it (UI only: the frame says which text).
  // Prompt 218 (TU-48): the typed letters appear IN the field (frame.fieldText of the zone `protein-name`), never as a caption; a pick with `fill` leaves that text in the field
  const sug = demoSegments([{ do: 'suggest', text: 'A' }, { do: 'pick', row: { zone: 'box10' }, fill: 'Actin' }, { do: 'pause', ms: 200 }])
  assert(sug.map((s) => s.kind).join(',') === 'type,suggest,move,press,release,pause', `suggest is a type then a list rest, then the pick (${sug.map((s) => s.kind).join(',')})`)
  assert(demoDurationMs(sug) === (600 + 900 + 700 + 150 + 250 + 200) * S, 'suggest lasts the typing plus the rest, x 1.25')
  const typing = cursorAt(sug, 100, origin, resolve)
  assert(typing !== null && typing.caption === null && typing.fieldText === 'A' && typing.fieldZone === 'protein-name' && (typing.suggestText ?? null) === null, 'while `A` is typed it appears in the field (no caption) and no list is open yet')
  const listOpen = cursorAt(sug, (600 + 300) * S, origin, resolve)
  assert(listOpen !== null && listOpen.suggestText === 'A', 'after the typing the list for `A` is open')
  const stillOpen = cursorAt(sug, (600 + 900 + 400) * S, origin, resolve)
  assert(stillOpen !== null && stillOpen.suggestText === 'A', 'the list stays open while the cursor moves to its row')
  const closed = cursorAt(sug, demoDurationMs(sug) - 10, origin, resolve)
  assert(closed !== null && (closed.suggestText ?? null) === null, 'the pick closes the list')
  assert(closed.fieldText === 'Actin' && closed.fieldZone === 'protein-name', 'the picked suggestion fills the field (UI only)')
  const entryTyped = cursorAt(demoSegments([{ do: 'suggest', text: 'Experiment 1', zone: 'entry-name' }]), 300, origin, resolve)
  assert(entryTyped !== null && entryTyped.fieldZone === 'entry-name' && (entryTyped.fieldText ?? '').length >= 1 && (entryTyped.fieldText ?? '').length < 'Experiment 1'.length, 'letters appear one by one in another field (a zone of its own)')
  assert(demoMissingPoint([{ do: 'suggest', text: 'A' }], resolve) === false, 'suggest names no point of its own')
  count += 8

  // the points of an action are what a missing zone reports
  assert(demoMissingPoint([{ do: 'move', to: { zone: 'missing' } }], resolve), 'a missing point is reported')
  assert(!demoMissingPoint([{ do: 'click' }, { do: 'move', to: { zone: 'box10' } }], resolve), 'no missing point when every zone is there')
  count += 2

  // reduced motion: each press point in turn, 800 ms each, static ring, nothing moves between them
  const reducedActions: readonly DemoAction[] = [{ do: 'move', to: { zone: 'box10' } }, { do: 'click' }, { do: 'move', to: { zone: 'box30' } }, { do: 'click' }]
  const reduced = demoSegments(reducedActions)
  const points = pressPoints(reduced, origin, resolve)
  assert(points.length === 2 && points[0].x === 10 && points[1].x === 30, 'reduced motion: the press points, in order')
  const first = reducedFrameAt(points, 0)
  assert(first !== null && first.x === 10 && first.ring?.phase === 'static', 'reduced motion: the first press point with a static ring')
  assert(reducedFrameAt(points, 800 * S)?.x === 30, 'reduced motion: the second press point after 800 ms x 1.25')
  assert(reducedFrameAt(points, 1600 * S) === null, 'reduced motion: over after the last press point')
  count += 4
  return count
}

// a point on a plane: `pt:x:y` resolves to (x, y); anything else is the zone's own (0, 0)
const plane = (p: DemoPoint): Pt | null => {
  if (p.zone === 'missing') return null
  const m = /^pt:(-?[\d.]+):(-?[\d.]+)$/.exec(p.zone)
  return m ? { x: Number(m[1]), y: Number(m[2]) } : { x: 0, y: 0 }
}

function heldAndShapeChecks(): number {
  let count = 0
  const origin = { x: 500, y: 500 }
  // TU-21 hold: a drag is one press; pressed (scale 90 %) and the ring closed at EVERY sample between its start and its end
  const drag = demoSegments([{ do: 'drag', from: { zone: 'pt:10:10' }, to: { zone: 'pt:90:10' } }])
  assert(drag.filter((x) => x.kind === 'press').length === 1, 'a drag has exactly one press')
  const dragStart = drag.find((x) => x.kind === 'drag')!.start
  const dragEnd = drag.find((x) => x.kind === 'drag')!.end
  for (let t = dragStart; t < dragEnd; t += 5) {
    const f = cursorAt(drag, t, origin, plane)
    assert(f !== null && near(f.scale, DEMO_PRESS_SCALE, 0.001) && f.ring?.phase === 'closing' && f.ring.progress === 1, `the drag is held at ${t} ms`)
  }
  count += 2
  // the start: a demo that starts with a drag begins at the drag's start point, with no travel from the origin, faded in over 200 ms x 1.25
  const first = cursorAt(drag, 0, origin, plane)
  assert(first !== null && near(first.x, 10) && near(first.y, 10), 'a demo that starts with a drag starts at its start point')
  assert(first !== null && first.opacity === 0, 'and fades in from nothing')
  assert(near(cursorAt(drag, 100 * S, origin, plane)?.opacity ?? 0, 0.5, 0.01) && cursorAt(drag, 250 * S, origin, plane)?.opacity === 1, 'the fade in takes 200 ms x 1.25')
  // a demo that starts with a move still travels from the origin
  const moveFirst = demoSegments([{ do: 'move', to: { zone: 'pt:10:10' } }])
  assert(cursorAt(moveFirst, 0, origin, plane)?.x === 500, 'a demo that starts with a move starts from the origin')
  count += 5

  // TU-21 shape: a rectangle drag draws the rectangle the drag spans, while it grows, then holds 1 s and fades 300 ms
  const rect = demoSegments([{ do: 'drag', from: { zone: 'pt:100:100' }, to: { zone: 'pt:300:200' }, shape: 'rectangle' }])
  assert(demoDurationMs(rect) === (0 + 150 + 900 + 250) * S + DEMO_SHAPE_TAIL_MS, 'a shape demo includes its hold and fade in its duration')
  const rectSeg = rect.find((x) => x.kind === 'drag')!
  const mid = cursorAt(rect, (rectSeg.start + rectSeg.end) / 2, origin, plane)
  assert(mid?.draw?.kind === 'shape' && mid.draw.tool === 'rectangle' && near((mid.draw.geometry as { width: number }).width, 100, 20), 'while it drags, the rectangle grows with the cursor')
  const commit = rectSeg.end + 250 * S // the release's end
  assert(cursorAt(rect, commit - 1, origin, plane)?.draw?.kind === 'shape', 'the shape stays until the release is over')
  const held = cursorAt(rect, commit + DEMO_SHAPE_HOLD_MS - 1, origin, plane)
  assert(held?.draw?.kind === 'shape' && held.drawOpacity === 1, 'the shape is held at full opacity for 1 s after the release')
  const fading = cursorAt(rect, commit + DEMO_SHAPE_HOLD_MS + DEMO_SHAPE_FADE_MS / 2, origin, plane)
  assert(fading !== null && near(fading.drawOpacity, 0.5, 0.01), 'then it fades over 300 ms')
  assert((cursorAt(rect, demoDurationMs(rect) - 1, origin, plane)?.drawOpacity ?? 0) < 0.01, 'and is gone (under 1 %) when the demo ends')
  count += 6

  // a 2-Line Area: a held drag draws a thick line (no width yet); a move across sets the width; a click commits the shape
  const twoLine = demoSegments([
    { do: 'drag', from: { zone: 'pt:100:100' }, to: { zone: 'pt:300:100' }, shape: 'twoLineRect' },
    { do: 'move', to: { zone: 'pt:300:130' } },
    { do: 'click' }
  ])
  const tlDrag = twoLine.find((x) => x.kind === 'drag')!
  assert(cursorAt(twoLine, tlDrag.start + 10, origin, plane)?.draw?.kind === 'thickLine', 'a 2-Line Area drag draws the thick line')
  const tlAfterDrag = cursorAt(twoLine, tlDrag.end + 200 * S, origin, plane) // still in the drag's release: no width moved yet
  assert(tlAfterDrag?.draw?.kind === 'thickLine', 'after the drag, the thick line waits for its width (no shape yet)')
  const moveSeg = twoLine.find((x, i) => x.kind === 'move' && i > 0)!
  const widthMid = cursorAt(twoLine, moveSeg.end - 1, origin, plane)
  assert(widthMid?.draw?.kind === 'shape' && widthMid.draw.tool === 'twoLineRect' && near((widthMid.draw.geometry as { halfWidth: number }).halfWidth, 30, 2), 'moving across sets the width to the cursor\'s distance from the line')
  const clickEnd = twoLine[twoLine.length - 2].end // the click's release (the tail follows)
  assert(cursorAt(twoLine, clickEnd - 1, origin, plane)?.draw?.kind === 'shape', 'the width is still shown up to the click')
  assert(cursorAt(twoLine, clickEnd + DEMO_SHAPE_HOLD_MS - 1, origin, plane)?.drawOpacity === 1, 'the committed shape is held after the click')
  count += 5

  // a Band Select: the drag commits its default width at its release; the picker rows are a pick (no shape of their own)
  const band = demoSegments([{ do: 'drag', from: { zone: 'pt:0:50' }, to: { zone: 'pt:200:50' }, shape: 'lineCrop' }])
  const bandSeg = band.find((x) => x.kind === 'drag')!
  const bandAfter = cursorAt(band, bandSeg.end + 300, origin, plane)
  assert(bandAfter?.draw?.kind === 'shape' && bandAfter.draw.tool === 'lineCrop' && (bandAfter.draw.geometry as { halfWidth: number }).halfWidth === 12, 'a Band Select commits at its release with the default width')
  count += 1

  // TU-21 handles: a handle drag on a shape the demo starts with shows that shape (selected) from the start, then stretches it with the handle
  const adjust = demoSegments([{ do: 'drag', from: { zone: 'pt:50:40' }, to: { zone: 'pt:50:60' }, handle: 'S', seed: { from: { zone: 'pt:10:20' }, to: { zone: 'pt:90:40' } } }])
  const seeded = cursorAt(adjust, 0, origin, plane)
  assert(seeded?.draw?.kind === 'shape' && seeded.draw.selected === true, 'a handle demo starts with its shape, selected (handles shown)')
  const adjustSeg = adjust.find((x) => x.kind === 'drag')!
  const stretched = cursorAt(adjust, adjustSeg.end + 300, origin, plane)
  const stretchedGeom = stretched?.draw?.kind === 'shape' ? (stretched.draw.geometry as { y: number; height: number }) : null
  assert(stretchedGeom !== null && near(stretchedGeom.y + stretchedGeom.height, 60, 0.5), 'the S handle moves the bottom edge to the cursor')
  count += 2

  // TU-21 turn: an E handle turns the shape (its rotation changes) and keeps its centre's side
  const turn = demoSegments([{ do: 'drag', from: { zone: 'pt:90:30' }, to: { zone: 'pt:96:20' }, handle: 'E', seed: { from: { zone: 'pt:10:20' }, to: { zone: 'pt:90:40' } } }])
  const turnSeg = turn.find((x) => x.kind === 'drag')!
  const turned = cursorAt(turn, turnSeg.end + 300, origin, plane)
  const turnedGeom = turned?.draw?.kind === 'shape' ? (turned.draw.geometry as { rotationDeg: number }) : null
  assert(turnedGeom !== null && Math.abs(turnedGeom.rotationDeg) > 1, 'the E handle turns the shape (its rotation changes)')
  count += 1

  // TU-21 hover: the picker's list opens while the demo rests on the picker, and closes when the demo picks a row
  const hover = demoSegments([
    { do: 'hover', target: { zone: 'pt:10:10' }, group: 'crop' },
    { do: 'pick', row: { zone: 'pt:20:20' } }
  ])
  const rest = hover.find((x) => x.kind === 'rest')!
  assert(cursorAt(hover, rest.start - 1, origin, plane)?.pickerGroup === null, 'the list is closed before the rest')
  assert(cursorAt(hover, rest.start + 10, origin, plane)?.pickerGroup === 'crop', 'the list is open while the demo rests on the picker')
  assert(demoStateAt(hover, demoDurationMs(hover), origin, plane, 12).pickerGroup === null, 'the list is closed when the demo picks a row (its release is over)')
  assert(!demoMissingPoint([{ do: 'pick', row: { zone: 'missing' } }], plane), 'a pick row is not checked before the play (the list is not open yet)')
  count += 4

  // reduced motion: the finished shape is shown after the press points (and only for a demo that draws)
  const reducedShape = demoSegments([{ do: 'drag', from: { zone: 'pt:10:10' }, to: { zone: 'pt:90:40' }, shape: 'rectangle' }])
  const finalFrame = reducedFinalFrame(reducedShape, origin, plane, 12)
  assert(finalFrame !== null && finalFrame.draw?.kind === 'shape' && finalFrame.drawOpacity === 1, 'reduced motion: the finished shape is shown')
  assert(reducedFinalFrame(demoSegments([{ do: 'click' }]), origin, plane, 12) === null, 'reduced motion: a demo that draws nothing has no final frame')
  assert(pressPoints(reducedShape, origin, plane).length === 1 && reducedFrameAt(pressPoints(reducedShape, origin, plane), 0)?.draw === null, 'reduced motion: the press points carry no shape')
  // the holds: each press 800 ms, the finished shape 1 s (x 1.25 since Prompt 210: held 25 % longer); nothing after
  const holds = reducedHoldFrames(reducedShape, origin, plane, 12)
  const withFinal = reducedFinalFrame(reducedShape, origin, plane, 12) !== null
  assert(holds.length === 2 && withFinal, 'reduced motion: one press frame, then the finished shape')
  assert(reducedHoldTotalMs(holds, withFinal) === 1800 * S, 'reduced motion: 800 ms for the press, 1000 ms for the finished shape (x 1.25)')
  assert(reducedHoldAt(holds, withFinal, 1000 - 1) === holds[0] && reducedHoldAt(holds, withFinal, 1000)?.draw?.kind === 'shape' && reducedHoldAt(holds, withFinal, 2250 - 1)?.draw !== null && reducedHoldAt(holds, withFinal, 2250) === null, 'reduced motion: the holds in order, then over')
  count += 6
  return count
}

function stopChecks(): number {
  // Prompt 210 (TU-26): the pointer moving never stops a demo (any distance); a press does; a key does unless it is a modifier
  assert(demoStopsOn({ kind: 'pointerMove', base: { x: 0, y: 0 }, now: { x: 3, y: 0 } }) === false, 'a 3 px move does not stop the demo')
  assert(demoStopsOn({ kind: 'pointerMove', base: { x: 0, y: 0 }, now: { x: 10, y: 0 } }) === false, 'a 10 px move does not stop the demo (Prompt 210)')
  assert(demoStopsOn({ kind: 'pointerMove', base: { x: 0, y: 0 }, now: { x: 400, y: 300 } }) === false, 'a long move does not stop the demo (Prompt 210)')
  assert(demoStopsOn({ kind: 'pointerDown' }) === true, 'a press stops the demo')
  assert(demoStopsOn({ kind: 'key' }) === true && demoStopsOn({ kind: 'key', key: 'a' }) === true && demoStopsOn({ kind: 'key', key: 'Escape' }) === true, 'a key stops the demo')
  for (const key of ['Shift', 'Control', 'Alt', 'Meta']) assert(demoStopsOn({ kind: 'key', key }) === false, `a modifier (${key}) alone does not stop the demo`)
  return 9
}

// Prompt 210 (TU-24): the timing table: x 1.25, three plays 700 ms apart, 1000 ms after the control is found
function timingTableChecks(): number {
  assert(DEMO_SPEED === 1.25, 'DEMO_SPEED is 1.25 (25 % slower)')
  assert(DEMO_PLAYS === 3 && DEMO_REST_MS === 700 && DEMO_START_DELAY_MS === 500, 'three plays, a 700 ms rest, a 500 ms delay (Prompt 224, TU-59: half the old 1000 ms)')
  const one = demoSegments([{ do: 'move', to: { zone: 'box10' } }, { do: 'click' }, { do: 'type', text: 'A' }, { do: 'pause', ms: 200 }, { do: 'hover', target: { zone: 'box20' }, group: 'crop' }])
  const base = DEMO_BASE_MS.move + DEMO_BASE_MS.press + DEMO_BASE_MS.release + DEMO_BASE_MS.type + 200 + DEMO_BASE_MS.move + DEMO_BASE_MS.hoverRest
  assert(near(demoDurationMs(one), base * 1.25, 1e-6), `every timed part is x 1.25 (${demoDurationMs(one)} = ${base} x 1.25)`)
  assert(DEMO_REDUCED_HOLD_MS === 1000 && DEMO_REDUCED_FINAL_MS === 1250, 'reduced motion holds its key frames 25 % longer')
  const play = 1000
  assert(demoRunTotalMs(play) === 3 * 1000 + 2 * 700, 'a run is three plays and two rests')
  assert(demoRunAt(0, play)?.play === 0 && demoRunAt(999, play)?.rest === false && demoRunAt(1000, play)?.rest === true && demoRunAt(1699, play)?.rest === true, 'play 1, then the rest')
  const second = demoRunAt(1700 + 500, play)
  assert(second !== null && second.play === 1 && second.local === 500 && !second.rest, 'play 2 starts after the rest, from its beginning')
  const third = demoRunAt(2 * 1700 + 999, play)
  assert(third !== null && third.play === 2 && third.local === 999, 'play 3 reaches its last frame')
  assert(demoRunAt(3 * 1000 + 2 * 700, play) === null, 'the run is over after play 3')
  // every step's demo: one play is at most DEMO_MAX_MS; three plays fit (no cap cuts them: there is none at run time)
  for (const flow of TUTORIAL_FLOWS) for (const step of flow.steps) if (step.demo) assert(demoRunTotalMs(demoDurationMs(demoSegments(step.demo))) === 3 * demoDurationMs(demoSegments(step.demo)) + 1400, `${flow.id}/${step.id}: a run is three full plays`)
  return 10
}

// Prompt 210 (TU-28): the guide of a drag demo: the drag's path, the 2-Line Area's width move as a second part, every press point (the drag start, each click)
function guideChecks(): number {
  const p = (x: number): DemoPoint => ({ zone: `box${x}` })
  const twoLine = demoGuide([
    { do: 'hover', target: p(1), group: 'crop' },
    { do: 'pick', row: p(2) },
    { do: 'drag', from: p(10), to: p(90), shape: 'twoLineRect' },
    { do: 'move', to: p(95) },
    { do: 'click' }
  ])
  assert(twoLine.paths.length === 2 && twoLine.paths[0][0].zone === 'box10' && twoLine.paths[0][1].zone === 'box90', 'the 2-Line Area drag is the first part of its path')
  assert(twoLine.paths[1][0].zone === 'box90' && twoLine.paths[1][1].zone === 'box95', 'its width move is the second part')
  assert(twoLine.presses.map((x) => x.zone).join(',') === 'box10,box95', 'the press points: the drag start and the click (the picker row is not marked)')
  const rect = demoGuide([{ do: 'drag', from: p(10), to: p(90), via: [p(50)], shape: 'rectangle' }])
  assert(rect.paths.length === 1 && rect.paths[0].length === 3 && rect.presses.length === 1, 'a drag through a via point is one path of three points with one press')
  assert(demoHasDrag([{ do: 'drag', from: p(1), to: p(2) }]) && !demoHasDrag([{ do: 'click' }]) && !demoHasDrag(undefined), 'a drag step is one whose demo drags')
  const drawing = TUTORIAL_FLOWS.find((f) => f.id === 'drawing')?.steps.find((s) => s.id === 'twoLine')
  assert(drawing?.demo !== undefined && demoGuide(drawing.demo).paths.length === 2, 'the Drawing tour\'s 2-Line Area step shows both parts')
  return 6
}

function main(): void {
  const count = basicsDemoChecks() + timelineChecks() + heldAndShapeChecks() + stopChecks() + timingTableChecks() + guideChecks()
  console.log(`verify-tutorial-demo: all ${count} checks passed`)
}

main()
