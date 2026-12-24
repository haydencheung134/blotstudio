// Prompt 150 (DP-10..DP-12) - the pure rules: the gesture reducer, the edit session (drag with a long pause = ONE write; key bursts coalesce by the quiet period; immediate steps; Escape;
// no-change end), the handle hit geometry, and the fast display pass (byte-identical to the old one; the drag picture and fine table bounds). Plain node.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-display-gesture.js
import { readFileSync } from 'node:fs'
import { IDLE_GESTURE, IDLE_QUIET, KEY_QUIET_MS, gestureReduce, quietChange, quietCommit, quietDue, type GestureState } from '../src/shared/displayGesture'
import { DisplayEditSession } from '../src/shared/displayEditSession'
import { FakeClock } from './helpers/fakeClock'
import { channelHooks, loneImageHooks, type MemberAdjustments } from '../src/shared/displaySessionHooks'
import { EDGE_HIT_W, HANDLE_GLYPH, HANDLE_HIT, MAX_GLYPH, MIN_GLYPH, MIN_HIT, edgeAt, glyphCentre, handleOverhang, hitSpan, nearestEdge, pickHandleAt, resetPatchFor, type HandleName } from '../src/shared/histogramHandles'
import { BORDER_CLEAR, DISPLAY_CONTENT_PAD, histogramGeometry } from '../src/shared/displayLayout'
import { HISTOGRAM_LAYOUT } from '../src/shared/displayHistogram'
import { applyDisplayLUT, buildDisplayLUT, lookup, type DisplayParams } from '../src/shared/displayModel'
import { buildFineLut, downsampleNative, packTable, previewSize, renderDisplay, renderDisplayFine } from '../src/shared/displayRender'

const len = (a: unknown[]): number => a.length
function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

// ---------------------------------------------------------------- the reducer
{
  let s: GestureState = IDLE_GESTURE
  const run = (e: Parameters<typeof gestureReduce>[1]): ReturnType<typeof gestureReduce> => {
    const r = gestureReduce(s, e)
    s = r.state
    return r
  }
  run({ type: 'begin', start: { min: 10, max: 90 } })
  run({ type: 'update', patch: { min: 20 } })
  // (any pause here changes nothing: there is no timer in the reducer)
  const mid = run({ type: 'update', patch: { min: 30 } })
  assert(mid.commit === null && mid.live?.min === 30, 'a frame writes nothing and is the live number')
  const end = run({ type: 'end' })
  assert(end.commit !== null && Object.keys(end.commit).join() === 'min' && end.commit.min === 30, 'end commits ONLY the changed field, once')
  assert(run({ type: 'end' }).commit === null && run({ type: 'update', patch: { min: 99 } }).live === null, 'a late end / update after the gesture closed is ignored (no second write)')
  run({ type: 'begin', start: { min: 10, max: 90 } })
  run({ type: 'update', patch: { max: 70 } })
  const cancel = run({ type: 'cancel' })
  assert(cancel.commit === null && cancel.live?.max === 90 && !s.open, 'cancel restores the start and writes nothing')
  run({ type: 'begin', start: { min: 10 } })
  run({ type: 'update', patch: { min: 25 } })
  run({ type: 'update', patch: { min: 10 } })
  assert(run({ type: 'end' }).commit === null, 'a gesture that ends on its starting values writes nothing')
  run({ type: 'begin', start: { min: 1 } })
  run({ type: 'begin', start: { min: 999 } })
  run({ type: 'update', patch: { min: 2 } })
  assert(run({ type: 'end' }).commit?.min === 2, 'a repeated begin does not move the starting numbers')
}
// the quiet-period coalescer (clock injected)
{
  let q = IDLE_QUIET
  q = quietChange(q, { min: 10 }, { min: 11 }, 0)
  q = quietChange(q, { min: 11 }, { min: 12 }, 300)
  assert(!quietDue(q, 900) && quietDue(q, 300 + KEY_QUIET_MS) && quietCommit(q)?.min === 12, `a burst is due ${KEY_QUIET_MS} ms after its LAST change and commits the final value`)
}

// ---------------------------------------------------------------- the session (fake clock)
function lone(initial: DisplayParams): { session: DisplayEditSession<DisplayParams, Partial<DisplayParams>>; clock: FakeClock; live: () => DisplayParams; writes: Array<Record<string, unknown>>; gesturing: () => boolean } {
  let live = { ...initial }
  let gesturing = false
  const writes: Array<Record<string, unknown>> = []
  const clock = new FakeClock()
  const session = new DisplayEditSession(loneImageHooks({ getLive: () => live, setLive: (n) => (live = n), write: (_id, u) => writes.push({ ...u }), setGesturing: (o) => (gesturing = o) }), clock)
  return { session, clock, live: () => live, writes, gesturing: () => gesturing }
}
const P0: DisplayParams = { min: 100, max: 900, gamma: 1, inverted: false }
{
  // a held drag with a 500 ms pause in the middle (and a 5 s one): ONE write
  const t = lone(P0)
  t.session.begin(['a'])
  t.session.edit(['a'], { min: 120 })
  t.clock.advance(500)
  t.session.edit(['a'], { min: 150 })
  t.clock.advance(5000)
  t.session.edit(['a'], { min: 200 })
  assert(len(t.writes) === 0 && t.gesturing() && t.live().min === 200, 'nothing is written during the drag, however long it pauses; the live number follows')
  t.session.end()
  assert(len(t.writes) === 1 && t.writes[0].min === 200 && t.writes[0].max === 900 && t.writes[0].inverted === false && !t.gesturing(), 'the release writes ONE step carrying the four numbers')
  t.clock.advance(5000)
  assert(len(t.writes) === 1, 'nothing more is written afterwards')
  // Escape
  t.session.begin(['a'])
  t.session.edit(['a'], { max: 500 })
  t.session.end(true)
  assert(len(t.writes) === 1 && t.live().max === 900 && t.live().min === 200, 'Escape restores the numbers the drag started from and writes nothing')
  // a no-change drag
  t.session.begin(['a'])
  t.session.edit(['a'], { min: 300 })
  t.session.edit(['a'], { min: 200 })
  t.session.end()
  assert(len(t.writes) === 1, 'a drag that ends where it started writes nothing')
  // a drag ended by blur / unmount = flush
  t.session.begin(['a'])
  t.session.edit(['a'], { gamma: 2 })
  t.session.flush()
  assert(len(t.writes) === 2 && t.writes[1].gamma === 2, 'flush (blur / unmount / before Undo) ends the gesture and commits it once')
}
{
  // keyboard burst: 6 arrow presses 100 ms apart = ONE step after the quiet period; a second burst = a second step
  const t = lone(P0)
  for (let i = 1; i <= 6; i++) {
    t.session.edit(['a'], { min: 100 + i })
    t.clock.advance(100)
  }
  assert(len(t.writes) === 0, `no write inside the burst (quiet period ${KEY_QUIET_MS} ms)`)
  t.clock.advance(KEY_QUIET_MS)
  assert(len(t.writes) === 1 && t.writes[0].min === 106, 'one step with the final value after the quiet period')
  t.session.edit(['a'], { min: 120 })
  t.clock.advance(KEY_QUIET_MS + 1)
  assert(len(t.writes) === 2, 'a later burst is its own step')
  // flush before undo
  t.session.edit(['a'], { max: 800 })
  t.session.flush()
  assert(len(t.writes) === 3 && t.writes[2].max === 800, 'a burst still waiting is written by flush (Undo / Redo call it first)')
  t.clock.advance(KEY_QUIET_MS * 2)
  assert(len(t.writes) === 3, 'and the quiet timer does not write it again')
  // immediate steps: pending is written first as its own step; Invert / Auto are their own steps
  t.session.edit(['a'], { min: 130 })
  t.session.edit(['a'], { inverted: true }, true)
  assert(len(t.writes) === 5 && t.writes[3].min === 130 && t.writes[4].inverted === true, 'Invert writes at once, after the pending number as its own step')
  t.session.edit(['a'], { min: 50, max: 500, gamma: 1 }, true)
  assert(len(t.writes) === 6 && !('inverted' in t.writes[5]) && t.writes[5].min === 50, 'Auto writes Min / Max / Gamma only (never Invert)')
  // a typed number that does not change anything writes nothing
  const before = len(t.writes)
  t.session.edit(['a'], { min: 50 })
  t.clock.advance(KEY_QUIET_MS)
  assert(len(t.writes) === before, 'an edit that leaves the number where it was writes nothing')
}
{
  // the channel path: a drag on two targeted channels = one write of the changed fields only; per-channel windows kept
  const members: MemberAdjustments[] = [
    { id: 'c1', display_min: 100, display_max: 20000, display_gamma: 1, inverted: 0 },
    { id: 'c2', display_min: 50, display_max: 9000, display_gamma: 1, inverted: 0 }
  ]
  const writes: Array<{ ids: string[]; patch: Record<string, unknown> }> = []
  const clock = new FakeClock()
  let gesturing = false
  const session = new DisplayEditSession(
    channelHooks({
      getMembers: () => members,
      patchMembers: (ids, patch) => members.forEach((m) => ids.includes(m.id) && Object.assign(m, patch)),
      write: (ids, patch) => writes.push({ ids: [...ids], patch: { ...patch } }),
      setGesturing: (o) => (gesturing = o)
    }),
    clock
  )
  session.begin(['c1', 'c2'])
  session.edit(['c1', 'c2'], { display_gamma: 1.5 })
  clock.advance(700)
  session.edit(['c1', 'c2'], { display_gamma: 2 })
  assert(len(writes) === 0 && gesturing && members[0].display_gamma === 2, 'strip drag: live only')
  session.end()
  assert(len(writes) === 1 && Object.keys(writes[0].patch).join() === 'display_gamma' && writes[0].patch.display_gamma === 2 && members[0].display_min === 100 && members[1].display_min === 50, 'one write, Gamma only, each channel keeps its own window')
  session.begin(['c1', 'c2'])
  session.edit(['c1', 'c2'], { display_gamma: 3 })
  session.end(true)
  assert(len(writes) === 1 && members[0].display_gamma === 2 && members[1].display_gamma === 2, 'Escape restores every channel')
  // a no-op for one channel but not the other still writes (the channels differ)
  session.begin(['c1', 'c2'])
  session.edit(['c1', 'c2'], { display_min: 100 })
  session.end()
  assert(len(writes) === 2 && writes[1].patch.display_min === 100, 'a value equal to one channel but not the other is still a change')
}

// ---------------------------------------------------------------- handle geometry (DP-11)
{
  assert(HANDLE_GLYPH.w >= MIN_GLYPH.w && HANDLE_GLYPH.w <= MAX_GLYPH.w && HANDLE_GLYPH.h === 12, 'Min / Max glyphs are 12-14 wide x 12 tall (DP-22, Prompt 157, amends the DP-11 18 x 16)')
  assert(HANDLE_HIT.w >= MIN_HIT.w && HANDLE_HIT.h >= MIN_HIT.h && HISTOGRAM_LAYOUT.HANDLE_H >= MIN_HIT.h, 'hit targets are at least 32 x 28 and the strip is tall enough for them')
  assert(EDGE_HIT_W === 10, 'edge-line strip is 10 wide')
  const kinds: HandleName[] = ['min', 'max', 'gamma']
  for (const k of kinds) {
    const [a, b] = hitSpan(k, 100)
    assert(b - a >= MIN_HIT.w && a <= 100 && b >= 100, `${k} hit span is at least 32 wide and contains the value line`)
  }
  assert(hitSpan('min', 100)[0] < hitSpan('max', 100)[0] && glyphCentre('min', 100) < 100 && glyphCentre('max', 100) > 100, 'Min leans left, Max leans right')
  const geo = histogramGeometry(300)
  assert(geo.plotX - handleOverhang() >= 0 && geo.bleed === DISPLAY_CONTENT_PAD - BORDER_CLEAR, 'a handle at either end of the axis is drawn fully inside the svg, which stops 2 px short of the strip border (DP-21; the hit span past that is clipped)')
  // far apart: each is picked by its own span
  const far = { min: 40, max: 240, gamma: 140 }
  assert(pickHandleAt(30, far) === 'min' && pickHandleAt(250, far) === 'max' && pickHandleAt(140, far) === 'gamma' && pickHandleAt(200, far) === null, 'picks by hit span; empty strip picks nothing')
  // close: Min and Max 6 apart - both grabbable, the nearer glyph wins
  const close = { min: 100, max: 106, gamma: 103 }
  assert(pickHandleAt(86, close) === 'min' && pickHandleAt(120, close) === 'max', 'close handles: left of the pair is Min, right of it is Max')
  // identical positions
  const same = { min: 100, max: 100, gamma: 100 }
  assert(pickHandleAt(85, same) === 'min' && pickHandleAt(115, same) === 'max', 'coincident Min and Max stay separately grabbable')
  assert(nearestEdge(50, 40, 240) === 'min' && nearestEdge(200, 40, 240) === 'max' && nearestEdge(140, 40, 240) === 'min' && nearestEdge(141, 40, 240) === 'max', 'a press on the plot takes the nearest of Min / Max (a tie takes the left one)')
  assert(nearestEdge(90, 100, 100) === 'min' && nearestEdge(110, 100, 100) === 'max', 'coincident edges: the side of the pointer decides')
  assert(edgeAt(43, 40, 240) === 'min' && edgeAt(244, 40, 240) === 'max' && edgeAt(60, 40, 240) === null && edgeAt(46, 40, 240) === null, 'the edge strip is 10 wide, centred on the line')
  assert(JSON.stringify(resetPatchFor('min', 5, 95)) === '{"min":5}' && JSON.stringify(resetPatchFor('max', 5, 95)) === '{"max":95}' && JSON.stringify(resetPatchFor('gamma', 5, 95)) === '{"gamma":1}', 'double-click resets only that handle')
}

// ---------------------------------------------------------------- the fast display pass (DP-12)
function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
{
  const r = rng(7)
  const W = 97
  const H = 53
  const n = W * H
  const cases: Array<{ name: string; format: 'uchar' | 'ushort' | 'float'; channels: 1 | 3; data: Uint8Array | Uint16Array | Float32Array; params: DisplayParams }> = []
  for (const inverted of [false, true]) {
    for (const gamma of [0.5, 1, 2.3]) {
      const u8 = new Uint8Array(n * 3).map(() => Math.floor(r() * 256))
      const u16 = new Uint16Array(n * 3).map(() => Math.floor(r() * 65536))
      const f32 = new Float32Array(n * 3).map(() => r() * 4000 - 500)
      f32[3] = NaN
      f32[7] = Infinity
      f32[11] = -Infinity
      cases.push({ name: 'uchar', format: 'uchar', channels: 1, data: u8.subarray(0, n), params: { min: 30, max: 200, gamma, inverted } })
      cases.push({ name: 'uchar3', format: 'uchar', channels: 3, data: u8, params: { min: 30, max: 200, gamma, inverted } })
      cases.push({ name: 'ushort', format: 'ushort', channels: 1, data: u16.subarray(0, n), params: { min: 9000, max: 51000, gamma, inverted } })
      cases.push({ name: 'float', format: 'float', channels: 1, data: f32.subarray(0, n), params: { min: 100, max: 3000, gamma, inverted } })
      cases.push({ name: 'float3', format: 'float', channels: 3, data: f32, params: { min: 100, max: 3000, gamma, inverted } })
    }
  }
  let checked = 0
  for (const c of cases) {
    const lut = buildDisplayLUT(c.format, c.params)
    const expected = new Uint8ClampedArray(n * 4)
    applyDisplayLUT(c.data, c.channels, lut, expected)
    const got = new Uint8ClampedArray(n * 4)
    renderDisplay(c.data, c.channels, lut, got, lut.kind === 'exact' ? packTable(lut.table) : null)
    assert(Buffer.compare(Buffer.from(expected.buffer), Buffer.from(got.buffer)) === 0, `${c.name} g${c.params.gamma} inv=${c.params.inverted}: the fast pass is byte-for-byte the old pass`)
    checked++
    if (lut.kind === 'thresholds') {
      // the drag table: at most one grey level off, and only close to a boundary
      const fine = buildFineLut(lut, c.params.min, c.params.max)
      const approx = new Uint8ClampedArray(n * 4)
      renderDisplayFine(c.data, c.channels, fine, approx)
      let worst = 0
      let wrong = 0
      for (let i = 0; i < approx.length; i++) {
        const d = Math.abs(approx[i] - expected[i])
        if (d > worst) worst = d
        if (d > 0) wrong++
      }
      assert(worst <= 1, `${c.name}: the fine table is within one grey level (worst ${worst})`)
      assert(wrong / approx.length < 0.02, `${c.name}: and wrong on under 2% of samples (${((100 * wrong) / approx.length).toFixed(2)}%)`)
      // non-finite stays black in the fine path too
      if (c.name === 'float') assert(approx[3 * 4] === 0 && approx[7 * 4] === 0 && approx[11 * 4] === 0, 'NaN / +-Inf are black in the fine path')
    }
  }
  console.log(`fast pass byte-identical on ${checked} cases (uchar / ushort / float, 1 and 3 channels, gamma 0.5 / 1 / 2.3, both polarities, NaN / Inf)`)
  // the drag picture
  const small = previewSize(4000, 3000, 900, 700)
  assert(small.width <= 4000 / 4 + 1 && small.factor === 5 && small.width * 1 >= 700 && small.width <= 900 && small.height <= 700, `previewSize: ${small.width}x${small.height} factor ${small.factor} is not larger than the target`)
  assert(previewSize(800, 600, 900, 700).factor === 1, 'a picture smaller than the target is not reduced')
  const src = new Uint16Array(8 * 6).map((_, i) => i * 100)
  const down = downsampleNative(src, 1, 8, 6, previewSize(8, 6, 4, 3)) as Uint16Array
  assert(down.length === 4 * 3 && down[0] === Math.round((0 + 100 + 800 + 900) / 4), 'downsample averages the blocks')
  const fl = new Float32Array([NaN, 2, 4, 6])
  assert((downsampleNative(fl, 1, 2, 2, { width: 1, height: 1, factor: 2 }) as Float32Array)[0] === 4, 'float blocks average the finite samples only')
  assert(Number.isNaN((downsampleNative(new Float32Array([NaN, Infinity, NaN, NaN]), 1, 2, 2, { width: 1, height: 1, factor: 2 }) as Float32Array)[0]), 'a block with no finite sample is NaN (shown black)')
  assert(lookup(buildDisplayLUT('float', P0), NaN) === 0, 'sanity: the model still draws NaN black')
}

// ---------------------------------------------------------------- source checks: the hooks have no 100 ms debounce, the canvas coalesces per frame, the histogram handles capture loss
{
  const open = readFileSync('src/renderer/src/components/canvas/useOpenImage.ts', 'utf8')
  const comp = readFileSync('src/renderer/src/components/channels/useChannelComposite.ts', 'utf8')
  const canvas = readFileSync('src/renderer/src/components/canvas/ImageCanvas.tsx', 'utf8')
  const hist = readFileSync('src/renderer/src/components/adjustments/DisplayHistogram.tsx', 'utf8')
  assert(!/DISPLAY_WRITE_DEBOUNCE_MS/.test(open) && !/\}, 100\)/.test(comp), 'the 100 ms trailing debounce is gone from both write paths')
  assert(/requestAnimationFrame/.test(canvas) && /cancelAnimationFrame/.test(canvas) && !/visible\.width = destWidth\n\s+visible\.height = destHeight\n\s+const vctx/.test(canvas) && /visible\.width !== destWidth/.test(canvas), 'ImageCanvas: one draw per animation frame, cancelled on unmount; the visible canvas is resized only when its size changes')
  assert(!/new Uint8ClampedArray\(native\.width \* native\.height \* 4\)/.test(canvas), 'ImageCanvas no longer allocates a buffer per frame')
  assert(/lostpointercapture/.test(hist) && /'Escape'/.test(hist) && /pointercancel/.test(hist) && /onDoubleClick/.test(hist), 'the histogram ends a drag on capture loss, cancels on Escape, resets a handle on double-click')
  assert(/flushPendingDisplayWrites/.test(readFileSync('src/renderer/src/state/useUndoRedo.ts', 'utf8')), 'Undo / Redo flush pending display writes first')
  assert(/gesturing/.test(canvas) === false && /dragging/.test(canvas), 'the canvas takes `dragging`')
}
console.log('verify-display-gesture: all checks passed')
