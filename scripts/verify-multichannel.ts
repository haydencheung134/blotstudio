// Prompt 139 (§8.2.6 rev 244 items 3 / 4 / 4b) - several channels in one source (the Bio-Rad `.mscn`) and Typhoon SERIES grouping. Plain node.
//  * pure: the channel index file, the derived channel key, `channels()` / `decodeChannel()` on hand-built containers, a STORED channel original (`.chan`), refusal when parts
//    disagree on size (both sizes named), series grouping rules (`.set`, the [CyN] stem pattern, different sizes never merged, other folders / prefixes not merged);
//  * corpus ("Raw file examples", skipped with a printed notice when absent): all 5 `.mscn` -> 2 channels, equal dimensions, kinds epi + chemi, decode lengths 2 x w x h; the Lithium
//    pair groups into one area of 2 channels; every OTHER `.img` folder stays one image; the descriptor builder gives one area, N channels.
//   npx tsc -p tsconfig.scripts.json && node out-scripts/scripts/verify-multichannel.js
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { BIORAD_SCN, parseScnContainer, readImageFacts } from '../src/main/import/formats/bioRadScn'
import { channelIndexPath, channelKeyHash, readChannelIndex, writeChannelIndex } from '../src/main/import/formats/channelIndex'
import { FormatRefusal } from '../src/main/import/formats/types'
import { parseSetNames, seriesMembers, TYPHOON_IMG } from '../src/main/import/formats/typhoonImg'
import { identifyInstrumentFormat } from '../src/main/import/formats/registry'
import { describeFormatFileFull } from '../src/main/import/formatAcquisition'
import { buildScn } from './helpers/scnBuilder'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const log: string[] = []
function refusal(fn: () => void): string | null {
  try {
    fn()
    return null
  } catch (error) {
    if (error instanceof FormatRefusal) return error.message
    throw error
  }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-multi-'))
const write = (name: string, data: Buffer | string, dir = tmp): string => {
  fs.mkdirSync(dir, { recursive: true })
  const p = path.join(dir, name)
  fs.writeFileSync(p, data)
  return p
}
try {
  // ---- the channel index and the derived key
  const stored = write('abc.mscn', 'x')
  assert(readChannelIndex(stored) === null, 'no .chan: no index')
  writeChannelIndex(stored, 1)
  assert(readChannelIndex(stored) === 1 && channelIndexPath(stored).endsWith('abc.chan'), 'the .chan companion round-trips the index')
  fs.writeFileSync(channelIndexPath(stored), 'nonsense')
  assert(readChannelIndex(stored) === null, 'a damaged .chan is ignored, not trusted')
  const sha = 'a'.repeat(64)
  assert(channelKeyHash(sha, 0) !== channelKeyHash(sha, 1) && channelKeyHash(sha, 0) !== sha && channelKeyHash(sha, 1) === channelKeyHash(sha, 1) && /^[0-9a-f]{64}$/.test(channelKeyHash(sha, 0)), 'the channel key is deterministic, distinct per index and never the container hash')

  // ---- a hand-built .mscn
  const mscn = write('two.mscn', buildScn({ images: 2, sizes: [{ w: 5, h: 4 }, { w: 5, h: 4 }] }))
  const container = parseScnContainer(fs.readFileSync(mscn))
  assert(container.images.length === 2 && container.images.map((i) => i.tag).join() === 'ScanImageTag0,ScanImageTag1', 'two images in file order')
  const channels = BIORAD_SCN.channels!(mscn)
  assert(channels.length === 2 && channels.every((c) => c.width === 5 && c.height === 4) && channels[0].description.containerSummaryLine !== undefined, 'channels(): two, equal size, a container summary line')
  const a = BIORAD_SCN.decodeChannel!(mscn, 0)
  const b = BIORAD_SCN.decodeChannel!(mscn, 1)
  assert(a.data[0] === 500 && b.data[0] === 1500 && a.data.length === 20 && b.data.length === 20, 'decodeChannel(i) decodes exactly image i (they differ)')
  assert(refusal(() => BIORAD_SCN.decodeChannel!(mscn, 2)) !== null && refusal(() => BIORAD_SCN.decodeChannel!(mscn, -1)) !== null, 'a channel that does not exist is refused')
  // parts that disagree on size: refused, naming both
  const mixed = write('mixed.mscn', buildScn({ images: 2, sizes: [{ w: 5, h: 4 }, { w: 6, h: 4 }] }))
  const mixedMessage = refusal(() => BIORAD_SCN.channels!(mixed))
  assert(mixedMessage !== null && mixedMessage.includes('5 x 4') && mixedMessage.includes('6 x 4'), `different channel sizes are refused naming both (${mixedMessage})`)
  // a STORED channel original: the container copy + `.chan` serves exactly its channel
  const copy1 = path.join(tmp, 'img-1.mscn')
  fs.copyFileSync(mscn, copy1)
  writeChannelIndex(copy1, 1)
  const copy0 = path.join(tmp, 'img-0.mscn')
  fs.copyFileSync(mscn, copy0)
  writeChannelIndex(copy0, 0)
  assert(BIORAD_SCN.decode(copy1).data[0] === 1500 && BIORAD_SCN.decode(copy0).data[0] === 500, 'decode(stored copy) follows the .chan index')
  assert(identifyInstrumentFormat(copy1)?.id === 'biorad-scn', 'the stored copy is still identified by its magic')
  assert(BIORAD_SCN.describe(copy1).channel?.kind === 'chemi', 'describe(stored copy) describes its own channel')
  // single-image formats are untouched: a one-image .scn has one channel and decodes as before
  const one = write('one.scn', buildScn())
  assert(BIORAD_SCN.channels!(one).length === 1 && BIORAD_SCN.decode(one).data.length === 12, 'a single-image .scn stays one channel')
  // the descriptor builder
  const multi = describeFormatFileFull(mscn, BIORAD_SCN)
  const area = multi.descriptor.scanAreas
  assert(area.length === 1 && area[0].channels.length === 2 && area[0].channels.every((c) => c.memberPath === mscn && c.formatId === 'biorad-scn') && area[0].channels.map((c) => c.formatChannelIndex).join() === '0,1', 'ONE scan area, N channels, memberPath = the same container, channel index carried')
  assert(multi.summaryLine?.endsWith('- 2 channels') === true, `the card line (${multi.summaryLine})`)
  const single = describeFormatFileFull(one, BIORAD_SCN)
  assert(single.descriptor.scanAreas[0].channels.length === 1 && single.descriptor.scanAreas[0].channels[0].formatChannelIndex === undefined, 'a one-image file keeps the single-channel descriptor (no channel index)')

  // ---- Typhoon series: synthetic pairs
  const infText = (laserFilter: string, laser: string, w = 4, h = 3, px = 50): string =>
    ['FLA_IMAGE_FILE', 'x.img', '', String(px), String(px), '16', String(w), String(h), '1', '5', 'Wed Dec  3 11:54:44 2025', '1764759284', '', 'Amersham Typhoon', '', '*** more info ***', '42', `S,LaserAndFilter=${laserFilter}`, `S,LaserName=${laser}`, 'S,SerialNumber=1', 'H,SignalProcess2=Log'].join('\r\n') + '\r\n'
  const pair = (dir: string, stem: string, laserFilter: string, laser: string, w = 4, h = 3, px = 50): void => {
    write(`${stem}.img`, Buffer.alloc(w * h * 2), dir)
    write(`${stem}.inf`, infText(laserFilter, laser, w, h, px), dir)
  }
  const s1 = path.join(tmp, 's1')
  pair(s1, 'plate-[Cy3]', '[Cy3]', '532 nm')
  pair(s1, 'plate-[Cy2]', '[Cy2]', '488 nm')
  const members = seriesMembers(path.join(s1, 'plate-[Cy3].inf'))
  assert(members !== null && members.map((m) => path.basename(m)).join() === 'plate-[Cy2].img,plate-[Cy3].img', 'no .set: the [CyN] stem pattern groups them, ordered by excitation (Cy2 488 before Cy3 532)')
  assert(JSON.stringify(seriesMembers(path.join(s1, 'plate-[Cy2].img'))) === JSON.stringify(members), 'the same group from either member or file kind')
  assert(TYPHOON_IMG.groupKey!(path.join(s1, 'plate-[Cy2].img')) === TYPHOON_IMG.groupKey!(path.join(s1, 'plate-[Cy3].inf')), 'every file of the series has ONE group key (one card)')
  write('plate.set', 'plate-[Cy3]\r\nplate-[Cy2]\r\n', s1)
  assert(JSON.stringify(seriesMembers(path.join(s1, 'plate.set'))) === JSON.stringify(members) && identifyInstrumentFormat(path.join(s1, 'plate.set'))?.id === 'typhoon-img', 'a .set naming the scans gives the same series, and the registry claims the .set')
  assert(parseSetNames('a\r\n\r\nb\r\n')?.join() === 'a,b' && parseSetNames('') === null && parseSetNames('x'.repeat(400)) === null, 'the .set parser')
  const seriesDescriptor = describeFormatFileFull(path.join(s1, 'plate.set'), TYPHOON_IMG)
  assert(seriesDescriptor.descriptor.scanAreas.length === 1 && seriesDescriptor.descriptor.scanAreas[0].channels.map((c) => c.label).join() === 'Cy2,Cy3' && seriesDescriptor.descriptor.scanAreas[0].channels.every((c) => c.formatId === 'typhoon-img' && c.formatChannelIndex === undefined), 'series descriptor: ONE area, one channel per member file, labels Cy2 / Cy3')
  assert(seriesDescriptor.descriptor.scanAreas[0].channels.map((c) => c.colorHint).join() === '#3b82f6,#00ff00' && seriesDescriptor.descriptor.scanAreas[0].channels.map((c) => c.wavelengthEx).join() === '488,532', 'colours Cy2 blue / Cy3 green and the excitation wavelengths')
  assert(seriesDescriptor.summaryLine === 'Typhoon series - Cy2 + Cy3 - 4 x 3 @ 50 um - 2 images', `series card line (${seriesDescriptor.summaryLine})`)
  fs.rmSync(path.join(s1, 'plate.set'))
  // different sizes are never merged
  const s2 = path.join(tmp, 's2')
  pair(s2, 'plate-[Cy2]', '[Cy2]', '488 nm', 4, 3)
  pair(s2, 'plate-[Cy3]', '[Cy3]', '532 nm', 8, 6)
  assert(seriesMembers(path.join(s2, 'plate-[Cy2].img')) === null, 'members of different sizes are not grouped')
  assert(describeFormatFileFull(path.join(s2, 'plate-[Cy2].img'), TYPHOON_IMG).descriptor.scanAreas[0].channels.length === 1, 'so each stays a single image')
  const s2b = path.join(tmp, 's2b')
  pair(s2b, 'plate-[Cy2]', '[Cy2]', '488 nm', 4, 3, 50)
  pair(s2b, 'plate-[Cy3]', '[Cy3]', '532 nm', 4, 3, 25)
  assert(seriesMembers(path.join(s2b, 'plate-[Cy2].img')) === null, 'a different pixel size is not grouped either')
  // a lone scan, different prefixes, a set naming a missing scan
  const s3 = path.join(tmp, 's3')
  pair(s3, 'solo-[Cy2]', '[Cy2]', '488 nm')
  pair(s3, 'other-[Cy3]', '[Cy3]', '532 nm')
  assert(seriesMembers(path.join(s3, 'solo-[Cy2].img')) === null && TYPHOON_IMG.groupKey!(path.join(s3, 'solo-[Cy2].img')) !== TYPHOON_IMG.groupKey!(path.join(s3, 'other-[Cy3].img')), 'different stems are not grouped: a single .inf still imports as one image')
  write('broken.set', 'solo-[Cy2]\r\nmissing-[Cy3]\r\n', s3)
  assert(seriesMembers(path.join(s3, 'broken.set')) === null && refusal(() => TYPHOON_IMG.describe(path.join(s3, 'broken.set')))?.includes('does not describe a readable') === true, 'a .set naming a scan that is not there is refused, nothing is guessed')
  const s4 = path.join(tmp, 's4')
  pair(s4, 'plain', '[Cy2]', '488 nm')
  assert(seriesMembers(path.join(s4, 'plain.img')) === null && describeFormatFileFull(path.join(s4, 'plain.img'), TYPHOON_IMG).descriptor.scanAreas[0].channels.length === 1, 'a stem without the [CyN] suffix is a single pair (unchanged Prompt 137 behaviour)')
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
}

// ---- corpus
const corpus = path.join(process.cwd(), 'Raw file examples')
if (!fs.existsSync(corpus)) {
  console.log('SKIP: "Raw file examples" is absent, the corpus tests did not run')
} else {
  const mscnDir = path.join(corpus, 'bio-rad', 'mscn', 'zenodo-13882568-chemidoc-mp')
  const files = fs.readdirSync(mscnDir).filter((f) => f.endsWith('.mscn'))
  assert(files.length === 5, `5 .mscn files (${files.length})`)
  for (const f of files) {
    const p = path.join(mscnDir, f)
    const ch = BIORAD_SCN.channels!(p)
    assert(ch.length === 2 && ch[0].width === ch[1].width && ch[0].height === ch[1].height, `${f}: 2 channels, equal dimensions`)
    assert(ch[0].kind === 'epi' && ch[1].kind === 'chemi' && ch[0].label === 'Colorimetric' && ch[1].label === 'Chemiluminescence', `${f}: kinds epi + chemi (${ch.map((c) => c.kind).join()})`)
    assert(!ch[0].description.displayInverted && !ch[1].description.displayInverted, `${f}: no channel asks for an inverted display (Prompt 144)`)
    const container = parseScnContainer(fs.readFileSync(p))
    for (let i = 0; i < 2; i++) {
      const facts = readImageFacts(container.images[i])
      const decoded = BIORAD_SCN.decodeChannel!(p, i)
      assert(container.images[i].data.length === 2 * facts.width * facts.height && decoded.data.length === facts.width * facts.height && decoded.nonFinite === 0, `${f}: channel ${i} decodes to w x h values from 2 x w x h bytes`)
    }
    const d = describeFormatFileFull(p, BIORAD_SCN).descriptor
    assert(d.scanAreas.length === 1 && d.scanAreas[0].channels.length === 2, `${f}: ONE area, two channels`)
  }
  const lithium = path.join(corpus, 'typhoon', 'img-inf-zenodo-19248269', 'Lithium_subset')
  const lithiumFiles = fs.readdirSync(lithium)
  const set = lithiumFiles.find((f) => f.endsWith('.set'))!
  const cy2 = lithiumFiles.find((f) => f.endsWith('[Cy2].inf'))!
  const viaSet = describeFormatFileFull(path.join(lithium, set), TYPHOON_IMG)
  const viaInf = describeFormatFileFull(path.join(lithium, cy2), TYPHOON_IMG)
  for (const d of [viaSet, viaInf]) {
    const area = d.descriptor.scanAreas
    assert(area.length === 1 && area[0].channels.length === 2 && area[0].channels.map((c) => c.label).join() === 'Cy2,Cy3', 'Lithium: ONE area, channels Cy2 + Cy3')
    assert(d.summaryLine === 'Typhoon series - Cy2 + Cy3 - 2000 x 2000 @ 50 um - 2 images', `Lithium card line (${d.summaryLine})`)
  }
  assert(TYPHOON_IMG.groupKey!(path.join(lithium, set)) === TYPHOON_IMG.groupKey!(path.join(lithium, cy2)), 'Lithium: the .set and an .inf are one group')
  // every other .img folder: one scan per folder stays one image
  const base = path.join(corpus, 'typhoon', 'img-inf-zenodo-19248269')
  let others = 0
  for (const folder of fs.readdirSync(base)) {
    if (folder === 'Lithium_subset') continue
    for (const f of fs.readdirSync(path.join(base, folder)).filter((n) => /\.img$/i.test(n))) {
      others++
      assert(seriesMembers(path.join(base, folder, f)) === null && describeFormatFileFull(path.join(base, folder, f), TYPHOON_IMG).descriptor.scanAreas[0].channels.length === 1, `${folder}/${f}: stays one image`)
    }
  }
  log.push(`corpus: 5 .mscn = 2 channels each (epi + chemi, equal dimensions); Lithium pair = one area of 2 channels (via .set and via .inf); ${others} other .img stay single images`)
}
for (const line of log) console.log(line)
console.log('verify-multichannel: all checks passed')
