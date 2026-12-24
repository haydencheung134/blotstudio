// Wave 305 P310 (IS-1 / IS-2) - in the REAL built app on a SYNTHETIC library in a temp folder: a set whose members all have one size shows no
// mixed-sizes line; after a channel of another size joins it, the neutral line `Mixed sizes: things are not copied between different sizes` shows
// in the set's panel (12 px or larger, not orange), and a crop's `Channel(s) applied to` chip for that channel is disabled with the reason as tooltip.
// Needs `npm run build` first.   npm run verify -- --lane 310 --only visual-image-set-sizes --timeout 300
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { handleImageOnImageDrop } from '../src/main/db/imageSetRepository'
import { listActiveItems } from '../src/main/db/filesystemRepository'
import { sha256Stream } from '../src/main/import/hash'
import { commitImport } from '../src/main/import/importPipeline'
import { setHasMixedSizes, type SizedImage } from '../src/shared/imageSetSizes'
import { buildFixture } from './helpers/qaFixture'
import { buildProblem, launchRealApp, prepareRealApp } from './helpers/realApp'

const log: string[] = []
let failures = 0
function check(cond: boolean, label: string): void {
  log.push(`  ${cond ? 'ok  ' : 'FAIL'} ${label}`)
  if (!cond) failures++
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-310-sizes-'))
prepareRealApp(path.join(root, 'ud-normal'))

async function run(): Promise<void> {
  const problem = buildProblem()
  if (problem) {
    check(false, `the real app can be started: ${problem}`)
    return
  }
  const fixture = await buildFixture(root)
  const odd = path.join(root, 'odd size channel.png')
  let oddW = 0
  let oddH = 0
  let setId: string
  let setName: string
  let firstId = ''
  let size: { w: number; h: number }
  const db = openOrCreateProjectDatabase(fixture.library)
  try {
    const phospho = listActiveItems(db).find((i) => i.type === 'image' && i.name.startsWith('Phospho-ERK'))!
    const actin = listActiveItems(db).find((i) => i.type === 'image' && i.name.startsWith('Actin'))!
    const sizeOf = (id: string): SizedImage & { w: number; h: number } => db.prepare('SELECT pixel_width, pixel_height, pixel_width AS w, pixel_height AS h FROM images WHERE id = ?').get(id) as SizedImage & { w: number; h: number }
    const sp = sizeOf(phospho.id)
    const sa = sizeOf(actin.id)
    if (sp.w !== sa.w || sp.h !== sa.h) throw new Error(`the two fixture images differ in size (${sp.w}x${sp.h} / ${sa.w}x${sa.h}); the test needs a same-sized pair`)
    size = sp
    if (!handleImageOnImageDrop(db, phospho.id, actin.id).ok) throw new Error('could not make the image set for the test')
    // the set is built with all three channels before the app starts (one of another size); the panel's own refresh on an import is not what this checks
    check(!setHasMixedSizes([sp, sa]), 'two same-sized channels are not "mixed" (the header line stays away)')
    oddW = size.w + 17
    oddH = size.h + 9
    fs.writeFileSync(odd, await sharp({ create: { width: oddW, height: oddH, channels: 3, background: { r: 90, g: 30, b: 160 } } }).png().toBuffer())
    const imported = await commitImport(db, fixture.library, [{ path: odd, fileSizeBytes: fs.statSync(odd).size, hash: await sha256Stream(odd), mimeType: 'image/png' }], null)
    if (imported.importedCount !== 1 || !handleImageOnImageDrop(db, imported.imageIds[0], phospho.id).ok) throw new Error('could not add the odd-sized channel')
    const set = listActiveItems(db).find((i) => i.type === 'imageSet')
    if (!set) throw new Error('the image set is not in the library')
    setId = set.id
    setName = set.name
    firstId = (db.prepare('SELECT id FROM images WHERE image_set_id = ? ORDER BY channel_slot LIMIT 1').get(setId) as { id: string }).id
  } finally {
    db.close()
  }
  const a = await launchRealApp(root)
  await a.size(1280, 800)
  await a.clickEl(`(b) => (b.textContent || '').trim() === 'Import and Label'`, '.bs-topbar-tab, button')
  const SET_ROW = `[...document.querySelectorAll('.bs-tree-row')].find((r) => r.querySelector('.bs-tree-disclosure') && ((r.querySelector('.bs-tree-cell--name') || r).textContent || '').includes(${JSON.stringify(setName)}))`
  check(await a.waitFor(`(${SET_ROW}) !== null`, 8000), 'the navigator lists the image set')
  const openSet = async (): Promise<void> => {
    await a.js(`(() => { const r = ${SET_ROW}; const t = r.querySelector('.bs-tree-cell--name') || r; t.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window, detail: 1 })) })()`)
  }
  await openSet()
  check(await a.waitFor(`document.querySelector('.bs-channels-panel') !== null`, 8000), 'the set opens with its channels panel')

  // the picker: a crop (the fixture's own crops sit in the middle too: whichever is hit has the odd channel unapplied) selected on the canvas
  const members = await a.js<Array<{ id: string; channel_slot: string; original_filename: string; pixel_width: number; pixel_height: number }>>(`window.api.imageSet.getMembers(${JSON.stringify(setId)})`)
  const oddMember = members.find((m) => m.pixel_width === oddW && m.pixel_height === oddH)
  check(!!oddMember && members.length === 3, 'the set has three channels')
  const lead = members.find((m) => m.id === firstId) ?? members[0]
  await a.js(`window.api.annotations.create({ imageId: ${JSON.stringify(lead.id)}, tool: 'rectangle', geometry: { x: ${Math.round(size.w * 0.1)}, y: ${Math.round(size.h * 0.1)}, width: ${Math.round(size.w * 0.8)}, height: ${Math.round(size.h * 0.8)}, rotationDeg: 0 }, targetImageIds: ${JSON.stringify(members.map((m) => m.id))} })`)
  await a.sleep(800)
  await openSet()
  await a.sleep(1000)
  check(await a.waitFor(`document.querySelector('[data-testid="mixed-sizes"]') !== null`, 10000), `the mixed-sizes line shows once the sizes differ (${await a.js<string>(`(document.querySelector('.bs-channels-panel') || {}).textContent || 'no panel'`)})`)
  const line = await a.js<{ text: string; fontPx: number; colour: string } | null>(`(() => { const e = document.querySelector('[data-testid="mixed-sizes"]'); if (!e) return null; const s = getComputedStyle(e); return { text: (e.textContent || '').trim(), fontPx: parseFloat(s.fontSize), colour: s.color } })()`)
  check(line?.text === 'Mixed sizes: things are not copied between different sizes', `the line's exact words (${line?.text})`)
  check((line?.fontPx ?? 0) >= 12, `12 px or larger (${line?.fontPx})`)
  const rgb = (line?.colour ?? '').match(/\d+/g)?.map(Number) ?? [0, 0, 0]
  check(!(rgb[0] > 200 && rgb[1] > 100 && rgb[1] < 190 && rgb[2] < 90), `neutral, not orange (${line?.colour})`)

  const canvas = await a.centerOf('canvas')
  if (canvas) {
    a.win.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(canvas.x), y: Math.round(canvas.y) })
    a.win.webContents.sendInputEvent({ type: 'mouseDown', x: Math.round(canvas.x), y: Math.round(canvas.y), button: 'left', clickCount: 1 })
    a.win.webContents.sendInputEvent({ type: 'mouseUp', x: Math.round(canvas.x), y: Math.round(canvas.y), button: 'left', clickCount: 1 })
  }
  const chips = await a.waitFor(`document.querySelectorAll('[aria-label="Channel(s) applied to"] button').length >= 3`, 8000)
  check(chips, 'the selected crop shows a chip per channel')
  if (chips && oddMember) {
    const states = await a.js<Array<{ label: string; disabled: boolean; title: string; applied: string | null }>>(
      `[...document.querySelectorAll('[aria-label="Channel(s) applied to"] button')].map((b) => ({ label: (b.textContent || '').trim(), disabled: b.disabled, title: b.title, applied: b.getAttribute('aria-pressed') }))`
    )
    const disabled = states.filter((s) => s.disabled)
    check(disabled.length === 1, `exactly one chip is disabled (${disabled.length})`)
    check(disabled[0]?.applied === 'false' && disabled[0]?.title === `Not applied to ${oddMember.original_filename}: different size (${oddW} x ${oddH}, this image ${size.w} x ${size.h}).`, `its tooltip is the reason (${disabled[0]?.title})`)
    check(states.filter((s) => !s.disabled).length === 2, `the two same-sized channels stay usable (${JSON.stringify(states.map((x) => [x.label, x.applied, x.disabled]))})`)
  }
}

async function main(): Promise<void> {
  try {
    await run()
  } catch (error) {
    log.push(`  FAIL the run failed: ${error instanceof Error ? error.stack : String(error)}`)
    failures++
  }
  console.log(log.join('\n'))
  console.log(failures === 0 ? 'verify-visual-image-set-sizes: all checks passed' : `verify-visual-image-set-sizes: ${failures} FAILED`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch {
    // a lock on the temp folder
  }
  app.exit(failures === 0 ? 0 : 1)
}

void app.whenReady().then(main)
