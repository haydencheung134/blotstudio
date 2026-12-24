// Prompt 139 (§8.2.6 rev 244 items 3 / 4 / 4b, approved storage design) - a REAL Bio-Rad `.mscn` and the REAL Typhoon Lithium series through the real import path against a temp
// library: ONE card / ONE set / one undo step each; each channel image keeps its own byte-for-byte copy of the container + a `.chan` index (and the series its own `.img`
// + `.inf`); distinct per-channel duplicate keys; re-import is recognised channel by channel; archiving one channel leaves the other intact and decodable.
//   npx tsc -p tsconfig.scripts.json && env -u ELECTRON_RUN_AS_NODE npx electron out-scripts/scripts/verify-multichannel-db.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { redo, undo } from '../src/main/db/mutate'
import { archiveItem } from '../src/main/db/filesystemRepository'
import { importFiles } from '../src/main/import/importPipeline'
import { commitFormatFile } from '../src/main/import/formatAcquisition'
import { ensureDecoded, readDecodedAll } from '../src/main/import/decodedCache'
import { BIORAD_SCN } from '../src/main/import/formats/bioRadScn'
import { TYPHOON_IMG } from '../src/main/import/formats/typhoonImg'
import { channelKeyHash, readChannelIndex } from '../src/main/import/formats/channelIndex'
import { resolveOriginalPath, resolveOriginalPathSync } from '../src/main/storage/originalFiles'
import { sha256Stream } from '../src/main/import/hash'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}

async function run(): Promise<void> {
  const corpus = path.join(process.cwd(), 'Raw file examples')
  const mscnDir = path.join(corpus, 'bio-rad', 'mscn', 'zenodo-13882568-chemidoc-mp')
  const lithium = path.join(corpus, 'typhoon', 'img-inf-zenodo-19248269', 'Lithium_subset')
  if (!fs.existsSync(mscnDir) || !fs.existsSync(lithium)) {
    console.log('SKIP: "Raw file examples" (bio-rad/mscn and typhoon/Lithium_subset) is not present on this machine')
    return
  }
  const mscn = path.join(mscnDir, 'Fig. S3B_LAMP1.mscn')
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-multi-db-'))
  const db = openOrCreateProjectDatabase(root)
  const tip = (): number => (db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM history').get() as { n: number }).n
  const steps = (since: number): number => (db.prepare('SELECT COUNT(DISTINCT command_seq) AS n FROM history WHERE id > ?').get(since) as { n: number }).n
  const count = (table: string, where = '1=1'): number => (db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).get() as { n: number }).n
  type Acq = Extract<Awaited<ReturnType<typeof importFiles>>[number], { status: 'acquisition' }>
  const all = { scanAreas: [{ channels: [{ include: true, duplicate: 'use-existing' as const }, { include: true, duplicate: 'use-existing' as const }] }] }

  // ================= the .mscn =================
  const analysed = await importFiles(db, [mscn], {})
  assert(analysed.length === 1 && analysed[0].status === 'acquisition', 'the .mscn is offered on ONE card')
  const preview = (analysed[0] as Acq).preview
  assert(preview.sourceKind === 'biorad-scn' && preview.areas.length === 1 && preview.areas[0].channels.length === 2, 'one area, two channels')
  assert(preview.areas[0].channels.map((c) => c.label).join() === 'Colorimetric,Chemiluminescence' && preview.areas[0].channels.every((c) => c.status === 'new'), 'marker + chemi, both new')
  assert(preview.areas[0].channels[0].sha256 !== preview.areas[0].channels[1].sha256, 'the two channels carry distinct duplicate keys')
  assert(preview.summaryLine === 'Bio-Rad ChemiDoc MP - Colorimetric + Chemiluminescence - 2750 x 2200 - 2 channels', `the card line (${preview.summaryLine})`)

  const before = tip()
  const committed = await commitFormatFile(db, root, mscn, all, null, false)
  assert(committed.ok && committed.createdImageIds.length === 2 && committed.createdSetIds.length === 1 && committed.acquisitionIds.length === 1, `committed: 2 images, 1 set (${committed.error ?? 'ok'})`)
  assert(steps(before) === 1, `ONE undo step (${steps(before)})`)
  const [id0, id1] = committed.createdImageIds
  const rows = [id0, id1].map((id) => db.prepare('SELECT * FROM images WHERE id = ?').get(id) as Record<string, unknown>)
  assert(rows.every((r) => r.image_set_id === committed.createdSetIds[0] && r.pixel_format === 'float' && r.pixel_width === 2750 && r.pixel_height === 2200), 'both are float 2750 x 2200 members of ONE set (same size, aligned)')
  assert(rows[0].channel_slot === 'C1' && rows[1].channel_slot === 'C2' && rows[0].channel_title === 'Colorimetric' && rows[1].channel_title === 'Chemiluminescence', 'channel slots and titles in file order')
  assert(rows[0].channel_tint_off === 1 && rows[1].channel_tint_off === 1 && rows[0].channel_color === null, 'no tint: the marker is shown as-is (and the chemi channel is not colourised)')
  assert(rows[0].inverted === 0 && rows[1].inverted === 0, 'display polarity (Prompt 144): every channel imports as stored, inverted = 0')
  const sha = await sha256Stream(mscn)
  assert(rows[0].content_hash === channelKeyHash(sha, 0) && rows[1].content_hash === channelKeyHash(sha, 1) && rows[0].content_hash !== rows[1].content_hash, 'content_hash = container SHA-256 + index, distinct per channel')
  assert(rows[0].file_size_bytes === fs.statSync(mscn).size, 'file_size_bytes is the container size')

  // storage: each channel image has its OWN byte-for-byte copy + the .chan index; nothing is shared
  const originals = path.join(root, 'assets', 'originals')
  const files = (id: string): string[] => fs.readdirSync(originals).filter((f) => f.includes(id)).sort()
  // Prompt 272 (RN-1): stored as `<readable> -- <id>.r<hash12>.mscn` with the `.chan` under the same stem
  const stemOf = (id: string, hash: string): string => `${path.basename(mscn, path.extname(mscn))} -- ${id}.r${hash.slice(0, 12)}`
  const s0 = stemOf(id0, rows[0].content_hash as string)
  const s1 = stemOf(id1, rows[1].content_hash as string)
  assert(files(id0).join() === `${s0}.chan,${s0}.mscn` && files(id1).join() === `${s1}.chan,${s1}.mscn`, `each channel image: <stem>.mscn + <stem>.chan (${files(id0).join()})`)
  const src = fs.readFileSync(mscn)
  assert(fs.readFileSync(path.join(originals, `${s0}.mscn`)).equals(src) && fs.readFileSync(path.join(originals, `${s1}.mscn`)).equals(src), 'both copies are byte-for-byte the container')
  assert(readChannelIndex(path.join(originals, `${s0}.mscn`)) === 0 && readChannelIndex(path.join(originals, `${s1}.mscn`)) === 1, 'the .chan files name channel 0 and 1')
  assert(path.basename(await resolveOriginalPath(root, id1, rows[1].content_hash as string)) === `${s1}.mscn`, 'the original resolves to the container, never the .chan')

  // the decoded caches are each channel's own pixels
  for (const [i, id] of [id0, id1].entries()) {
    const original = path.join(originals, `${i === 0 ? s0 : s1}.mscn`)
    const cached = await readDecodedAll(await ensureDecoded(root, id, rows[i].content_hash as string, original))
    const direct = BIORAD_SCN.decodeChannel!(mscn, i)
    assert(cached.length === direct.data.length && cached.every((v, k) => v === direct.data[k]), `channel ${i}: the decoded cache equals the file's own channel`)
  }
  const m0 = BIORAD_SCN.decodeChannel!(mscn, 0)
  const m1 = BIORAD_SCN.decodeChannel!(mscn, 1)
  let diff = 0
  for (let i = 0; i < m0.data.length; i += 997) if (m0.data[i] !== m1.data[i]) diff++
  assert(diff > 100, 'the two channels really are different pictures')
  const acq = db.prepare('SELECT * FROM acquisitions').get() as Record<string, unknown>
  assert(acq.source_kind === 'biorad-scn' && /Colorimetric/.test(String(acq.raw_metadata_text)) && /Chemiluminescence/.test(String(acq.raw_metadata_text)), 'one acquisition row, both channels in its metadata')

  // undo / redo remove and restore both
  undo(db)
  assert(count('images') === 0 && count('acquisitions') === 0 && count('filesystem_items', "type = 'imageSet'") === 0, 'undo removes both images, the set and the acquisition')
  redo(db)
  assert(count('images') === 2 && count('filesystem_items', "type = 'imageSet'") === 1, 'redo brings them back')

  // re-import: recognised channel by channel
  const again = await importFiles(db, [mscn], {})
  assert(again[0].status === 'acquisition' && (again[0] as Acq).preview.areas[0].channels.every((c) => c.status === 'existing'), 're-importing the same .mscn: BOTH channels are recognised as existing')

  // archiving one channel image leaves the other's stored copy intact and decodable
  archiveItem(db, id0)
  assert(fs.readFileSync(path.join(originals, `${s1}.mscn`)).equals(src) && readChannelIndex(path.join(originals, `${s1}.mscn`)) === 1, 'archiving channel 0 leaves channel 1\'s stored container and index untouched')
  fs.rmSync(path.join(root, 'assets', 'decoded', `${id1}.f32`), { force: true })
  fs.rmSync(path.join(root, 'assets', 'decoded', `${id1}.json`), { force: true })
  const rebuilt = await readDecodedAll(await ensureDecoded(root, id1, rows[1].content_hash as string, path.join(originals, `${s1}.mscn`)))
  assert(rebuilt.length === m1.data.length && rebuilt.every((v, k) => v === m1.data[k]), 'channel 1 still re-decodes from its own stored copy after channel 0 was archived')
  // with channel 0 archived, importing the container again finds channel 1 existing and channel 0 in the Recycle Bin (Prompt 154 / IM-4: importable as new, restorable; it read `new` before): never confused
  const partial = await importFiles(db, [mscn], {})
  assert((partial[0] as Acq).preview.areas[0].channels.map((c) => c.status).join() === 'binned,existing', `after archiving channel 0: [binned, existing] (${(partial[0] as Acq).preview.areas[0].channels.map((c) => c.status).join()})`)

  // ================= the Typhoon series =================
  const set = path.join(lithium, fs.readdirSync(lithium).find((f) => f.endsWith('.set'))!)
  const cy2inf = path.join(lithium, fs.readdirSync(lithium).find((f) => f.endsWith('[Cy2].inf'))!)
  const cy3img = path.join(lithium, fs.readdirSync(lithium).find((f) => f.endsWith('[Cy3].img'))!)
  const cards = await importFiles(db, [set, cy2inf, cy3img], {})
  assert(cards.length === 1 && cards[0].status === 'acquisition', `picking the .set, an .inf and an .img of one series gives ONE card (${cards.length})`)
  const sp = (cards[0] as Acq).preview
  assert(sp.areas.length === 1 && sp.areas[0].channels.map((c) => c.label).join() === 'Cy2,Cy3' && sp.areas[0].channels.every((c) => c.status === 'new'), 'one area: Cy2 + Cy3')
  assert(sp.summaryLine === 'Typhoon series - Cy2 + Cy3 - 2000 x 2000 @ 50 um - 2 images' && sp.unconfirmedFormat === false, `the card line (${sp.summaryLine})`)
  const lone = await importFiles(db, [cy2inf], {})
  assert(lone.length === 1 && (lone[0] as Acq).preview.areas[0].channels.length === 2, 'picking just one member still shows the whole series (the card lets the user untick)')

  const before2 = tip()
  const series = await commitFormatFile(db, root, set, all, null, false)
  assert(series.ok && series.createdImageIds.length === 2 && series.createdSetIds.length === 1, `series committed (${series.error ?? 'ok'})`)
  assert(steps(before2) === 1, `ONE undo step (${steps(before2)})`)
  const srows = series.createdImageIds.map((id) => db.prepare('SELECT * FROM images WHERE id = ?').get(id) as Record<string, unknown>)
  assert(srows.every((r) => r.pixel_width === 2000 && r.pixel_height === 2000 && r.pixel_format === 'float' && r.mime_type === 'application/x-typhoon-img'), 'two 2000 x 2000 float images')
  assert(srows[0].channel_title === 'Cy2' && srows[1].channel_title === 'Cy3' && srows[0].channel_color === '#3b82f6' && srows[1].channel_color === '#00ff00', 'channel titles Cy2 / Cy3, colours blue / green')
  assert(srows[0].channel_excitation_nm === 488 && srows[1].channel_excitation_nm === 532, 'excitation 488 / 532 nm')
  for (const [i, id] of series.createdImageIds.entries()) {
    const stem = path.basename(resolveOriginalPathSync(root, id, srows[i].content_hash as string) ?? '', '.img')
    assert(stem.endsWith(`${id}.r${(srows[i].content_hash as string).slice(0, 12)}`) && files(id).join() === `${stem}.img,${stem}.inf`, `each member stored as its own .img + .inf pair (${files(id).join()})`)
  }
  const decoded = TYPHOON_IMG.decode(resolveOriginalPathSync(root, series.createdImageIds[1], srows[1].content_hash as string)!)
  assert(decoded.width === 2000 && decoded.data.length === 4_000_000, 'a stored member decodes on its own')
  undo(db)
  assert(count('acquisitions') === 1 && count('images', `id IN ('${series.createdImageIds.join("','")}')`) === 0, 'undo removes the series (and only the series)')
  redo(db)
  const seriesAgain = await importFiles(db, [set], {})
  assert((seriesAgain[0] as Acq).preview.areas[0].channels.every((c) => c.status === 'existing'), 're-importing the series: both members recognised as existing')

  // one scan per folder stays one image
  const single = path.join(corpus, 'typhoon', 'img-inf-zenodo-19248269', '1-8', '1-8K 5 proba blue 2-[Cy2].inf')
  const singleCard = await importFiles(db, [single], {})
  assert((singleCard[0] as Acq).preview.areas[0].channels.length === 1 && (singleCard[0] as Acq).preview.summaryLine?.startsWith('Typhoon image - Cy2') === true, 'a one-scan folder is still ONE image (unchanged)')

  db.close()
  try {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  } catch {
    // temp cleanup only
  }
  console.log('verify-multichannel-db: all checks passed')
}

app
  .whenReady()
  .then(run)
  .then(() => app.exit(0))
  .catch((error) => {
    console.error(error)
    app.exit(1)
  })
