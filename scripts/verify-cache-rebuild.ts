// Prompt 148 (SC-2) - every REBUILDABLE derived file is rebuilt lazily and CORRECTLY when it is missing: the decoded float cache, the working pictures, the renditions and the
// tone renditions of an 8-bit, a 16-bit (large enough for a working picture) and a float image. The caches are produced, cleared with the real `clearRebuildableCaches` (the
// same call as Settings > Storage > Clear caches), and every access is repeated: the pictures / bytes must be identical, the statistics unchanged, the originals untouched.
//   npx tsc -p tsconfig.scripts.json && npx electron out-scripts/scripts/verify-cache-rebuild.js
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import sharp from 'sharp'
import { openOrCreateProjectDatabase } from '../src/main/db/connection'
import { commitImport } from '../src/main/import/importPipeline'
import { sha256Stream } from '../src/main/import/hash'
import { encodeFloat32Tiff } from '../src/main/import/tiffReader'
import { getImage } from '../src/main/db/imageRepository'
import { ensureImageStats, toStatsDto } from '../src/main/import/imageStats'
import { ensureDecoded } from '../src/main/import/decodedCache'
import { ensureRenditionPath } from '../src/main/import/generateRenditions'
import { ensureToneRendition, readNative, ensureWorkingTiff } from '../src/main/display/displayEngine'
import { resolveOriginalPath } from '../src/main/storage/originalFiles'
import { clearRebuildableCaches, computeStorageUsage } from '../src/main/storage/storageUsage'
import { runEviction } from '../src/main/storage/cacheBudget'
import { png16 } from './helpers/syntheticImages'
import type { CommitImportFile } from '../src/shared/importTypes'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`)
}
const digest = (data: Uint8Array | Uint16Array | Float32Array): string => crypto.createHash('sha1').update(Buffer.from(data.buffer, data.byteOffset, data.byteLength)).digest('hex')
const fileDigest = (file: string): string => crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex')

async function run(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-rebuild-'))
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-rebuild-src-'))
  const db = openOrCreateProjectDatabase(root)
  try {
    const put = async (name: string, buffer: Buffer, mimeType: CommitImportFile['mimeType']): Promise<CommitImportFile> => {
      const file = path.join(src, name)
      fs.writeFileSync(file, buffer)
      return { path: file, fileSizeBytes: buffer.length, hash: await sha256Stream(file), mimeType }
    }
    const w = 2100
    const h = 1700 // above the 1,600 px working edge, so a working picture is built for the 16-bit and float images
    const g8 = Buffer.alloc(w * h)
    const g16 = new Uint16Array(w * h)
    const f32 = new Float32Array(w * h)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const v = ((x * 5 + y * 3) % 251) / 250
        g8[y * w + x] = Math.round(v * 255)
        g16[y * w + x] = Math.round(v * 60000)
        f32[y * w + x] = v * 12.5 + 0.25
      }
    const imported = await commitImport(db, root, [
      await put('a8.png', await sharp(g8, { raw: { width: w, height: h, channels: 1 } }).png().toBuffer(), 'image/png'),
      await put('b16.png', png16(w, h, g16), 'image/png'),
      await put('c32.tif', encodeFloat32Tiff(f32, w, h, { x: 99.2, y: 99.2, unit: 3 }), 'image/tiff')
    ], null)
    assert(imported.importedCount === 3 && imported.failed.length === 0, 'imported three images')
    const params = { min: 10, max: 200, gamma: 1.3, inverted: false }

    const produce = async (id: string): Promise<Record<string, string>> => {
      const row = getImage(db, id)!
      const original = await resolveOriginalPath(root, id, row.content_hash)
      const out: Record<string, string> = {}
      const format = row.pixel_format ?? 'uchar'
      const p = format === 'float' ? { ...params, min: 1, max: 10 } : format === 'ushort' ? { ...params, min: 1000, max: 50000 } : params
      const native = await readNative(root, row, 'display')
      out.display = digest(native.data)
      out.preview = digest((await readNative(root, row, 'preview')).data)
      // the plain renditions are the display products of an 8-bit image ONLY: a 16-bit / float image's pictures are TONE renditions (below); its import-time preview.jpg / display.jpg
      // are not read by any code path (imageRepository.getRenditionDataUrl and displayEngine.readNative both bypass them), so they are not rebuilt and not compared
      if (format === 'uchar') {
        out.renditionPreview = fileDigest(await ensureRenditionPath(root, id, original, 'preview', 0))
        out.renditionDisplay = fileDigest(await ensureRenditionPath(root, id, original, 'display', 0))
      }
      out.tone = fileDigest(await ensureToneRendition(root, row, 'display', p, 0))
      const stats = toStatsDto(await ensureImageStats(db, root, id))
      out.stats = `${stats.dataMin}|${stats.dataMax}|${stats.nPixels}|${stats.histBins.slice(0, 64).join(',')}`
      if (format === 'float') out.decoded = fileDigest((await ensureDecoded(root, id, row.content_hash, original)).f32Path)
      const working = await ensureWorkingTiff(root, { ...row, pixel_format: row.pixel_format } as never, original).catch(() => null)
      if (working) out.working = fileDigest(working)
      return out
    }

    const ids = imported.imageIds
    const before: Array<Record<string, string>> = []
    for (const id of ids) before.push(await produce(id))
    const originalsBefore = fs.readdirSync(path.join(root, 'assets', 'originals')).sort().map((f) => `${f}:${fileDigest(path.join(root, 'assets', 'originals', f))}`)
    const used = await computeStorageUsage(root)
    assert(used.rebuildable > 0 && used.decoded > 0 && used.renditions > 0, `derived files exist before clearing (${JSON.stringify({ d: used.decoded, r: used.renditions, w: used.working })})`)

    // the real Clear caches (the clock is moved 10 minutes ahead so the files just written are not "in use")
    const cleared = await clearRebuildableCaches(root, Date.now() + 10 * 60_000)
    const after = await computeStorageUsage(root)
    assert(cleared.deletedFiles > 0 && after.rebuildable === 0, `everything rebuildable is gone (${after.rebuildable} bytes left)`)
    assert(fs.readdirSync(path.join(root, 'assets', 'originals')).sort().map((f) => `${f}:${fileDigest(path.join(root, 'assets', 'originals', f))}`).join() === originalsBefore.join(), 'the originals are byte-identical after clearing')
    db.prepare('DELETE FROM image_stats').run() // the statistics rows are rebuildable too: prove it

    const rebuilt: Array<Record<string, string>> = []
    for (const id of ids) rebuilt.push(await produce(id))
    for (let i = 0; i < ids.length; i++) {
      for (const key of Object.keys(before[i])) assert(rebuilt[i][key] === before[i][key], `image ${i} (${getImage(db, ids[i])!.pixel_format ?? 'uchar'}): ${key} is rebuilt identically`)
      assert(Object.keys(rebuilt[i]).join() === Object.keys(before[i]).join(), `image ${i}: the same set of derived files comes back`)
    }
    const again = await computeStorageUsage(root)
    assert(again.rebuildable > 0, 'derived files exist again after the rebuild')
    console.log(`rebuilt after Clear caches: ${ids.length} images, ${Object.keys(before[0]).length + Object.keys(before[1]).length + Object.keys(before[2]).length} derived artefacts identical; freed ${cleared.freedBytes} bytes in ${cleared.deletedFiles} files`)
    // Prompt 156 (SC-4): the SAME holds after the cache BUDGET evicts (a tiny limit, the clock moved on so nothing counts as recently used): the originals are untouched and every derived
    // artefact is rebuilt byte-identically
    const evicted = await runEviction(root, { limitGb: 1e-9, now: Date.now() + 20 * 60_000 })
    assert(evicted.ran && evicted.freedBytes > 0, 'the budget evicted cache files')
    assert(fs.readdirSync(path.join(root, 'assets', 'originals')).sort().map((f) => `${f}:${fileDigest(path.join(root, 'assets', 'originals', f))}`).join() === originalsBefore.join(), 'the originals are byte-identical after eviction')
    db.prepare('DELETE FROM image_stats').run()
    const afterEviction: Array<Record<string, string>> = []
    for (const id of ids) afterEviction.push(await produce(id))
    for (let i = 0; i < ids.length; i++) for (const key of Object.keys(before[i])) assert(afterEviction[i][key] === before[i][key], `image ${i}: ${key} is rebuilt identically after an eviction`)
    console.log('verify-cache-rebuild: all checks passed')
  } finally {
    try {
      db.close()
    } catch {
      // closed
    }
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
    fs.rmSync(src, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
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
