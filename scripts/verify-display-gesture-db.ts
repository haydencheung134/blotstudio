// Prompt 150 (DP-10) - ONE gesture = ONE history row, against a real database. The same edit session the app uses (shared/displayEditSession + displaySessionHooks) is driven by a
// simulated held drag that PAUSES 500 ms (and 5 s) in the middle, for each control path: histogram handle (Min), Gamma diamond, Brightness / Contrast slider (Min + Max together), the
// Channels-strip path (a two-channel target); plus a keyboard burst, Escape, a no-change drag, Invert / Auto as single steps. One undo restores the start, one redo reapplies.
//   npx tsc -p tsconfig.scripts.json && npx electron out-scripts/scripts/verify-display-gesture-db.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { redo, undo } from '../src/main/db/mutate'
import { commitImport } from '../src/main/import/importPipeline'
import { sha256Stream } from '../src/main/import/hash'
import { getImage, updateDisplay } from '../src/main/db/imageRepository'
import { handleImageOnImageDrop, updateChannelAdjustments, getImageSetMembers } from '../src/main/db/imageSetRepository'
import { DisplayEditSession } from '../src/shared/displayEditSession'
import { channelHooks, loneImageHooks, type MemberAdjustments } from '../src/shared/displaySessionHooks'
import { dragHandle } from '../src/shared/displayHistogram'
import { brightnessDragTo, contrastDragTo } from '../src/shared/brightnessContrast'
import { fieldScale } from '../src/shared/displayPanel'
import type { DisplayParams } from '../src/shared/displayModel'
import { KEY_QUIET_MS } from '../src/shared/displayGesture'
import { FakeClock } from './helpers/fakeClock'
import { png16 } from './helpers/syntheticImages'
import type { CommitImportFile } from '../src/shared/importTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

async function run(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-gesture-'))
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-gesture-src-'))
  const db = openOrCreateProjectDatabase(root)
  const steps = (since: number): number => (db.prepare('SELECT COUNT(DISTINCT command_seq) AS n FROM history WHERE id > ?').get(since) as { n: number }).n
  const tip = (): number => (db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM history').get() as { n: number }).n
  try {
    const mk = async (name: string, scale: number): Promise<CommitImportFile> => {
      const g = new Uint16Array(100 * 50)
      for (let i = 0; i < g.length; i++) g[i] = (i % 100) * scale
      const file = path.join(src, name)
      const buffer = png16(100, 50, g)
      fs.writeFileSync(file, buffer)
      return { path: file, fileSizeBytes: buffer.length, hash: await sha256Stream(file), mimeType: 'image/png' }
    }
    const imported = await commitImport(db, root, [await mk('a.png', 300), await mk('b.png', 200), await mk('c.png', 250), await mk('d.png', 150)], null)
    const [lone, s1, s2] = imported.imageIds
    // ---------------- a lone image
    updateDisplay(db, lone, { min: 1000, max: 20000, gamma: 1, inverted: false })
    let live: DisplayParams = { min: 1000, max: 20000, gamma: 1, inverted: false }
    const clock = new FakeClock()
    const session = new DisplayEditSession(
      loneImageHooks({
        getLive: () => live,
        setLive: (n) => (live = n),
        write: (id, update) => updateDisplay(db, id, update),
        setGesturing: () => undefined
      }),
      clock
    )
    const own = (): string => {
      const r = getImage(db, lone)!
      return `${r.display_min}/${r.display_max}/${r.display_gamma}/${r.inverted}`
    }
    const scale = fieldScale('ushort', { dataMin: 0, dataMax: 29700 }, 65535)
    const stats = { dataMin: 0, dataMax: 29700 }

    // one drag with a mid-drag pause, then undo / redo
    const drag = (name: string, frames: Array<Partial<DisplayParams>>, expectAfter: string): void => {
      const start = own()
      const mark = tip()
      session.begin([lone])
      frames.forEach((f, i) => {
        session.edit([lone], f)
        if (i === Math.floor(frames.length / 2)) clock.advance(500) // the pause the bug report is about
        if (i === frames.length - 2) clock.advance(5000)
      })
      assert(steps(mark) === 0, `${name}: nothing written while the pointer is still down`)
      session.end()
      assert(steps(mark) === 1, `${name}: ONE history step for the whole drag (got ${steps(mark)})`)
      assert(own() === expectAfter, `${name}: final numbers (${own()} vs ${expectAfter})`)
      undo(db)
      assert(own() === start, `${name}: ONE undo restores the numbers from before the drag (${own()} vs ${start})`)
      redo(db)
      assert(own() === expectAfter, `${name}: one redo reapplies it`)
      // keep the live numbers in line with the row for the next case
      const r = getImage(db, lone)!
      live = { min: r.display_min as number, max: r.display_max as number, gamma: r.display_gamma, inverted: r.inverted === 1 }
    }
    const startWindow = { min: live.min, max: live.max }
    drag('histogram Min handle', [3000, 4000, 5000, 6000, 7000].map((v) => dragHandle('min', v, { ...live }, scale)), '7000/20000/1/0')
    drag('Gamma diamond', [1.2, 1.5, 1.8, 2].map((g) => ({ gamma: g })), '7000/20000/2/0')
    {
      // Brightness / Contrast (DP-14, absolute): each frame is a pure function of (the window the drag started from, the slider position)
      const w0 = { min: live.min, max: live.max }
      const frames = [-0.02, -0.05, -0.08, -0.1].map((d) => brightnessDragTo(w0, d, stats.dataMin, stats.dataMax, scale.epsilon))
      const last = frames[frames.length - 1]
      drag('Brightness slider', frames, `${last.min}/${last.max}/2/0`)
      const w1 = { min: live.min, max: live.max }
      const cframes = [0.05, 0.1, 0.2].map((d) => contrastDragTo(w1, d, stats.dataMin, stats.dataMax, scale.epsilon))
      const clast = cframes[cframes.length - 1]
      drag('Contrast slider', cframes, `${clast.min}/${clast.max}/2/0`)
    }
    assert(startWindow.min === 1000, 'sanity')

    // Escape and a no-change drag write nothing
    {
      const mark = tip()
      const before = own()
      session.begin([lone])
      session.edit([lone], { min: 9999 })
      clock.advance(800)
      session.end(true)
      assert(steps(mark) === 0 && own() === before && live.min !== 9999, 'Escape mid-drag: nothing written, numbers restored')
      session.begin([lone])
      session.edit([lone], { gamma: 3 })
      session.edit([lone], { gamma: live.gamma === 3 ? 2 : (getImage(db, lone)!.display_gamma as number) })
      session.end()
      assert(steps(mark) === 0, 'a drag that ends on its starting values: nothing written')
    }
    // keyboard burst: 8 arrow presses 100 ms apart = ONE step after the quiet period
    {
      const mark = tip()
      const start = own()
      for (let i = 1; i <= 8; i++) {
        session.edit([lone], { min: live.min + 10 })
        clock.advance(100)
      }
      assert(steps(mark) === 0, 'no step inside the burst')
      clock.advance(KEY_QUIET_MS)
      assert(steps(mark) === 1, `keyboard burst: one step after the ${KEY_QUIET_MS} ms quiet period`)
      undo(db)
      assert(own() === start, 'one undo reverts the whole burst')
      redo(db)
      // a burst still waiting when Undo is pressed is flushed first (so Undo reverts IT, not the step before)
      const mark2 = tip()
      session.edit([lone], { min: live.min + 500 })
      session.flush()
      assert(steps(mark2) === 1, 'flush writes the waiting burst as one step')
    }
    // Invert and Auto are single immediate steps
    {
      const mark = tip()
      session.edit([lone], { inverted: true }, true)
      assert(steps(mark) === 1 && getImage(db, lone)!.inverted === 1, 'Invert: one immediate step')
      session.edit([lone], { min: 0, max: 29700, gamma: 1 }, true)
      assert(steps(mark) === 2 && getImage(db, lone)!.inverted === 1 && getImage(db, lone)!.display_max === 29700, 'Auto: one more immediate step; it did not touch Invert')
    }

    // ---------------- FOR THE RECORD: the REMOVED behaviour (a trailing 100 ms debounce, replicated here) fragments a held drag that pauses into two history rows
    {
      const mark = tip()
      const legacy = new FakeClock()
      let timer: unknown = null
      const legacyEdit = (min: number): void => {
        if (timer) legacy.clearTimeout(timer)
        live = { ...live, min }
        timer = legacy.setTimeout(() => updateDisplay(db, lone, { min: live.min, max: live.max, gamma: live.gamma, inverted: live.inverted }), 100)
      }
      legacyEdit(live.min + 100)
      legacyEdit(live.min + 200)
      legacy.advance(500) // the pause inside one held drag
      legacyEdit(live.min + 300)
      legacy.advance(200) // release
      assert(steps(mark) === 2, `the old 100 ms debounce made ${steps(mark)} history rows for one held drag with a pause (the bug)`)
      undo(db)
      undo(db)
      const r = getImage(db, lone)!
      live = { min: r.display_min as number, max: r.display_max as number, gamma: r.display_gamma, inverted: r.inverted === 1 }
    }

    // ---------------- the Channels strip path (a two-channel set, both targeted)
    handleImageOnImageDrop(db, s1, s2)
    const members = getImageSetMembers(db, getImage(db, s1)!.image_set_id as string).filter((m) => m.channel_slot !== null)
    const [m1, m2] = members.map((m) => m.id)
    updateChannelAdjustments(db, [m1], { display_min: 100, display_max: 20000, display_gamma: 1 })
    updateChannelAdjustments(db, [m2], { display_min: 50, display_max: 9000, display_gamma: 1 })
    const rows: MemberAdjustments[] = [m1, m2].map((id) => {
      const r = getImage(db, id)!
      return { id, display_min: r.display_min, display_max: r.display_max, display_gamma: r.display_gamma, inverted: r.inverted }
    })
    const cclock = new FakeClock()
    const csession = new DisplayEditSession(
      channelHooks({
        getMembers: () => rows,
        patchMembers: (ids, patch) => rows.forEach((r) => ids.includes(r.id) && Object.assign(r, patch)),
        write: (ids, patch) => updateChannelAdjustments(db, [...ids], patch as Parameters<typeof updateChannelAdjustments>[2]),
        setGesturing: () => undefined
      }),
      cclock
    )
    const cown = (id: string): string => {
      const r = getImage(db, id)!
      return `${r.display_min}/${r.display_max}/${r.display_gamma}/${r.inverted}`
    }
    const b1 = cown(m1)
    const b2 = cown(m2)
    const mark = tip()
    csession.begin([m1, m2])
    csession.edit([m1, m2], { display_gamma: 1.4 })
    cclock.advance(500)
    csession.edit([m1, m2], { display_gamma: 1.8 })
    cclock.advance(5000)
    csession.edit([m1, m2], { display_gamma: 2.2 })
    assert(steps(mark) === 0, 'strip: nothing written during the drag')
    csession.end()
    assert(steps(mark) === 1 && cown(m1) === '100/20000/2.2/0' && cown(m2) === '50/9000/2.2/0', `strip: ONE step, Gamma only, each channel keeps its window (${cown(m1)} ${cown(m2)})`)
    undo(db)
    assert(cown(m1) === b1 && cown(m2) === b2, 'strip: one undo restores both channels')
    redo(db)
    assert(cown(m1) === '100/20000/2.2/0', 'strip: one redo reapplies')
    // Min + Max together (the Brightness / Contrast patch rule) on one targeted channel
    const mark3 = tip()
    csession.begin([m1])
    csession.edit([m1], { display_min: 500, display_max: 15000 })
    cclock.advance(700)
    csession.edit([m1], { display_min: 900, display_max: 14000 })
    csession.end()
    assert(steps(mark3) === 1 && cown(m1) === '900/14000/2.2/0' && cown(m2) === '50/9000/2.2/0', 'strip B/C: one step writing Min and Max together on the targeted channel only')
    // Escape on the strip
    const mark4 = tip()
    csession.begin([m1, m2])
    csession.edit([m1, m2], { display_gamma: 4 })
    csession.end(true)
    assert(steps(mark4) === 0 && rows[0].display_gamma === 2.2, 'strip: Escape restores and writes nothing')
    console.log('verify-display-gesture-db: all checks passed')
  } finally {
    db.close()
    fs.rmSync(root, { recursive: true, force: true })
    fs.rmSync(src, { recursive: true, force: true })
  }
}

void app.whenReady().then(async () => {
  try {
    await run()
    app.exit(0)
  } catch (error) {
    console.error(error)
    app.exit(1)
  }
})
