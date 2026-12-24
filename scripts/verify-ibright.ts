// Prompt 158 (§8.2.6 Rev 255) - Thermo iBright 1500 import. (a) the REAL sample (`Raw file examples/From iBright 1500`, SKIPPED with a notice when absent): one scan, three
// channels from the 16-bit `_raw.tif` files only, order / labels / colours / kinds, 1025 x 819, 300 dpi -> 84.67 um, the stamp kept verbatim (no invented zone), renders and
// the .g2i listed as not imported, the stored pixels equal the file's own (min / max / median per channel, 46 saturated pixels in 800), one set of 3, re-import = duplicates,
// a render or a .g2i dropped on its own is an ordinary TIFF / refused (grouping is by what was dropped). (b) synthetic fixtures: two scans do not merge, a render without raw warns, wrong Software tag -> ordinary TIFFs, a dye with no
// index, case-insensitive names, a raw of another size -> the size warning. (c) an encrypted .g2i is refused from its central directory and no entry byte is ever read.
// Works on COPIES in temporary folders and a temporary library only.
//   npx tsc -p tsconfig.scripts.json && npx electron out-scripts/scripts/verify-ibright.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { analyseChannelFolder, commitChannelFolder } from '../src/main/import/folderAcquisition'
import { commitFormatFile, offeredInstrumentExtensions } from '../src/main/import/formatAcquisition'
import { importFiles } from '../src/main/import/importPipeline'
import { decodeTiffBuffer } from '../src/main/import/tiffReader'
import {
  G2I_REFUSAL,
  describeIbrightScan,
  g2iEntryNames,
  classifyIbrightFile,
  isIbrightG2i,
  isIbrightTiff,
  listIbrightScan,
  parseIbrightName,
  stampTime,
  type ByteReader
} from '../src/main/import/ibrightReader'
import type { AcquisitionChoices, AcquisitionPreview } from '../src/shared/acquisitionTypes'
import type { ImportAnalysisResult } from '../src/shared/importTypes'
import { buildZip } from './helpers/zipBuilder'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const log: string[] = []
const note = (line: string): void => void log.push(line)
const SAMPLE = path.resolve('Raw file examples/From iBright 1500')
const choices = (n: number): AcquisitionChoices => ({ scanAreas: [{ channels: Array.from({ length: n }, () => ({ include: true, duplicate: 'use-existing' as const })) }] })
const cards = (results: ImportAnalysisResult[]): AcquisitionPreview[] => results.filter((r): r is Extract<ImportAnalysisResult, { status: 'acquisition' }> => r.status === 'acquisition').map((r) => r.preview)

// a tiny classic little-endian TIFF: 16-bit grey (or 8-bit RGB), uncompressed, one strip, 300 dpi, the given Software tag
function tiff(width: number, height: number, software: string | null, opts: { rgb?: boolean; seed?: number } = {}): Buffer {
  const spp = opts.rgb ? 3 : 1
  const bps = opts.rgb ? 8 : 16
  const pixelBytes = width * height * spp * (bps / 8)
  const pixels = Buffer.alloc(pixelBytes)
  for (let i = 0; i < width * height * spp; i++) {
    if (bps === 16) pixels.writeUInt16LE((i * 37 + (opts.seed ?? 0) * 101) % 65536, i * 2)
    else pixels[i] = (i * 13 + (opts.seed ?? 0)) % 256
  }
  const sw = software ? Buffer.from(`${software}\0`, 'latin1') : null
  const entries: Array<[number, number, number, number | Buffer]> = [
    [256, 3, 1, width],
    [257, 3, 1, height],
    [258, 3, spp, opts.rgb ? Buffer.from([8, 0, 8, 0, 8, 0]) : 16],
    [259, 3, 1, 1],
    [262, 3, 1, opts.rgb ? 2 : 1],
    [273, 4, 1, 0], // patched
    [277, 3, 1, spp],
    [278, 3, 1, height],
    [279, 4, 1, pixelBytes],
    [282, 5, 1, Buffer.from([44, 1, 0, 0, 1, 0, 0, 0])],
    [283, 5, 1, Buffer.from([44, 1, 0, 0, 1, 0, 0, 0])],
    [296, 3, 1, 2],
    ...(sw ? ([[305, 2, sw.length, sw]] as Array<[number, number, number, Buffer]>) : [])
  ]
  const ifdOffset = 8
  const ifdSize = 2 + entries.length * 12 + 4
  let extra = ifdOffset + ifdSize
  const extras: Buffer[] = []
  const ifd = Buffer.alloc(ifdSize)
  ifd.writeUInt16LE(entries.length, 0)
  const pixelOffsetSlot: number[] = []
  entries.forEach(([tag, type, count, value], i) => {
    const o = 2 + i * 12
    ifd.writeUInt16LE(tag, o)
    ifd.writeUInt16LE(type, o + 2)
    ifd.writeUInt32LE(count, o + 4)
    if (Buffer.isBuffer(value)) {
      if (value.length <= 4) value.copy(ifd, o + 8)
      else {
        ifd.writeUInt32LE(extra, o + 8)
        extras.push(value)
        extra += value.length + (value.length % 2)
        if (value.length % 2) extras.push(Buffer.alloc(1))
      }
    } else if (type === 3) ifd.writeUInt16LE(value, o + 8)
    else ifd.writeUInt32LE(value, o + 8)
    if (tag === 273) pixelOffsetSlot.push(o + 8)
  })
  ifd.writeUInt32LE(extra, pixelOffsetSlot[0])
  const head = Buffer.from([0x49, 0x49, 42, 0, 8, 0, 0, 0])
  return Buffer.concat([head, ifd, ...extras, pixels])
}

// an independent read of an uncompressed little-endian 16-bit strip TIFF (not the app's decoder): the file's own samples
function ownPixels(b: Buffer): Uint16Array {
  const ifd = b.readUInt32LE(4)
  const n = b.readUInt16LE(ifd)
  const tags = new Map<number, { type: number; count: number; value: number }>()
  for (let i = 0; i < n; i++) {
    const o = ifd + 2 + i * 12
    const type = b.readUInt16LE(o + 2)
    tags.set(b.readUInt16LE(o), { type, count: b.readUInt32LE(o + 4), value: type === 3 ? b.readUInt16LE(o + 8) : b.readUInt32LE(o + 8) })
  }
  const list = (tag: number): number[] => {
    const t = tags.get(tag) as { type: number; count: number; value: number }
    if (t.count === 1) return [t.value]
    return Array.from({ length: t.count }, (_, i) => (t.type === 3 ? b.readUInt16LE(t.value + i * 2) : b.readUInt32LE(t.value + i * 4)))
  }
  const offsets = list(273)
  const counts = list(279)
  const parts = offsets.map((o, i) => b.subarray(o, o + counts[i]))
  const all = Buffer.concat(parts)
  const out = new Uint16Array(all.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = all.readUInt16LE(i * 2)
  return out
}
function median(values: Float32Array): number {
  const sorted = Float64Array.from(values).sort()
  const n = sorted.length
  return n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2
}

async function realSample(): Promise<void> {
  if (!fs.existsSync(SAMPLE)) {
    console.log(`SKIP: ${SAMPLE} is absent, the real-file part did not run`)
    return
  }
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-ibright-'))
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-ibright-lib-'))
  const copy = path.join(work, 'From iBright 1500')
  fs.cpSync(SAMPLE, copy, { recursive: true })
  const db = openOrCreateProjectDatabase(root)
  try {
    const files = fs.readdirSync(copy, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(copy, e.name)) // files only: a subfolder in the sample is not part of it
    const raws = files.filter((f) => /_raw\.tif$/i.test(f))
    assert(raws.length === 3 && files.length === 8, 'the sample: 3 raws, 4 renders, 1 .g2i')
    // ---- grouping is by what was DROPPED (the sample folder itself; nothing copied apart)
    // the whole folder dropped: ONE card, the renders and the .g2i listed as not imported
    const folder = await analyseChannelFolder(db, copy)
    assert(folder.kind === 'acquisition', `a dropped iBright folder -> one card (${folder.kind})`)
    const p = folder.preview
    const area = p.areas[0]
    assert(p.areas.length === 1 && area.name === 'FLUORO_12042026_162325', 'one scan area named by the stamp')
    assert(area.channels.map((c) => c.label).join('|') === 'IRDye 800|IRDye 700|Membrane', `order IRDye 800, IRDye 700, Membrane (${area.channels.map((c) => c.label).join('|')})`)
    assert(area.channels.every((c) => /_raw\.tif$/.test(c.fileName)) && area.channels.map((c) => c.rawLabel).join('|') === '1_IRDye 800|2_IRDye 700|Membrane', 'only the _raw files; rawLabel = the bracket text')
    assert(area.channels[0].color === '#00ff00' && area.channels[1].color === '#ff0000' && area.channels[2].color === null, 'colours: 800 green, 700 red, Membrane none')
    assert(p.unconfirmedFormat === true && p.instrument?.softwareVersion === 'iBright(TM) Imager' && p.instrument?.vendor === null && p.instrument?.model === null, 'REAL-FILE chip; only the Software tag text, no invented vendor / model')
    assert(p.acquiredAt === null && area.acquiredAt === null && /2026-12-04 16:23:25/.test(area.detailsText ?? '') && /no time zone/.test(area.detailsText ?? ''), 'the stamp is kept verbatim (2026-12-04 16:23:25), no invented offset')
    assert(/Exposure, gain and dye settings are not in the exported files/.test(area.detailsText ?? ''), 'no invented exposure / gain')
    const bothNotes = (q: AcquisitionPreview): boolean => {
      const lines = (q.analysisNote ?? '').split('\n')
      return lines.includes('Display renders not imported: 4 (the 16-bit raw files are used)') && lines.includes('FLUORO_12042026_162325.g2i: not imported (password-protected)')
    }
    assert(bothNotes(p) && p.warnings.length === 0, `the folder card names the ignored renders and the .g2i, no warnings (${p.analysisNote} / ${p.warnings.join(' / ')})`)
    // all eight files picked: the same one card
    const all = await importFiles(db, files)
    assert(all.length === 1 && cards(all).length === 1 && cards(all)[0].areas[0].channels.length === 3 && bothNotes(cards(all)[0]), `all eight files picked -> ONE card with both lines (${all.map((r) => r.status).join(', ')})`)
    const g2iPath = files.find((f) => f.endsWith('.g2i')) as string
    const renderPath = files.find((f) => /\(Membrane\)\.tif$/.test(f)) as string
    // picked subsets: only those files count
    const pick = async (picked: string[]): Promise<ImportAnalysisResult[]> => importFiles(db, picked)
    const three = cards(await pick(raws))
    assert(three.length === 1 && three[0].areas[0].channels.length === 3 && !three[0].analysisNote, 'the three raws picked -> a 3-channel card (no renders / .g2i in the drop, so no such lines)')
    const two = cards(await pick(raws.slice(0, 2)))
    assert(two.length === 1 && two[0].areas[0].channels.map((c) => c.label).join('|') === 'IRDye 800|IRDye 700', 'two of the three raws picked -> a 2-channel card')
    const one = cards(await pick(raws.slice(0, 1)))
    assert(one.length === 1 && one[0].areas[0].channels.length === 1 && one[0].areas[0].channels[0].label === 'IRDye 800', 'one raw picked -> a one-channel acquisition')
    const renderAlone = await pick([renderPath])
    assert(renderAlone.length === 1 && renderAlone[0].status === 'ready', `a render dropped on its own stays an ordinary TIFF import (${renderAlone[0]?.status})`)
    const g2iAloneResult = await pick([g2iPath])
    assert(g2iAloneResult.length === 1 && g2iAloneResult[0].status === 'rejected' && g2iAloneResult[0].reason === G2I_REFUSAL, 'the .g2i dropped on its own: the plain refusal (its raws were not dropped)')
    const g2iWithRaw = cards(await pick([g2iPath, raws[0]]))
    assert(g2iWithRaw.length === 1 && (g2iWithRaw[0].analysisNote ?? '').includes('.g2i: not imported (password-protected)'), 'the .g2i dropped WITH a raw: listed as not imported, the raw imports (rule 6)')
    note('drop scope: folder / all 8 -> 1 card with both lines; 3 raws -> 3 channels; 2 raws -> 2; 1 raw -> 1; render alone -> ordinary; .g2i alone -> refused; .g2i + raw -> listed')
    // a picked one-raw card commits exactly that one file (a separate library), never its siblings
    const root2 = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-ibright-lib2-'))
    const db2 = openOrCreateProjectDatabase(root2)
    try {
      const oneCard = cards(await importFiles(db2, raws.slice(0, 1)))[0]
      const oneCommit = await commitFormatFile(db2, root2, oneCard.sourcePath, choices(1), null, false)
      assert(oneCommit.ok && oneCommit.createdImageIds.length === 1 && oneCommit.createdSetIds.length === 0 && (db2.prepare('SELECT COUNT(*) AS n FROM images').get() as { n: number }).n === 1, `a one-raw card imports exactly one image, no set (${oneCommit.error ?? ''})`)
    } finally {
      db2.close()
    }
    // commit the folder card
    const committed = await commitChannelFolder(db, root, copy, choices(3), null)
    assert(committed.ok && committed.createdImageIds.length === 3 && committed.createdSetIds.length === 1 && committed.acquisitionIds.length === 1, `the folder: one set of 3 images (${committed.error ?? ''})`)
    const rows = db
      .prepare('SELECT id, channel_slot, channel_title, channel_color, channel_tint_off, pixel_width, pixel_height, pixel_format, inverted, resolution_x, resolution_y, resolution_units, resolution_unit_name, original_filename FROM images WHERE image_set_id = ? ORDER BY CAST(SUBSTR(channel_slot, 2) AS INTEGER)')
      .all(committed.createdSetIds[0]) as Array<Record<string, unknown>>
    assert(rows.map((r) => r.channel_title).join('|') === 'IRDye 800|IRDye 700|Membrane' && rows.map((r) => r.channel_slot).join() === 'C1,C2,C3', 'slots C1-C3 in channel order')
    assert(rows.every((r) => r.pixel_width === 1025 && r.pixel_height === 819 && r.pixel_format === 'ushort' && r.inverted === 0), '1025 x 819, 16-bit, not inverted (raw imports, Prompt 144)')
    for (const r of rows) {
      const um = 1000 / (r.resolution_x as number)
      assert(r.resolution_units === 'px_per_unit' && r.resolution_unit_name === 'mm' && Math.abs(um - 84.6667) < 0.01 && r.resolution_y === r.resolution_x, `300 dpi -> 84.67 um (${um})`)
    }
    assert(rows[2].channel_tint_off === 1 && rows[0].channel_color === '#00ff00' && rows[0].channel_tint_off === 0, 'Membrane untinted (grey); dyes tinted')
    const acq = db.prepare('SELECT source_kind, acquired_at, software_version, instrument_vendor, instrument_model FROM acquisitions').get() as Record<string, unknown>
    assert(acq.source_kind === 'channel-folder' && acq.acquired_at === null && acq.software_version === 'iBright(TM) Imager' && acq.instrument_vendor === null && acq.instrument_model === null, 'acquisitions row: channel-folder, no time, Software text only')
    // the stored pixels are the file's own. Min / max / saturated are the planner's numbers (FORMAT_DECODING_SPEC section 7); the MEDIANS there (12036 / 3449 / 1732) are
    // 2-3 counts off the file's own pixels - an independent parse of the strips (below, and a separate Python read) gives 12039 / 3451 / 1730, so those are asserted
    const expected: Record<string, [number, number, number]> = { 'IRDye 800': [0, 65535, 12039], 'IRDye 700': [2441, 61093, 3451], Membrane: [68, 64922, 1730] }
    for (const r of rows) {
      const stored = fs.readdirSync(path.join(root, 'assets', 'originals')).find((f) => f.includes(r.id as string)) as string
      const storedBytes = fs.readFileSync(path.join(root, 'assets', 'originals', stored))
      const source = fs.readFileSync(raws.find((f) => path.basename(f) === r.original_filename) as string)
      assert(storedBytes.equals(source), `${r.channel_title}: the stored original is byte-for-byte the raw file`)
      const decoded = decodeTiffBuffer(storedBytes).data
      const own = ownPixels(source)
      assert(own.length === decoded.length && own.every((v, i) => v === decoded[i]), `${r.channel_title}: every decoded value equals the file's own 16-bit sample (independent strip parse)`)
      let min = Infinity
      let max = -Infinity
      let saturated = 0
      for (const v of decoded) {
        if (v < min) min = v
        if (v > max) max = v
        if (v === 65535) saturated++
      }
      const [eMin, eMax, eMed] = expected[r.channel_title as string]
      const med = median(decoded)
      assert(min === eMin && max === eMax && med === eMed, `${r.channel_title}: min / max / median ${min} / ${max} / ${med} = ${eMin} / ${eMax} / ${eMed}`)
      if (r.channel_title === 'IRDye 800') assert(saturated === 46, `46 saturated pixels in 800 (${saturated})`)
      const stats = db.prepare('SELECT data_min, data_max FROM image_stats WHERE image_id = ?').get(r.id) as { data_min: number; data_max: number }
      assert(stats.data_min === eMin && stats.data_max === eMax, `${r.channel_title}: the library statistics agree`)
    }
    note('real sample: folder commit; IRDye 800, IRDye 700, Membrane; 1025 x 819 @ 84.67 um; every value = the file (800: 0 / 65535 / median 12039, 46 saturated; 700: 2441 / 61093 / 3451; Membrane: 68 / 64922 / 1730)')
    // re-import = duplicates
    const again = cards(await importFiles(db, raws))
    assert(again.length === 1 && again[0].areas[0].channels.every((c) => c.status === 'existing'), 're-importing the same files: every channel is already in the library')
    note('re-import: all existing')
  } finally {
    db.close()
    try {
      fs.rmSync(work, { recursive: true, force: true })
      fs.rmSync(root, { recursive: true, force: true })
    } catch {
      // Windows may hold a handle
    }
  }
}

async function synthetic(): Promise<void> {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-ibright-syn-'))
  const db = openOrCreateProjectDatabase(fs.mkdtempSync(path.join(os.tmpdir(), 'bs-ibright-syn-lib-')))
  const put = (dir: string, name: string, data: Buffer): string => {
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, name), data)
    return path.join(dir, name)
  }
  const SW = 'iBright(TM) Imager'
  try {
    // the name rule
    const n = parseIbrightName('FLUORO_12042026_162325_(1_IRDye 800)_raw.tif')
    assert(n && n.scan === 'FLUORO_12042026_162325' && n.index === 1 && n.dye === 'IRDye 800' && n.raw && n.part === '1_IRDye 800', 'name: scan, index, dye, raw')
    assert(parseIbrightName('fluoro_12042026_162325_(membrane)_RAW.TIFF')?.word === 'membrane', 'names are case-insensitive (incl. .TIFF)')
    assert(parseIbrightName('scan_700.tif') === null && parseIbrightName('FLUORO_1204202_162325_(Membrane).tif') === null, 'other names are not iBright')
    assert(stampTime('FLUORO_12042026_162325') === '2026-12-04 16:23:25' && stampTime('FLUORO_13042026_162325') === null && stampTime('FLUORO_02302026_101010') === null, 'stamp -> local time; impossible dates give none')

    // two scans in one folder do not merge; a render without raw warns; renders counted
    const two = path.join(work, 'two scans')
    put(two, 'FLUORO_01022026_101010_(1_IRDye 800)_raw.tif', tiff(8, 6, SW, { seed: 1 }))
    put(two, 'FLUORO_01022026_101010_(2_IRDye 700)_raw.tif', tiff(8, 6, SW, { seed: 2 }))
    put(two, 'FLUORO_01022026_101010_(2_IRDye 700).tif', tiff(16, 12, SW, { rgb: true }))
    put(two, 'FLUORO_01022026_101010_(3_IRDye 680).tif', tiff(16, 12, SW, { rgb: true }))
    put(two, 'FLUORO_01022026_111111_(Membrane)_raw.tif', tiff(8, 6, SW, { seed: 3 }))
    const r2 = cards(await importFiles(db, fs.readdirSync(two).map((f) => path.join(two, f))))
    assert(r2.length === 2 && r2.map((c) => c.areas[0].name).sort().join() === 'FLUORO_01022026_101010,FLUORO_01022026_111111', 'two scans in one folder -> two cards, never merged')
    const first = r2.find((c) => c.areas[0].name.endsWith('101010')) as AcquisitionPreview
    assert(first.areas[0].channels.map((c) => c.label).join('|') === 'IRDye 800|IRDye 700', 'channel order by index')
    assert(first.warnings.some((w) => /IRDye 680: only the 8-bit display render is here/.test(w)), 'a channel with a render but no raw: warned, not imported')
    assert((first.analysisNote ?? '').includes('Display renders not imported: 2'), 'its renders are counted as not imported')

    // the Software tag decides: same names, other tag -> ordinary TIFFs
    const other = path.join(work, 'other tag')
    const o1 = put(other, 'FLUORO_01022026_101010_(1_IRDye 800)_raw.tif', tiff(8, 6, 'SomethingElse 2.0'))
    const o2 = put(other, 'FLUORO_01022026_101010_(Membrane)_raw.tif', tiff(8, 6, null))
    assert(!isIbrightTiff(o1) && !isIbrightTiff(o2) && classifyIbrightFile(o1) === null, 'name matches but the Software tag is not iBright -> not claimed')
    assert((await importFiles(db, [o1, o2])).every((r) => r.status === 'ready'), 'they import as ordinary TIFFs')

    // a dye channel with no index; case-insensitive names; Membrane last
    const odd = path.join(work, 'odd names')
    put(odd, 'fluoro_03032026_090000_(membrane)_RAW.TIF', tiff(8, 6, SW, { seed: 4 }))
    put(odd, 'FLUORO_03032026_090000_(IRDye 800)_raw.tif', tiff(8, 6, SW, { seed: 5 }))
    put(odd, 'FLUORO_03032026_090000_(2_IRDye 700)_raw.tif', tiff(8, 6, SW, { seed: 6 }))
    const scan = listIbrightScan(odd, 'FLUORO_03032026_090000')
    const d = describeIbrightScan(scan)
    assert(d !== null && d.descriptor.scanAreas[0].channels.map((c) => c.label).join('|') === 'IRDye 700|IRDye 800|Membrane', `indexed dyes first, then a dye with no index, Membrane last; names case-insensitive (${d?.descriptor.scanAreas[0].channels.map((c) => c.label).join('|')})`)
    assert(d.descriptor.scanAreas[0].channels[1].colorHint === '#00ff00' && d.descriptor.scanAreas[0].channels[1].kind === 'fluorescence' && d.descriptor.scanAreas[0].channels[2].kind === 'epi', 'a dye with no index still gets its colour; Membrane is epi')
    assert(d.descriptor.scanAreas[0].channels.every((c) => c.tiffResolution === true), 'the reader asks for the TIFF-tag pixel size')

    // a raw of another size -> the existing size warning
    const sizes = path.join(work, 'sizes')
    put(sizes, 'FLUORO_04042026_080000_(1_IRDye 800)_raw.tif', tiff(8, 6, SW))
    put(sizes, 'FLUORO_04042026_080000_(2_IRDye 700)_raw.tif', tiff(10, 6, SW))
    const ds = describeIbrightScan(listIbrightScan(sizes, 'FLUORO_04042026_080000'))
    assert(ds !== null && ds.descriptor.warnings.some((w) => /not all the same size/.test(w)), 'a raw of a different size gets the existing size warning')

    // a lone render of a scan with no raw -> ordinary
    const onlyRender = path.join(work, 'only render')
    const rend = put(onlyRender, 'FLUORO_05052026_070000_(1_IRDye 800).tif', tiff(16, 12, SW, { rgb: true }))
    assert(classifyIbrightFile(rend)?.kind === 'render' && (await importFiles(db, [rend]))[0].status === 'ready', 'a render with no raw in the drop stays an ordinary TIFF')
    note('synthetic: two scans -> two cards; render-only channel warned; wrong Software tag -> ordinary; dye with no index; case-insensitive; size warning; lone render ordinary')

    // (c) the encrypted .g2i: refused from the central directory, no entry byte read
    const g2iDir = path.join(work, 'g2i')
    const zip = buildZip([
      { name: 'ch0.tif', data: Buffer.from('SECRET-ENCRYPTED-BYTES-0'), flags: 1 },
      { name: 'Analysis.xml', data: Buffer.from('SECRET-ENCRYPTED-BYTES-1'), flags: 1 },
      { name: 'final.tif', data: Buffer.from('SECRET-ENCRYPTED-BYTES-2'), flags: 1 }
    ])
    const g2i = put(g2iDir, 'FLUORO_06062026_060000.g2i', zip)
    const cdOffset = zip.readUInt32LE(zip.length - 22 + 16)
    const reads: Array<[number, number]> = []
    const reader: ByteReader = (offset, length) => {
      reads.push([offset, length])
      return zip.subarray(offset, offset + length)
    }
    const names = g2iEntryNames(reader, zip.length)
    assert(names !== null && names.join() === 'ch0.tif,Analysis.xml,final.tif', 'entry names come from the central directory')
    assert(reads[0][0] === 0 && reads[0][1] === 4 && reads.some(([offset]) => offset === cdOffset), 'reads: the 4-byte PK signature, the end record, then the central directory itself')
    // (the end-record search reads the file's last 64 KiB, which on a tiny file includes the entries) - prove no entry byte is USED:
    const scrambled = Buffer.from(zip)
    scrambled.fill(0x5a, 4, cdOffset) // destroy every local header and every entry's data (the PK signature kept)
    assert(g2iEntryNames((o, l) => scrambled.subarray(o, o + l), scrambled.length)?.join() === names.join(), 'the names do not depend on any entry byte (local headers and data destroyed: same names)')
    assert(isIbrightG2i(g2i), 'recognised as an iBright .g2i')
    const refused = await importFiles(db, [g2i])
    assert(refused.length === 1 && refused[0].status === 'rejected' && refused[0].reason === G2I_REFUSAL, 'a lone .g2i is refused with the exact message')
    const notG2i = put(g2iDir, 'FLUORO_06062026_070000.g2i', buildZip([{ name: 'readme.txt', data: Buffer.from('x') }]))
    assert(!isIbrightG2i(notG2i) && (await importFiles(db, [notG2i]))[0].status === 'rejected', 'a .g2i-named zip without Analysis.xml + ch0.tif is not claimed (ordinary: unsupported)')
    assert(offeredInstrumentExtensions(false).includes('g2i'), '.g2i is offered by the Import surfaces (so the refusal can be shown)')
    note('.g2i: names from the central directory only (proved with every entry byte destroyed); refused with the exact message; listed in the pickable extensions')
  } finally {
    db.close()
    try {
      fs.rmSync(work, { recursive: true, force: true })
    } catch {
      // Windows may hold a handle
    }
  }
}

void app.whenReady().then(async () => {
  try {
    await synthetic()
    await realSample()
    for (const line of log) console.log(line)
    console.log('verify-ibright: all checks passed')
    app.exit(0)
  } catch (error) {
    for (const line of log) console.log(line)
    console.error(error)
    app.exit(1)
  }
})
